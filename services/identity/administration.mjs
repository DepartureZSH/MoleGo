import { randomUUID,createHash } from 'node:crypto';
import { failure } from '@ownwe/schema';
import { reject } from '../../packages/sdk/lifecycle.mjs';
import {migrateSchema} from '../migrations.mjs';

// Platform administrators assign operators; community operators never inherit platform review access.
export function administration(auth,origin) {
  const db=auth.db;
  migrateSchema(db,'administration',[`CREATE TABLE IF NOT EXISTS admin_commands(actor TEXT NOT NULL,key TEXT NOT NULL,fingerprint TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(actor,key));
    CREATE TABLE IF NOT EXISTS admin_audit(id TEXT PRIMARY KEY,actor TEXT NOT NULL,target TEXT NOT NULL,kind TEXT NOT NULL,domain TEXT,status TEXT NOT NULL,created INTEGER NOT NULL);`]);
  function list(u) {
    auth.platform(u);
    const fields='a.sub,a.email,a.name,r.status,r.granted_by,r.updated';
    return {platform:db.prepare('SELECT '+fields+' FROM platform_admins r JOIN accounts a ON a.sub=r.sub ORDER BY a.email').all(),
      communities:db.prepare('SELECT '+fields+',r.domain FROM community_admins r JOIN accounts a ON a.sub=r.sub ORDER BY r.domain,a.email').all(),
      accounts:db.prepare('SELECT sub,email,name FROM accounts ORDER BY email LIMIT 500').all(),
      domains:db.prepare('SELECT domain FROM alliance ORDER BY domain').all().map(r=>r.domain),
      audit:db.prepare('SELECT * FROM admin_audit ORDER BY created DESC,id DESC LIMIT 100').all()};
  }
  function assign(u,b,key) {
    auth.platform(u);
    if(typeof key!=='string'||!key||key.length>100)reject('需要本次操作标识');
    if(!['platform','community'].includes(b.kind))reject('管理范围无效');
    if(![true,false,'yes','no'].includes(b.enabled))reject('需要明确授予或撤销管理权限');
    const target=b.sub?db.prepare('SELECT * FROM accounts WHERE sub=?').get(String(b.sub)):
      db.prepare('SELECT * FROM accounts WHERE lower(email)=? ORDER BY sub').get(String(b.email||'').trim().toLowerCase());
    if(!target)reject('需要已注册并登录过的账号',404);
    const active=b.enabled===true||b.enabled==='yes',status=active?'active':'revoked';
    const domain=b.kind==='community'?String(b.domain||''):null;
    if(domain&&!auth.isAllied(domain))throw failure('NOT_IN_ALLIANCE');
    if(b.kind==='community'&&!domain)reject('需要选择目标社区');
    if(b.kind==='platform'&&!active&&target.admin)reject('首位管理员由部署配置管理，不能在这里撤销',409);
    const fp=createHash('sha256').update(JSON.stringify([b.kind,target.sub,domain,status])).digest('hex');
    db.exec('BEGIN IMMEDIATE');
    try{
      const old=db.prepare('SELECT * FROM admin_commands WHERE actor=? AND key=?').get(u.sub,key);
      if(old){if(old.fingerprint!==fp)throw failure('CONFLICT');db.exec('COMMIT');return JSON.parse(old.result)}
      const at=Date.now();
      if(b.kind==='platform')db.prepare('INSERT INTO platform_admins VALUES(?,?,?,?) ON CONFLICT(sub) DO UPDATE SET status=excluded.status,granted_by=excluded.granted_by,updated=excluded.updated').run(target.sub,status,u.sub,at);
      else db.prepare('INSERT INTO community_admins VALUES(?,?,?,?,?) ON CONFLICT(sub,domain) DO UPDATE SET status=excluded.status,granted_by=excluded.granted_by,updated=excluded.updated').run(target.sub,domain,status,u.sub,at);
      const id=randomUUID(),result={id,sub:target.sub,kind:b.kind,domain,status};
      db.prepare('INSERT INTO admin_audit VALUES(?,?,?,?,?,?,?)').run(id,u.sub,target.sub,b.kind,domain,status,at);
      auth.notices.push({owner:target.sub,community:domain||origin,role:'account',kind:b.kind+'_admin',object:'administrator:'+b.kind+':'+target.sub+':'+(domain||'platform'),version:at,title:(b.kind==='platform'?'平台':'社区')+'管理权限已'+(active?'授予':'撤销'),message:active?'请使用本人账号登录对应管理入口。':'已有管理会话不能继续执行该范围的管理操作。'});
      db.prepare('INSERT INTO admin_commands VALUES(?,?,?,?)').run(u.sub,key,fp,JSON.stringify(result));
      db.exec('COMMIT');return result;
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  return {list,assign};
}
