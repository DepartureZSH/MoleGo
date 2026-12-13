import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync, chmodSync } from 'node:fs';
import path from 'node:path';

// A local projection belongs to a community and role. It never executes Agent work.
export class LocalSync {
  constructor({ filename, community, role, api, device }) {
    if (!['publisher','fulfiller'].includes(role)) throw Error('Invalid client role');
    if (!filename || !community || !api) throw Error('Local sync requires a file, community and API');
    mkdirSync(path.dirname(path.resolve(filename)),{recursive:true,mode:0o700});
    this.db=new DatabaseSync(filename);
    chmodSync(filename,0o600);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS client_meta(name TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS client_connections(community TEXT NOT NULL,role TEXT NOT NULL,actor TEXT,
        cursor TEXT,status TEXT NOT NULL,last_sync TEXT,last_error TEXT,PRIMARY KEY(community,role));
      CREATE TABLE IF NOT EXISTS client_projection(community TEXT NOT NULL,role TEXT NOT NULL,kind TEXT NOT NULL,
        id TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(community,role,kind,id));
      CREATE TABLE IF NOT EXISTS client_inbox(community TEXT NOT NULL,role TEXT NOT NULL,event TEXT NOT NULL,
        body TEXT NOT NULL,applied INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(community,role,event));
      CREATE TABLE IF NOT EXISTS client_drafts(id TEXT PRIMARY KEY,community TEXT NOT NULL,role TEXT NOT NULL,
        actor TEXT NOT NULL,body TEXT NOT NULL,status TEXT NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS client_draft_results(draft TEXT PRIMARY KEY,result TEXT,error TEXT);
      CREATE UNIQUE INDEX IF NOT EXISTS client_draft_keys ON client_drafts(community,role,actor,json_extract(body,'$.key'));
    `);
    const version=this.db.prepare("SELECT value FROM client_meta WHERE name='schema'").get()?.value;
    if (version && version!=='1') { this.db.close(); throw Error('Local client database requires a compatible version'); }
    this.db.prepare("INSERT OR IGNORE INTO client_meta VALUES('schema','1')").run();
    this.db.prepare("INSERT OR IGNORE INTO client_meta VALUES('device',?)").run(device||randomUUID());
    this.device=device||this.db.prepare("SELECT value FROM client_meta WHERE name='device'").get().value;
    this.community=community;this.role=role;this.api=api;
    this.db.prepare("INSERT OR IGNORE INTO client_connections(community,role,status) VALUES(?,?,'not_connected')").run(community,role);
  }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const value=fn();this.db.exec('COMMIT');return value; }
    catch(error) {this.db.exec('ROLLBACK');throw error;}
  }
  connection() {
    return this.db.prepare('SELECT * FROM client_connections WHERE community=? AND role=?').get(this.community,this.role);
  }
  read() {
    const context=this.db.prepare('SELECT value FROM client_meta WHERE name=?').get('context:'+this.community+':'+this.role);
    const result={...this.connection(),device:this.device,context:context?JSON.parse(context.value):{},tasks:[],workspaces:[],todos:[]};
    for(const row of this.db.prepare('SELECT kind,body FROM client_projection WHERE community=? AND role=? ORDER BY rowid').all(this.community,this.role))
      result[row.kind].push(JSON.parse(row.body));
    const follows=this.db.prepare('SELECT value FROM client_meta WHERE name=?').get('follows:'+this.community+':'+this.role+':'+result.actor);
    const selected=follows?JSON.parse(follows.value):{all:true,ids:[]};
    result.follow_all=selected.all;result.followed_task_ids=selected.all?result.tasks.map(t=>t.id):selected.ids;
    return result;
  }
  follow({all,ids=[]}) {
    const current=this.read();
    if(!current.actor||typeof all!=='boolean'||!Array.isArray(ids)||ids.some(id=>!current.tasks.some(t=>t.id===id)))
      throw Object.assign(Error('请从当前账号的任务中选择跟进范围'),{status:400});
    this.db.prepare('INSERT INTO client_meta VALUES(?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value')
      .run('follows:'+this.community+':'+this.role+':'+current.actor,JSON.stringify({all,ids:[...new Set(ids)]}));
    return this.read();
  }
  apply(snapshot,cursor) {
    if(snapshot.community!==this.community||snapshot.role!==this.role||!snapshot.actor||
      !Array.isArray(snapshot.tasks)||!Array.isArray(snapshot.workspaces)||!Array.isArray(snapshot.todos))
      throw Object.assign(new Error('社区返回的账号或角色与本地客户端不一致'),{status:403});
    const previousActor=this.connection().actor;
    this.transaction(()=>{
      this.db.prepare('DELETE FROM client_projection WHERE community=? AND role=?').run(this.community,this.role);
      for(const kind of ['tasks','workspaces','todos'])for(const item of snapshot[kind])
        this.db.prepare('INSERT INTO client_projection VALUES(?,?,?,?,?)').run(this.community,this.role,kind,item.id,JSON.stringify(item));
      this.db.prepare('UPDATE client_inbox SET applied=1 WHERE community=? AND role=?').run(this.community,this.role);
      this.db.prepare('INSERT INTO client_meta VALUES(?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value')
        .run('context:'+this.community+':'+this.role,JSON.stringify(snapshot.context||{}));
      this.db.prepare("UPDATE client_connections SET actor=?,cursor=?,status='ack_pending',last_sync=?,last_error=NULL WHERE community=? AND role=?")
        .run(snapshot.actor,cursor,new Date().toISOString(),this.community,this.role);
    });
    if(previousActor&&previousActor!==snapshot.actor)this.watchController?.abort();
  }
  async sync({fresh=false}={}) {
    if(this.closed||this.closing)throw Error('Local sync is closed');
    // A command may commit while a background pull holds an older snapshot.
    // Wait for that pull, then start one whose read follows the command.
    if(fresh&&this.running){await this.running.catch(()=>{});return this.sync();}
    if(this.running)return this.running;
    this.running=this.pull().then(value=>{this.ensureWatch?.();return value}).finally(()=>{this.running=null});
    return this.running;
  }
  async pull() {
    try {
      const previous=this.connection();
      let cursor, snapshot;
      if(!previous.cursor) {
        snapshot=await this.api.snapshot();cursor=snapshot.cursor;
      } else {
        let batch;
        try { batch=await this.api.events(previous.cursor); }
        catch(error) {
          if(error.status!==410)throw error;
          snapshot=await this.api.snapshot();cursor=snapshot.cursor;
        }
        if(batch) {
          this.transaction(()=>{
            for(const event of batch.items)
              this.db.prepare('INSERT OR IGNORE INTO client_inbox VALUES(?,?,?,?,0)')
                .run(this.community,this.role,event.id,JSON.stringify(event));
          });
          // Preserve the event cursor: a later snapshot may include newer state whose events still need delivery.
          snapshot=await this.api.snapshot();cursor=batch.cursor;
        }
      }
      this.apply(snapshot,cursor);
      await this.api.acknowledge(this.device,cursor);
      this.db.prepare("UPDATE client_connections SET status='connected',last_error=NULL WHERE community=? AND role=?").run(this.community,this.role);
      return this.read();
    } catch(error) {
      const status=error.status===401?'login_required':error.status===403?'revoked':'offline';
      this.transaction(()=>{
        if(['login_required','revoked'].includes(status)) {
          this.db.prepare('DELETE FROM client_projection WHERE community=? AND role=?').run(this.community,this.role);
          this.db.prepare('DELETE FROM client_meta WHERE name=?').run('context:'+this.community+':'+this.role);
        }
        this.db.prepare('UPDATE client_connections SET status=?,last_error=? WHERE community=? AND role=?')
          .run(status,String(error.message).slice(0,300),this.community,this.role);
      });
      throw error;
    }
  }
  start({intervalMs=2000,onSync=()=>{},onError=()=>{}}={}) {
    if(!Number.isInteger(intervalMs)||intervalMs<250||intervalMs>300000)throw Error('Sync interval must be between 250 and 300000 ms');
    if(this.timer)return;
    const watch=()=>{
      if(this.closing||this.closed||this.watching||!this.api.watch||Date.now()<(this.nextWatch||0))return;
      const cursor=this.connection().cursor;if(!cursor)return;
      this.watchController=new AbortController();const signal=this.watchController.signal;
      this.watching=this.api.watch(cursor,{signal,onChange:()=>this.sync().then(onSync,onError)})
        .catch(()=>{if(!signal.aborted&&!this.closing)return this.sync().then(onSync,onError)})
        .finally(()=>{this.watching=null;this.nextWatch=Date.now()+5000});
    };
    const tick=()=>this.sync().then(value=>{onSync(value);watch()},onError);
    this.ensureWatch=watch;
    tick();this.timer=setInterval(tick,intervalMs);this.timer.unref();
  }
  saveDraft({kind,workspace_id=null,data={},route=null,key=randomUUID()}) {
    if(!['issue','comment','revision','task','command'].includes(kind))throw Error('Unsupported local draft');
    const actor=this.connection().actor;
    if(!actor)throw Error('请先登录并同步本方任务');
    if(typeof key!=='string'||!key||key.length>100)throw Error('Invalid local operation key');
    const existing=this.db.prepare("SELECT body FROM client_drafts WHERE community=? AND role=? AND actor=? AND json_extract(body,'$.key')=?")
      .get(this.community,this.role,actor,key);
    if(existing) {
      const previous=JSON.parse(existing.body);
      if(JSON.stringify([previous.kind,previous.workspace_id,previous.route,previous.data])!==JSON.stringify([kind,workspace_id,route,data]))
        throw Object.assign(Error('同一操作标识对应的内容已改变，请重新确认'),{status:409});
      return previous;
    }
    const id=randomUUID(),at=new Date().toISOString();
    const draft={id,kind,workspace_id,route,data,key};
    this.db.prepare("INSERT INTO client_drafts VALUES(?,?,?,?,?,'draft',?,?)")
      .run(id,this.community,this.role,actor,JSON.stringify(draft),at,at);
    return draft;
  }
  drafts() {
    const actor=this.connection().actor;
    if(!actor)return [];
    return this.db.prepare('SELECT d.body,d.status,d.updated,r.result,r.error FROM client_drafts d LEFT JOIN client_draft_results r ON r.draft=d.id WHERE d.community=? AND d.role=? AND d.actor=? ORDER BY d.created,d.id')
      .all(this.community,this.role,actor).map(r=>({...JSON.parse(r.body),status:r.status,updated:r.updated,result:r.result?JSON.parse(r.result):null,error:r.error}));
  }
  async sendDraft(id,dispatch) {
    if(this.closed||this.closing)throw Error('Local sync is closed');
    const draft=this.drafts().find(d=>d.id===id);
    if(!draft||draft.status==='discarded')throw Object.assign(Error('草稿不存在或不属于当前账号'),{status:404});
    if(draft.status==='sent')return draft.result;
    this.sending??=new Map();
    if(this.sending.has(id))return this.sending.get(id);
    const execute=async()=>{
      this.db.prepare("UPDATE client_drafts SET status='submitting',updated=? WHERE id=?").run(new Date().toISOString(),id);
      try {
        const fields={...draft.data,key:draft.key};
        const methods={issue:()=>this.api.createIssue(draft.workspace_id,fields),comment:()=>this.api.comment(draft.workspace_id,fields),
          revision:()=>this.api.revision(draft.workspace_id,fields),task:()=>this.api.createTask(fields)};
        const result=await (dispatch?dispatch(draft,fields):methods[draft.kind]?.());
        if(result===undefined)throw Error('Unsupported local draft dispatch');
        this.transaction(()=>{
          this.db.prepare('INSERT INTO client_draft_results VALUES(?,?,NULL) ON CONFLICT(draft) DO UPDATE SET result=excluded.result,error=NULL').run(id,JSON.stringify(result));
          this.db.prepare("UPDATE client_drafts SET status='sent',updated=? WHERE id=?").run(new Date().toISOString(),id);
        });
        return result;
      } catch(error) {
        const state=error.status&&error.status<500?'failed':'uncertain';
        this.transaction(()=>{
          this.db.prepare('INSERT INTO client_draft_results VALUES(?,NULL,?) ON CONFLICT(draft) DO UPDATE SET error=excluded.error').run(id,String(error.message).slice(0,500));
          this.db.prepare('UPDATE client_drafts SET status=?,updated=? WHERE id=?').run(state,new Date().toISOString(),id);
        });
        throw error;
      }
    };
    const pending=execute().finally(()=>this.sending.delete(id));
    this.sending.set(id,pending);
    return pending;
  }
  discardDraft(id) {
    const draft=this.drafts().find(d=>d.id===id);
    if(!draft||draft.status==='submitting')throw Object.assign(Error('当前草稿不可移除'),{status:409});
    this.db.prepare("UPDATE client_drafts SET status='discarded',updated=? WHERE id=?").run(new Date().toISOString(),id);
  }
  clear() {
    this.transaction(()=>{
      for(const table of ['client_projection','client_inbox'])this.db.prepare('DELETE FROM '+table+' WHERE community=? AND role=?').run(this.community,this.role);
      this.db.prepare('DELETE FROM client_meta WHERE name=?').run('context:'+this.community+':'+this.role);
      this.db.prepare("UPDATE client_connections SET actor=NULL,cursor=NULL,status='login_required',last_error=NULL WHERE community=? AND role=?").run(this.community,this.role);
    });
  }
  async close() {
    if(this.closed)return;
    this.closing=true;
    clearInterval(this.timer);this.timer=null;
    this.watchController?.abort();
    await this.watching?.catch(()=>{});
    await this.running?.catch(()=>{});
    await Promise.allSettled(this.sending?.values()||[]);
    this.closed=true;this.db.close();
  }
}
