import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { liveServer } from '../services/core/server.mjs';
import { draft, perform } from '../packages/sdk/lifecycle.mjs';
import { templates } from '../packages/sdk/templates.mjs';
import { digest } from '../services/identity/authority.mjs';
import { allianceSummary } from '../services/core/network-feed.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

async function fixture(t) {
  const filename = 'file:' + randomUUID() + '?mode=memory&cache=shared',
    db = new DatabaseSync(filename),
    origin = 'https://studio.example';
  const server = liveServer({
    origin,
    path: filename,
    allianceName: '创作联盟',
    readPublicFeed: async () => {
      throw Error('offline');
    },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((r) => server.close(r));
    db.close();
  });
  const address = 'http://127.0.0.1:' + server.address().port;
  for (const [sub, role] of [
    ['admin', 'admin'],
    ['editor', 'publisher'],
    ['maker', 'fulfiller'],
    ['peer', 'fulfiller'],
    ['cli', 'cli'],
  ]) {
    db.prepare('INSERT INTO accounts VALUES(?,?,?,?)').run(
      sub,
      sub + '@test.example',
      sub,
      Number(role === 'admin'),
    );
    db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(
      digest(sub),
      sub,
      origin,
      role,
      Date.now() + 60000,
    );
    if (role !== 'admin')
      db.prepare('INSERT INTO members VALUES(?,?,?,?)').run(
        sub,
        origin,
        role === 'cli' ? 'fulfiller' : role,
        'granted',
      );
  }
  db.prepare('INSERT INTO alliance VALUES(?)').run(origin);
  async function api(sub, route, body, status = 200) {
    const res = await fetch(address + '/molego/v1' + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(sub ? { Authorization: 'Bearer ' + sub } : {}),
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json();
    assert.equal(res.status, status, route + ' ' + JSON.stringify(json));
    return json;
  }
  return { db, origin, api, address };
}
const fields = {
  title: '测试交接',
  brief: '交付文件夹',
  mode: 'fcfs',
  rail: 'unmanaged',
  format: 'folder_bundle',
  key: 'draft',
};
test('community applications have private receipts, conditional decisions and current C2 labels', async (t) => {
  const { api, db } = await fixture(t);
  const body = {
    domain: 'https://other.example',
    name: '其他社区',
    contact: 'person@other.example',
    reason: '申请合作',
  };
  const { id } = await api(null, '/network/applications', body, 201);
  await api(null, '/network/applications', body, 409);
  assert.deepEqual(await api(null, '/network/application?receipt=' + id), {
    name: '其他社区',
    domain: body.domain,
    status: 'pending',
  });
  await api('editor', '/admin/applications', { id, decision: 'approve' }, 403);
  await api('admin', '/admin/applications', { id, decision: 'approve' });
  await api('admin', '/admin/friends', {
    domain: body.domain,
    name: body.name,
  });
  assert.equal(
    (await api(null, '/friends')).items[0].alliance_name,
    '创作联盟',
  );
  const overview = await api('admin', '/admin/metrics');
  assert.equal(overview.approvedCommunities, 2);
  assert.equal(overview.unavailable, 1);
  await api('admin', '/admin/applications', { id, decision: 'revoke' });
  assert.equal((await api(null, '/friends')).items[0].alliance_name, null);
  const again = await api(null, '/network/applications', body, 201);
  await api('admin', '/admin/applications', {
    id: again.id,
    decision: 'decline',
  });
  assert.equal(
    (await api(null, '/network/application?receipt=' + again.id)).status,
    'declined',
  );
  db.prepare("UPDATE members SET status='pending' WHERE sub='maker'").run();
  assert.deepEqual(
    (await api('maker', '/relationships')).items.map((r) => r.status).sort(),
    ['browsing', 'pending'],
  );
});
test('template consent, folder privacy, showcase consent, referral and withdrawal', async (t) => {
  const { api, db, origin, address } = await fixture(t);
  const args = { ...fields, template: templates[1].slug };
  await api('editor', '/demands', args, 422);
  const { id } = await api('editor', '/demands', {
    ...args,
    templateConfirmed: true,
  });
  const o = JSON.parse(
    db.prepare('SELECT body FROM orders WHERE id=?').get(id).body,
  );
  assert.equal(
    o.sidecar.template.confirmedBy,
    origin + '/molego/accounts/editor',
  );
  assert.deepEqual(o.sidecar.core.deliveryFormats, ['folder_bundle']);
  perform(o, 'editor', 'publish');
  o.post = {
    url: origin + '/@editor/42',
    uri: origin + '/users/editor/statuses/42',
  };
  db.prepare('UPDATE orders SET body=? WHERE id=?').run(JSON.stringify(o), id);
  const p = '/demands/' + id;
  await api('maker', p + '/responses', { key: 'respond', text: '我接单' });
  await api(
    'maker',
    p + '/deliveries',
    { key: 'unsafe', text: '交付', folder: 'file:///draft' },
    422,
  );
  await api('maker', p + '/deliveries', {
    key: 'deliver',
    text: '受限说明',
    folder: 'https://files.example/private/team-folder',
  });
  await api('editor', p + '/acceptance', {
    key: 'approve',
    decision: 'approve',
  });
  await api('editor', p + '/consent', { enabled: 'yes' });
  await api('peer', p + '/consent', { enabled: 'yes' }, 403);
  await api('admin', '/admin/curate', { id, enabled: 'yes' }, 409);
  await api('maker', p + '/consent', { enabled: 'yes' });
  await api('admin', '/admin/curate', { id, enabled: 'yes' });
  assert.equal((await api(null, '/network/showcase')).items.length, 1);
  assert.doesNotMatch(
    JSON.stringify(await api(null, '/network/showcase')),
    /team-folder|受限说明|editor\/accounts/,
  );
  assert.doesNotMatch(
    JSON.stringify(await api('peer', p)),
    /team-folder|受限说明/,
  );
  assert.match(JSON.stringify(await api('editor', p)), /team-folder/);
  await api('admin', '/admin/policy', { min: 3, max: 12, referral: 'yes' });
  assert.equal((await api(null, '/public-summary')).items[0].referral, null);
  await api('editor', p + '/settle', { key: 'settle' });
  const canonical = async () =>
    (await (await fetch(address + '/molego/demands/' + id)).json()).extensions;
  assert.deepEqual(await canonical(), {
    'x-referral.aigo.example': { community: origin + '/molego/community' },
  });
  assert.equal((await api('maker', '/reputation/self')).score, 1);
  await api('maker', p + '/consent', { enabled: 'no' });
  assert.equal((await api(null, '/showcase')).items.length, 0);
  assert.ok((await canonical())['x-referral.aigo.example']);
  await api('admin', '/admin/policy', { min: 3, max: 12, referral: false });
  assert.deepEqual(await canonical(), {});
  const metrics = await api('admin', '/admin/metrics');
  assert.equal(metrics.monthlyPublishingCommunities, 1);
  assert.equal(metrics.monthlyRespondingCommunities, 1);
});
test('reviewed plugin versions, scoped installations, licenses, and confirmed installed templates', async (t) => {
  const { api } = await fixture(t);
  const manifest = {
    slug: 'case-studies',
    version: '1.0.0',
    name: '案例',
    description: '案例模板',
    kind: 'template',
    price: 'once',
    priceNote: '按社区许可',
    title: '案例标题',
    brief: '提交文件夹',
    mode: 'proposal_bid',
    format: 'folder_bundle',
  };
  await api('editor', '/market/submit', manifest);
  await api(null, '/market/case-studies', undefined, 404);
  await api('maker', '/market/submit', { ...manifest, version: '2.0.0' }, 403);
  await api('admin', '/admin/releases', {
    slug: manifest.slug,
    version: manifest.version,
    decision: 'approve',
  });
  const install = {
    slug: manifest.slug,
    version: manifest.version,
    scope: 'client',
    confirm: true,
  };
  await api('editor', '/market/install', { ...install, confirm: false }, 422);
  await api('editor', '/market/install', install, 403);
  await api('editor', '/market/license', {
    slug: manifest.slug,
    owner: 'editor',
  });
  await api('editor', '/market/install', install);
  await api(
    'editor',
    '/market/install',
    { ...install, scope: 'community' },
    403,
  );
  const slug = manifest.slug + '@1.0.0';
  assert.ok(
    (await api('editor', '/workbench?role=publisher')).templates.some(
      (t) => t.slug === slug,
    ),
  );
  await api('editor', '/demands', { ...fields, template: slug }, 422);
  await api('editor', '/demands', {
    ...fields,
    template: slug,
    templateConfirmed: 'yes',
  });
  await api('editor', '/market/submit', {
    ...manifest,
    version: '1.1.0',
    kind: 'agent',
    url: 'https://agent.example',
    price: 'free',
  });
  await api('admin', '/admin/releases', {
    slug: manifest.slug,
    version: '1.1.0',
    decision: 'decline',
    note: '请补齐说明',
  });
  assert.equal((await api(null, '/market/case-studies')).version, '1.0.0');
  await api('peer', '/admin/delist', { slug: manifest.slug }, 403);
  await api('admin', '/admin/delist', { slug: manifest.slug });
  await api(null, '/market/case-studies', undefined, 404);
  assert.equal(
    (await api('editor', '/market/installed')).items[0].version,
    '1.0.0',
  );
  await api('editor', '/market/uninstall', install);
  assert.equal((await api('editor', '/market/installed')).items.length, 0);
});
test('quota and score are community-local, bounded by the configured tier', async (t) => {
  const { api, db, origin } = await fixture(t);
  await api('editor', '/admin/policy', { min: 1, max: 2 }, 403);
  await api('admin', '/admin/policy', { min: 6, max: 1 }, 422);
  await api('admin', '/admin/policy', { min: 1, max: 3 });
  await api('maker', '/preferences', { limit: 2 }, 422);
  await api('maker', '/demands/search');
  await api('maker', '/demands/search', undefined, 429);
  await api('maker', '/demands/search', undefined, 403);
  await api('peer', '/demands/search');
  db.prepare(
    'UPDATE reputation SET completed=10,cooldown=0,hits=0 WHERE sub=? AND domain=?',
  ).run('maker', origin);
  assert.equal((await api('maker', '/preferences', { limit: 2 })).limit, 2);
  assert.equal((await api('maker', '/reputation/self')).tier, '资深');
  assert.equal((await api('peer', '/reputation/self')).tier, '起步');
});
test('two approved community feeds aggregate counts and public summaries independently', async () => {
  const local = 'https://one.example',
    remote = 'https://two.example',
    month = new Date().toISOString().slice(0, 7);
  const feed = (domain) => ({
    domain,
    month,
    published: 1,
    responded: domain === local ? 1 : 0,
    items: [
      {
        id: 'same',
        domain,
        title: '精选',
        mode: 'fcfs',
        state: 'accepted',
        featured: new Date().toISOString(),
        url: domain + '/@editor/1',
        private: 'discard',
      },
    ],
  });
  const result = await allianceSummary(
    [{ domain: local }, { domain: remote }],
    local,
    () => feed(local),
    async (domain) => feed(domain),
  );
  assert.equal(result.items.length, 2);
  assert.equal(result.monthlyPublishingCommunities, 2);
  assert.equal(result.monthlyRespondingCommunities, 1);
  assert.doesNotMatch(JSON.stringify(result), /discard/);
  const invalid = await allianceSummary(
    [{ domain: remote }],
    local,
    () => feed(local),
    async () => feed(local),
  );
  assert.equal(invalid.items.length, 0);
  assert.equal(invalid.unavailable, 1);
});
test('MCP stdio negotiates tools and respects a declined human confirmation', async (t) => {
  const { address } = await fixture(t),
    dir = await mkdtemp(path.join(os.tmpdir(), 'aigo-mcp-')),
    file = path.join(dir, 'session.json');
  await writeFile(
    file,
    JSON.stringify({ origins: { [address]: { token: 'cli' } } }),
  );
  const client = new Client(
    { name: 'aigo-acceptance', version: '1' },
    { capabilities: { elicitation: { form: {} } } },
  );
  let decision = 'decline',
    prompts = 0;
  client.setRequestHandler(ElicitRequestSchema, async () => {
    prompts++;
    return decision === 'accept'
      ? { action: 'accept', content: { approved: true } }
      : { action: 'decline' };
  });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['apps/cli/ownwe.mjs', 'mcp', 'serve'],
    env: { ...process.env, AIGO_CORE_URL: address, AIGO_CREDENTIALS: file },
    stderr: 'pipe',
  });
  t.after(async () => {
    await client.close();
    await rm(dir, { recursive: true, force: true });
  });
  await client.connect(transport);
  const names = (await client.listTools()).tools.map((t) => t.name);
  for (const name of [
    'search',
    'demand_show',
    'apply',
    'bid',
    'submit',
    'plugin_install',
    'communities',
    'reputation',
  ])
    assert.ok(names.includes(name));
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    assert.ok(!r.isError, r.content[0].text);
    return JSON.parse(r.content[0].text);
  };
  assert.equal((await call('plugin_list')).items.length, 1);
  assert.equal((await call('status')).actor, 'cli');
  assert.equal(
    (await call('plugin_install', { id: 'print-handoff', version: '1.0.0' }))
      .submitted,
    false,
  );
  assert.equal((await call('plugin_installed')).items.length, 0);
  decision = 'accept';
  await call('plugin_install', { id: 'print-handoff', version: '1.0.0' });
  assert.equal((await call('plugin_installed')).items.length, 1);
  assert.equal(prompts, 2);
});
test('two community instances share C2 membership while visits, grants and score boundaries stay scoped', async (t) => {
  const central = 'file:' + randomUUID() + '?mode=memory&cache=shared',
    identity = new DatabaseSync(central);
  const origins = ['https://source.example', 'https://target.example'],
    addresses = new Map(),
    locals = [];
  for (const origin of origins) {
    const path = 'file:' + randomUUID() + '?mode=memory&cache=shared',
      db = new DatabaseSync(path);
    const instance = liveServer({
      path,
      identityPath: central,
      origin,
      allianceName: '联合创作',
      readPublicFeed: async (domain) =>
        (await fetch(addresses.get(domain) + '/molego/v1/public-summary')).json(),
    });
    instance.listen(0, '127.0.0.1');
    await once(instance, 'listening');
    addresses.set(origin, 'http://127.0.0.1:' + instance.address().port);
    locals.push(db);
    t.after(async () => {
      await new Promise((r) => instance.close(r));
      db.close();
    });
  }
  t.after(() => identity.close());
  for (const uid of ['operator', 'user'])
    identity
      .prepare('INSERT INTO accounts VALUES(?,?,?,?)')
      .run(uid, uid + '@example.net', uid, Number(uid === 'operator'));
  for (const [i, origin] of origins.entries()) {
    identity.prepare('INSERT INTO alliance VALUES(?)').run(origin);
    for (const [user, role] of [
      ['user', 'fulfiller'],
      ['operator', 'admin'],
    ])
      identity
        .prepare('INSERT INTO sessions VALUES(?,?,?,?,?)')
        .run(digest(user + i), user, origin, role, Date.now() + 60000);
  }
  locals[0]
    .prepare('INSERT INTO friends VALUES(?,?)')
    .run(origins[1], '目标社区');
  const request = (idx, user, route, data, headers = {}) =>
    fetch(addresses.get(origins[idx]) + '/molego/' + route, {
      method: data ? 'POST' : 'GET',
      headers: {
        Authorization: 'Bearer ' + user + idx,
        'Content-Type': 'application/json',
        ...headers,
      },
      body: data ? JSON.stringify(data) : undefined,
      redirect: 'manual',
    });
  const dest = new URL(
    (
      await request(0, 'user', 'visit?domain=' + encodeURIComponent(origins[1]))
    ).headers.get('location'),
  );
  assert.equal(dest.origin, origins[1]);
  const arrival = await request(1, 'user', 'community' + dest.search);
  const cookie = arrival.headers.get('set-cookie').split(';')[0];
  assert.match(cookie, /ownwe_discovery=/);
  const apply = await request(1, 'user', 'v1/membership/join', {}, { cookie });
  assert.equal(apply.status, 200);
  const relation = async () =>
    (await (await request(0, 'user', 'v1/relationships')).json()).items.find(
      (r) => r.domain === origins[1],
    ).status;
  assert.equal(await relation(), 'pending');
  assert.equal(
    (
      await request(1, 'operator', 'v1/admin/grant', {
        sub: 'user',
        role: 'fulfiller',
        expected_version:1,
      })
    ).status,
    200,
  );
  assert.equal(await relation(), 'joined');
  const m = await (await request(0, 'operator', 'v1/admin/metrics')).json();
  assert.equal(m.directoryVisits, 1);
  assert.equal(m.directoryJoins, 1);
  assert.equal(m.unavailable, 0);
  assert.equal((await request(0, 'user', 'v1/demands/search')).status, 403);
  assert.equal((await request(1, 'user', 'v1/demands/search')).status, 200);
  await request(1, 'user', 'v1/membership/leave', {});
  assert.equal(await relation(), 'browsing');
});
test('closing a recruiting order is possible only before the first response in every mode', () => {
  for (const mode of ['fcfs', 'proposal_bid', 'bounty']) {
    const make = () => {
      const o = draft({
        ...fields,
        format: 'qa_thread',
        mode,
        publisher: 'a',
        origin: 'https://example.test',
      });
      perform(o, 'a', 'publish');
      return o;
    };
    const empty = make();
    perform(empty, 'a', 'cancel');
    assert.equal(empty.state, 'cancelled');
    const active = make();
    perform(active, 'b', 'respond', { text: '作品' });
    assert.throws(() => perform(active, 'a', 'cancel'), {
      code: 'AIGO_E_INVALID_TRANSITION',
    });
  }
});
