import {randomUUID,createHash} from 'node:crypto';
import {failure} from '@ownwe/schema';
import {reject} from '../../packages/sdk/lifecycle.mjs';
import {migrateSchema} from '../migrations.mjs';

const text=(value,label,max)=>{if(typeof value!=='string'||!value.trim()||value.trim().length>max)reject('请检查'+label);return value.trim()};
export function provisionOrigin(value){
  try{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error();return u.origin}catch{reject('需要完整的社区 HTTPS 根地址')}
}
export function provisioning({db,auth,clock=Date.now}){
  migrateSchema(db,'provisioning',[`CREATE TABLE IF NOT EXISTS community_requests(id TEXT PRIMARY KEY,owner TEXT NOT NULL,domain TEXT NOT NULL,name TEXT NOT NULL,description TEXT NOT NULL,mode TEXT NOT NULL,
    status TEXT NOT NULL,version INTEGER NOT NULL,reviewer TEXT,note TEXT NOT NULL,created INTEGER NOT NULL,updated INTEGER NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS community_request_active ON community_requests(domain) WHERE status NOT IN ('declined','revoked');
    CREATE TABLE IF NOT EXISTS community_provisioning(request TEXT PRIMARY KEY,attempt TEXT NOT NULL,status TEXT NOT NULL,lease_until INTEGER NOT NULL,error TEXT,updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS community_instances(domain TEXT PRIMARY KEY,request TEXT NOT NULL UNIQUE,owner TEXT NOT NULL,name TEXT NOT NULL,status TEXT NOT NULL,version INTEGER NOT NULL,updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS provisioning_commands(actor TEXT NOT NULL,key TEXT NOT NULL,fingerprint TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(actor,key));
    CREATE TABLE IF NOT EXISTS provisioning_audit(id TEXT PRIMARY KEY,request TEXT NOT NULL,actor TEXT NOT NULL,action TEXT NOT NULL,version INTEGER NOT NULL,created INTEGER NOT NULL);`]);
  const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}};
  const owner=u=>{if(u?.client!=='account'||!db.prepare('SELECT 1 FROM accounts WHERE sub=?').get(u.sub))throw failure('UNAUTHENTICATED')};
  const platform=u=>{owner(u);if(!auth.isPlatform(u))throw failure('ROLE_NOT_GRANTED')};
  const record=id=>{const row=db.prepare('SELECT * FROM community_requests WHERE id=?').get(id);if(!row)throw failure('NOT_FOUND');return {...row}};
  const audit=(r,actor,action)=>db.prepare('INSERT INTO provisioning_audit VALUES(?,?,?,?,?,?)').run(randomUUID(),r.id,actor,action,r.version,clock());
  function command(u,key,values,fn){
    if(typeof key!=='string'||!key||key.length>100)reject('需要本次操作标识');
    const fp=createHash('sha256').update(JSON.stringify(values)).digest('hex');
    return tx(()=>{const old=db.prepare('SELECT * FROM provisioning_commands WHERE actor=? AND key=?').get(u.sub,key);if(old){if(old.fingerprint!==fp)throw failure('CONFLICT');return JSON.parse(old.result)}
      const result=fn();db.prepare('INSERT INTO provisioning_commands VALUES(?,?,?,?)').run(u.sub,key,fp,JSON.stringify(result));return result});
  }
  function view(u,id){owner(u);const r=record(id);if(r.owner!==u.sub&&!auth.isPlatform(u))throw failure('NOT_FOUND');return {...r,provisioning:db.prepare('SELECT status,error,updated FROM community_provisioning WHERE request=?').get(id)||null}}
  function list(u){owner(u);return db.prepare('SELECT * FROM community_requests'+(auth.isPlatform(u)?'':' WHERE owner=?')+' ORDER BY created DESC,id').all(...(auth.isPlatform(u)?[]:[u.sub]))}
  function submit(u,b,key){
    owner(u);const domain=provisionOrigin(b.domain),name=text(b.name,'社区名称',80),description=text(b.description,'运营说明',1200),mode=b.mode||'create';
    if(!['create','connect'].includes(mode))reject('社区接入方式无效');
    return command(u,key,['submit',domain,name,description,mode],()=>{
      if(auth.isAllied(domain)&&mode!=='connect'||db.prepare("SELECT 1 FROM community_requests WHERE domain=? AND status NOT IN ('declined','revoked')").get(domain)||db.prepare('SELECT 1 FROM community_instances WHERE domain=?').get(domain))reject('这个社区已有登记或正在办理',409);
      if(db.prepare("SELECT count(*) AS n FROM community_requests WHERE owner=? AND status IN ('pending','needs_changes','approved','initializing','failed')").get(u.sub).n>=5)reject('请先处理已有开社申请',429);
      const id=randomUUID(),at=clock();db.prepare("INSERT INTO community_requests VALUES(?,?,?,?,?,?,'pending',1,NULL,'',?,?)").run(id,u.sub,domain,name,description,mode,at,at);
      const r=record(id);audit(r,u.sub,'submit');return r;
    });
  }
  function revise(u,id,b,key){
    owner(u);const name=text(b.name,'社区名称',80),description=text(b.description,'运营说明',1200);
    return command(u,key,['revise',id,b.version,name,description],()=>{const r=record(id);if(r.owner!==u.sub)throw failure('NOT_FOUND');if(r.status!=='needs_changes'||r.version!==Number(b.version))throw failure('CONFLICT');
      db.prepare("UPDATE community_requests SET name=?,description=?,status='pending',version=version+1,updated=? WHERE id=?").run(name,description,clock(),id);auth.notices.supersede(u.sub,'community-request:'+id);const next=record(id);audit(next,u.sub,'revise');return next});
  }
  function review(u,id,b,key){
    platform(u);const action=b.decision;if(!['approve','needs_changes','decline','revoke','restore'].includes(action))reject('审核决定无效');const note=action==='approve'?String(b.note||'').trim().slice(0,600):text(b.note,'审核说明',600);
    return command(u,key,['review',id,b.version,action,note],()=>{
      const r=record(id);if(r.version!==Number(b.version))throw failure('CONFLICT');
      if(action==='revoke'?!['approved','initializing','failed','ready'].includes(r.status):action==='restore'?r.status!=='revoked':r.status!=='pending')throw failure('CONFLICT');
      const status={approve:'approved',needs_changes:'needs_changes',decline:'declined',revoke:'revoked',restore:'approved'}[action];
      db.prepare('UPDATE community_requests SET status=?,reviewer=?,note=?,version=version+1,updated=? WHERE id=?').run(status,u.sub,note,clock(),id);
      if(action==='revoke'){
        db.prepare('DELETE FROM alliance WHERE domain=?').run(r.domain);
        const members=db.prepare('SELECT sub,role FROM members WHERE domain=?').all(r.domain);
        const managers=db.prepare("SELECT DISTINCT sub,'admin' AS role FROM community_admins WHERE domain=? UNION SELECT DISTINCT sub,'admin' AS role FROM sessions WHERE domain=? AND client='admin' UNION SELECT sub,'admin' AS role FROM platform_admins WHERE status='active' UNION SELECT sub,'admin' AS role FROM accounts WHERE admin=1").all(r.domain,r.domain);
        for(const m of [...members,...managers]){
          db.prepare(`INSERT INTO membership_versions VALUES(?,?,?,2,?,'社区接入暂停',?,?) ON CONFLICT(sub,domain,role) DO UPDATE SET version=membership_versions.version+1,updated=excluded.updated,reason=excluded.reason,actor=excluded.actor,auth_after=excluded.auth_after`).run(m.sub,r.domain,m.role,clock(),u.sub,clock());
          if(m.role!=='admin')auth.notices.push({owner:m.sub,community:r.domain,role:m.role,kind:'membership',object:'membership:'+r.domain+':'+m.sub+':'+m.role,version:db.prepare('SELECT version FROM membership_versions WHERE sub=? AND domain=? AND role=?').get(m.sub,r.domain,m.role).version,title:'社区接入暂停',message:'本社区的业务操作已停止，恢复后需要重新登录。'});
        }
        for(const table of ['session_versions','session_scopes','session_info'])db.prepare("DELETE FROM "+table+" WHERE hash IN (SELECT hash FROM sessions WHERE domain=? AND client<>'account')").run(r.domain);
        db.prepare("DELETE FROM sessions WHERE domain=? AND client<>'account'").run(r.domain);
        db.prepare("UPDATE community_instances SET status='revoked',version=version+1,updated=? WHERE domain=?").run(clock(),r.domain);
        db.prepare("UPDATE community_admins SET status='revoked',granted_by=?,updated=? WHERE domain=?").run(u.sub,clock(),r.domain);
        db.prepare("UPDATE community_provisioning SET status='revoked',lease_until=0,updated=? WHERE request=?").run(clock(),id);
      }
      if(action==='restore')db.prepare("UPDATE community_instances SET status='preparing',version=version+1,updated=? WHERE request=?").run(clock(),id);
      const next=record(id);audit(next,u.sub,action);auth.notices.push({owner:r.owner,community:r.domain,role:'account',kind:'community',object:'community-request:'+id,version:next.version,title:{approve:'社区申请已批准，等待初始化',needs_changes:'社区申请需要补充资料',decline:'社区申请未通过',revoke:'社区接入已撤销',restore:'社区恢复申请已批准，等待验证'}[action],message:note||'请在开社与接入申请中查看当前进度。'});return next;
    });
  }
  // These methods are used only by the trusted deployment command, never by HTTP handlers.
  function claim(id){return tx(()=>{
    const r=record(id),old=db.prepare('SELECT * FROM community_provisioning WHERE request=?').get(id);
    if(r.status==='ready')return {request:r,already_ready:true};
    if(!['approved','failed','initializing'].includes(r.status)||old?.status==='running'&&old.lease_until>clock())throw failure('CONFLICT');
    const attempt=randomUUID();db.prepare("INSERT INTO community_provisioning VALUES(?,?,'running',?,NULL,?) ON CONFLICT(request) DO UPDATE SET attempt=excluded.attempt,status='running',lease_until=excluded.lease_until,error=NULL,updated=excluded.updated").run(id,attempt,clock()+1800000,clock());
    db.prepare("UPDATE community_requests SET status='initializing',version=version+1,updated=? WHERE id=?").run(clock(),id);
    const next=record(id);audit(next,'deployment:'+attempt,'initializing');return {request:next,attempt};
  })}
  function lease(id,attempt){const r=record(id),p=db.prepare('SELECT * FROM community_provisioning WHERE request=?').get(id);if(r.status!=='initializing'||p?.status!=='running'||p.attempt!==attempt||p.lease_until<clock())throw failure('CONFLICT');return r}
  function heartbeat(id,attempt){lease(id,attempt);db.prepare('UPDATE community_provisioning SET lease_until=?,updated=? WHERE request=? AND attempt=?').run(clock()+1800000,clock(),id,attempt)}
  function failed(id,attempt,code){return tx(()=>{const r=lease(id,attempt),error=String(code||'DEPLOYMENT_FAILED').replace(/[^a-z0-9_]/gi,'').slice(0,80);db.prepare("UPDATE community_provisioning SET status='failed',error=?,lease_until=0,updated=? WHERE request=?").run(error,clock(),id);db.prepare("UPDATE community_requests SET status='failed',version=version+1,updated=? WHERE id=?").run(clock(),id);const next=record(id);audit(next,'deployment:'+attempt,'failed');auth.notices.push({owner:r.owner,community:r.domain,role:'account',kind:'community',object:'community-request:'+id,version:next.version,title:'社区初始化未完成',message:'运营者需要恢复初始化，申请和资料已保留。'});return {status:'failed'}})}
  function complete(id,attempt){return tx(()=>{
    const r=record(id),p=db.prepare('SELECT * FROM community_provisioning WHERE request=?').get(id);
    if(r.status==='ready'&&p?.attempt===attempt)return r;
    lease(id,attempt);
    const restoring=!!db.prepare('SELECT 1 FROM community_instances WHERE request=?').get(id);
    db.prepare('INSERT OR IGNORE INTO alliance VALUES(?)').run(r.domain);
    db.prepare("INSERT INTO community_instances VALUES(?,?,?,?,'ready',1,?) ON CONFLICT(domain) DO UPDATE SET status='ready',version=version+1,updated=excluded.updated").run(r.domain,id,r.owner,r.name,clock());
    db.prepare("INSERT INTO community_admins VALUES(?,?,'active',?,?) ON CONFLICT(sub,domain) DO UPDATE SET status='active',granted_by=excluded.granted_by,updated=excluded.updated").run(r.owner,r.domain,r.reviewer,clock());
    db.prepare("UPDATE community_requests SET status='ready',version=version+1,updated=? WHERE id=?").run(clock(),id);
    db.prepare("UPDATE community_provisioning SET status='done',lease_until=0,updated=? WHERE request=?").run(clock(),id);
    if(restoring)for(const m of db.prepare('SELECT sub,role FROM members WHERE domain=?').all(r.domain)){
      db.prepare("UPDATE membership_versions SET version=version+1,updated=?,reason='',actor=? WHERE sub=? AND domain=? AND role=?").run(clock(),r.reviewer,m.sub,r.domain,m.role);
      auth.notices.push({owner:m.sub,community:r.domain,role:m.role,kind:'membership',object:'membership:'+r.domain+':'+m.sub+':'+m.role,version:db.prepare('SELECT version FROM membership_versions WHERE sub=? AND domain=? AND role=?').get(m.sub,r.domain,m.role)?.version||1,title:'社区接入已恢复',message:'原有任务和申请保留，请重新登录查看当前角色资格。'});
    }
    const next=record(id);audit(next,'deployment:'+attempt,'ready');auth.notices.push({owner:r.owner,community:r.domain,role:'account',kind:'community',object:'community-request:'+id,version:next.version,title:'社区已就绪，管理权限已分配',message:'您现在可以从开社进度进入该社区的管理后台。'});return next;
  })}
  return {submit,revise,review,view,list,claim,lease,heartbeat,failed,complete,record};
}
