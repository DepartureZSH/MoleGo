import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { liveServer } from '../services/core/server.mjs';
import { digest } from '../services/identity/authority.mjs';

async function multiCommunityFixture(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ownwe-m0-m2-'));
  const identityPath = path.join(dir, 'c2.sqlite');
  const origins = ['https://alpha.example', 'https://beta.example'];
  const servers = [];
  const urls = [];
  for (let i = 0; i < 2; i++) {
    const srv = liveServer({
      origin: origins[i],
      path: path.join(dir, `c1-${i}.sqlite`),
      identityPath,
      operator: 'root@example.test',
      initialProfile: { name: i === 0 ? '甲艺工坊' : '乙影摄影社', description: '测试社区描述' },
    });
    srv.listen(0, '127.0.0.1');
    await once(srv, 'listening');
    servers.push(srv);
    urls.push('http://127.0.0.1:' + srv.address().port);
  }
  const db = new DatabaseSync(identityPath);
  db.exec('PRAGMA busy_timeout=5000');

  const createSession = (sub, communityIdx, client, token, created = Date.now()) => {
    const hash = digest(token);
    db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(
      hash,
      sub,
      origins[communityIdx],
      client,
      Date.now() + 3600000,
    );
    db.prepare('INSERT INTO session_info VALUES(?,?,?)').run(hash, randomUUID(), created);
    return token;
  };

  for (const [sub, name, isAdmin] of [
    ['root', '平台主理', 1],
    ['alliance_op', '顾衡', 0],
    ['dual', '双角色成员', 0],
    ['comm_admin', '唐简', 0],
  ]) {
    db.prepare('INSERT INTO accounts VALUES(?,?,?,?)').run(sub, sub + '@example.test', name, isAdmin);
  }
  for (const origin of origins) db.prepare('INSERT INTO alliance VALUES(?)').run(origin);

  t.after(async () => {
    await Promise.all(servers.map((s) => s.shutdown()));
    db.close();
    await rm(dir, { recursive: true, force: true });
  });

  const req = async (idx, token, route, body, headers = {}) => {
    const res = await fetch(urls[idx] + route, {
      method: body === undefined ? 'GET' : 'POST',
      redirect: 'manual',
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const ct = res.headers.get('content-type') || '';
    return {
      status: res.status,
      headers: res.headers,
      data: ct.includes('json') ? await res.json() : await res.text(),
    };
  };

  return { db, origins, urls, createSession, req };
}

test('P0-1: same-session multi-role switching honors grants, revocation fence, and rejects CLI', async (t) => {
  const f = await multiCommunityFixture(t);
  const { db, origins, createSession, req } = f;

  // Grant dual both publisher and fulfiller on community 0
  db.prepare("INSERT INTO members VALUES('dual',?,'publisher','granted')").run(origins[0]);
  db.prepare("INSERT INTO members VALUES('dual',?,'fulfiller','granted')").run(origins[0]);

  const adminToken = createSession('root', 0, 'admin', 'root-admin-0');
  const webToken = createSession('dual', 0, 'publisher', 'dual-web-0', Date.now() - 5000);
  const cliToken = createSession('dual', 0, 'cli', 'dual-cli-0', Date.now() - 5000);

  // Switch publisher -> fulfiller in same session
  const sw = await req(0, webToken, '/molego/v1/session/role', { role: 'fulfiller' });
  assert.equal(sw.status, 200);
  assert.equal(sw.data.role, 'fulfiller');
  assert.deepEqual(sw.data.available.sort(), ['fulfiller', 'publisher']);

  // Workbench for fulfiller now succeeds using the same token
  const wb = await req(0, webToken, '/molego/v1/workbench?role=fulfiller');
  assert.equal(wb.status, 200);
  assert.equal(wb.data.actor, 'dual');

  // CLI session cannot switch roles
  const cliSw = await req(0, cliToken, '/molego/v1/session/role', { role: 'publisher' });
  assert.equal(cliSw.status, 403);

  // Revoke fulfiller -> clears switched scope AND sets auth_after fence
  const rev = await req(0, adminToken, '/molego/v1/admin/revoke-member', {
    sub: 'dual',
    role: 'fulfiller',
    expected_version: 1,
    reason: '暂停接单测试',
  });
  assert.equal(rev.status, 200);

  // Switching back to fulfiller fails while revoked
  assert.equal((await req(0, webToken, '/molego/v1/session/role', { role: 'fulfiller' })).status, 403);

  // Even after re-grant, pre-revocation web session is blocked by auth_after fence
  db.prepare("UPDATE members SET status='granted' WHERE sub='dual' AND domain=? AND role='fulfiller'").run(origins[0]);
  assert.equal((await req(0, webToken, '/molego/v1/session/role', { role: 'fulfiller' })).status, 403);

  // A fresh session created AFTER revocation fence succeeds
  const freshToken = createSession('dual', 0, 'publisher', 'dual-web-fresh', Date.now() + 1000);
  const swFresh = await req(0, freshToken, '/molego/v1/session/role', { role: 'fulfiller' });
  assert.equal(swFresh.status, 200);
  assert.equal(swFresh.data.role, 'fulfiller');
});

test('P0-2/4/5/6/8/9: admin deduplication, appearance controls, Roman chapters, unlinked draft, L-05 & 409 meta', async (t) => {
  const f = await multiCommunityFixture(t);
  const { db, origins, createSession, req } = f;

  db.prepare("INSERT INTO members VALUES('dual',?,'publisher','granted')").run(origins[0]);
  const adminToken = createSession('root', 0, 'admin', 'root-admin-ux');
  const pubToken = createSession('dual', 0, 'publisher', 'dual-pub-ux');

  // 1. Admin tabs deduplicated: orders has order overview + curation, NO 搜域与引流; settings has 搜域与引流, NO 社区精选管理
  const ordersTab = await req(0, adminToken, '/molego/admin?tab=orders');
  assert.equal(ordersTab.status, 200);
  assert.match(ordersTab.data, /本社区委托总览/);
  assert.match(ordersTab.data, /社区精选管理/);
  assert.doesNotMatch(ordersTab.data, /搜域与引流/);

  const settingsTab = await req(0, adminToken, '/molego/admin?tab=settings');
  assert.equal(settingsTab.status, 200);
  assert.match(settingsTab.data, /搜域与引流/);
  assert.doesNotMatch(settingsTab.data, /社区精选管理/);

  // 2. Appearance tab exposes radius & font selectors and disables active theme button
  const appTab = await req(0, adminToken, '/molego/admin?tab=appearance');
  assert.equal(appTab.status, 200);
  assert.match(appTab.data, /name="radius"/);
  assert.match(appTab.data, /name="font"/);
  assert.match(appTab.data, /disabled[^>]*>当前生效/);

  // 3. Community home with empty showcases renders consecutive I. -> II. (no III./IV., no eco section)
  const home = await req(0, null, '/molego/community');
  assert.equal(home.status, 200);
  assert.match(home.data, />I\.</);
  assert.match(home.data, />II\.</);
  assert.doesNotMatch(home.data, />III\.</);
  assert.doesNotMatch(home.data, />IV\.</);
  assert.doesNotMatch(home.data, /PEOPLE &amp; NEIGHBORS|友好社区邻里/);

  // 4. Publisher stays on /molego/board/new (200) with zero Mastodon gating, can save draft & publish directly
  const composer = await req(0, pubToken, '/molego/board/new');
  assert.equal(composer.status, 200);
  assert.doesNotMatch(composer.data, /Mastodon/);
  assert.match(composer.data, /name="publish" value="yes"/);

  // Template selected renders explicit L-05 checkbox instead of hidden templateConfirmed=yes
  const tplComposer = await req(0, pubToken, '/molego/board/new?template=proof-v1');
  assert.equal(tplComposer.status, 200);
  assert.match(tplComposer.data, /type="checkbox" name="templateConfirmed" value="yes" required/);
  assert.doesNotMatch(tplComposer.data, /type="hidden" name="templateConfirmed"/);

  // Saving draft without templateConfirmed fails with 422 (L-05 enforced)
  const badTpl = await req(0, pubToken, '/molego/v1/compose', {
    key: randomUUID(),
    title: '模板未确认草稿',
    brief: '说明内容足够完整',
    mode: 'fcfs',
    format: 'qa_thread',
    rail: 'unmanaged',
    amount: '40',
    runtime: 'claude',
    template: 'proof-v1',
    publish: 'no',
  });
  assert.equal(badTpl.status, 422);

  // Saving draft succeeds cleanly AND publishing directly succeeds without any Mastodon dependency
  const saved = await req(0, pubToken, '/molego/v1/compose', {
    key: randomUUID(),
    title: '独立草稿委托',
    brief: '交付说明与验收标准',
    mode: 'fcfs',
    format: 'qa_thread',
    rail: 'unmanaged',
    amount: '60',
    runtime: 'claude',
    publish: 'no',
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.state, 'draft');

  const directPub = await req(0, pubToken, '/molego/v1/compose', {
    key: randomUUID(),
    title: '直接发布委托',
    brief: '无需绑定 Mastodon 直接公开到委托广场',
    mode: 'fcfs',
    format: 'qa_thread',
    rail: 'unmanaged',
    amount: '80',
    runtime: 'claude',
    publish: 'yes',
  });
  assert.equal(directPub.status, 200);
  assert.equal(directPub.data.state, 'open');

  // 5. Batch notices/read-all marks unread notices read
  db.prepare(
    "INSERT INTO account_notices VALUES('n-1','dual',?,'publisher','membership','obj-1',1,'测试通知','消息内容',?,NULL,0,0)",
  ).run(origins[0], Date.now());
  const readAll = await req(0, pubToken, '/molego/v1/notices/read-all', {});
  assert.equal(readAll.status, 200);
  assert.equal(readAll.data.count, 1);

  // 6. Enriched 409 conflict includes current_state & current_version
  const conflict = await req(0, pubToken, `/molego/v1/demands/${saved.data.id}/cancel`, {
    key: randomUUID(),
    expected_version: 999,
  });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.data.current_state, 'draft');
  assert.equal(conflict.data.current_version, 1);
});

test('M2-1: C2 independent alliance entity, 25% split cap, and 3-tier governance boundary', async (t) => {
  const f = await multiCommunityFixture(t);
  const { origins, createSession, req } = f;

  const root0 = createSession('root', 0, 'admin', 'root-m2-0');
  const allianceOp0 = createSession('alliance_op', 0, 'admin', 'alop-m2-0');
  const allianceOp1 = createSession('alliance_op', 1, 'admin', 'alop-m2-1');
  const commAdmin0 = createSession('comm_admin', 0, 'admin', 'cadmin-m2-0');

  // M8 creates independent alliance entity
  const created = await req(0, root0, '/molego/v1/alliance/create', {
    slug: 'paper-union',
    name: '纸上创作联盟',
    edition: 'domestic_hosted',
    description: '独立联盟测试实体',
  });
  assert.equal(created.status, 200);
  const allianceId = created.data.id;

  // M8 assigns alliance_op as alliance admin
  const assigned = await req(0, root0, '/molego/v1/alliance/admins', {
    alliance_id: allianceId,
    sub: 'alliance_op',
    enabled: true,
  });
  assert.equal(assigned.status, 200);

  // Alliance admin binds community 0 with >25% split -> rejected 422
  const overCap = await req(0, allianceOp0, '/molego/v1/alliance/communities', {
    alliance_id: allianceId,
    domain: origins[0],
    aigoPct: 10,
    alliancePct: 10,
    communityPct: 10,
  });
  assert.equal(overCap.status, 422);

  // Alliance admin binds community 0 with valid <=25% split (2+8+10=20%) -> 200, creatorPct=80, custody=false
  const bound = await req(0, allianceOp0, '/molego/v1/alliance/communities', {
    alliance_id: allianceId,
    domain: origins[0],
    aigoPct: 2,
    alliancePct: 8,
    communityPct: 10,
  });
  assert.equal(bound.status, 200);
  assert.equal(bound.data.split.creatorPct, 80);
  assert.equal(bound.data.split.custody, false);

  // 3-tier governance check:
  // - Alliance admin accesses /molego/alliance (200) and inspects hosted community 0 /molego/admin (200)
  assert.equal((await req(0, allianceOp0, '/molego/alliance')).status, 200);
  assert.equal((await req(0, allianceOp0, '/molego/admin')).status, 200);
  // - Alliance admin CANNOT inspect external community 1 /molego/admin (403) and CANNOT access M8 /molego/platform (403)
  assert.equal((await req(1, allianceOp1, '/molego/admin')).status, 403);
  assert.equal((await req(0, allianceOp0, '/molego/platform')).status, 403);
  // - Regular community admin CANNOT access /molego/alliance (403)
  assert.equal((await req(0, commAdmin0, '/molego/alliance')).status, 403);
  // - Platform root accesses /molego/platform (200) and /molego/admin/market (200)
  assert.equal((await req(0, root0, '/molego/platform')).status, 200);
  assert.equal((await req(0, root0, '/molego/admin/market')).status, 200);

  // Community 0 public home shows the C2 alliance entity's real name
  const home0 = await req(0, null, '/molego/community');
  assert.match(home0.data, /纸上创作联盟/);
});

test('R2 commission detail & showcase stay inside OWNWE dedicated detail page and never jump to Mastodon', async (t) => {
  const f = await multiCommunityFixture(t);
  const { db, origins, createSession, req } = f;

  db.prepare("INSERT INTO members VALUES('dual',?,'publisher','granted')").run(origins[0]);
  const pubToken = createSession('dual', 0, 'publisher', 'dual-detail-pub');
  const saved = await req(0, pubToken, '/molego/v1/compose', {
    key: randomUUID(),
    title: '专属委托详情页核验',
    brief: '核对详情页结构与不跳转 Mastodon 约束。',
    mode: 'fcfs',
    format: 'folder_bundle',
    rail: 'unmanaged',
    amount: '120',
    runtime: 'claude',
    publish: 'no',
  });
  assert.equal(saved.status, 200);
  const id = saved.data.id;

  // Simulate settled order with a Mastodon post receipt attached + private delivery folder
  const c1 = new DatabaseSync(path.join(path.dirname(db.location()), 'c1-0.sqlite'));
  const row = c1.prepare('SELECT body FROM orders WHERE id=?').get(id);
  const order = JSON.parse(row.body);
  order.state = 'settled';
  order.owner = 'comm_admin';
  order.deliveries = [{ actor: 'comm_admin', text: '仅参与方可见的私有交付正文', folder: 'https://files.example/private-secret-bundle', image: null }];
  order.post = { id: 'masto-1', url: origins[0] + '/@dual/1122334455' };
  c1.prepare('UPDATE orders SET body=? WHERE id=?').run(JSON.stringify(order), id);
  c1.prepare("INSERT INTO showcases VALUES(?,1,1,'root',?)").run(id, new Date().toISOString());
  c1.close();

  // Detail page renders Demo-aligned OWNWE detail layout (authorized participant sees real delivery + folder) and NEVER links to Mastodon post.url
  const detail = await req(0, pubToken, `/molego/demands/${id}`, undefined, { Accept: 'text/html' });
  assert.equal(detail.status, 200);
  assert.match(detail.data, /class="detail(?:\s|")/);
  assert.match(detail.data, /detail-author-link/);
  assert.match(detail.data, /detail-spec-strip/);
  assert.match(detail.data, /detail-deliveries/);
  assert.match(detail.data, /delivery-card-v2 is-format-folder_bundle/);
  assert.match(detail.data, /delivery-format-pill is-folder_bundle/);
  assert.match(detail.data, /private-secret-bundle/);
  assert.match(detail.data, /仅参与方可见的私有交付正文/);
  assert.match(detail.data, /id="work-lightbox"/);
  assert.match(detail.data, /文件夹交付/);
  assert.match(detail.data, /class="detail has-featured"/);
  assert.match(detail.data, /class="commission-ribbon" aria-label="社区精选">社区精选<\/span>/);
  assert.doesNotMatch(detail.data, /class="pill featured"/);
  assert.doesNotMatch(detail.data, /1122334455/);
  assert.doesNotMatch(detail.data, /查看社区原帖/);

  // Guest viewing featured showcase sees Demo-aligned certified card + locked ref bar, NEVER private folder URL or private delivery text
  const guestDetail = await req(0, null, `/molego/demands/${id}`, undefined, { Accept: 'text/html' });
  assert.equal(guestDetail.status, 200);
  assert.match(guestDetail.data, /detail-deliveries/);
  assert.match(guestDetail.data, /delivery-card-v2 is-format-folder_bundle/);
  assert.match(guestDetail.data, /社区交付认证/);
  assert.match(guestDetail.data, /delivery-ref-bar is-locked/);
  assert.match(guestDetail.data, /work-creator/);
  assert.doesNotMatch(guestDetail.data, /private-secret-bundle/);
  assert.doesNotMatch(guestDetail.data, /仅参与方可见的私有交付正文/);

  // Showcase feed points to OWNWE /molego/demands/:id instead of Mastodon post.url
  const showcase = await req(0, null, '/molego/v1/showcase');
  assert.equal(showcase.status, 200);
  assert.equal(showcase.data.items.length, 1);
  assert.equal(showcase.data.items[0].url, `${origins[0]}/molego/demands/${id}`);

  // Demo-aligned showcase work-card on home & /molego/showcase + filtering on /molego/board & /molego/showcase
  const ownweHome = await req(0, null, '/molego/community');
  assert.equal(ownweHome.status, 200);
  assert.match(ownweHome.data, /class="work-card"/);
  assert.match(ownweHome.data, /class="work-cover"/);
  assert.match(ownweHome.data, /class="work-badge is-verified"/);
  assert.match(ownweHome.data, /class="work-body"/);
  assert.doesNotMatch(ownweHome.data, /class="work-body-foot"/);
  assert.doesNotMatch(ownweHome.data, /class="work-tags"/);
  assert.match(ownweHome.data, /class="top-search-btn[^"]*" href="\/molego\/communities"/);
  assert.match(ownweHome.data, /class="instance" href="\/molego\/community"/);
  assert.match(ownweHome.data, /class="nav-join"[^>]*>[\s\S]*?加入社区/);
  const searchPage = await req(0, null, '/molego/communities');
  assert.equal(searchPage.status, 200);
  assert.match(searchPage.data, /class="community-search-card/);
  assert.match(ownweHome.data, /href="\/molego\/board"/);
  assert.match(ownweHome.data, /href="\/molego\/ui\/app\.css\?v=[A-Za-z0-9_-]+"/);
  assert.match(ownweHome.data, /src="\/molego\/ui\/app\.js\?v=[A-Za-z0-9_-]+"/);
  const cssHref = ownweHome.data.match(/href="(\/molego\/ui\/app\.css\?v=[A-Za-z0-9_-]+)"/)[1];
  const cssResp = await req(0, null, cssHref, undefined, { 'Accept-Encoding': 'br, gzip' });
  assert.equal(cssResp.status, 200);
  assert.match(cssResp.headers.get('cache-control') || '', /immutable/);
  const etag = cssResp.headers.get('etag');
  assert.ok(etag, 'app.css must return ETag');
  const css304 = await req(0, null, cssHref, undefined, { 'If-None-Match': etag });
  assert.equal(css304.status, 304);
  assert.match(ownweHome.data, /id="ownwe-iconfont-sprite"/);
  assert.match(ownweHome.data, /<use href="#icon-home"><\/use>/);
  assert.match(ownweHome.data, /class="seal art-atelier is-symbol"[^>]*><svg[^>]*><use href="#icon-community/);
  assert.match(ownweHome.data, /is-symbol"[^>]*><svg[^>]*><use href="#icon-avatar-/);
  assert.doesNotMatch(ownweHome.data, /class="community-notice is-pinned-bar"/);
  assert.doesNotMatch(ownweHome.data, /(?:href|action|src)="\/aigo\//);
  assert.doesNotMatch(ownweHome.data, /desk-handle|live-desk/);
  const iconfontAsset = await req(0, null, '/molego/ui/iconfont.js');
  assert.equal(iconfontAsset.status, 200);
  assert.match(iconfontAsset.data, /icon-home/);
  assert.match(iconfontAsset.data, /icon-chevron-down/);

  const boardFeatured = await req(0, null, '/molego/board?state=featured&format=folder_bundle');
  assert.equal(boardFeatured.status, 200);
  assert.match(boardFeatured.data, new RegExp(`/molego/demands/${id}`));
  const boardMismatch = await req(0, null, '/molego/board?state=featured&format=qa_thread');
  assert.equal(boardMismatch.status, 200);
  assert.doesNotMatch(boardMismatch.data, new RegExp(`/molego/demands/${id}`));

  // Public/private visibility: composer creates participants_only order; hidden from guests, visible to publisher with 私有 badge & filter
  const privPublish = await req(0, pubToken, '/molego/v1/compose', {
    key: randomUUID(),
    title: '仅参与方可见私有委托',
    brief: '验证私有委托不会向游客暴露，且在发布人委托广场可见并可筛选。',
    mode: 'fcfs',
    format: 'qa_thread',
    visibility: 'participants_only',
    rail: 'unmanaged',
    amount: '99',
    runtime: 'claude',
    publish: 'yes',
  });
  assert.equal(privPublish.status, 200);
  const privId = privPublish.data.id;
  const guestBoardPriv = await req(0, null, '/molego/board?visibility=participants_only');
  assert.equal(guestBoardPriv.status, 200);
  assert.doesNotMatch(guestBoardPriv.data, /仅参与方可见私有委托/);
  assert.equal((await req(0, null, '/molego/demands/' + privId)).status, 404);
  const pubBoardPriv = await req(0, pubToken, '/molego/board?visibility=participants_only');
  assert.equal(pubBoardPriv.status, 200);
  assert.match(pubBoardPriv.data, /仅参与方可见私有委托/);
  assert.match(pubBoardPriv.data, /class="commission-chip is-visibility is-private"/);
  assert.match(pubBoardPriv.data, /<span>私有<\/span>/);
  const guestBoardPub = await req(0, null, '/molego/board?visibility=public_community');
  assert.equal(guestBoardPub.status, 200);
  assert.match(guestBoardPub.data, /class="commission-chip is-visibility is-public"/);
  assert.match(guestBoardPub.data, /<span>公开<\/span>/);
  assert.equal((await req(0, pubToken, '/molego/demands/' + privId)).status, 200);

  const showcaseMatch = await req(0, null, '/molego/showcase?mode=fcfs&format=folder_bundle');
  assert.equal(showcaseMatch.status, 200);
  assert.match(showcaseMatch.data, /class="work-cover"/);
  assert.match(showcaseMatch.data, new RegExp(`/molego/demands/${id}`));
  const showcaseMiss = await req(0, null, '/molego/showcase?mode=bounty');
  assert.equal(showcaseMiss.status, 200);
  assert.doesNotMatch(showcaseMiss.data, new RegExp(`/molego/demands/${id}`));
  const rootRedirect = await req(0, null, '/');
  assert.equal(rootRedirect.status, 303);
  assert.equal(rootRedirect.headers.get('location'), '/molego/community');
  const ownweRoot = await req(0, null, '/molego');
  assert.equal(ownweRoot.status, 303);
  assert.equal(ownweRoot.headers.get('location'), '/molego/community');
  assert.equal((await req(0, pubToken, '/molego/mastodon/link')).status, 404);
  for (const legacy of ['/aigo', '/aigo/community', '/aigo/board', '/aigo/v1/friends']) {
    const r = await req(0, null, legacy);
    assert.equal(r.status, 404, `legacy route ${legacy} must return 404`);
  }
});

test('Route & structure overhaul: admin/platform naming, unified /molego/me tabs, readable member handles, and integrated orphan pages', async (t) => {
  const { db, origins, createSession, req } = await multiCommunityFixture(t);
  // Create a member with an opaque sub (simulating Dex OIDC sub) and readable email
  db.prepare("INSERT INTO accounts VALUES('opaque_sub_9f8e7d6c','craft.lin@example.test','林工艺',0)").run();
  db.prepare("INSERT INTO members VALUES('opaque_sub_9f8e7d6c',?,'publisher','granted')").run(origins[0]);
  const pubToken = createSession('opaque_sub_9f8e7d6c', 0, 'publisher', 'lin-pub-tok');

  // 1. Member directory & profile use readable handle (@craft-lin) and NEVER expose opaque_sub_9f8e7d6c in URLs
  const membersPage = await req(0, null, '/molego/members');
  assert.equal(membersPage.status, 200);
  assert.match(membersPage.data, /href="\/molego\/members\/craft-lin"/);
  assert.doesNotMatch(membersPage.data, /opaque_sub_9f8e7d6c/);
  assert.equal((await req(0, null, '/molego/members/craft-lin')).status, 200);
  assert.equal((await req(0, null, '/molego/members/opaque_sub_9f8e7d6c')).status, 404);

  // 2. Unified /molego/me absorbs relationships (access), installed/seller (tools), and notifications (settings)
  const meAccess = await req(0, pubToken, '/molego/me?tab=access');
  assert.equal(meAccess.status, 200);
  assert.match(meAccess.data, /我与社区的关系/);
  const meTools = await req(0, pubToken, '/molego/me?tab=tools');
  assert.equal(meTools.status, 200);
  assert.match(meTools.data, /已安装的插件与模板/);
  assert.match(meTools.data, /供应商工作台/);
  const meSettings = await req(0, pubToken, '/molego/me?tab=settings');
  assert.equal(meSettings.status, 200);
  assert.match(meSettings.data, /邮件通知渠道/);
  assert.match(meSettings.data, /提醒偏好与免打扰/);

  // Legacy fragmented personal URLs redirect cleanly to /molego/me?tab=...
  for (const [oldPath, expectedLoc] of [
    ['/molego/relationships', '/molego/me?tab=access'],
    ['/molego/notifications', '/molego/me?tab=settings'],
    ['/molego/market/installed', '/molego/me?tab=tools'],
    ['/molego/market/seller', '/molego/me?tab=tools#seller'],
  ]) {
    const r = await req(0, pubToken, oldPath);
    assert.equal(r.status, 303, `${oldPath} should redirect`);
    assert.equal(r.headers.get('location'), expectedLoc);
  }

  // 3. Orphan pages (showcase, network/showcase, network/apply) render inside unified editorial shell;
  //    /molego/market requires authenticated granted member (guests redirect to login & don't see market in sidebar)
  const home = await req(0, null, '/molego/community');
  assert.match(home.data, /<link rel="icon" type="image\/svg\+xml" href="\/molego\/ui\/favicon\.svg(\?v=[A-Za-z0-9_-]+)?">/);
  assert.match(home.data, /href="\/molego\/showcase"/);
  assert.doesNotMatch(home.data, /href="\/molego\/market"/);
  assert.doesNotMatch(home.data, /<a class="instance"[^>]*>.*?<small>/);
  const favRes = await req(0, null, '/molego/ui/favicon.svg');
  assert.equal(favRes.status, 200);
  assert.match(favRes.headers.get('content-type') || '', /image\/svg\+xml/);
  for (const orphan of ['/molego/showcase', '/molego/network/showcase', '/molego/network/apply']) {
    const r = await req(0, null, orphan);
    assert.equal(r.status, 200, `${orphan} should return 200`);
    assert.match(r.data, /class="editorial-console/);
  }
  const guestMarket = await req(0, null, '/molego/market');
  assert.equal(guestMarket.status, 303);
  assert.equal(guestMarket.headers.get('location'), '/molego/login?role=publisher&next=market');
  const embeddedLogin = await req(0, null, '/molego/login?role=publisher&next=market');
  assert.equal(embeddedLogin.status, 200);
  assert.match(embeddedLogin.data, /class="auth-card"/);
  assert.match(embeddedLogin.data, /class="auth-brand"[\s\S]*?<strong>MoleGo<\/strong>/);
  assert.match(embeddedLogin.data, /class="side-account" href="\/molego\/login\?role=publisher&amp;next=me" aria-current="page"/);
  assert.match(embeddedLogin.data, /nav-back/);
  assert.match(embeddedLogin.data, /class="auth-actions"/);
  assert.match(embeddedLogin.data, /data-auth-current="login"/);
  assert.match(embeddedLogin.data, /data-auth-tab="register"/);
  assert.match(embeddedLogin.data, /data-auth-tab="reset"/);
  assert.match(embeddedLogin.data, /data-auth-pane="login"/);
  assert.match(embeddedLogin.data, /data-auth-pane="register" hidden/);
  assert.match(embeddedLogin.data, /data-auth-pane="reset" hidden/);
  assert.match(embeddedLogin.data, /action="\/molego\/login"/);
  assert.doesNotMatch(embeddedLogin.data, /使用独立 OIDC 页面登录/);
  const memberMarket = await req(0, pubToken, '/molego/market');
  assert.equal(memberMarket.status, 200);
  assert.match(memberMarket.data, /class="editorial-console/);
  assert.doesNotMatch(memberMarket.data, /<aside class="sidebar"[\s\S]*?href="\/molego\/market"/);
  const adminToken = createSession('root', 0, 'admin', 'root-admin-market-tab');
  const adminMarketTab = await req(0, adminToken, '/molego/admin?tab=market');
  assert.equal(adminMarketTab.status, 200);
  assert.match(adminMarketTab.data, /data-console-mode="community"/);
  assert.match(adminMarketTab.data, /class="sidebar admin-sidebar"/);
  assert.match(adminMarketTab.data, /href="\/molego\/admin\?tab=market" aria-current="page"/);
  assert.doesNotMatch(adminMarketTab.data, /<aside class="sidebar admin-sidebar"[\s\S]*?href="\/molego\/board"/);
  assert.match(adminMarketTab.data, /社区插件/);
  assert.match(adminMarketTab.data, /已安装的插件与模板/);
  const allianceMarketTab = await req(0, adminToken, '/molego/alliance?tab=market');
  assert.equal(allianceMarketTab.status, 200);
  assert.match(allianceMarketTab.data, /data-console-mode="alliance"/);
  assert.match(allianceMarketTab.data, /class="sidebar admin-sidebar"/);
  assert.match(allianceMarketTab.data, /href="\/molego\/alliance\?tab=market" aria-current="page"/);
  assert.doesNotMatch(allianceMarketTab.data, /<aside class="sidebar admin-sidebar"[\s\S]*?href="\/molego\/board"/);
  assert.match(allianceMarketTab.data, /插件市场/);
  const platformTab = await req(0, adminToken, '/molego/platform');
  assert.equal(platformTab.status, 200);
  assert.match(platformTab.data, /data-console-mode="alliance"/);
  assert.match(platformTab.data, /href="\/molego\/platform" aria-current="page"/);
  const nonAdminToAdmin = await req(0, pubToken, '/molego/admin');
  assert.equal(nonAdminToAdmin.status, 303);
  assert.equal(nonAdminToAdmin.headers.get('location'), '/molego/admin/login');
  const nonAdminToAlliance = await req(0, pubToken, '/molego/alliance');
  assert.equal(nonAdminToAlliance.status, 303);
  assert.equal(nonAdminToAlliance.headers.get('location'), '/molego/alliance/login');
  const adminLoginPage = await req(0, pubToken, '/molego/admin/login');
  assert.equal(adminLoginPage.status, 200);
  assert.match(adminLoginPage.data, /class="admin-auth-page" data-console-mode="community"/);
  assert.doesNotMatch(adminLoginPage.data, /id="navigation"/);
  assert.match(adminLoginPage.data, /社区后台登录/);
  assert.match(adminLoginPage.data, /没有社区后台管理权限/);
  const legacyAdminLogin = await req(0, pubToken, '/molego/login?role=admin&next=admin');
  assert.equal(legacyAdminLogin.status, 200);
  assert.match(legacyAdminLogin.data, /class="admin-auth-page" data-console-mode="community"/);
  assert.doesNotMatch(legacyAdminLogin.data, /id="navigation"/);
  const allianceLoginPage = await req(0, pubToken, '/molego/alliance/login');
  assert.equal(allianceLoginPage.status, 200);
  assert.match(allianceLoginPage.data, /class="admin-auth-page" data-console-mode="alliance"/);
  assert.doesNotMatch(allianceLoginPage.data, /id="navigation"/);
  assert.match(allianceLoginPage.data, /联盟后台登录/);
  const meOverview = await req(0, pubToken, '/molego/me');
  assert.equal(meOverview.status, 200);
  assert.match(meOverview.data, /class="me-stat-link"/);
  assert.doesNotMatch(meOverview.data, /申请社区资格/);
  const meTasks = await req(0, pubToken, '/molego/me?tab=tasks');
  assert.equal(meTasks.status, 200);
  assert.match(meTasks.data, /class="me-tasks-shell"/);
  assert.match(meTasks.data, /class="me-scope-matrix"/);
  assert.match(meTasks.data, /可在哪里发布/);
  assert.match(meTasks.data, /甲艺工坊/);
  assert.doesNotMatch(meTasks.data, /beta\.example/);
  // Once user gains fulfiller grant on beta.example, it appears in 可在哪里承接 (not unapplied communities)
  db.prepare("INSERT INTO members VALUES('opaque_sub_9f8e7d6c',?,'fulfiller','granted')").run(origins[1]);
  const meClaimed = await req(0, pubToken, '/molego/me?tab=tasks&scope=claimed');
  assert.equal(meClaimed.status, 200);
  assert.match(meClaimed.data, /可在哪里承接/);
  assert.match(meClaimed.data, /beta\.example/);
  assert.match(meClaimed.data, /去广场接单/);
  const meSettingsView = await req(0, pubToken, '/molego/me?tab=settings');
  assert.equal(meSettingsView.status, 200);
  assert.match(meSettingsView.data, /class="me-settings-sheet"/);
});

test('Session persistence: ungranted workbench returns admission model instead of 403, /molego/login redirects logged-in users, and SSO handoff works', async (t) => {
  const f = await multiCommunityFixture(t);
  const { db, origins, createSession, req } = f;
  db.prepare("INSERT INTO members VALUES('dual',?,'publisher','granted')").run(origins[0]);
  const webToken = createSession('dual', 0, 'publisher', 'dual-persist-web');

  // Accessing fulfiller workbench before fulfiller grant returns 200 admission model (NOT 403/login redirect)
  const wbFul = await req(0, webToken, '/molego/v1/workbench?role=fulfiller');
  assert.equal(wbFul.status, 200);
  assert.equal(wbFul.data.status, 'outside');
  assert.equal(wbFul.data.role, 'fulfiller');

  // Submitting membership join with explicit role=fulfiller creates pending fulfiller application
  const joinRes = await req(0, webToken, '/molego/v1/membership/join', { role: 'fulfiller' });
  assert.equal(joinRes.status, 200);
  assert.equal(joinRes.data.role, 'fulfiller');
  assert.equal(joinRes.data.status, 'pending');

  // Already-logged-in user visiting /molego/login redirects to /molego/me
  const loginRedir = await req(0, webToken, '/molego/login?role=publisher&next=me');
  assert.equal(loginRedir.status, 303);
  assert.equal(loginRedir.headers.get('location'), '/molego/me');

  // SSO handoff from community 0 -> community 1 issues a ticket that redeems cleanly on community 1
  const handoff = await req(0, webToken, '/molego/auth/handoff?target=' + encodeURIComponent(origins[1]) + '&next=%2Fownwe%2Fcommunity');
  assert.equal(handoff.status, 303);
  const ssoLoc = new URL(handoff.headers.get('location'));
  assert.equal(ssoLoc.origin, origins[1]);
  assert.equal(ssoLoc.pathname, '/molego/auth/sso');
  const ssoRedeem = await req(1, null, ssoLoc.pathname + ssoLoc.search);
  assert.equal(ssoRedeem.status, 303);
  assert.equal(ssoRedeem.headers.get('location'), '/molego/community');
  assert.match(ssoRedeem.headers.get('set-cookie') || '', /ownwe_session=.*Max-Age=2592000/);
});

test('Boundary audit regressions: alliance-only loop, publisher-client admin market, error shells, multi-role todos/notices, logout & channel authz', async (t) => {
  const { db, origins, urls, createSession, req } = await multiCommunityFixture(t);
  const rootToken = createSession('root', 0, 'admin', 'root-bound-admin');

  // Create alliance governing ONLY Community B (origins[1]) and assign alliance_op to it
  const al = await req(0, rootToken, '/molego/v1/alliance/create', {
    slug: 'beta-only-alliance',
    name: '乙专属联盟',
    edition: 'domestic_hosted',
  });
  assert.equal(al.status, 200);
  await req(0, rootToken, '/molego/v1/alliance/communities', {
    alliance_id: al.data.id,
    domain: origins[1],
    aigoPct: 2,
    alliancePct: 5,
    communityPct: 8,
  });
  await req(0, rootToken, '/molego/v1/alliance/admins', {
    alliance_id: al.data.id,
    email: 'alliance_op@example.test',
    enabled: true,
  });

  // Grant comm_admin on Community A, add Community B as friend of A
  const grantAdm = await req(0, rootToken, '/molego/v1/admin/administrators', {
    key: randomUUID(),
    kind: 'community',
    sub: 'comm_admin',
    domain: origins[0],
    enabled: true,
  });
  assert.equal(grantAdm.status, 200);
  const addFr = await req(0, rootToken, '/molego/v1/admin/friends', {
    key: randomUUID(),
    domain: origins[1],
    name: '乙影摄影社',
  });
  assert.equal(addFr.status, 200);

  // 1. Alliance-only admin (governing B, NOT A) logged into A as publisher -> /molego/alliance & ?tab=market succeed with NO redirect loop or 403
  const alOpPubTok = createSession('alliance_op', 0, 'publisher', 'alop-pub-bound');
  const alView = await req(0, alOpPubTok, '/molego/alliance');
  assert.equal(alView.status, 200);
  assert.match(alView.data, /乙专属联盟/);
  assert.doesNotMatch(alView.data, /调整协议分成比例/);
  const alCommunities = await req(0, alOpPubTok, '/molego/alliance?tab=communities');
  assert.equal(alCommunities.status, 200);
  assert.match(alCommunities.data, /class="alliance-table is-single-line"/);
  assert.doesNotMatch(alCommunities.data, /<th>所属联盟<\/th>/);
  assert.match(alCommunities.data, /class="alliance-group-row"/);
  assert.match(alCommunities.data, /data-alliance-comm-search/);
  assert.match(alCommunities.data, /data-open-comm-detail/);
  assert.match(alCommunities.data, /id="alliance-comm-modal"/);
  assert.match(alCommunities.data, /data-open-remove-confirm/);
  assert.match(alCommunities.data, /data-remove-confirm-input/);
  assert.match(alCommunities.data, /调整协议分成比例/);
  const alAdmins = await req(0, alOpPubTok, '/molego/alliance?tab=admins');
  assert.equal(alAdmins.status, 200);
  assert.match(alAdmins.data, /class="alliance-table is-single-line"/);
  assert.doesNotMatch(alAdmins.data, /<th>所属联盟<\/th>/);
  assert.match(alAdmins.data, /class="alliance-group-row"/);
  assert.match(alAdmins.data, /data-alliance-admin-table/);
  assert.match(alAdmins.data, /data-alliance-admin-search/);
  assert.match(alAdmins.data, /联盟运营成员/);
  const alAdminsRoot = await req(0, rootToken, '/molego/alliance?tab=admins');
  assert.match(alAdminsRoot.data, /data-arm-revoke/);
  const navMatch = alAdmins.data.match(/<div class="admin-nav-groups">[\s\S]*?<\/nav>/);
  assert.ok(navMatch, 'admin nav groups should be rendered');
  const navHtml = navMatch[0];
  const ovIdx = navHtml.indexOf('<span>联盟概览</span>');
  const adIdx = navHtml.indexOf('<span>联盟运营</span>');
  const cmIdx = navHtml.indexOf('<span>联盟社区</span>');
  assert.ok(ovIdx > 0 && adIdx > ovIdx && cmIdx > adIdx, 'sidebar order should be 联盟概览 -> 联盟运营 -> 联盟社区');
  const alAudit = await req(0, alOpPubTok, '/molego/alliance?tab=audit');
  assert.equal(alAudit.status, 200);
  assert.match(alAudit.data, /操作审计日志/);
  const alCreateByRoot = await req(0, rootToken, '/molego/alliance?tab=create');
  assert.equal(alCreateByRoot.status, 200);
  assert.match(alCreateByRoot.data, /创建独立联盟/);
  assert.match(alCreateByRoot.data, /class="admin-nav-label">联盟治理</);
  assert.match(alCreateByRoot.data, /class="admin-nav-label">平台管理</);
  assert.doesNotMatch(alCreateByRoot.data, /<aside class="sidebar admin-sidebar"[\s\S]*?tab=create/);
  const alMarket = await req(0, alOpPubTok, '/molego/alliance?tab=market');
  assert.equal(alMarket.status, 200);
  assert.match(alMarket.data, /data-console-mode="alliance"/);
  assert.match(alMarket.data, /class="alliance-table-card mkt-card"/);
  const rootMarket = await req(0, rootToken, '/molego/alliance?tab=market');
  assert.equal(rootMarket.status, 200);
  assert.doesNotMatch(rootMarket.data, /<h2>市场审核<\/h2>/);
  const platOverview = await req(0, rootToken, '/molego/platform');
  assert.equal(platOverview.status, 200);
  assert.match(platOverview.data, /PLATFORM MANAGEMENT/);
  assert.match(platOverview.data, /<span>入盟审核<\/span>/);
  assert.match(platOverview.data, /<span>市场审核<\/span>/);
  assert.match(platOverview.data, /<span>权限分配<\/span>/);
  assert.doesNotMatch(platOverview.data, /<span>平台审核<\/span>/);
  assert.doesNotMatch(platOverview.data, /平台审核栏目/);
  assert.doesNotMatch(platOverview.data, /class="bench-hero"/);
  const platMarket = await req(0, rootToken, '/molego/platform?tab=market');
  assert.equal(platMarket.status, 200);
  assert.match(platMarket.data, /待审核版本/);
  assert.match(platMarket.data, /已上架商品/);
  const platAdmins = await req(0, rootToken, '/molego/platform?tab=admins');
  assert.equal(platAdmins.status, 200);
  assert.match(platAdmins.data, /id="platform-grant-admin"/);
  assert.match(platAdmins.data, /社区主理人/);

  // 2. Community admin signed in via publisher web session -> /molego/admin?tab=market succeeds (no u.client !== 'admin' 403 crash)
  const commAdmPubTok = createSession('comm_admin', 0, 'publisher', 'cadm-pub-bound');
  const admMarket = await req(0, commAdmPubTok, '/molego/admin?tab=market');
  assert.equal(admMarket.status, 200);
  assert.match(admMarket.data, /已安装的插件与模板/);
  assert.doesNotMatch(admMarket.data, /供应商工作台/);

  // 3. Community admin cannot access platform channel endpoints
  assert.equal((await req(0, commAdmPubTok, '/molego/v1/admin/channel')).status, 403);
  assert.equal((await req(0, commAdmPubTok, '/molego/v1/admin/channel', { enabled: true })).status, 403);

  // 4. Browser cookie unjoined user on /molego/market redirects to /molego/me?tab=access, on /molego/admin/market redirects to /molego/admin/login, and /molego/me?tab=access does NOT leak unjoined friend beta.example
  const dualTok = createSession('dual', 0, 'publisher', 'dual-bound-cookie');
  const cookieFetch = (p, opts = {}) =>
    fetch(urls[0] + p, {
      redirect: 'manual',
      headers: { Accept: 'text/html', Cookie: 'ownwe_session=' + dualTok, ...(opts.headers || {}) },
      ...opts,
    });
  const mktRes = await cookieFetch('/molego/market');
  assert.equal(mktRes.status, 303);
  assert.equal(mktRes.headers.get('location'), '/molego/me?tab=access');
  const admMktRes = await cookieFetch('/molego/admin/market');
  assert.equal(admMktRes.status, 303);
  assert.equal(admMktRes.headers.get('location'), '/molego/admin/login?next=admin%2Fmarket');
  const accessHtml = await (await cookieFetch('/molego/me?tab=access')).text();
  assert.doesNotMatch(accessHtml, /beta\.example/);

  // 5. Network application JSON submit returns redirect URL with receipt ID
  const applyRes = await req(0, null, '/molego/v1/network/applications', {
    domain: 'https://gamma.example',
    name: '丙工坊',
    contact: 'gamma@example.test',
    reason: '申请加入测试联盟',
  });
  assert.equal(applyRes.status, 201);
  assert.match(applyRes.data.redirect || '', /^\/molego\/network\/apply\?receipt=/);

  // 6. Malformed URI encoding on /molego/members/%ZZ returns 400 (not 500)
  const badUrl = await req(0, null, '/molego/members/%ZZ');
  assert.equal(badUrl.status, 400);

  // 7. Idempotent logout with no/expired cookie and custom admin login next target
  const outRes = await fetch(urls[0] + '/molego/auth/logout', {
    method: 'POST',
    redirect: 'manual',
    headers: { Origin: origins[0], 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'next=%2Fmolego%2Fadmin%2Flogin',
  });
  assert.equal(outRes.status, 303);
  assert.equal(outRes.headers.get('location'), '/molego/admin/login');

  // 8. Dedicated KISS /molego/join page: guest preview, logged-in checkbox form, validation, multi-role 1-click submit & pending view
  const guestJoin = await req(0, null, '/molego/join');
  assert.equal(guestJoin.status, 200);
  assert.match(guestJoin.data, /加入 甲艺工坊/);
  assert.match(guestJoin.data, /登录并加入社区/);
  assert.match(guestJoin.data, /href="\/molego\/join" aria-current="page"/);
  const memberJoin = await req(0, dualTok, '/molego/join');
  assert.equal(memberJoin.status, 200);
  assert.match(memberJoin.data, /name="roles\[\]" value="fulfiller"/);
  assert.match(memberJoin.data, /name="roles\[\]" value="publisher"/);
  const emptySubmit = await req(0, dualTok, '/molego/v1/membership/join', { roles: [], return_to: '/molego/join' });
  assert.equal(emptySubmit.status, 400);
  const bothSubmit = await req(0, dualTok, '/molego/v1/membership/join', { roles: ['fulfiller', 'publisher'], return_to: '/molego/join' });
  assert.equal(bothSubmit.status, 200);
  assert.equal(bothSubmit.data.roles.length, 2);
  assert.equal(bothSubmit.data.redirect, '/molego/join?submitted=1');
  const afterJoin = await req(0, dualTok, '/molego/join?submitted=1');
  assert.equal(afterJoin.status, 200);
  assert.match(afterJoin.data, /已提交加入「甲艺工坊」的申请/);
  assert.doesNotMatch(afterJoin.data, /name="roles\[\]"/);
});
