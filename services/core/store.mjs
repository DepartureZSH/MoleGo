import { DatabaseSync } from 'node:sqlite';
import {migrateSchema} from '../migrations.mjs';
import { intentOutbox } from './intents.mjs';
import { failure } from '@ownwe/schema';
import {
  draft,
  perform,
  visible,
  reject,
} from '../../packages/sdk/lifecycle.mjs';
export function storage(path, origin, config) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000');
  migrateSchema(db,'core',[`
  CREATE TABLE IF NOT EXISTS reputation_dirty(sub TEXT PRIMARY KEY);
  CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,body TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value INTEGER);
  INSERT OR IGNORE INTO settings VALUES('payment',0);
  CREATE TABLE IF NOT EXISTS friends(domain TEXT PRIMARY KEY,name TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS intents(key TEXT PRIMARY KEY,demand TEXT,body TEXT NOT NULL,status TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS commands(sub TEXT,key TEXT,request TEXT,result TEXT,PRIMARY KEY(sub,key));`]);
  const plugin = intentOutbox(db, config),
    locks = new Map();
  let observe = () => {};
  const payment = () => config.kernel ? config.kernel.enabled.includes('payment-mock') :
    !!db.prepare("SELECT value FROM settings WHERE key='payment'").get().value;
  const dormant = () => config.kernel&&!config.kernel.enabled.includes('commission');
  const all = () => dormant()?[]:
    db
      .prepare('SELECT body FROM orders ORDER BY rowid DESC')
      .all()
      .map((r) => JSON.parse(r.body));
  function order(id) {
    if(dormant())reject('未启用委托',404);
    const row = db.prepare('SELECT body FROM orders WHERE id=?').get(id);
    if (!row) reject('委托不存在', 404);
    return JSON.parse(row.body);
  }
  function tx(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const r = fn();
      db.exec('COMMIT');
      return r;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  async function serialized(key, fn) {
    const last = locks.get(key) || Promise.resolve(),
      task = last.catch(() => {}).then(fn);
    locks.set(key, task);
    try {
      return await task;
    } finally {
      if (locks.get(key) === task) locks.delete(key);
    }
  }
  function saved(sub, key, request) {
    const row = db
      .prepare('SELECT * FROM commands WHERE sub=? AND key=?')
      .get(sub, key);
    if (row && row.request !== request) reject('请求编号已用于其他操作', 409);
    return row ? JSON.parse(row.result) : null;
  }
  function record(sub, key, request, result) {
    db.prepare('INSERT INTO commands VALUES(?,?,?,?)').run(
      sub,
      key,
      request,
      JSON.stringify(result),
    );
    return result;
  }
  function create(u, b, key, allied, catalog) {
    const req = JSON.stringify(['create', b]);
    return tx(() => {
      const previous = saved(u.sub, key, req);
      if (previous) return previous;
      const o = draft(
        {
          ...b,
          origin,
          publisher: u.sub,
          allied,
          payment: payment(),
        },
        catalog,
      );
      observe(o, null, 'create', u.sub, b);
      db.prepare('INSERT INTO orders VALUES(?,?)').run(o.id, JSON.stringify(o));
      return record(u.sub, key, req, { id: o.id, state: o.state });
    });
  }
  function updateDraft(u,b,key,allied,catalog,authorize=()=>{}){
    const request=JSON.stringify(['updateDraft',b]);
    return serialized(b.draft_id,()=>tx(()=>{
      authorize();
      const previous=saved(u.sub,key,request);
      if(previous)return previous;
      const old=order(b.draft_id);
      if(old.publisher!==u.sub)throw failure('NOT_FOUND');
      if(old.state!=='draft')throw failure('MODE_LOCKED');
      if(Number(b.expected_version)!==(old.version||1))throw failure('CONFLICT');
      const next=draft({...b,origin,publisher:u.sub,allied,payment:payment()},catalog);
      next.id=old.id;next.created=old.created;next.sidecar.id=old.sidecar.id;
      next.version=(old.version||1)+1;next.requirements_version=(old.requirements_version||1)+1;
      db.prepare('UPDATE orders SET body=? WHERE id=?').run(JSON.stringify(next),old.id);
      return record(u.sub,key,request,{id:old.id,state:'draft',version:next.version});
    }));
  }
  async function action(id, u, cmd, b, key, authorize) {
    const req = JSON.stringify([id, cmd, b]);
    return serialized(id, async () => {
      authorize();
      const previous = saved(u.sub, key, req);
      if (previous) return previous;
      const o = order(id),
        n = o.ledger.length,
        wasAccepted = o.events.some((e) => e.state === 'accepted');
      const previousOrder = structuredClone(o);
      if (b.expected_version !== undefined && Number(b.expected_version) !== (o.version || 1))
        throw failure('CONFLICT');
      if (['deliver','entry_update'].includes(cmd) && b.revision_id) {
        const revision = db.prepare('SELECT body FROM collab_revisions WHERE id=? AND author=?').get(b.revision_id, u.sub);
        if (!revision) throw failure('NOT_FOUND');
        const value = JSON.parse(revision.body);
        const workspace = db.prepare('SELECT demand FROM collab_workspaces WHERE id=?').get(value.workspace_id);
        if (workspace?.demand !== id) throw failure('NOT_FOUND');
        b = { ...b, text: value.text, image: value.image, folder: value.folder };
      }
      if(cmd==='publish'&&o.rail==='managed'&&config.membership&&!config.membership.active())throw failure('NOT_IN_ALLIANCE');
      perform(o, u.sub, cmd, b);
      for (const i of o.ledger.slice(n)) {
        if (i.intent === 'noop_unmanaged') continue;
        if (!payment()) throw failure('NO_PAYMENT_PLUGIN');
        i.external_ref = await plugin.execute(id, i);
        i.status = 'executed';
      }
      if (cmd === 'publish') {
        o.sidecar.status = o.sidecar.id;
      }
      return tx(() => {
        authorize();
        if ((order(id).version || 1) !== (previousOrder.version || 1))
          throw failure('CONFLICT');
        o.version = (previousOrder.version || 1) + 1;
        observe(o, previousOrder, cmd, u.sub, b);
        db.prepare('UPDATE orders SET body=? WHERE id=?').run(
          JSON.stringify(o),
          o.id,
        );
        if (
          cmd === 'settle' &&
          o.rail === 'managed' &&
          db
            .prepare("SELECT value FROM settings WHERE key='commission_mock'")
            .get()?.value
        ) {
          const capture = o.ledger
            .slice(n)
            .find(
              (i) =>
                i.intent === 'capture' &&
                i.status === 'executed' &&
                i.external_ref,
            );
          if (capture)
            db.prepare(
              'INSERT OR IGNORE INTO commission_receipts VALUES(?,?,?,?,?,?)',
            ).run(
              capture.key,
              id,
              capture.external_ref,
              capture.amount,
              o.sidecar.core.budget.unit,
              new Date().toISOString(),
            );
        }
        if (!wasAccepted && o.events.some((e) => e.state === 'accepted')) {
          db.prepare('INSERT OR IGNORE INTO reputation_dirty VALUES(?)').run(
            o.owner,
          );
          db.prepare(
            'INSERT INTO reputation(sub,domain,completed) VALUES(?,?,1) ON CONFLICT(sub,domain) DO UPDATE SET completed=completed+1',
          ).run(o.owner, origin);
        }
        return record(u.sub, key, req, {
          id: o.id,
          state: o.state,
          version: o.version,
          post: o.post,
          ledger: o.ledger.map((i) => i.intent),
        });
      });
    });
  }
  function setPayment(enabled) {
    if(config.kernel)reject('请通过 molegoctl 管理支付插件',409);
    if (typeof enabled !== 'boolean') reject('开关需要布尔值');
    if (
      !enabled &&
      db
        .prepare(
          "SELECT 1 FROM intents i WHERE json_extract(i.body,'$.intent')='hold' AND NOT EXISTS (SELECT 1 FROM intents j WHERE j.demand=i.demand AND j.status='executed' AND json_extract(j.body,'$.intent') IN ('capture','release','refund')) LIMIT 1",
        )
        .get()
    )
      reject('请先处理已冻结预算', 409);
    db.prepare("UPDATE settings SET value=? WHERE key='payment'").run(
      Number(enabled),
    );
  }
  return {
    db,
    receive: plugin.receive,
    payment,
    setPayment,
    all,
    order,
    create,
    updateDraft,
    action,
    visible,
    observe(fn) { observe = fn; },
  };
}
