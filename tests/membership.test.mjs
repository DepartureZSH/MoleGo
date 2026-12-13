import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID,randomBytes} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {once} from 'node:events';
import http from 'node:http';
import {generateKeyPair,exportJWK,SignJWT} from 'jose';
import {liveServer} from '../services/core/server.mjs';
import {authority,digest} from '../services/identity/authority.mjs';
import {accountStore} from '../services/identity/accounts.mjs';
import {migrateDirectory} from '../services/identity/directory-migration.mjs';

async function fixture(t){
  const dir=await mkdtemp(path.join(os.tmpdir(),'ownwe-membership-')),identityPath=path.join(dir,'identity.sqlite'),origins=['https://a.example','https://b.example'],servers=[],urls=[];
  for(let i=0;i<2;i++){const s=liveServer({origin:origins[i],path:path.join(dir,i+'.sqlite'),identityPath});s.listen(0,'127.0.0.1');await once(s,'listening');servers.push(s);urls.push('http://127.0.0.1:'+s.address().port)}
  const db=new DatabaseSync(identityPath),auth=authority(db,{origin:origins[0]});db.exec('PRAGMA busy_timeout=5000');
  for(const sub of ['root','member','peer'])db.prepare('INSERT INTO accounts VALUES(?,?,?,?)').run(sub,sub+'@example.test',sub,Number(sub==='root'));
  function token(sub,i,role,value=sub+'-'+i+'-'+role){db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(digest(value),sub,origins[i],role,Date.now()+3600000);db.prepare('INSERT INTO session_info VALUES(?,?,?)').run(digest(value),randomUUID(),Date.now());return value}
  for(let i=0;i<2;i++){db.prepare('INSERT INTO alliance VALUES(?)').run(origins[i]);token('root',i,'admin');token('member',i,'fulfiller');token('member',i,'publisher');token('peer',i,'fulfiller')}
  t.after(async()=>{await Promise.all(servers.map(s=>s.shutdown()));db.close();await rm(dir,{recursive:true,force:true})});
  const request=async(i,sub,role,p,body,override)=>{const r=await fetch(urls[i]+'/molego/v1'+p,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+(override||sub+'-'+i+'-'+role),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify({key:randomUUID(),...body})});return {status:r.status,data:await r.json()}};
  return {db,auth,request,token,origins,dir};
}
test('decline and resubmission have separate versions, stale review is refused, and only the owner can read admission notices',async t=>{
  const {db,request:r}=await fixture(t);
  const joined=await r(0,'member','fulfiller','/membership/join',{});assert.equal(joined.data.version,1);
  const decline=await r(0,'root','admin','/admin/decline-member',{sub:'member',role:'fulfiller',expected_version:1,reason:'请补充作品说明'});assert.equal(decline.status,200);assert.equal(decline.data.status,'declined');
  const notes=await r(0,'member','fulfiller','/notices');assert.equal(notes.data.items.length,1);const id=notes.data.items[0].id;
  assert.equal((await r(0,'peer','fulfiller','/notices/'+id+'/read',{})).status,404);
  assert.equal((await r(0,'member','fulfiller','/todos')).data.notices[0].id,id);
  const again=await r(0,'member','fulfiller','/membership/join',{});assert.equal(again.data.status,'pending');assert.ok(again.data.version>1);
  assert.equal((await r(0,'root','admin','/admin/grant',{sub:'member',role:'fulfiller',expected_version:1})).status,409);
  assert.equal((await r(0,'root','admin','/admin/grant',{sub:'member',role:'fulfiller',expected_version:again.data.version})).status,200);
  const latest=(await r(0,'member','fulfiller','/todos')).data.notices;assert.equal(latest.length,1);assert.notEqual(latest[0].id,id);assert.equal(db.prepare('SELECT superseded FROM account_notices WHERE id=?').get(id).superseded,1);
  assert.equal((await r(0,'member','fulfiller','/notices/'+latest[0].id+'/read',{})).status,200);assert.equal((await r(0,'member','fulfiller','/membership')).data.status,'granted');assert.equal((await r(0,'member','fulfiller','/todos')).data.notices.length,0);
});
test('revoke removes only the selected role sessions, and a stale in-flight identity stays invalid after readmission',async t=>{
  const f=await fixture(t),{db,auth,request:r,token,origins}=f;
  for(const domain of origins)for(const role of ['publisher','fulfiller'])db.prepare("INSERT INTO members VALUES('member',?,?,'granted')").run(domain,role);
  const old=auth.identity({headers:{authorization:'Bearer member-0-fulfiller'}});
  assert.equal((await r(0,'root','admin','/admin/revoke-member',{sub:'member',role:'fulfiller',expected_version:1,reason:'停止该角色'})).status,200);
  assert.equal((await r(0,'member','fulfiller','/membership')).status,401);assert.equal((await r(0,'member','publisher','/membership')).data.status,'granted');assert.equal((await r(1,'member','fulfiller','/membership')).data.status,'granted');
  const next=token('member',0,'fulfiller','new-session'),joined=await r(0,'member','fulfiller','/membership/join',{},next);
  assert.equal((await r(0,'root','admin','/admin/grant',{sub:'member',role:'fulfiller',expected_version:joined.data.version})).status,200);
  assert.throws(()=>auth.access(old,'fulfiller'),e=>e.http===401);
});
test('account inbox mail is durable and deduplicated, an unknown send requires explicit retry, and neither mail nor read grants access',async t=>{
  const {db,auth,origins}=await fixture(t),privateDb=new DatabaseSync(':memory:');let sends=0,uncertain=true;
  const store=accountStore({db:privateDb,directory:db,auth,origin:origins[0],key:randomBytes(32),dex:{close(){}},autoStart:false,mailer:{async send(){sends++;if(uncertain)throw Object.assign(Error('unknown'),{ambiguous:true});return {accepted:true,provider_id:'fixture'}}}});
  t.after(async()=>{await store.close();privateDb.close()});const u={sub:'member',client:'account',email:'member@example.test'},session=store.browser(null,'fixture');
  auth.notices.push({owner:u.sub,community:origins[0],role:'fulfiller',kind:'membership',object:'result',version:1,title:'申请未通过',message:'旧结果'});
  const id=auth.notices.push({owner:u.sub,community:origins[0],role:'fulfiller',kind:'membership',object:'result',version:2,title:'申请结果更新',message:'当前结果'});
  await store.tick();assert.equal(sends,1);assert.equal(store.inbox(u).find(n=>n.id===id).mail.status,'uncertain');
  await store.tick();assert.equal(sends,1);assert.equal(privateDb.prepare("SELECT count(*) AS n FROM account_mail WHERE ref_kind='account_notice'").get().n,1);
  assert.throws(()=>store.readNotice({...u,sub:'peer'},id),e=>e.http===404);
  store.retryNotice(u,session,id,{key:randomUUID()});uncertain=false;await store.tick();assert.equal(sends,2);assert.equal(store.inbox(u).find(n=>n.id===id).mail.status,'accepted');assert.equal(store.inbox(u).find(n=>n.id===id).read_at,null);
  assert.equal(auth.member({sub:u.sub,client:'fulfiller'}),undefined);store.readNotice(u,id);assert.ok(store.inbox(u).find(n=>n.id===id).read_at);assert.equal(auth.member({sub:u.sub,client:'fulfiller'}),undefined);
});
test('an imported legacy grant and session cannot revive a left membership with a newer fence',()=>{
  const source=new DatabaseSync(':memory:'),target=new DatabaseSync(':memory:');
  try{for(const db of [source,target])authority(db,{origin:'https://a.example'});
    source.exec("INSERT INTO accounts VALUES('member','member@example.test','Member',0); INSERT INTO members VALUES('member','https://a.example','fulfiller','granted'); INSERT INTO sessions VALUES('old','member','https://a.example','fulfiller',9999999999999)");
    target.exec("INSERT INTO membership_versions VALUES('member','https://a.example','fulfiller',3,1000,'left','member',1000)");
    migrateDirectory(target,source,'https://legacy.example');assert.equal(target.prepare('SELECT count(*) AS n FROM members').get().n,0);assert.equal(target.prepare('SELECT count(*) AS n FROM sessions').get().n,0);
  }finally{source.close();target.close()}
});

