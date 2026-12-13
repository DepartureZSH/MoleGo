import { randomUUID } from 'node:crypto';
import { failure } from '@ownwe/schema';
import { reject } from '../../packages/sdk/lifecycle.mjs';
import { migrateSchema } from '../migrations.mjs';

const VALID_EDITIONS = ['community', 'domestic_hosted', 'enterprise'];
const SPLIT_CAP = 25;

function parseSplit(raw = {}) {
  const aigoPct = Number(raw.aigoPct ?? 0);
  const alliancePct = Number(raw.alliancePct ?? 0);
  const communityPct = Number(raw.communityPct ?? 0);
  for (const v of [aigoPct, alliancePct, communityPct]) {
    if (!Number.isInteger(v) || v < 0 || v > SPLIT_CAP) {
      reject('分成比例须为 0 至 25 之间的整数');
    }
  }
  const total = aigoPct + alliancePct + communityPct;
  if (total > SPLIT_CAP) {
    reject(`协议分成总计 ${total}% 超过 ${SPLIT_CAP}% 上限（至少 75% 须归属创作者/对接方）`);
  }
  return {
    aigoPct,
    alliancePct,
    communityPct,
    creatorPct: 100 - total,
    custody: false,
  };
}

function normalizeOrigin(input) {
  let u;
  try {
    u = new URL(String(input || '').trim());
  } catch {
    reject('社区地址必须是有效的 HTTPS 地址');
  }
  if (u.protocol !== 'https:' || u.username || u.password) {
    reject('社区地址必须是有效的 HTTPS 地址');
  }
  return u.origin;
}

