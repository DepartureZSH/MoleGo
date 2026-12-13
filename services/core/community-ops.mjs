import { randomUUID } from 'node:crypto';
import { failure } from '@ownwe/schema';
import { reject } from '../../packages/sdk/lifecycle.mjs';

export function field(value, label, max = 160) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max)
    reject('请检查' + label + '（最多 ' + max + ' 个字符）');
  return value.trim();
}
export function siteOrigin(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    reject('请输入完整的社区 HTTPS 地址');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    reject('请填写社区 HTTPS 根地址');
  return url.origin;
}
export function communityOps(db, auth, orders, origin) {
  const identity = auth.db;
  identity.exec(`CREATE TABLE IF NOT EXISTS applications(id TEXT PRIMARY KEY,domain TEXT NOT NULL,name TEXT NOT NULL,contact TEXT NOT NULL,reason TEXT NOT NULL,status TEXT NOT NULL,submitted TEXT NOT NULL,reviewed TEXT,reviewer TEXT);
  CREATE TABLE IF NOT EXISTS directory_visits(token TEXT PRIMARY KEY,source TEXT NOT NULL,target TEXT NOT NULL,visited TEXT NOT NULL,converted TEXT);
  CREATE TABLE IF NOT EXISTS first_memberships(sub TEXT,domain TEXT,visit TEXT,granted TEXT,PRIMARY KEY(sub,domain));
  CREATE TABLE IF NOT EXISTS reputation_totals(sub TEXT,domain TEXT,completed INTEGER NOT NULL,PRIMARY KEY(sub,domain));
  CREATE UNIQUE INDEX IF NOT EXISTS pending_application ON applications(domain) WHERE status='pending';
`);
  db.exec(`CREATE TABLE IF NOT EXISTS showcases(demand TEXT PRIMARY KEY,publisher_ok INTEGER DEFAULT 0,worker_ok INTEGER DEFAULT 0,curator TEXT,featured TEXT);
  CREATE TABLE IF NOT EXISTS commission_receipts(intent TEXT PRIMARY KEY,demand TEXT NOT NULL,reference TEXT NOT NULL,base_amount TEXT NOT NULL,unit TEXT NOT NULL,recorded TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS search_preferences(sub TEXT,domain TEXT,per_minute INTEGER NOT NULL,PRIMARY KEY(sub,domain));
  INSERT OR IGNORE INTO settings VALUES('search_min',20),('search_max',60),('discovery_links',0),('commission_mock',0),('reputation_skilled',3),('reputation_senior',10);`);
  const now = () => new Date().toISOString();
  // Seed attribution only for new grants; existing members must not count as new conversions.
  identity
    .prepare(
      "INSERT OR IGNORE INTO first_memberships(sub,domain,granted) SELECT DISTINCT sub,domain,'prior' FROM members WHERE status='granted'",
    )
    .run();
  function visit(domain) {
    if (!db.prepare('SELECT 1 FROM friends WHERE domain=?').get(domain))
      reject('此社区未在友好目录中', 404);
    const token = randomUUID();
    identity
      .prepare(
        'INSERT INTO directory_visits(token,source,target,visited) VALUES(?,?,?,?)',
      )
      .run(token, origin, domain, now());
    return auth.isAllied(domain)
      ? domain + '/molego/community?via=' + token
      : domain;
  }
  function validVisit(token) {
    return (
      typeof token === 'string' &&
      !!identity
        .prepare(
          "SELECT 1 FROM directory_visits WHERE token=? AND target=? AND converted IS NULL AND julianday(visited)>julianday('now','-30 days')",
        )
        .get(token, origin)
    );
  }
  function trackApplication(sub, visit) {
    if (validVisit(visit))
      identity
        .prepare(
          'INSERT OR IGNORE INTO first_memberships(sub,domain,visit) VALUES(?,?,?)',
        )
        .run(sub, origin, visit);
  }
  function firstGrant(sub) {
    identity
      .prepare(
        'INSERT OR IGNORE INTO first_memberships(sub,domain) VALUES(?,?)',
      )
      .run(sub, origin);
    const first = identity
      .prepare('SELECT * FROM first_memberships WHERE sub=? AND domain=?')
      .get(sub, origin);
    if (!first.granted) {
      const at = now();
      identity
        .prepare(
          'UPDATE first_memberships SET granted=? WHERE sub=? AND domain=?',
        )
        .run(at, sub, origin);
      if (validVisit(first.visit))
        identity
          .prepare(
            'UPDATE directory_visits SET converted=? WHERE token=? AND converted IS NULL',
          )
          .run(at, first.visit);
    }
  }
  function syncReputation(all = false) {
    const rows = db
      .prepare(
        'SELECT sub,domain,completed FROM reputation WHERE domain=?' +
          (all
            ? ''
            : ' AND EXISTS(SELECT 1 FROM reputation_dirty d WHERE d.sub=reputation.sub)'),
      )
      .all(origin);
    for (const r of rows) {
      identity
        .prepare(
          'INSERT INTO reputation_totals VALUES(?,?,?) ON CONFLICT(sub,domain) DO UPDATE SET completed=max(completed,excluded.completed)',
        )
        .run(r.sub, r.domain, r.completed);
      db.prepare('DELETE FROM reputation_dirty WHERE sub=?').run(r.sub);
    }
  }
  syncReputation(true);
  function apply(b) {
    const domain = siteOrigin(b.domain),
      name = field(b.name, '社区名称', 80),
      contact = field(b.contact, '联系邮箱', 254),
      reason = field(b.reason, '申请说明', 1200);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact))
      reject('请输入有效的联系邮箱');
    if (auth.isAllied(domain)) reject('这个社区已经入盟', 409);
    if (
      identity
        .prepare(
          "SELECT 1 FROM applications WHERE domain=? AND status='pending'",
        )
        .get(domain)
    )
      reject('这份申请正在审核中', 409);
    const id = randomUUID();
    identity
      .prepare(
        "INSERT INTO applications(id,domain,name,contact,reason,status,submitted) VALUES(?,?,?,?,?,'pending',?)",
      )
      .run(id, domain, name, contact, reason, now());
    return { id, status: 'pending' };
  }
  function receipt(id) {
    const row = identity
      .prepare('SELECT name,domain,status FROM applications WHERE id=?')
      .get(id);
    if (!row) reject('申请记录不存在，请检查进度链接', 404);
    return row;
  }
  function review(u, b) {
    auth.platform(u);
    const status = {
      approve: 'approved',
      decline: 'declined',
      revoke: 'revoked',
    }[b.decision];
    if (!['approved', 'declined', 'revoked'].includes(status))
      reject('审核决定无效');
    const a = identity
      .prepare('SELECT * FROM applications WHERE id=?')
      .get(String(b.id));
    if (!a) reject('没有此申请', 404);
    if (a.status === status) return { status };
    if (a.status !== (status === 'revoked' ? 'approved' : 'pending'))
      reject('申请状态已变更，请刷新', 409);
    identity.exec('BEGIN IMMEDIATE');
    try {
      if (status !== 'declined')
        auth.registry(u, a.domain, status === 'approved');
      identity
        .prepare(
          'UPDATE applications SET status=?,reviewer=?,reviewed=? WHERE id=?',
        )
        .run(status, u.sub, now(), a.id);
      identity.exec('COMMIT');
    } catch (e) {
      identity.exec('ROLLBACK');
      throw e;
    }
    return { status };
  }
  const applications = () =>
    identity
      .prepare('SELECT * FROM applications ORDER BY submitted DESC,id')
      .all();
  function accepted(o) {
    return (
      ['accepted', 'settled', 'closed_unmanaged'].includes(o.state) &&
      o.owner &&
      o.sidecar.core.visibility === 'public_community'
    );
  }
  const approval = (id) =>
    db.prepare('SELECT * FROM showcases WHERE demand=?').get(id) || {
      publisher_ok: 0,
      worker_ok: 0,
      curator: null,
      featured: null,
    };
  function consent(u, id, yes) {
    const o = orders.order(id);
    const column =
      auth.role(u) === 'publisher' && o.publisher === u.sub
        ? 'publisher_ok'
        : auth.role(u) === 'fulfiller' && o.owner === u.sub
          ? 'worker_ok'
          : null;
    if (!column) throw failure('ROLE_NOT_GRANTED');
    // Withdrawal remains available to an authenticated participant after losing a grant.
    if (yes) {
      auth.access(u, column === 'publisher_ok' ? 'publisher' : 'fulfiller');
      if (!accepted(o)) reject('验收通过后才可同意公开', 409);
    }
    db.prepare('INSERT OR IGNORE INTO showcases(demand) VALUES(?)').run(id);
    db.prepare(
      'UPDATE showcases SET ' +
        column +
        '=?' +
        (yes ? '' : ',curator=NULL,featured=NULL') +
        ' WHERE demand=?',
    ).run(Number(yes), id);
    return approval(id);
  }
  function curate(u, id, yes) {
    auth.admin(u);
    const o = orders.order(id),
      flags = approval(id);
    if (yes && !(accepted(o) && flags.publisher_ok && flags.worker_ok))
      reject('精选需要双方同意且已通过验收', 409);
    db.prepare('UPDATE showcases SET curator=?,featured=? WHERE demand=?').run(
      yes ? u.sub : null,
      yes ? now() : null,
      id,
    );
    return approval(id);
  }
  function showcaseRows(admin = false, preloadedOrders = null) {
    const approvals = new Map(
      db
        .prepare('SELECT * FROM showcases')
        .all()
        .map((row) => [row.demand, row]),
    );
    const emptyApproval = {
      publisher_ok: 0,
      worker_ok: 0,
      curator: null,
      featured: null,
    };
    return (preloadedOrders || orders.all())
      .filter(accepted)
      .flatMap((o) => {
        const a = approvals.get(o.id) || emptyApproval;
        if (!admin && !(a.publisher_ok && a.worker_ok && a.curator)) return [];
        return [
          {
            id: o.id,
            title: o.title,
            brief: o.brief || '',
            domain: origin,
            url: new URL('/molego/demands/' + encodeURIComponent(o.id), origin).href,
            mode: o.mode,
            format: o.sidecar?.core?.deliveryFormats?.[0] || 'qa_thread',
            budget: o.sidecar?.core?.budget || null,
            created: o.created || a.featured || '',
            publisher: o.publisher,
            owner: o.owner,
            state: o.state,
            featured: a.featured,
            ...(admin
              ? { publisher_ok: a.publisher_ok, worker_ok: a.worker_ok }
              : {}),
          },
        ];
      });
  }
  function referral(id) {
    const o = orders.order(id);
    return policy().referral &&
      ['settled', 'closed_unmanaged'].includes(o.state) &&
      accepted(o)
      ? origin + '/molego/community'
      : null;
  }
  function localFeed() {
    const m = metrics();
    return {
      domain: origin,
      month: m.month,
      published: m.localPublished,
      responded: m.localResponded,
      items: showcaseRows().map((r) => ({ ...r, referral: referral(r.id) })),
    };
  }
  function metrics() {
    const month = now().slice(0, 7);
    const rows = orders.all();
    const counts = (pred) =>
      rows.filter((o) =>
        o.events.some((e) => e.at?.startsWith(month) && pred(e)),
      ).length;
    const published = counts((e) => e.event === 'publish');
    const responses = rows.filter((o) =>
      o.responses.some((r) => r.at?.startsWith(month)),
    ).length;
    const funnel = identity
      .prepare(
        'SELECT count(*) AS visits,count(converted) AS joins FROM directory_visits WHERE substr(visited,1,7)=?',
      )
      .get(month);
    return {
      month,
      directoryVisits: funnel.visits,
      directoryJoins: funnel.joins,
      approvedCommunities: identity
        .prepare('SELECT count(*) AS n FROM alliance')
        .get().n,
      localPublished: published,
      localResponded: responses,
      monthlyPublishingCommunities: Number(auth.isAllied() && published > 0),
      monthlyRespondingCommunities: Number(auth.isAllied() && responses > 0),
    };
  }
  function relationships(u) {
    const names = new Map(
      db
        .prepare('SELECT domain,name FROM friends ORDER BY name')
        .all()
        .map((r) => [r.domain, r.name]),
    );
    names.set(origin, new URL(origin).host);
    const rows = identity
      .prepare('SELECT domain,role,status FROM members WHERE sub=?')
      .all(u.sub);
    for (const r of rows)
      if (!names.has(r.domain)) names.set(r.domain, new URL(r.domain).host);
    return [...names].map(([domain, name]) => {
      const roles = rows.filter((r) => r.domain === domain);
      return {
        domain,
        name,
        status: roles.some((r) => r.status === 'granted')
          ? 'joined'
          : roles.some((r) => r.status === 'pending')
            ? 'pending'
            : 'browsing',
        roles,
        ...auth.affiliation(domain),
      };
    });
  }
  function policy() {
    const settings = Object.fromEntries(
      db
        .prepare(
          "SELECT key,value FROM settings WHERE key IN ('search_min','search_max','discovery_links','reputation_skilled','reputation_senior')",
        )
        .all()
        .map((r) => [r.key, r.value]),
    );
    return {
      min: settings.search_min,
      max: settings.search_max,
      referral: !!settings.discovery_links,
      skilled: settings.reputation_skilled,
      senior: settings.reputation_senior,
    };
  }
  function setPolicy(u, b) {
    auth.admin(u);
    const min = Number(b.min),
      max = Number(b.max);
    if (
      !Number.isInteger(min) ||
      !Number.isInteger(max) ||
      min < 1 ||
      max > 600 ||
      min > max
    )
      reject('频率须为 1 至 600 的整数，最低值不能高于最高值');
    const enabled = b.referral === 'yes' || b.referral === true;
    const skilled=Number(b.skilled??policy().skilled),senior=Number(b.senior??policy().senior);
    if(!Number.isSafeInteger(skilled)||!Number.isSafeInteger(senior)||skilled<1||senior<=skilled||senior>10000)
      reject('信誉等级须为 1 至 10000 的验收次数，资深门槛须高于熟练门槛');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        "UPDATE settings SET value=CASE key WHEN 'search_min' THEN ? WHEN 'search_max' THEN ? ELSE ? END WHERE key IN ('search_min','search_max','discovery_links')",
      ).run(min, max, Number(enabled));
      db.prepare("UPDATE settings SET value=CASE key WHEN 'reputation_skilled' THEN ? ELSE ? END WHERE key IN ('reputation_skilled','reputation_senior')").run(skilled,senior);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return policy();
  }
  function reputation(u) {
    const { min, max, skilled, senior } = policy(),
      row = db
        .prepare(
          'SELECT completed,cooldown FROM reputation WHERE sub=? AND domain=?',
        )
        .get(u.sub, origin);
    const score = row?.completed || 0;
    const tier = score >= senior ? '资深' : score >= skilled ? '熟练' : '起步';
    const ceiling =
      score >= senior ? max : score >= skilled ? Math.ceil((min + max) / 2) : min;
    const preferred = db
      .prepare(
        'SELECT per_minute FROM search_preferences WHERE sub=? AND domain=?',
      )
      .get(u.sub, origin)?.per_minute;
    return {
      domain: origin,
      account: u.sub,
      score,
      completed: score,
      tier,
      min,
      max,
      ceiling,
      limit: Math.max(min, Math.min(ceiling, preferred ?? ceiling)),
      cooldown: row?.cooldown || 0,
    };
  }
  function channel() {
    return {
      enabled: !!db
        .prepare("SELECT value FROM settings WHERE key='commission_mock'")
        .get().value,
      available: auth.isAllied() && orders.payment(),
      receipts: db
        .prepare(
          'SELECT * FROM commission_receipts ORDER BY recorded DESC LIMIT 50',
        )
        .all(),
    };
  }
  function setChannel(u, enabled) {
    auth.platform(u);
    if (enabled && !(auth.isAllied() && orders.payment()))
      reject('启用模拟通道需要社区入盟并安装模拟支付插件', 409);
    db.prepare("UPDATE settings SET value=? WHERE key='commission_mock'").run(
      Number(enabled),
    );
    return channel();
  }
  function preference(u, b) {
    auth.access(u, 'fulfiller');
    const rep = reputation(u),
      v = Number(b.limit);
    if (!Number.isInteger(v) || v < rep.min || v > rep.ceiling)
      reject('请选择本档位可用的搜域频率');
    db.prepare(
      'INSERT INTO search_preferences VALUES(?,?,?) ON CONFLICT(sub,domain) DO UPDATE SET per_minute=excluded.per_minute',
    ).run(u.sub, origin, v);
    return reputation(u);
  }
  return {
    visit,
    validVisit,
    trackApplication,
    firstGrant,
    syncReputation,
    channel,
    setChannel,
    referral,
    localFeed,
    apply,
    receipt,
    review,
    applications,
    consent,
    curate,
    approval,
    showcaseRows,
    metrics,
    relationships,
    policy,
    setPolicy,
    reputation,
    preference,
  };
}
