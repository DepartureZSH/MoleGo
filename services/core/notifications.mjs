import { randomUUID, createHash } from 'node:crypto';
import {migrateSchema} from '../migrations.mjs';
import { failure } from '@ownwe/schema';
import { reject } from '../../packages/sdk/lifecycle.mjs';

const categories=['issue','reply','version','business'];
const category=t=>t.kind==='issue'?'issue':t.kind==='reply'?'reply':t.kind==='revision_review'?'version':'business';
const integer=(v,min,max,label)=>{const n=Number(v);if(!Number.isSafeInteger(n)||n<min||n>max)reject(label+'无效');return n};
const bool=v=>v===true||v==='yes';
const minutes=v=>{if(v===''||v===null||v===undefined)return null;if(!/^\d{2}:\d{2}$/.test(v))reject('免打扰时间无效');const [h,m]=v.split(':').map(Number);if(h>23||m>59)reject('免打扰时间无效');return h*60+m};

// The durable event log is the input. No browser, local Client, or model is needed to run this worker.
export function notifications({db,auth,collab,origin,plugin=null,clock=Date.now,intervalMs=1000,autoStart=true}) {
  if(!Number.isInteger(intervalMs)||intervalMs<100||intervalMs>60000)throw Error('通知轮询间隔须为 100 至 60000 毫秒');
  migrateSchema(db,'notifications',[`
    CREATE TABLE IF NOT EXISTS notify_preferences(owner TEXT NOT NULL,role TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(owner,role));
    CREATE TABLE IF NOT EXISTS notify_bindings(id TEXT PRIMARY KEY,owner TEXT NOT NULL,role TEXT NOT NULL,channel TEXT NOT NULL,
      target TEXT NOT NULL,version INTEGER NOT NULL,enabled INTEGER NOT NULL,verified_at TEXT,created TEXT NOT NULL,UNIQUE(owner,role,channel));
    CREATE TABLE IF NOT EXISTS notify_jobs(id TEXT PRIMARY KEY,event TEXT,owner TEXT NOT NULL,role TEXT NOT NULL,binding TEXT NOT NULL,
      binding_version INTEGER NOT NULL,todo TEXT,todo_version INTEGER,round INTEGER NOT NULL,kind TEXT NOT NULL,status TEXT NOT NULL,
      next_attempt INTEGER NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,lease TEXT,lease_until INTEGER,provider_id TEXT,error TEXT,
      created TEXT NOT NULL,updated TEXT NOT NULL,accepted_at TEXT,UNIQUE(binding,todo,todo_version,round));
    CREATE INDEX IF NOT EXISTS notify_due ON notify_jobs(status,next_attempt);
    CREATE TABLE IF NOT EXISTS notify_attempts(id TEXT PRIMARY KEY,job TEXT NOT NULL,started TEXT NOT NULL,finished TEXT,status TEXT NOT NULL,provider_id TEXT,error TEXT);
    CREATE TABLE IF NOT EXISTS notify_state(id INTEGER PRIMARY KEY CHECK(id=1),cursor INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS notify_channel_rate(binding TEXT PRIMARY KEY,last_attempt INTEGER NOT NULL);
    INSERT OR IGNORE INTO notify_state VALUES(1,0);
  `]);
  let timer,running,closed=false;
  const iso=()=>new Date(clock()).toISOString();
  const role=u=>auth.role(u);
  const authorize=u=>{const r=role(u);if(!['publisher','fulfiller'].includes(r))throw failure('ROLE_NOT_GRANTED');auth.access(u,r);return r};
  const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}};
  const defaults=()=>({enabled:false,mode:'immediate',digest_minutes:60,timezone:'Asia/Shanghai',quiet_start:null,quiet_end:null,
    remind_minutes:0,remind_max:3,types:[...categories],summary:false});
  const prefs=(owner,r)=>{const row=db.prepare('SELECT body FROM notify_preferences WHERE owner=? AND role=?').get(owner,r);return row?{...defaults(),...JSON.parse(row.body)}:defaults()};
  const binding=(owner,r)=>db.prepare("SELECT * FROM notify_bindings WHERE owner=? AND role=? AND channel='email'").get(owner,r);
  const account=(owner,r)=>{const row=auth.db.prepare('SELECT * FROM accounts WHERE sub=?').get(owner);return row?{...row,client:r,scope:r}:null};
  function allowed(todo) {
    try {const u=account(todo.owner,todo.role);return u&&collab.listTodos(u).some(t=>t.id===todo.id&&t.version===todo.version)}catch{return false}
  }
  function currentBinding(b) {
    return b&&b.target===auth.db.prepare('SELECT email FROM accounts WHERE sub=?').get(b.owner)?.email;
  }
  function mutation(u,b,operation,fn) {
    const r=authorize(u);
    if(typeof b.key!=='string'||!b.key||b.key.length>100)reject('需要请求编号');
    const request=JSON.stringify([origin,r,'notifications',operation,b]);
    return tx(()=>{
      const previous=db.prepare('SELECT request,result FROM commands WHERE sub=? AND key=?').get(u.sub,b.key);
      if(previous){if(previous.request!==request)throw failure('CONFLICT');return JSON.parse(previous.result)}
      const result=fn();db.prepare('INSERT INTO commands VALUES(?,?,?,?)').run(u.sub,b.key,request,JSON.stringify(result));return result;
    });
  }
  function state(u) {
    const r=authorize(u),b=binding(u.sub,r);
    return {available:!!plugin,channel:'email',email:u.email,preferences:prefs(u.sub,r),binding:b?{...b,current:!!currentBinding(b)}:null,
      jobs:db.prepare('SELECT id,kind,todo,status,attempts,next_attempt,provider_id,error,created,updated,accepted_at FROM notify_jobs WHERE owner=? AND role=? ORDER BY created DESC,rowid DESC LIMIT 100').all(u.sub,r),
      attempts:db.prepare('SELECT a.* FROM notify_attempts a JOIN notify_jobs j ON j.id=a.job WHERE j.owner=? AND j.role=? ORDER BY a.started DESC,a.id LIMIT 100').all(u.sub,r)};
  }
  function quietUntil(p,at) {
    if(p.quiet_start===null||p.quiet_end===null)return at;
    const format=new Intl.DateTimeFormat('en-GB',{timeZone:p.timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    const isQuiet=time=>{
      const parts=format.formatToParts(new Date(time)),h=Number(parts.find(p=>p.type==='hour').value),m=Number(parts.find(p=>p.type==='minute').value),n=h*60+m;
      return p.quiet_start<p.quiet_end?n>=p.quiet_start&&n<p.quiet_end:n>=p.quiet_start||n<p.quiet_end;
    };
    let next=at;for(let n=0;n<2880&&isQuiet(next);n++)next=Math.floor(next/60000)*60000+60000;
    return next;
  }
  function scheduled(p,at=clock()) {
    const base=p.mode==='digest'?Math.ceil((at+1)/(p.digest_minutes*60000))*p.digest_minutes*60000:at;
    return quietUntil(p,base);
  }
  function enqueue(todo,b,event=null,round=0,at) {
    const p=prefs(todo.owner,todo.role);
    if(!plugin||!p.enabled||!p.types.includes(category(todo))||!b?.enabled||!b.verified_at||!currentBinding(b)||!allowed(todo))return;
    db.prepare(`INSERT OR IGNORE INTO notify_jobs(id,event,owner,role,binding,binding_version,todo,todo_version,round,kind,status,next_attempt,created,updated)
      VALUES(?,?,?,?,?,?,?,?,?,'task','queued',?,?,?) ON CONFLICT(binding,todo,todo_version,round) DO UPDATE SET
      status='queued',next_attempt=excluded.next_attempt,error=NULL,updated=excluded.updated,binding_version=excluded.binding_version
      WHERE notify_jobs.status='cancelled'`).run(randomUUID(),event,todo.owner,todo.role,b.id,b.version,todo.id,todo.version,round,at??scheduled(p),iso(),iso());
  }
  function setPreferences(u,b) {
    return mutation(u,b,'preferences',()=>{
      const r=role(u),previous=prefs(u.sub,r),next={...previous};
      if(b.enabled!==undefined)next.enabled=bool(b.enabled);
      if(next.enabled&&(!plugin||!binding(u.sub,r)?.enabled||!binding(u.sub,r)?.verified_at||!currentBinding(binding(u.sub,r))))reject('请先完成本人邮箱测试与启用',409);
      if(b.mode!==undefined){if(!['immediate','digest'].includes(b.mode))reject('提醒方式无效');next.mode=b.mode}
      if(b.digest_minutes!==undefined)next.digest_minutes=integer(b.digest_minutes,5,1440,'摘要间隔');
      if(b.remind_minutes!==undefined){next.remind_minutes=integer(b.remind_minutes,0,10080,'重复提醒间隔');if(next.remind_minutes&&next.remind_minutes<15)reject('重复提醒至少间隔 15 分钟')}
      if(b.remind_max!==undefined)next.remind_max=integer(b.remind_max,1,10,'重复提醒次数');
      if(b.timezone!==undefined){try{new Intl.DateTimeFormat('en',{timeZone:b.timezone}).format()}catch{reject('时区无效')}next.timezone=b.timezone}
      if(b.quiet_start!==undefined||b.quiet_end!==undefined){next.quiet_start=minutes(b.quiet_start);next.quiet_end=minutes(b.quiet_end);if((next.quiet_start===null)!==(next.quiet_end===null)||next.quiet_start!==null&&next.quiet_start===next.quiet_end)reject('请设置不同的免打扰开始和结束时间')}
      if(b.types!==undefined||b.types_present==='yes'){if(!Array.isArray(b.types||[])||(b.types||[]).some(t=>!categories.includes(t)))reject('提醒类型无效');next.types=[...new Set(b.types||[])]}
      if(b.summary!==undefined)next.summary=bool(b.summary);
      db.prepare('INSERT INTO notify_preferences VALUES(?,?,?) ON CONFLICT(owner,role) DO UPDATE SET body=excluded.body').run(u.sub,r,JSON.stringify(next));
      if(!next.enabled)db.prepare("UPDATE notify_jobs SET status='cancelled',error='NOTIFICATIONS_DISABLED',updated=? WHERE owner=? AND role=? AND kind='task' AND status IN ('queued','retry')").run(iso(),u.sub,r);
      else {
        db.prepare("UPDATE notify_jobs SET next_attempt=?,updated=? WHERE owner=? AND role=? AND kind='task' AND status IN ('queued','retry')").run(scheduled(next),iso(),u.sub,r);
        for(const todo of collab.listTodos(u))enqueue(todo,binding(u.sub,r),'preferences-enabled');
      }
      return {preferences:next};
    });
  }
  function test(u,b) {
    return mutation(u,b,'test',()=>{
      if(!plugin)reject('社区尚未配置邮件通知插件',503);
      const r=role(u),old=binding(u.sub,r),at=iso();
      if(old&&currentBinding(old)){
        const recent=db.prepare("SELECT 1 FROM notify_jobs WHERE binding=? AND kind='test' AND created>? LIMIT 1").get(old.id,new Date(clock()-60000).toISOString());
        if(recent)reject('请稍后再发送测试邮件',429);
      }
      const id=old?.id||randomUUID(),version=old&&!currentBinding(old)?old.version+1:old?.version||1;
      db.prepare(`INSERT INTO notify_bindings VALUES(?,?,?,'email',?,?,0,NULL,?) ON CONFLICT(owner,role,channel) DO UPDATE SET
        target=excluded.target,version=excluded.version,enabled=CASE WHEN notify_bindings.target=excluded.target THEN notify_bindings.enabled ELSE 0 END,
        verified_at=CASE WHEN notify_bindings.target=excluded.target THEN notify_bindings.verified_at ELSE NULL END`).run(id,u.sub,r,u.email,version,at);
      const job=randomUUID();
      db.prepare(`INSERT INTO notify_jobs(id,owner,role,binding,binding_version,round,kind,status,next_attempt,created,updated) VALUES(?,?,?,?,?,0,'test','queued',?,?,?)`).run(job,u.sub,r,id,version,clock(),at,at);
      return {id:job,binding_id:id,status:'queued'};
    });
  }
  function enableBinding(u,b) {
    return mutation(u,b,'binding',()=>{
      const row=binding(u.sub,role(u));if(!row||row.id!==b.binding_id||!currentBinding(row))throw failure('NOT_FOUND');
      const enabled=bool(b.enabled);
      if(enabled){
        if(!plugin||b.received!=='yes'&&b.received!==true)reject('请确认本人已收到测试邮件');
        if(!db.prepare("SELECT 1 FROM notify_jobs WHERE binding=? AND binding_version=? AND kind='test' AND status='accepted'").get(row.id,row.version))reject('尚无测试邮件受理回执',409);
      }
      db.prepare('UPDATE notify_bindings SET enabled=?,verified_at=? WHERE id=?').run(Number(enabled),enabled?iso():row.verified_at,row.id);
      if(!enabled)db.prepare("UPDATE notify_jobs SET status='cancelled',error='CHANNEL_DISABLED',updated=? WHERE binding=? AND status IN ('queued','retry')").run(iso(),row.id);
      return {binding_id:row.id,enabled};
    });
  }
  function retry(u,id,b) {
    return mutation(u,b,['retry',id],()=>{
      const job=db.prepare('SELECT * FROM notify_jobs WHERE id=? AND owner=? AND role=?').get(id,u.sub,role(u));
      if(!job)throw failure('NOT_FOUND');
      if(!['dead','uncertain'].includes(job.status))reject('此记录不需要人工重试',409);
      db.prepare("UPDATE notify_jobs SET status='retry',next_attempt=?,attempts=0,lease=NULL,lease_until=NULL,error=NULL,updated=? WHERE id=?").run(clock(),iso(),id);
      return {id,status:'retry'};
    });
  }
  function ingest() {
    return tx(()=>{
      const previous=db.prepare('SELECT cursor FROM notify_state WHERE id=1').get().cursor;
      const rows=db.prepare('SELECT * FROM collab_events WHERE seq>? ORDER BY seq LIMIT 500').all(previous);
      for(const event of rows){
        const body=JSON.parse(event.body),ids=body.todo_ids||[body.todo_id];
        for(const id of ids.filter(Boolean)){
          const todo=db.prepare("SELECT * FROM collab_todos WHERE id=? AND status='pending'").get(id);
          const last=db.prepare(`SELECT id FROM collab_events WHERE json_extract(body,'$.todo_id')=? OR
            EXISTS(SELECT 1 FROM json_each(collab_events.body,'$.todo_ids') WHERE value=?) ORDER BY seq DESC LIMIT 1`).get(id,id);
          if(todo&&last?.id===event.id&&event.actor!==todo.owner)enqueue(todo,binding(todo.owner,todo.role),event.id);
        }
      }
      if(rows.length)db.prepare('UPDATE notify_state SET cursor=? WHERE id=1').run(rows.at(-1).seq);
    });
  }
  function reconcile() {
    // Current pending records recover work even after event retention or a long worker outage.
    for(const todo of db.prepare("SELECT * FROM collab_todos WHERE status='pending'").all()){
      const b=binding(todo.owner,todo.role),p=prefs(todo.owner,todo.role);
      if(!b||!p.enabled)continue;
      const lastEvent=db.prepare(`SELECT actor,id FROM collab_events WHERE json_extract(body,'$.todo_id')=? OR
        EXISTS(SELECT 1 FROM json_each(collab_events.body,'$.todo_ids') WHERE value=?) ORDER BY seq DESC LIMIT 1`).get(todo.id,todo.id);
      if(lastEvent?.actor!==todo.owner)enqueue(todo,b,lastEvent?.id||'pending-recovery');
      const last=db.prepare("SELECT * FROM notify_jobs WHERE binding=? AND todo=? AND todo_version=? AND status='accepted' ORDER BY round DESC LIMIT 1").get(b.id,todo.id,todo.version);
      if(last&&p.remind_minutes&&last.round<p.remind_max&&Date.parse(last.accepted_at)+p.remind_minutes*60000<=clock())
        enqueue(todo,b,last.event,last.round+1,quietUntil(p,clock()));
    }
  }
  function validate(job) {
    const b=db.prepare('SELECT * FROM notify_bindings WHERE id=?').get(job.binding);
    if(!plugin||!b||b.version!==job.binding_version||!currentBinding(b))return {cancel:'CHANNEL_OR_ADDRESS_CHANGED'};
    const u=account(job.owner,job.role);try{authorize(u)}catch{return {cancel:'ACCESS_REVOKED'}};
    if(job.kind==='test')return {binding:b};
    const todo=db.prepare('SELECT * FROM collab_todos WHERE id=?').get(job.todo),p=prefs(job.owner,job.role);
    if(!p.enabled||!b.enabled||!b.verified_at||!p.types.includes(todo?category(todo):''))return {cancel:'NOTIFICATIONS_DISABLED'};
    if(!todo||todo.owner!==job.owner||todo.role!==job.role||todo.version!==job.todo_version||todo.status!=='pending'||!allowed(todo))return {cancel:'ITEM_NO_LONGER_PENDING'};
    const due=quietUntil(p,clock());if(due>clock())return {defer:due};
    return {binding:b,todo,preferences:p};
  }
  function claim() {
    return tx(()=>{
      db.prepare("UPDATE notify_jobs SET status='uncertain',error='WORKER_RESULT_UNKNOWN',updated=? WHERE status='sending' AND lease_until<?").run(iso(),clock());
      const first=db.prepare("SELECT * FROM notify_jobs WHERE status IN ('queued','retry') AND next_attempt<=? ORDER BY next_attempt,created,id LIMIT 1").get(clock());
      if(!first)return [];
      const jobs=db.prepare("SELECT * FROM notify_jobs WHERE binding=? AND kind=? AND status IN ('queued','retry') AND next_attempt<=? ORDER BY created,id LIMIT 30").all(first.binding,first.kind,clock());
      const last=db.prepare('SELECT last_attempt FROM notify_channel_rate WHERE binding=?').get(first.binding)?.last_attempt;
      if(last&&last+5000>clock()){
        for(const job of jobs)db.prepare('UPDATE notify_jobs SET next_attempt=? WHERE id=?').run(last+5000,job.id);
        return [];
      }
      const lease=randomUUID(),at=iso(),result=[];
      for(const job of jobs){
        const valid=validate(job);
        if(valid.cancel){db.prepare("UPDATE notify_jobs SET status='cancelled',error=?,updated=? WHERE id=?").run(valid.cancel,at,job.id);continue}
        if(valid.defer){db.prepare('UPDATE notify_jobs SET next_attempt=? WHERE id=?').run(valid.defer,job.id);continue}
        db.prepare("UPDATE notify_jobs SET status='sending',attempts=attempts+1,lease=?,lease_until=?,updated=? WHERE id=?").run(lease,clock()+90000,at,job.id);
        const attempt=randomUUID();db.prepare("INSERT INTO notify_attempts VALUES(?,?,?,NULL,'sending',NULL,NULL)").run(attempt,job.id,at);
        result.push({...job,attempts:job.attempts+1,lease,attempt,...valid});
      }
      if(result.length)db.prepare('INSERT INTO notify_channel_rate VALUES(?,?) ON CONFLICT(binding) DO UPDATE SET last_attempt=excluded.last_attempt').run(first.binding,clock());
      return result;
    });
  }
  async function work() {
    if(!plugin)return;
    ingest();reconcile();
    const jobs=claim();if(!jobs.length)return;
    const first=jobs[0],test=first.kind==='test';
    const id=createHash('sha256').update(jobs.map(j=>j.id).sort().join(':')).digest('hex');
    const text=test?'这是 MoleGo 本人通知测试。请在邮箱中确认收到后，回到社区启用通知。\n'+origin+'/molego/me?tab=settings&role='+first.role:
      `您在 MoleGo 有 ${jobs.length} 项待处理事项。\n\n`+jobs.map(job=>{
        const link=origin+(job.todo.workspace?'/molego/workspaces/'+encodeURIComponent(job.todo.workspace):'/molego/todos')+'?role='+job.role;
        return (job.preferences.summary?job.todo.title:'有一项需要您处理的协作事项')+'\n'+link;
      }).join('\n\n')+'\n\n打开链接后需登录并核对最新状态。邮件受理不代表您已读或已处理。';
    try {
      const result=await plugin.send({id,to:first.binding.target,subject:test?'MoleGo 本人通知测试':`MoleGo 有 ${jobs.length} 项待处理事项`,text,community:origin});
      if(!result?.accepted)throw Object.assign(Error('插件未返回受理结果'),{ambiguous:true,code:'PLUGIN_RESULT_UNKNOWN'});
      tx(()=>{for(const job of jobs){
        db.prepare("UPDATE notify_jobs SET status='accepted',provider_id=?,error=NULL,accepted_at=?,updated=?,lease=NULL,lease_until=NULL WHERE id=? AND lease=?")
          .run(result.provider_id||null,iso(),iso(),job.id,job.lease);
        db.prepare("UPDATE notify_attempts SET status='accepted',finished=?,provider_id=? WHERE id=?").run(iso(),result.provider_id||null,job.attempt);
      }});
    } catch(e) {
      tx(()=>{for(const job of jobs){
        const status=e.ambiguous?'uncertain':e.permanent||job.attempts>=6?'dead':'retry';
        const delay=Math.min(3600,Math.max(Number(e.retry_after)||0,5*2**(job.attempts-1)))*1000;
        const message=String(e.code||'DELIVERY_FAILED').replace(/[^A-Z0-9_:-]/gi,'').slice(0,100);
        db.prepare('UPDATE notify_jobs SET status=?,next_attempt=?,error=?,updated=?,lease=NULL,lease_until=NULL WHERE id=? AND lease=?')
          .run(status,clock()+delay,message,iso(),job.id,job.lease);
        db.prepare('UPDATE notify_attempts SET status=?,finished=?,error=? WHERE id=?').run(status,iso(),message,job.attempt);
      }});
    }
  }
  const tick=()=>{if(closed)return Promise.resolve();if(running)return running;running=work().finally(()=>{running=null});return running};
  if(autoStart){timer=setInterval(()=>tick().catch(()=>{}),intervalMs);timer.unref();tick().catch(()=>{})}
  return {state,setPreferences,test,enableBinding,retry,tick,
    async close(){closed=true;clearInterval(timer);await running?.catch(()=>{});await plugin?.close?.()}};
}
