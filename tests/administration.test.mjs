import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,rm} from 'node:fs/promises';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import {liveServer} from '../services/core/server.mjs';
import {digest} from '../services/identity/authority.mjs';

async function fixture(t){
  const dir=await mkdtemp(path.join(os.tmpdir(),'ownwe-administration-')),identityPath=path.join(dir,'directory.sqlite');
  const origins=['https://a.example','https://b.example'],servers=[],addresses=[];
  for(let i=0;i<2;i++){
    const server=liveServer({origin:origins[i],path:path.join(dir,i+'.sqlite'),identityPath,operator:'root@example.test'});
    server.listen(0,'127.0.0.1');await once(server,'listening');servers.push(server);addresses.push('http://127.0.0.1:'+server.address().port);
  }
  const db=new DatabaseSync(identityPath);db.exec('PRAGMA busy_timeout=5000');
  for(const sub of ['root','alice','bob','member']){
    db.prepare('INSERT INTO accounts VALUES(?,?,?,?)').run(sub,sub+'@example.test',sub,Number(sub==='root'));
    for(let i=0;i<2;i++)db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(digest(sub+'-'+i),sub,origins[i],'admin',Date.now()+3600000);
  }
  for(const origin of origins)db.prepare('INSERT INTO alliance VALUES(?)').run(origin);
  t.after(async()=>{await Promise.all(servers.map(s=>s.shutdown()));db.close();await rm(dir,{recursive:true,force:true})});
  const request=async(i,sub,p,body)=>{
    const r=await fetch(addresses[i]+p,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+sub+'-'+i,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify({key:randomUUID(),...body})});
    const type=r.headers.get('content-type')||'';return {status:r.status,data:type.includes('json')?await r.json():await r.text()};
  };
  return {db,request,origins,servers,dir,identityPath};
}

test('community managers operate only their community; platform review and role assignments remain separate',async t=>{
  const f=await fixture(t),{db,request:r,origins}=f;
  const key=randomUUID(),fields={key,kind:'community',sub:'alice',domain:origins[0],enabled:true};
  const granted=await r(0,'root','/molego/v1/admin/administrators',fields);assert.equal(granted.status,200);
  assert.deepEqual((await r(0,'root','/molego/v1/admin/administrators',fields)).data,granted.data);
  assert.equal(db.prepare('SELECT count(*) AS n FROM admin_audit').get().n,1);
  assert.equal((await r(0,'root','/molego/v1/admin/administrators',{...fields,enabled:false})).status,409);
  const own=await r(0,'alice','/molego/admin');assert.equal(own.status,200);assert.ok(!own.data.includes('href="/molego/platform"'));
  assert.equal((await r(1,'alice','/molego/admin')).status,403);
  for(const p of ['/molego/platform','/molego/v1/admin/metrics','/molego/v1/admin/reputation','/molego/v1/admin/administrators'])assert.equal((await r(0,'alice',p)).status,403,p);
  for(const p of ['/molego/v1/admin/alliance','/molego/v1/admin/applications','/molego/v1/admin/releases','/molego/v1/admin/administrators'])assert.equal((await r(0,'alice',p,{kind:'platform',sub:'alice',enabled:true})).status,403,p);
  assert.equal((await r(0,'alice','/molego/v1/admin/friends',{domain:'https://friend.example',name:'本社区好友'})).status,200);
  assert.equal((await r(1,'alice','/molego/v1/admin/friends',{domain:'https://friend.example',name:'不能改另一个社区'})).status,403);
  db.prepare("INSERT INTO members VALUES('member',?,'fulfiller','pending')").run(origins[0]);
  assert.equal((await r(0,'alice','/molego/v1/admin/grant',{sub:'member',role:'fulfiller',expected_version:1})).status,200);
  assert.equal(db.prepare('SELECT status FROM members WHERE sub=? AND domain=?').get('member',origins[0]).status,'granted');
  assert.equal((await r(0,'root','/molego/v1/admin/administrators',{kind:'community',sub:'alice',domain:origins[0],enabled:false})).status,200);
  assert.equal((await r(0,'alice','/molego/admin')).status,403);
});

test('delegated platform operators work across communities, are revocable immediately and cannot remove bootstrap access',async t=>{
  const {db,request:r,origins}=await fixture(t);
  assert.equal((await r(0,'root','/molego/v1/admin/administrators',{kind:'platform',sub:'bob',enabled:true})).status,200);
  assert.equal((await r(1,'bob','/molego/v1/admin/administrators')).status,200);
  assert.equal((await r(1,'bob','/molego/v1/admin/administrators',{kind:'community',email:'alice@example.test',domain:origins[1],enabled:true})).status,200);
  assert.equal((await r(1,'alice','/molego/admin')).status,200);
  assert.equal((await r(0,'alice','/molego/admin')).status,403);
  assert.equal((await r(0,'root','/molego/v1/admin/administrators',{kind:'platform',sub:'root',enabled:false})).status,409);
  assert.equal((await r(0,'root','/molego/v1/admin/administrators',{kind:'platform',sub:'bob',enabled:false})).status,200);
  assert.equal((await r(1,'bob','/molego/v1/admin/administrators')).status,403);
  const audit=db.prepare('SELECT * FROM admin_audit ORDER BY created,id').all();assert.equal(audit.length,3);assert.ok(audit.some(row=>row.actor==='bob'&&row.target==='alice'&&row.domain===origins[1]));
});