test('pre-revocation OIDC callbacks and CLI tickets stay invalid after the same role is granted again; a new login succeeds',async t=>{
  const f=await fixture(t),{db,request:r,origins,token}=f,keys=await generateKeyPair('RS256'),jwk=await exportJWK(keys.publicKey);jwk.kid='membership';let issuer;
  const entries=new Map(),idp=http.createServer(async(req,res)=>{
    res.setHeader('Content-Type','application/json');if(req.url==='/.well-known/openid-configuration')return res.end(JSON.stringify({issuer,authorization_endpoint:issuer+'/authorize',token_endpoint:issuer+'/token',jwks_uri:issuer+'/jwks'}));
    if(req.url==='/jwks')return res.end(JSON.stringify({keys:[jwk]}));let body='';for await(const chunk of req)body+=chunk;const entry=entries.get(new URLSearchParams(body).get('code'));
    const jwt=await new SignJWT({sub:'member',email:'member@example.test',email_verified:true,nonce:entry.nonce}).setProtectedHeader({alg:'RS256',kid:jwk.kid}).setIssuer(issuer).setAudience('aigo-'+entry.client).setIssuedAt().setExpirationTime('5m').sign(keys.privateKey);res.end(JSON.stringify({id_token:jwt}));
  });
  idp.listen(0,'127.0.0.1');await once(idp,'listening');issuer='http://127.0.0.1:'+idp.address().port;t.after(()=>new Promise(resolve=>idp.close(resolve)));
  db.prepare("INSERT INTO members VALUES('member',?,'fulfiller','granted')").run(origins[0]);
  const auth=authority(db,{origin:origins[0],issuer,secret:'fixture'}),response=()=>({headers:{},getHeader(k){return this.headers[k.toLowerCase()]},setHeader(k,v){this.headers[k.toLowerCase()]=v},writeHead(s,h){this.status=s;for(const[k,v]of Object.entries(h))this.headers[k.toLowerCase()]=v},end(){}});
  async function begin(client){const res=response(),url=new URL('/molego/auth/login/'+client,origins[0]);if(client==='cli'){url.searchParams.set('port','12345');url.searchParams.set('challenge',digest('membership-verifier'))}
    await auth.login({headers:{}},res,url,client);const dest=new URL(res.headers.location),state=dest.searchParams.get('state'),code=randomUUID();entries.set(code,{client,nonce:dest.searchParams.get('nonce')});return {req:{headers:{cookie:'ownwe_flow='+state}},url:new URL('/molego/auth/callback/'+client+'?'+new URLSearchParams({state,code}),origins[0])};}
  const old=await begin('fulfiller'),cli=await begin('cli'),ticketResponse=response();await auth.finish(cli.req,ticketResponse,cli.url,'cli');const ticket=new URL(ticketResponse.headers.location).searchParams.get('ticket');
  await r(0,'root','admin','/admin/revoke-member',{sub:'member',role:'fulfiller',expected_version:1,reason:'撤权测试'});const session=token('member',0,'fulfiller','readmission-session');const joined=await r(0,'member','fulfiller','/membership/join',{},session);await r(0,'root','admin','/admin/grant',{sub:'member',role:'fulfiller',expected_version:joined.data.version});
  await assert.rejects(()=>auth.finish(old.req,response(),old.url,'fulfiller'),e=>e.http===401);assert.throws(()=>auth.exchange({ticket,verifier:'membership-verifier'}),e=>e.http===401);
  const fresh=await begin('fulfiller'),freshResponse=response();await auth.finish(fresh.req,freshResponse,fresh.url,'fulfiller');assert.equal(freshResponse.status,303);
});
