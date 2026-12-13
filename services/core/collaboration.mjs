import { randomUUID } from 'node:crypto';
import {migrateSchema} from '../migrations.mjs';
import { failure } from '@ownwe/schema';
import { folderReference } from '../../packages/sdk/templates.mjs';
import { reject } from '../../packages/sdk/lifecycle.mjs';

const issueStates = new Set(['open', 'in_progress', 'needs_input', 'resolved', 'closed']);
const stoppedTasks = new Set(['accepted', 'settled', 'closed_unmanaged', 'cancelled', 'expired']);
const writableSpaces = new Set(['active', 'proposal', 'competing']);
const text = (value, label, max = 4000) => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max)
    reject('请检查' + label + '（最多 ' + max + ' 字）');
  return value.trim();
};
const integer = (value, min, max, label) => {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < min || n > max) reject(label + '无效');
  return n;
};
const keyOf = (b) => text(b.key, '请求编号', 100);
const now = () => new Date().toISOString();

// All mutation helpers below execute synchronously inside the same SQLite transaction.
export function collaboration({ db, orders, auth, origin }) {
  const listeners=new Set();let noticeQueued=false;
  migrateSchema(db,'collaboration',[`
    CREATE TABLE IF NOT EXISTS schema_versions(name TEXT PRIMARY KEY, version INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS collab_workspaces(id TEXT PRIMARY KEY, demand TEXT NOT NULL, response TEXT NOT NULL UNIQUE,
      publisher TEXT NOT NULL, fulfiller TEXT NOT NULL, status TEXT NOT NULL, version INTEGER NOT NULL,
      created TEXT NOT NULL, updated TEXT NOT NULL, UNIQUE(demand,fulfiller));
    CREATE TABLE IF NOT EXISTS collab_issues(id TEXT PRIMARY KEY, workspace TEXT NOT NULL, reporter TEXT NOT NULL,
      assignee TEXT NOT NULL, state TEXT NOT NULL, version INTEGER NOT NULL, body TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS collab_issues_space ON collab_issues(workspace);
    CREATE TABLE IF NOT EXISTS collab_issue_history(issue TEXT NOT NULL, version INTEGER NOT NULL,
      actor TEXT NOT NULL, created TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(issue,version));
    CREATE TABLE IF NOT EXISTS collab_comments(id TEXT PRIMARY KEY, workspace TEXT NOT NULL, issue TEXT,
      author TEXT NOT NULL, created TEXT NOT NULL, body TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS collab_comments_space ON collab_comments(workspace,created,id);
    CREATE TABLE IF NOT EXISTS collab_revisions(id TEXT PRIMARY KEY, workspace TEXT NOT NULL, number INTEGER NOT NULL,
      author TEXT NOT NULL, created TEXT NOT NULL, body TEXT NOT NULL, UNIQUE(workspace,number));
    CREATE TABLE IF NOT EXISTS collab_todos(id TEXT PRIMARY KEY, owner TEXT NOT NULL, role TEXT NOT NULL,
      demand TEXT, workspace TEXT, kind TEXT NOT NULL, object_id TEXT NOT NULL, title TEXT NOT NULL,
      status TEXT NOT NULL, version INTEGER NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS collab_todos_owner ON collab_todos(owner,role,status);
    CREATE TABLE IF NOT EXISTS collab_events(seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL, demand TEXT, workspace TEXT, actor TEXT, created TEXT NOT NULL, body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS collab_recipients(event TEXT NOT NULL, sub TEXT NOT NULL, role TEXT NOT NULL,
      PRIMARY KEY(event,sub,role));
    CREATE INDEX IF NOT EXISTS collab_recipient_actor ON collab_recipients(sub,role,event);
    CREATE TABLE IF NOT EXISTS collab_consumers(sub TEXT NOT NULL, role TEXT NOT NULL, device TEXT NOT NULL,
      cursor INTEGER NOT NULL, updated TEXT NOT NULL, PRIMARY KEY(sub,role,device));
    CREATE TABLE IF NOT EXISTS collab_read_receipts(sub TEXT NOT NULL, object_id TEXT NOT NULL, read_at TEXT NOT NULL,
      PRIMARY KEY(sub,object_id));
    CREATE TABLE IF NOT EXISTS collab_sync_state(id INTEGER PRIMARY KEY CHECK(id=1), epoch TEXT NOT NULL, floor INTEGER NOT NULL);
  `]);
  db.prepare('INSERT OR IGNORE INTO collab_sync_state VALUES(1,?,0)').run(randomUUID());

  function tx(fn) {
    db.exec('BEGIN IMMEDIATE');
    try { const value = fn(); db.exec('COMMIT'); return value; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  const role = (u) => u.scope || (u.client === 'publisher' ? 'publisher' : 'fulfiller');
  function account(u) {
    const r = role(u);
    auth.access(u, r);
    return r;
  }
  function participants(w) {
    return [{ sub: w.publisher, role: 'publisher' }, { sub: w.fulfiller, role: 'fulfiller' }];
  }
  function permitted(u, w) {
    const r = role(u);
    return r === 'publisher' ? w.publisher === u.sub : w.fulfiller === u.sub;
  }
  function space(u, id, write = false) {
    account(u);
    const w = db.prepare('SELECT * FROM collab_workspaces WHERE id=?').get(id);
    if (!w || !permitted(u, w)) throw failure('NOT_FOUND');
    if (write && (!writableSpaces.has(w.status) || stoppedTasks.has(orders.order(w.demand).state)))
      throw failure('INVALID_TRANSITION');
    return w;
  }
  function demandAccess(u, id) {
    account(u);
    const o = orders.order(id);
    if (!(role(u) === 'publisher' ? o.publisher === u.sub : o.responses.some(r => r.actor === u.sub)))
      throw failure('NOT_FOUND');
    return o;
  }
  function mutation(u, b, operation, fn) {
    account(u);
    const key = keyOf(b), request = JSON.stringify([origin, role(u), operation, b]);
    return tx(() => {
      const previous = db.prepare('SELECT request,result FROM commands WHERE sub=? AND key=?').get(u.sub, key);
      if (previous) {
        if (previous.request !== request) throw failure('CONFLICT');
        return JSON.parse(previous.result);
      }
      const result = fn();
      db.prepare('INSERT INTO commands VALUES(?,?,?,?)').run(u.sub, key, request, JSON.stringify(result));
      return result;
    });
  }
  function expect(value, actual) {
    if (integer(value, 1, Number.MAX_SAFE_INTEGER, '记录版本') !== actual) throw failure('CONFLICT');
  }
  function emit(kind, { demand = null, workspace = null, actor = null, recipients, ...body }) {
    const id = randomUUID(), created = now();
    const row = db.prepare('INSERT INTO collab_events(id,kind,demand,workspace,actor,created,body) VALUES(?,?,?,?,?,?,?) RETURNING seq')
      .get(id, kind, demand, workspace, actor, created, JSON.stringify(body));
    for (const recipient of recipients)
      db.prepare('INSERT OR IGNORE INTO collab_recipients VALUES(?,?,?)').run(id, recipient.sub, recipient.role);
    if(!noticeQueued){noticeQueued=true;queueMicrotask(()=>{noticeQueued=false;for(const listener of listeners)try{listener()}catch{}})}
    return { id, seq: row.seq, kind, demand_id: demand, workspace_id: workspace, actor, created, ...body };
  }
  function todo({ id, owner, role: ownerRole, demand, workspace = null, kind, object_id, title, status = 'pending' }) {
    const at = now();
    db.prepare(`INSERT INTO collab_todos VALUES(?,?,?,?,?,?,?,?,?,1,?,?) ON CONFLICT(id) DO UPDATE SET
      owner=excluded.owner,role=excluded.role,title=excluded.title,status=excluded.status,object_id=excluded.object_id,
      version=collab_todos.version+1,updated=excluded.updated`).run(
      id, owner, ownerRole, demand, workspace, kind, object_id, title, status, at, at,
    );
    return id;
  }
  function endTodos(where, params, status = 'completed') {
    db.prepare(`UPDATE collab_todos SET status=?,version=version+1,updated=? WHERE status='pending' AND ${where}`)
      .run(status, now(), ...params);
  }
  function statusFor(o, actor) {
    if (['settled', 'closed_unmanaged', 'cancelled', 'expired'].includes(o.state)) return 'archived';
    if (o.mode === 'bounty') return o.state === 'collecting' ? 'competing' : o.state==='judging'?'judging':o.owner === actor ? 'completed' : 'not_selected';
    if (o.mode === 'proposal_bid' && !o.owner) return 'proposal';
    if (o.owner !== actor) return 'not_selected';
    return o.state === 'accepted' ? 'completed' : 'active';
  }
  function ensureSpaces(o) {
    o.version ||= 1;
    o.requirements_version ||= 1;
    for (const r of o.responses) {
      r.id ||= randomUUID();
      let w = db.prepare('SELECT * FROM collab_workspaces WHERE demand=? AND fulfiller=?').get(o.id, r.actor);
      const status = statusFor(o, r.actor);
      if (!w) {
        const id = randomUUID(), at = r.at || o.created || now();
        db.prepare('INSERT INTO collab_workspaces VALUES(?,?,?,?,?,?,1,?,?)')
          .run(id, o.id, r.id, o.publisher, r.actor, status, at, at);
        w = db.prepare('SELECT * FROM collab_workspaces WHERE id=?').get(id);
      } else if (w.status !== status) {
        db.prepare('UPDATE collab_workspaces SET status=?,version=version+1,updated=? WHERE id=?')
          .run(status, now(), w.id);
        w.status = status;
      }
      r.workspace_id = w.id;
      if (!writableSpaces.has(status)) endTodos('workspace=?', [w.id], 'stopped');
    }
  }
  function addRevision(w, actor, data, o, historical = false) {
    const id = data.id || randomUUID(), at = data.created || now();
    const number = db.prepare('SELECT COALESCE(MAX(number),0)+1 AS n FROM collab_revisions WHERE workspace=?').get(w.id).n;
    const value = {
      id, workspace_id: w.id, number, author: actor, created: at,
      text: text(data.text, '版本说明', 1500), image: data.image || null, folder: data.folder || null,
      change_note: data.change_note || '', issue_ids: data.issue_ids || [],
      requirements_version: o.requirements_version || 1,
      requirements: { title: o.title, brief: o.brief, core: o.sidecar.core },
      ai: null,
    };
    if (value.folder) {
      value.folder = folderReference(value.folder);
      if (!value.folder) reject('版本文件夹需要有效的 HTTPS 地址');
    }
    if (value.image && (typeof value.image !== 'string' || value.image.length > 350000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value.image)))
      reject('样稿图片无效');
    db.prepare('INSERT INTO collab_revisions VALUES(?,?,?,?,?,?)').run(id, w.id, number, actor, at, JSON.stringify(value));
    db.prepare('UPDATE collab_workspaces SET version=version+1,updated=? WHERE id=?').run(at, w.id);
    if (!historical) {
      endTodos("workspace=? AND kind='revision_review'", [w.id], 'superseded');
      const todoId = todo({ id: 'revision:' + w.id, owner: w.publisher, role: 'publisher', demand: w.demand,
        workspace: w.id, kind: 'revision_review', object_id: id, title: '新版本 v' + number + ' 待检查' });
      emit('revision.created', { demand: w.demand, workspace: w.id, actor, recipients: participants(w),
        object_id: id, object_version: number, todo_id: todoId });
    }
    return value;
  }
  function lifecycle(o, before, action, actor, b = {}, historical = false) {
    ensureSpaces(o);
    const workspaces = db.prepare('SELECT * FROM collab_workspaces WHERE demand=?').all(o.id);
    const current = workspaces.find(w => w.fulfiller === actor);
    if (action === 'respond' && current && o.mode === 'bounty') {
      const r = o.responses.find(r => r.actor === actor);
      if (!r.revision_id) r.revision_id = addRevision(current, actor, r, o, historical).id;
    }
    if (action === 'deliver' && current) {
      const d = o.deliveries.at(-1);
      d.revision_id = b.revision_id || addRevision(current, actor, d, o, historical).id;
    }
    if (historical) return;
    if (action === 'create' || action === 'publish') {
      emit('demand.' + (action === 'create' ? 'created' : 'published'), { demand: o.id, actor,
        recipients: [{ sub: o.publisher, role: 'publisher' }], object_id: o.id, object_version: o.version });
    }
    for (const w of workspaces) {
      if (['respond', 'deliver', 'entry_update'].includes(action) && w.fulfiller !== actor) continue;
      let target, title, kind;
      if (action === 'respond') { target = w.publisher; title = '新的响应待查看'; kind = 'response_review'; }
      if (action === 'entry_update') { target = w.publisher; title = '参赛作品已更新，待查看'; kind = 'response_review'; }
      if (action === 'award' && w.fulfiller === o.owner) { target = w.fulfiller; title = '已获选，请开始履约'; kind = 'fulfillment'; }
      if (action === 'deliver') {
        endTodos("workspace=? AND kind IN ('fulfillment','revision_review')", [w.id]);
        target = w.publisher; title = '正式交付待验收'; kind = 'acceptance';
      }
      if (action === 'reject' && w.fulfiller === o.owner) {
        endTodos("workspace=? AND kind='acceptance'", [w.id]);
        target = w.fulfiller; title = '交付已退回，请查看修改意见'; kind = 'fulfillment';
      }
      if (['approve', 'rank'].includes(action) && w.fulfiller === o.owner) {
        target = w.publisher; title = '验收已完成，待结单'; kind = 'settlement';
      }
      if (['settle', 'cancel', 'expire'].includes(action)) endTodos('demand=?', [o.id], 'stopped');
      let todoId = null;
      if (target) todoId = todo({ id: kind + ':' + w.id, owner: target,
        role: target === w.publisher ? 'publisher' : 'fulfiller', demand: o.id, workspace: w.id,
        kind, object_id: o.id, title });
      emit('demand.' + action, { demand: o.id, workspace: w.id, actor, recipients: participants(w),
        object_id: o.id, object_version: o.version, state: o.state, todo_id: todoId });
    }
  }

  // The backfill is restart-safe and never emits historical notifications.
  tx(() => {
    for (const o of orders.all()) {
      ensureSpaces(o);
      for (const d of o.deliveries) {
        if (d.revision_id) continue;
        const w = db.prepare('SELECT * FROM collab_workspaces WHERE demand=? AND fulfiller=?').get(o.id, d.actor);
        if (w) d.revision_id = addRevision(w, d.actor, d, o, true).id;
      }
      if (o.mode === 'bounty') for (const r of o.responses) {
        if (r.revision_id) continue;
        const w = db.prepare('SELECT * FROM collab_workspaces WHERE id=?').get(r.workspace_id);
        r.revision_id = addRevision(w, r.actor, r, o, true).id;
      }
      db.prepare('UPDATE orders SET body=? WHERE id=?').run(JSON.stringify(o), o.id);
    }
  });

  function view(u, id) {
    const w = space(u, id), o = orders.order(w.demand);
    const name = sub => auth.db.prepare('SELECT name FROM accounts WHERE sub=?').get(sub)?.name || sub;
    return { ...w, demand_id: w.demand, response_id: w.response, community: origin,
      publisher_name: name(w.publisher), fulfiller_name: name(w.fulfiller),
      task: { id: o.id, title: o.title, brief: o.brief, state: o.state, mode: o.mode, version: o.version, requirements_version: o.requirements_version },
      issues: db.prepare('SELECT body FROM collab_issues WHERE workspace=? ORDER BY rowid').all(id).map(r => JSON.parse(r.body)),
      issue_history: db.prepare('SELECT h.* FROM collab_issue_history h JOIN collab_issues i ON i.id=h.issue WHERE i.workspace=? ORDER BY h.created,h.issue,h.version').all(id)
        .map(h => ({ ...h, body: JSON.parse(h.body) })),
      comments: db.prepare('SELECT body FROM collab_comments WHERE workspace=? ORDER BY rowid').all(id).map(r => JSON.parse(r.body)),
      revisions: db.prepare('SELECT body FROM collab_revisions WHERE workspace=? ORDER BY number').all(id).map(r => JSON.parse(r.body)),
    };
  }
  function issueTodo(issue, w) {
    const owner = issue.state === 'resolved' ? issue.reporter : issue.state === 'needs_input' ? issue.waiting_for : issue.assignee;
    return todo({ id: 'issue:' + issue.id, owner, role: owner === w.publisher ? 'publisher' : 'fulfiller',
      demand: w.demand, workspace: w.id, kind: 'issue', object_id: issue.id,
      title: (issue.state === 'resolved' ? '待复核：' : issue.state === 'needs_input' ? '待补充：' : '待处理：') + issue.title,
      status: issue.state === 'closed' ? 'completed' : 'pending' });
  }
  function createIssue(u, id, b) {
    const w = space(u, id, true);
    return mutation(u, b, ['issue.create', id], () => {
      space(u, id, true);
      const assignee = b.assignee || (u.sub === w.publisher ? w.fulfiller : w.publisher);
      if (![w.publisher, w.fulfiller].includes(assignee)) reject('问题负责人必须是该空间参与者');
      if (b.revision_id && !db.prepare('SELECT 1 FROM collab_revisions WHERE id=? AND workspace=?').get(b.revision_id, id))
        throw failure('NOT_FOUND');
      const issue = { id: randomUUID(), workspace_id: id, title: text(b.title, '问题标题', 160),
        text: text(b.text, '问题内容'), reporter: u.sub, assignee, state: 'open', waiting_for: null,
        revision_id: b.revision_id || null, resolved_revision_id: null, version: 1, created: now(), updated: now() };
      db.prepare('INSERT INTO collab_issues VALUES(?,?,?,?,?,?,?)').run(issue.id, id, u.sub, assignee, issue.state, 1, JSON.stringify(issue));
      db.prepare('INSERT INTO collab_issue_history VALUES(?,?,?,?,?)').run(issue.id, 1, u.sub, issue.created, JSON.stringify(issue));
      const todoId = issueTodo(issue, w);
      emit('issue.created', { demand: w.demand, workspace: id, actor: u.sub, recipients: participants(w),
        object_id: issue.id, object_version: 1, todo_id: todoId });
      return issue;
    });
  }
  function changeIssue(u, id, b) {
    const row = db.prepare('SELECT * FROM collab_issues WHERE id=?').get(id);
    if (!row) throw failure('NOT_FOUND');
    const w = space(u, row.workspace, true);
    return mutation(u, b, ['issue.change', id], () => {
      const issue = JSON.parse(db.prepare('SELECT body FROM collab_issues WHERE id=?').get(id).body);
      expect(b.expected_version, issue.version);
      const state = b.state || issue.state;
      if (!issueStates.has(state)) reject('问题状态无效');
      if (state === 'closed' && u.sub !== issue.reporter) throw failure('ROLE_NOT_GRANTED');
      if (state !== issue.state) {
        const allowed = { open: ['in_progress','needs_input','resolved'], in_progress: ['needs_input','resolved'],
          needs_input: ['in_progress','resolved'], resolved: ['open','closed'], closed: ['open'] }[issue.state];
        if (!allowed.includes(state)) throw failure('INVALID_TRANSITION');
        if (state === 'open' && u.sub !== issue.reporter) throw failure('ROLE_NOT_GRANTED');
      }
      if (b.assignee !== undefined) {
        if (![w.publisher, w.fulfiller].includes(b.assignee)) reject('负责人无效');
        issue.assignee = b.assignee;
      }
      if (b.resolved_revision_id) {
        if (!db.prepare('SELECT 1 FROM collab_revisions WHERE id=? AND workspace=?').get(b.resolved_revision_id, w.id)) throw failure('NOT_FOUND');
        issue.resolved_revision_id = b.resolved_revision_id;
      }
      issue.waiting_for = state === 'needs_input' ? b.waiting_for : null;
      if (state === 'needs_input' && ![w.publisher,w.fulfiller].includes(issue.waiting_for)) reject('请选择需要补充信息的人');
      issue.state = state; issue.version++; issue.updated = now();
      db.prepare('UPDATE collab_issues SET assignee=?,state=?,version=?,body=? WHERE id=?')
        .run(issue.assignee, state, issue.version, JSON.stringify(issue), id);
      db.prepare('INSERT INTO collab_issue_history VALUES(?,?,?,?,?)').run(id, issue.version, u.sub, issue.updated, JSON.stringify(issue));
      const todoId = issueTodo(issue, w);
      emit('issue.changed', { demand: w.demand, workspace: w.id, actor: u.sub, recipients: participants(w),
        object_id: id, object_version: issue.version, todo_id: todoId });
      return issue;
    });
  }
  function comment(u, id, b) {
    const w = space(u, id, true);
    return mutation(u, b, ['comment.create', id], () => {
      if (b.issue_id && !db.prepare('SELECT 1 FROM collab_issues WHERE id=? AND workspace=?').get(b.issue_id, id)) throw failure('NOT_FOUND');
      const value = { id: randomUUID(), workspace_id: id, issue_id: b.issue_id || null, author: u.sub,
        text: text(b.text, '留言'), created: now(), ai: null };
      db.prepare('INSERT INTO collab_comments VALUES(?,?,?,?,?,?)').run(value.id, id, value.issue_id, u.sub, value.created, JSON.stringify(value));
      let todoId = null;
      if (b.request_reply === true || b.request_reply === 'yes') {
        const owner = u.sub === w.publisher ? w.fulfiller : w.publisher;
        todoId = todo({ id: 'reply:' + value.id, owner, role: owner === w.publisher ? 'publisher' : 'fulfiller',
          demand: w.demand, workspace: id, kind: 'reply', object_id: value.id, title: '空间留言待回复' });
      }
      if (b.reply_to) {
        const previous = db.prepare('SELECT workspace,author FROM collab_comments WHERE id=?').get(b.reply_to);
        if (!previous || previous.workspace !== id) throw failure('NOT_FOUND');
        endTodos("id=? AND owner=?", ['reply:' + b.reply_to, u.sub]);
        value.reply_to = b.reply_to;
        db.prepare('UPDATE collab_comments SET body=? WHERE id=?').run(JSON.stringify(value), value.id);
      }
      emit('comment.created', { demand: w.demand, workspace: id, actor: u.sub, recipients: participants(w),
        object_id: value.id, object_version: 1, todo_id: todoId });
      return value;
    });
  }
  function revision(u, id, b) {
    const w = space(u, id, true);
    if (u.sub !== w.fulfiller || role(u) !== 'fulfiller') throw failure('ROLE_NOT_GRANTED');
    return mutation(u, b, ['revision.create', id], () => {
      const current = space(u, id, true);
      expect(b.expected_version, current.version);
      const o = orders.order(w.demand);
      const issueIds = b.issue_ids || [];
      if (!Array.isArray(issueIds) || issueIds.length > 50 || issueIds.some(issue => !db.prepare('SELECT 1 FROM collab_issues WHERE id=? AND workspace=?').get(issue, id)))
        reject('版本关联的问题无效');
      const value = addRevision(w, u.sub, { ...b, change_note: text(b.change_note || '提交版本', '修改说明', 1500), issue_ids: [...new Set(issueIds)] }, o);
      return { ...value, workspace_version: current.version + 1 };
    });
  }
  async function submitEntry(u, id, b) {
    const w = space(u, id, true);
    if (u.sub !== w.fulfiller || role(u) !== 'fulfiller') throw failure('ROLE_NOT_GRANTED');
    integer(b.expected_version, 1, Number.MAX_SAFE_INTEGER, '任务版本');
    if (!b.revision_id) reject('请选择要提交的参赛版本');
    return orders.action(w.demand, u, 'entry_update', b, keyOf(b), () => { space(u, id, true); });
  }
  function listTodos(u, includeDone = false) {
    const r = account(u);
    return db.prepare('SELECT * FROM collab_todos WHERE owner=? AND role=?' + (includeDone ? '' : " AND status='pending'") + ' ORDER BY updated DESC,id')
      .all(u.sub, r).filter(t => {
        try { if (t.workspace) space(u, t.workspace); else if (t.demand) demandAccess(u, t.demand); return true; }
        catch { return false; }
      });
  }
  function completeTodo(u, id, b) {
    account(u);
    const t = listTodos(u, true).find(t => t.id === id);
    if (!t) throw failure('NOT_FOUND');
    if (!['reply','response_review','revision_review','information'].includes(t.kind))
      reject('请通过对应的问题或正式业务操作处理此待办', 409);
    return mutation(u, b, ['todo.complete', id], () => {
      const current = db.prepare('SELECT * FROM collab_todos WHERE id=?').get(id);
      expect(b.expected_version, current.version);
      endTodos('id=?', [id]);
      const result = db.prepare('SELECT * FROM collab_todos WHERE id=?').get(id);
      emit('todo.completed', { demand: current.demand, workspace: current.workspace, actor: u.sub,
        recipients: [{ sub: u.sub, role: role(u) }], object_id: id, object_version: result.version });
      return result;
    });
  }
  function read(u, id) {
    account(u);
    const w = db.prepare('SELECT * FROM collab_workspaces WHERE id=?').get(id);
    const t = listTodos(u, true).find(t => t.id === id);
    if (w) space(u, id); else if (!t) throw failure('NOT_FOUND');
    const at = now();
    db.prepare('INSERT INTO collab_read_receipts VALUES(?,?,?) ON CONFLICT(sub,object_id) DO UPDATE SET read_at=excluded.read_at').run(u.sub, id, at);
    return { object_id: id, read_at: at };
  }
  const syncState = () => db.prepare('SELECT * FROM collab_sync_state WHERE id=1').get();
  const high = () => db.prepare('SELECT COALESCE(MAX(seq),0) AS n FROM collab_events').get().n;
  const encode = (seq) => Buffer.from(JSON.stringify([syncState().epoch, seq])).toString('base64url');
  function decode(cursor) {
    if (!cursor) return 0;
    try {
      const [epoch,seq] = JSON.parse(Buffer.from(cursor, 'base64url').toString());
      const state = syncState();
      if (epoch !== state.epoch || !Number.isSafeInteger(seq) || seq < state.floor || seq > Math.max(high(), state.floor))
        throw Error();
      return seq;
    } catch { throw failure('CURSOR_EXPIRED'); }
  }
  function snapshot(u) {
    account(u);
    return tx(() => {
      const workspaces = db.prepare('SELECT * FROM collab_workspaces WHERE ' + (role(u) === 'publisher' ? 'publisher' : 'fulfiller') + '=? ORDER BY updated DESC,created DESC,id').all(u.sub)
        .map(w => view(u, w.id));
      const owned = orders.all().filter(o => role(u) === 'publisher' ? o.publisher === u.sub : o.responses.some(r => r.actor === u.sub));
      return { community: origin, actor: u.sub, role: role(u), cursor: encode(Math.max(high(), syncState().floor)),
        tasks: owned.map(o => orders.visible(o, u.sub)), workspaces, todos: listTodos(u), generated_at: now() };
    });
  }
  function events(u, { cursor, limit = 100 } = {}) {
    account(u);
    const since = decode(cursor), count = integer(limit, 1, 200, '取件数量');
    if (!cursor && syncState().floor > 0) throw failure('CURSOR_EXPIRED');
    const rows = db.prepare('SELECT * FROM collab_events WHERE seq>? ORDER BY seq LIMIT 1000').all(since);
    let position = since;
    const items = [];
    for (const e of rows) {
      position = e.seq;
      if (!db.prepare('SELECT 1 FROM collab_recipients WHERE event=? AND sub=? AND role=?').get(e.id, u.sub, role(u))) continue;
      try { if (e.workspace) space(u, e.workspace); else if (e.demand) demandAccess(u, e.demand); }
      catch { continue; }
      items.push({ id: e.id, kind: e.kind, demand_id: e.demand, workspace_id: e.workspace, actor: e.actor,
        created: e.created, ...JSON.parse(e.body) });
      if (items.length === count) break;
    }
    return { items, cursor: encode(position), has_more: position < high() };
  }
  function acknowledge(u, b) {
    const r = account(u), device = text(b.device, '设备标识', 100), position = decode(text(b.cursor, '同步位置', 1000));
    db.prepare(`INSERT INTO collab_consumers VALUES(?,?,?,?,?) ON CONFLICT(sub,role,device) DO UPDATE SET
      cursor=max(cursor,excluded.cursor),updated=excluded.updated`).run(u.sub, r, device, position, now());
    return { device, cursor: encode(db.prepare('SELECT cursor FROM collab_consumers WHERE sub=? AND role=? AND device=?').get(u.sub,r,device).cursor) };
  }
  function commandResult(u,key) {
    const r=account(u);text(key,'原操作标识',100);
    const row=db.prepare('SELECT request,result FROM commands WHERE sub=? AND key=?').get(u.sub,key);
    if(!row)return {key,found:false,state:'not_recorded'};
    const request=JSON.parse(row.request),result=JSON.parse(row.result);
    if(request[0]===origin){
      if(request[1]!==r)throw failure('NOT_FOUND');
      const workspace=result.workspace_id||result.workspace;
      if(workspace)space(u,workspace);
    }else if(request[0]==='create'){
      if(r!=='publisher')throw failure('NOT_FOUND');demandAccess(u,result.id);
    }else if(['respond','deliver','entry_update','publish','award','rank','reject','approve','settle','cancel','expire'].includes(request[1])){
      if(r!==(['respond','deliver','entry_update'].includes(request[1])?'fulfiller':'publisher'))throw failure('NOT_FOUND');
      demandAccess(u,request[0]);
    }else throw failure('NOT_FOUND');
    return {key,found:true,state:'recorded',result};
  }
  function prune(before) {
    if (!Number.isFinite(Date.parse(before))) reject('保留时间无效');
    return tx(() => {
      const cut = db.prepare('SELECT COALESCE(MAX(seq),0) AS n FROM collab_events WHERE created<?').get(before).n;
      db.prepare('DELETE FROM collab_recipients WHERE event IN (SELECT id FROM collab_events WHERE seq<=?)').run(cut);
      db.prepare('DELETE FROM collab_events WHERE seq<=?').run(cut);
      db.prepare('UPDATE collab_sync_state SET floor=max(floor,?) WHERE id=1').run(cut);
      return { floor: cut };
    });
  }
  orders.observe(lifecycle);
  return { view, space, snapshot, events, acknowledge, read, createIssue, changeIssue, comment, revision,
    listTodos, completeTodo, submitEntry, lifecycle, emit, todo, prune, commandResult,
    subscribe(listener){listeners.add(listener);return()=>listeners.delete(listener)} };
}