// C2 independent alliance entity and 3-tier governance (Platform M8 > Alliance Admin > Community Admin M9).
export function allianceRegistry(auth, origin) {
  const db = auth.db;
  migrateSchema(db, 'alliances', [
    `CREATE TABLE IF NOT EXISTS alliances(
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      org_name TEXT NOT NULL DEFAULT '',
      icp_number TEXT NOT NULL DEFAULT '',
      edition TEXT NOT NULL DEFAULT 'community',
      status TEXT NOT NULL DEFAULT 'active',
      created INTEGER NOT NULL,
      updated INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS alliance_admins(
      alliance_id TEXT NOT NULL,
      sub TEXT NOT NULL,
      status TEXT NOT NULL,
      granted_by TEXT NOT NULL,
      updated INTEGER NOT NULL,
      PRIMARY KEY(alliance_id, sub)
    );
    CREATE TABLE IF NOT EXISTS alliance_communities(
      alliance_id TEXT NOT NULL,
      domain TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      split_config TEXT NOT NULL DEFAULT '{}',
      joined_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS alliance_audit(
      id TEXT PRIMARY KEY,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      alliance_id TEXT,
      target TEXT,
      detail TEXT NOT NULL DEFAULT '',
      created INTEGER NOT NULL
    );`,
  ]);

  function audit(actor, action, allianceId, target, detail = '') {
    db.prepare(
      'INSERT INTO alliance_audit VALUES(?,?,?,?,?,?,?)',
    ).run(randomUUID(), actor, action, allianceId || null, target || null, detail, Date.now());
  }

  function requireConsole(u) {
    if (!u || auth.role(u) !== 'admin') throw failure('ROLE_NOT_GRANTED');
    if (!auth.isPlatform(u) && !auth.isAnyAllianceAdmin(u))
      throw failure('ROLE_NOT_GRANTED');
  }

  function canManageAlliance(u, allianceId) {
    if (!u || auth.role(u) !== 'admin') return false;
    if (auth.isPlatform(u)) return true;
    return !!db
      .prepare(
        "SELECT 1 FROM alliance_admins aa JOIN alliances al ON al.id=aa.alliance_id WHERE aa.alliance_id=? AND aa.sub=? AND aa.status='active' AND al.status='active'",
      )
      .get(allianceId, u.sub);
  }

  function hydrateAlliance(row) {
    const admins = db
      .prepare(
        'SELECT aa.alliance_id, aa.sub, aa.status, aa.granted_by, aa.updated, a.name, a.email FROM alliance_admins aa JOIN accounts a ON a.sub=aa.sub WHERE aa.alliance_id=? ORDER BY a.email',
      )
      .all(row.id)
      .map((r) => ({ ...r }));
    const communities = db
      .prepare(
        'SELECT alliance_id, domain, status, split_config, joined_at FROM alliance_communities WHERE alliance_id=? ORDER BY domain',
      )
      .all(row.id)
      .map((r) => {
        let split = { aigoPct: 0, alliancePct: 0, communityPct: 0, creatorPct: 100, custody: false };
        try {
          split = { ...split, ...JSON.parse(r.split_config || '{}') };
        } catch {}
        return { ...r, split };
      });
    return { ...row, admins, communities };
  }

  function listFor(u) {
    requireConsole(u);
    const isPlatform = auth.isPlatform(u);
    const rows = isPlatform
      ? db.prepare('SELECT * FROM alliances ORDER BY created DESC, name').all()
      : db
          .prepare(
            "SELECT al.* FROM alliances al JOIN alliance_admins aa ON aa.alliance_id=al.id WHERE aa.sub=? AND aa.status='active' AND al.status='active' ORDER BY al.created DESC, al.name",
          )
          .all(u.sub);
    const items = rows.map(hydrateAlliance);
    const allianceIds = items.map((a) => a.id);
    const logs = isPlatform
      ? db.prepare('SELECT * FROM alliance_audit ORDER BY created DESC, id DESC LIMIT 50').all()
      : allianceIds.length
        ? db
            .prepare(
              'SELECT * FROM alliance_audit WHERE alliance_id IN (' +
                allianceIds.map(() => '?').join(',') +
                ') ORDER BY created DESC, id DESC LIMIT 50',
            )
            .all(...allianceIds)
        : [];
    return {
      isPlatform,
      alliances: items,
      audit: logs.map((l) => ({ ...l })),
    };
  }

  function create(u, b) {
    auth.platform(u);
    const slug = String(b.slug || '').trim().toLowerCase();
    const name = String(b.name || '').trim();
    const description = String(b.description || '').trim().slice(0, 400);
    const orgName = String(b.org_name || '').trim().slice(0, 120);
    const icpNumber = String(b.icp_number || '').trim().slice(0, 80);
    const edition = VALID_EDITIONS.includes(b.edition) ? b.edition : 'community';
    if (!/^[a-z0-9][a-z0-9-]{1,47}$/.test(slug)) {
      reject('联盟标识须为 2-48 位小写字母、数字或连字符');
    }
    if (!name || name.length > 80) reject('联盟名称须为 1-80 字');
    if (db.prepare('SELECT 1 FROM alliances WHERE slug=?').get(slug)) {
      throw failure('CONFLICT');
    }
    const id = 'al_' + randomUUID().slice(0, 12);
    const now = Date.now();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        "INSERT INTO alliances VALUES(?,?,?,?,?,?,?,'active',?,?)",
      ).run(id, slug, name, description, orgName, icpNumber, edition, now, now);
      audit(u.sub, 'create_alliance', id, slug, name);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return hydrateAlliance(db.prepare('SELECT * FROM alliances WHERE id=?').get(id));
  }

  function assignAdmin(u, b) {
    auth.platform(u);
    const allianceId = String(b.alliance_id || '').trim();
    const alliance = db.prepare('SELECT * FROM alliances WHERE id=?').get(allianceId);
    if (!alliance) reject('联盟不存在', 404);
    const target = b.sub
      ? db.prepare('SELECT * FROM accounts WHERE sub=?').get(String(b.sub))
      : db
          .prepare('SELECT * FROM accounts WHERE lower(email)=? ORDER BY sub')
          .get(String(b.email || '').trim().toLowerCase());
    if (!target) reject('需要已注册并登录过的账号', 404);
    const active = b.enabled === true || b.enabled === 'yes';
    const status = active ? 'active' : 'revoked';
    const at = Date.now();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        'INSERT INTO alliance_admins VALUES(?,?,?,?,?) ON CONFLICT(alliance_id,sub) DO UPDATE SET status=excluded.status,granted_by=excluded.granted_by,updated=excluded.updated',
      ).run(allianceId, target.sub, status, u.sub, at);
      audit(u.sub, active ? 'grant_alliance_admin' : 'revoke_alliance_admin', allianceId, target.sub, alliance.name);
      auth.notices.push({
        owner: target.sub,
        community: origin,
        role: 'account',
        kind: 'alliance_admin',
        object: 'alliance_admin:' + allianceId + ':' + target.sub,
        version: at,
        title: '联盟运营权限已' + (active ? '授予' : '撤销'),
        message: active
          ? `你已获得「${alliance.name}」的联盟运营权限，可进入联盟控制台并巡检所属社区后台。`
          : `你在「${alliance.name}」的联盟运营权限已撤销。`,
      });
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return { alliance_id: allianceId, sub: target.sub, status };
  }

  function addCommunity(u, b) {
    const allianceId = String(b.alliance_id || '').trim();
    if (!canManageAlliance(u, allianceId)) throw failure('ROLE_NOT_GRANTED');
    const alliance = db.prepare('SELECT * FROM alliances WHERE id=?').get(allianceId);
    if (!alliance) reject('联盟不存在', 404);
    const domain = normalizeOrigin(b.domain);
    const split = parseSplit(b);
    const existing = db.prepare('SELECT * FROM alliance_communities WHERE domain=?').get(domain);
    if (existing && existing.status === 'active' && existing.alliance_id !== allianceId) {
      throw failure('CONFLICT');
    }
    const now = Date.now();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        "INSERT INTO alliance_communities VALUES(?,?,'active',?,?) ON CONFLICT(domain) DO UPDATE SET alliance_id=excluded.alliance_id,status='active',split_config=excluded.split_config,joined_at=excluded.joined_at",
      ).run(allianceId, domain, JSON.stringify(split), now);
      db.prepare('INSERT OR IGNORE INTO alliance VALUES(?)').run(domain);
      audit(u.sub, 'add_community', allianceId, domain, JSON.stringify(split));
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return { alliance_id: allianceId, domain, status: 'active', split };
  }

  function updateSplit(u, b) {
    const allianceId = String(b.alliance_id || '').trim();
    if (!canManageAlliance(u, allianceId)) throw failure('ROLE_NOT_GRANTED');
    const domain = normalizeOrigin(b.domain);
    const row = db
      .prepare("SELECT * FROM alliance_communities WHERE alliance_id=? AND domain=? AND status='active'")
      .get(allianceId, domain);
    if (!row) reject('该社区未归属此联盟', 404);
    const split = parseSplit(b);
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('UPDATE alliance_communities SET split_config=? WHERE alliance_id=? AND domain=?').run(
        JSON.stringify(split),
        allianceId,
        domain,
      );
      audit(u.sub, 'update_split', allianceId, domain, JSON.stringify(split));
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return { alliance_id: allianceId, domain, split };
  }

  function removeCommunity(u, b) {
    const allianceId = String(b.alliance_id || '').trim();
    if (!canManageAlliance(u, allianceId)) throw failure('ROLE_NOT_GRANTED');
    const domain = normalizeOrigin(b.domain);
    const row = db
      .prepare('SELECT * FROM alliance_communities WHERE alliance_id=? AND domain=?')
      .get(allianceId, domain);
    if (!row) reject('该社区未归属此联盟', 404);
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare("UPDATE alliance_communities SET status='revoked' WHERE alliance_id=? AND domain=?").run(
        allianceId,
        domain,
      );
      db.prepare('DELETE FROM alliance WHERE domain=?').run(domain);
      audit(u.sub, 'remove_community', allianceId, domain, '');
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return { alliance_id: allianceId, domain, status: 'revoked' };
  }

  return {
    requireConsole,
    canManageAlliance,
    listFor,
    create,
    assignAdmin,
    addCommunity,
    updateSplit,
    removeCommunity,
  };
}
