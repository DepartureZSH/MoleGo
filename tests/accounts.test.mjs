import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes,randomUUID } from 'node:crypto';
import { mkdtemp,rm } from 'node:fs/promises';
import { once } from 'node:events';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { generateKeyPair,exportJWK,SignJWT } from 'jose';
import { authority,digest } from '../services/identity/authority.mjs';
import { accountStore } from '../services/identity/accounts.mjs';
import { accountsServer } from '../services/identity/accounts-server.mjs';
import { migrateDirectory } from '../services/identity/directory-migration.mjs';

const origin='https://accounts.example';
function fakeDex() {
  const users=new Map();let creates=0,updates=0,available=true;
  return {users,get creates(){return creates},get updates(){return updates},set available(v){available=v},
    async findPassword(email){return users.get(email)?{...users.get(email),hash:undefined}:null},
    async createPassword(p){if(!available)throw Object.assign(Error('offline'),{code:'IDENTITY_UNAVAILABLE'});if(users.has(p.email))return {already_exists:true};users.set(p.email,{...p,hash:Buffer.from(p.hash).toString()});creates++;return {already_exists:false}},
    async updatePassword(p){if(!available)throw Object.assign(Error('offline'),{code:'IDENTITY_UNAVAILABLE'});const old=users.get(p.email);if(!old)return {not_found:true};users.set(p.email,{...old,...(p.hash?{hash:p.hash}:{}),...(p.name?{username:p.name}:{})});updates++;return {}},
    async verify(email,password){return !!users.get(email)&&await bcrypt.compare(password,users.get(email).hash)},
    async revokeRefresh(){},close(){},
  };
}
function fixture(t,{registration='invite'}={}) {
  const db=new DatabaseSync(':memory:'),directory=new DatabaseSync(':memory:'),auth=authority(directory,{origin}),dex=fakeDex(),mails=[];
  const key=randomBytes(32),root={sub:'root',email:'root@example.test',name:'Root',admin:1,client:'account'};
  directory.prepare('INSERT INTO accounts VALUES(?,?,?,1)').run(root.sub,root.email,root.name);
  let offset=0;
  const make=()=>accountStore({db,directory,auth,dex,mailer:{send:async m=>{mails.push(m);return {accepted:true,provider_id:'mail-'+mails.length}}},origin,key,registration,clock:()=>Date.now()+offset,autoStart:false});
  let store=make();t.after(async()=>{await store.close();db.close();directory.close()});
  const b=()=>({key:randomUUID()});
  const raw=(kind,email)=>mails.filter(m=>m.to===email&&m.text.includes('/link/'+kind+'?')).at(-1)?.text.match(/token=([-\w]+)/)?.[1];
  function issue(sub,email,token,domain=origin,role='account') {
    directory.prepare('INSERT OR IGNORE INTO accounts VALUES(?,?,?,0)').run(sub,email,email);
    directory.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(digest(token),sub,domain,role,Date.now()+3600000);
    const version=directory.prepare('SELECT version FROM account_security WHERE email=?').get(email)?.version||0;
    directory.prepare('INSERT INTO session_versions VALUES(?,?)').run(digest(token),version);
  }
  return {db,directory,auth,dex,mails,key,root,b,raw,issue,get store(){return store},
    advance(ms){offset+=ms},async restart(){await store.close();store=make()}};
}
async function onboard(f,email='new@example.test') {
  const session=f.store.browser(null,'registration');
  f.store.invite(f.root,session,{...f.b(),email});await f.store.tick();
  const invite=f.store.capture(session,'invite',f.raw('invite',email));
  f.store.register(session,{...f.b(),flow:invite},'registration');await f.store.tick();
  const flow=f.store.capture(session,'verify',f.raw('verify',email));
  const password='Test password '+randomUUID(),fields={...f.b(),flow,name:'新成员',password,confirmation:password};
  const operation=await f.store.activate(session,fields);f.store.ready(operation.id);await f.store.tick();
  assert.equal(f.store.operation(session,operation.id).status,'done');
  return {session,email,password,fields,operation};
}

test('invitation and email verification precede password creation; scanners do not consume links and replay is idempotent',async t=>{
  const f=fixture(t),email='invited@example.test',s=f.store.browser(null,'owner');
  assert.throws(()=>f.store.invite({...f.root,admin:0},s,{...f.b(),email}),e=>e.http===403);
  const invite=f.store.invite(f.root,s,{...f.b(),email,return_to:''});await f.store.tick();assert.equal(f.mails.length,1);
  assert.ok(!f.db.prepare('SELECT payload FROM account_mail WHERE id=?').get(invite.id).payload);
  const raw=f.raw('invite',email),scanner=f.store.browser(null,'scanner');
  f.store.capture(scanner,'invite',raw);const flow=f.store.capture(s,'invite',raw);
  f.store.register(s,{...f.b(),flow},'owner');assert.equal(f.dex.creates,0);await f.store.tick();
  const verify=f.store.capture(s,'verify',f.raw('verify',email));
  const password='Secret chosen by owner '+randomUUID(),b={...f.b(),flow:verify,name:'本人',password,confirmation:password};
  const operation=await f.store.activate(s,b);f.store.ready(operation.id);await f.store.tick();
  assert.equal(f.dex.creates,1);assert.equal(await f.dex.verify(email,password),true);
  assert.deepEqual(await f.store.activate(s,b),operation);assert.equal(f.dex.creates,1);
  await assert.rejects(()=>f.store.activate(s,{...b,password:'Different long password',confirmation:'Different long password'}),e=>e.http===409);
  assert.throws(()=>f.store.capture(scanner,'verify',f.raw('verify',email)),e=>e.http===410);
  assert.equal(f.directory.prepare('SELECT count(*) AS n FROM members').get().n,0);
  assert.ok(!JSON.stringify(f.db.prepare('SELECT payload FROM account_jobs').all()).includes(password));
  assert.ok(!JSON.stringify(f.db.prepare('SELECT fingerprint FROM account_commands').all()).includes(password));
});

test('revoked invitations, expired links, session-owned receipts, registration policy and return targets are enforced',async t=>{
  const f=fixture(t),s=f.store.browser(null,'owner'),other=f.store.browser(null,'other'),email='revoke@example.test';
  f.directory.prepare('INSERT INTO alliance VALUES(?)').run('https://community.example');
  assert.equal(f.store.returnTo(s,'https://community.example/molego/publisher'),'https://community.example/molego/publisher');
  assert.throws(()=>f.store.returnTo(s,'https://attacker.example/molego/publisher'),e=>e.http===422);
  f.store.invite(f.root,s,{...f.b(),email});await f.store.tick();
  const flow=f.store.capture(s,'invite',f.raw('invite',email));
  assert.throws(()=>f.store.action(other,flow,'invite'),e=>e.http===410);
  const row=f.store.invited(f.root)[0];f.store.revokeInvite(f.root,s,row.id,f.b());
  assert.throws(()=>f.store.register(s,{...f.b(),flow},'owner'),e=>e.http===410);
  assert.throws(()=>f.store.register(s,{...f.b(),email:'direct@example.test'},'owner'),e=>e.http===410);
  const made=await onboard(f,'expiry@example.test');
  assert.throws(()=>f.store.operation(other,made.operation.id),e=>e.http===404);
  await f.store.resetRequest(made.session,{...f.b(),email:made.email},'owner');await f.store.tick();
  const token=f.raw('reset',made.email);f.advance(1800001);
  assert.throws(()=>f.store.capture(made.session,'reset',token),e=>e.http===410);
});

test('password resets and device revocation invalidate community and CLI sessions without granting a new role',async t=>{
  const f=fixture(t),made=await onboard(f),{email,session,password}=made;
  f.issue('new-sub',email,'account');f.issue('new-sub',email,'community-A','https://a.example','publisher');f.issue('new-sub',email,'community-B','https://b.example','cli');
  const actor=f.auth.identity({headers:{authorization:'Bearer account'}});
  const a=authority(f.directory,{origin:'https://a.example'}),b=authority(f.directory,{origin:'https://b.example'});
  assert.equal(a.identity({headers:{authorization:'Bearer community-A'}}).sub,'new-sub');
  const listed=f.store.sessions(actor,digest('account'));
  f.store.revokeSession(actor,listed.find(s=>s.community==='https://a.example').id);
  assert.throws(()=>a.identity({headers:{authorization:'Bearer community-A'}}),e=>e.http===401);
  const second=f.store.browser(null,'reset');await f.store.resetRequest(second,{...f.b(),email},'reset');await f.store.tick();
  const flow=f.store.capture(second,'reset',f.raw('reset',email)),next='New verified password '+randomUUID();
  const reset=await f.store.reset(second,{...f.b(),flow,password:next,confirmation:next});f.store.ready(reset.id);
  assert.throws(()=>b.identity({headers:{authorization:'Bearer community-B'}}),e=>e.http===401);
  assert.throws(()=>f.auth.identity({headers:{authorization:'Bearer account'}}),e=>e.http===401);
  await f.store.tick();assert.equal(await f.dex.verify(email,next),true);assert.equal(await f.dex.verify(email,password),false);
  assert.equal(f.directory.prepare('SELECT blocked FROM account_security WHERE email=?').get(email).blocked,0);
  assert.equal(f.directory.prepare('SELECT count(*) AS n FROM members').get().n,0);
});

test('identity changes survive a failed RPC and restart; current passwords and account data keys are actually checked',async t=>{
  const f=fixture(t),made=await onboard(f);f.issue('new-sub',made.email,'current');
  const req={headers:{authorization:'Bearer current'}},u=f.auth.identity(req),check=()=>f.auth.identity(req);
  await assert.rejects(()=>f.store.password(u,made.session,{...f.b(),current_password:'wrong',password:'New password long enough',confirmation:'New password long enough'},check),e=>e.http===403);
  const profile=await f.store.profile(u,made.session,{...f.b(),name:'资料已更新'},check);f.store.ready(profile.id);await f.store.tick();
  assert.equal(f.directory.prepare('SELECT name FROM accounts WHERE sub=?').get(u.sub).name,'资料已更新');
  const fields={...f.b(),current_password:made.password,password:'Updated password '+randomUUID()};fields.confirmation=fields.password;
  const change=await f.store.password(u,made.session,fields,check);f.store.ready(change.id);f.dex.available=false;await f.store.tick();
  assert.equal(f.store.operation(made.session,change.id).status,'retry');
  await f.restart();f.advance(6000);f.dex.available=true;await f.store.tick();
  assert.equal(f.store.operation(made.session,change.id).status,'done');assert.equal(await f.dex.verify(made.email,fields.password),true);
  assert.throws(()=>accountStore({db:f.db,directory:f.directory,auth:f.auth,dex:f.dex,origin,key:randomBytes(32),autoStart:false}),/密钥不匹配/);
});

test('old OIDC callbacks and CLI tickets cannot create fresh sessions after a password reset',async t=>{
  const f=fixture(t),made=await onboard(f),keys=await generateKeyPair('RS256'),jwk=await exportJWK(keys.publicKey);jwk.kid='test';
  const nonceByCode=new Map();let issuer;
  const idp=http.createServer(async(req,res)=>{
    res.setHeader('Content-Type','application/json');
    if(req.url==='/.well-known/openid-configuration')return res.end(JSON.stringify({issuer,authorization_endpoint:issuer+'/authorize',token_endpoint:issuer+'/token',jwks_uri:issuer+'/jwks'}));
    if(req.url==='/jwks')return res.end(JSON.stringify({keys:[jwk]}));
    let body='';for await(const c of req)body+=c;const code=new URLSearchParams(body).get('code'),entry=nonceByCode.get(code);
    const jwt=await new SignJWT({sub:'new-sub',email:made.email,email_verified:true,name:'Member',nonce:entry.nonce}).setProtectedHeader({alg:'RS256',kid:'test'}).setIssuer(issuer).setAudience(entry.client).setIssuedAt().setExpirationTime('5m').sign(keys.privateKey);
    res.end(JSON.stringify({id_token:jwt}));
  });
  idp.listen(0,'127.0.0.1');await once(idp,'listening');issuer='http://127.0.0.1:'+idp.address().port;t.after(()=>new Promise(resolve=>idp.close(resolve)));
  const community='https://a.example';f.directory.prepare('INSERT INTO alliance VALUES(?)').run(community);
  const auth=authority(f.directory,{origin:community,issuer,secret:'fixture-secret'});
  const response=()=>({headers:{},setHeader(k,v){this.headers[k.toLowerCase()]=v},getHeader(k){return this.headers[k.toLowerCase()]},writeHead(status,headers){this.status=status;for(const [k,v]of Object.entries(headers))this.headers[k.toLowerCase()]=v},end(){}});
  const begin=async(client,extra='')=>{
    const res=response();await auth.login({headers:{}},res,new URL('/molego/auth/login/'+client+extra,community),client);
    const target=new URL(res.headers.location),state=target.searchParams.get('state'),code=randomUUID();
    nonceByCode.set(code,{nonce:target.searchParams.get('nonce'),client:'aigo-'+client});
    return {request:{headers:{cookie:'ownwe_flow='+state}},url:new URL('/molego/auth/callback/'+client+'?'+new URLSearchParams({state,code}),community)};
  };
  const web=await begin('fulfiller'),verifier=randomBytes(32).toString('base64url'),cli=await begin('cli','?'+new URLSearchParams({port:'12345',challenge:digest(verifier),role:'publisher'}));
  const ticketResponse=response();await auth.finish(cli.request,ticketResponse,cli.url,'cli');const ticket=new URL(ticketResponse.headers.location).searchParams.get('ticket');
  await f.store.resetRequest(made.session,{...f.b(),email:made.email},'reset');await f.store.tick();
  const flow=f.store.capture(made.session,'reset',f.raw('reset',made.email)),next='Reset password '+randomUUID();
  const reset=await f.store.reset(made.session,{...f.b(),flow,password:next,confirmation:next});f.store.ready(reset.id);await f.store.tick();
  await assert.rejects(()=>auth.finish(web.request,response(),web.url,'fulfiller'),e=>e.http===401);
  assert.throws(()=>auth.exchange({ticket,verifier}),e=>e.http===401);
  assert.equal(f.directory.prepare('SELECT count(*) AS n FROM sessions').get().n,0);
});

test('directory migration preserves existing principals, role grants and command-independent identity state only once',()=>{
  const old=new DatabaseSync(':memory:'),shared=new DatabaseSync(':memory:');
  try{
    authority(old,{origin});old.exec("INSERT INTO accounts VALUES('legacy','legacy@example.test','Legacy',0); INSERT INTO members VALUES('legacy','https://accounts.example','publisher','granted'); INSERT INTO sessions VALUES('hash','legacy','https://accounts.example','publisher',9999999999999)");
    migrateDirectory(shared,old,origin);
    assert.equal(shared.prepare('SELECT sub FROM accounts').get().sub,'legacy');assert.equal(shared.prepare('SELECT status FROM members').get().status,'granted');
    shared.prepare("DELETE FROM sessions WHERE hash='hash'").run();migrateDirectory(shared,old,origin);
    assert.equal(shared.prepare('SELECT count(*) AS n FROM sessions').get().n,0);
  }finally{old.close();shared.close()}
});

test('merging a second legacy directory keeps the newest security epoch and cannot restore revoked sessions',()=>{
  const first=new DatabaseSync(':memory:'),second=new DatabaseSync(':memory:'),shared=new DatabaseSync(':memory:');
  try{
    for(const db of [first,second]){
      authority(db,{origin});
      db.exec("INSERT INTO accounts VALUES('member','member@example.test','Member',0); INSERT INTO sessions VALUES('old-token','member','https://accounts.example','publisher',9999999999999); INSERT INTO session_versions VALUES('old-token',0)");
    }
    first.exec("INSERT INTO account_security VALUES('member@example.test',0,0,0)");
    second.exec("INSERT INTO account_security VALUES('member@example.test',2,0,1234)");
    migrateDirectory(shared,first,'https://first.example');migrateDirectory(shared,second,'https://second.example');
    assert.equal(shared.prepare('SELECT version FROM account_security').get().version,2);
    assert.equal(shared.prepare('SELECT count(*) AS n FROM sessions').get().n,0);
    assert.equal(shared.prepare('SELECT count(*) AS n FROM session_versions').get().n,0);
  }finally{first.close();second.close();shared.close()}
});

test('account HTTP refuses unowned writes and cross-site requests without exposing encrypted jobs',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'ownwe-account-http-')),probe=http.createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');
  const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));const local='http://127.0.0.1:'+port,dex=fakeDex();
  const server=accountsServer({origin:local,path:path.join(dir,'private.sqlite'),directoryPath:path.join(dir,'directory.sqlite'),key:randomBytes(32),dex,autoStart:false,mailer:{send:async()=>({accepted:true})}});
  server.directory.prepare("INSERT INTO accounts VALUES('root','root@example.test','Root',1)").run();
  server.directory.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(digest('root-token'),'root',local,'account',Date.now()+60000);
  server.listen(port,'127.0.0.1');await once(server,'listening');t.after(async()=>{await server.shutdown();await rm(dir,{recursive:true,force:true})});
  const canonical=await fetch(local+'/molego/account',{redirect:'manual'});assert.equal(canonical.status,303);assert.equal(canonical.headers.get('location'),'/molego/account/');assert.equal(canonical.headers.getSetCookie().length,0);
  let cookies='ownwe_account_session=root-token';
  const state=await fetch(local+'/molego/account/api/state',{headers:{Cookie:cookies}});cookies+='; '+state.headers.getSetCookie()[0].split(';')[0];const data=await state.json();
  assert.equal(data.user.email,'root@example.test');assert.ok(data.csrf);
  const post=(value,originHeader=local)=>fetch(local+'/molego/account/invites',{method:'POST',headers:{Cookie:cookies,Origin:originHeader,'Content-Type':'application/json'},body:JSON.stringify(value)});
  assert.equal((await post({key:randomUUID(),csrf:data.csrf,email:'new@example.test'},'https://attacker.example')).status,403);
  assert.equal((await post({key:randomUUID(),csrf:'wrong',email:'new@example.test'})).status,403);
  const made=await post({key:randomUUID(),csrf:data.csrf,email:'new@example.test'});assert.equal(made.status,200);
  const text=await (await fetch(local+'/molego/account/api/state',{headers:{Cookie:cookies}})).text();
  assert.ok(!/payload|token=|private_key/.test(text));
  const logout=await fetch(local+'/molego/account/logout',{method:'POST',redirect:'manual',headers:{Cookie:cookies,Origin:local,'Content-Type':'application/json'},body:JSON.stringify({csrf:data.csrf,key:randomUUID()})});
  assert.equal(logout.status,303);assert.ok(logout.headers.getSetCookie().some(v=>v.startsWith('ownwe_account_session=;')));
});

test('open registration verifies email with a 6-digit one-time code, enforces attempt limits and expiry, and activates account',async t=>{
  const f=fixture(t,{registration:'open'}),email='code-user@example.test',s=f.store.browser(null,'code-ip');
  const sent=f.store.register(s,{...f.b(),email},'code-ip');
  assert.equal(sent.mode,'code');
  await f.store.tick();
  const mail=f.mails.find(m=>m.to===email);
  assert.ok(mail,'verification code mail sent');
  assert.equal(mail.subject,'MoleGo 注册验证码');
  assert.ok(!mail.text.includes('/link/verify'),'code mail omits activation link');
  const code=mail.text.match(/验证码为：(\d{6})/)?.[1];
  assert.ok(code,'6-digit code present');
  const password='CodeVerifiedPassword123!';
  const wrong=code==='000000'?'111111':'000000';
  await assert.rejects(()=>f.store.activateWithCode(s,{...f.b(),email,code:wrong,name:'测试用户',password,confirmation:password},'code-ip'),e=>e.http===400);
  const op=await f.store.activateWithCode(s,{...f.b(),email,code,name:'测试用户',password,confirmation:password},'code-ip');
  f.store.ready(op.id);await f.store.tick();
  assert.equal(f.store.operation(s,op.id).status,'done');
  assert.equal(await f.dex.verify(email,password),true);
  await assert.rejects(()=>f.store.activateWithCode(s,{...f.b(),email,code,name:'测试用户',password,confirmation:password},'code-ip'),e=>e.http===410);
  // Expiry check on another email
  const email2='expired-code@example.test';
  f.store.register(s,{...f.b(),email:email2},'code-ip');await f.store.tick();
  const code2=f.mails.find(m=>m.to===email2)?.text.match(/验证码为：(\d{6})/)?.[1];
  f.advance(600001);
  await assert.rejects(()=>f.store.activateWithCode(s,{...f.b(),email:email2,code:code2,name:'过期测试',password,confirmation:password},'code-ip'),e=>e.http===410);
});

test('password reset with 6-digit one-time code revokes sessions, updates password, and rejects reuse or wrong codes',async t=>{
  const f=fixture(t,{registration:'open'}),email='reset-code@example.test',s=f.store.browser(null,'reset-ip');
  f.store.register(s,{...f.b(),email},'reset-ip');await f.store.tick();
  const regCode=f.mails.find(m=>m.to===email&&m.subject==='MoleGo 注册验证码')?.text.match(/验证码为：(\d{6})/)?.[1];
  const oldPass='InitialPassword123!';
  const regOp=await f.store.activateWithCode(s,{...f.b(),email,code:regCode,name:'重设测试',password:oldPass,confirmation:oldPass},'reset-ip');
  f.store.ready(regOp.id);await f.store.tick();
  assert.equal(await f.dex.verify(email,oldPass),true);
  f.issue('sub-reset',email,'old-session','https://c.example','publisher');
  const comm=authority(f.directory,{origin:'https://c.example'});
  assert.equal(comm.identity({headers:{authorization:'Bearer old-session'}}).sub,'sub-reset');

  const reqOut=await f.store.resetRequest(s,{...f.b(),email},'reset-ip');
  assert.equal(reqOut.mode,'code');
  await f.store.tick();
  const resetMail=f.mails.find(m=>m.to===email&&m.subject==='MoleGo 重设密码验证码');
  assert.ok(resetMail,'reset code mail sent');
  assert.ok(!resetMail.text.includes('/link/reset'),'reset code mail omits reset link');
  const resetCode=resetMail.text.match(/验证码为：(\d{6})/)?.[1];
  assert.ok(resetCode,'6-digit reset code present');

  const newPass='UpdatedPassword456!';
  const badCode=resetCode==='000000'?'111111':'000000';
  await assert.rejects(()=>f.store.resetWithCode(s,{...f.b(),email,code:badCode,password:newPass,confirmation:newPass},'reset-ip'),e=>e.http===400);
  const resetOp=await f.store.resetWithCode(s,{...f.b(),email,code:resetCode,password:newPass,confirmation:newPass},'reset-ip');
  f.store.ready(resetOp.id);await f.store.tick();
  assert.equal(f.store.operation(s,resetOp.id).status,'done');
  assert.throws(()=>comm.identity({headers:{authorization:'Bearer old-session'}}),e=>e.http===401);
  assert.equal(await f.dex.verify(email,oldPass),false);
  assert.equal(await f.dex.verify(email,newPass),true);
  await assert.rejects(()=>f.store.resetWithCode(s,{...f.b(),email,code:resetCode,password:newPass,confirmation:newPass},'reset-ip'),e=>e.http===410);
});

test('email verification code login verifies one-time 6-digit code, issues valid session, and rejects reuse or wrong codes',async t=>{
  const f=fixture(t,{registration:'open'}),email='login-otp@example.test',s=f.store.browser(null,'login-ip');
  f.store.register(s,{...f.b(),email},'login-ip');await f.store.tick();
  const regCode=f.mails.find(m=>m.to===email&&m.subject==='MoleGo 注册验证码')?.text.match(/验证码为：(\d{6})/)?.[1];
  const pass='LoginOtpPass123!';
  const regOp=await f.store.activateWithCode(s,{...f.b(),email,code:regCode,name:'免密用户',password:pass,confirmation:pass},'login-ip');
  f.store.ready(regOp.id);await f.store.tick();

  const reqOut=await f.store.loginCodeRequest(s,{...f.b(),email},'login-ip');
  assert.equal(reqOut.mode,'code');
  await f.store.tick();
  const loginMail=f.mails.find(m=>m.to===email&&m.subject==='MoleGo 登录验证码');
  assert.ok(loginMail,'login OTP mail sent');
  const loginCode=loginMail.text.match(/验证码为：(\d{6})/)?.[1];
  assert.ok(loginCode,'6-digit login code present');

  const wrong=loginCode==='000000'?'111111':'000000';
  await assert.rejects(()=>f.store.verifyLoginCode(s,{email,code:wrong},'login-ip'),e=>e.http===400);
  const verified=await f.store.verifyLoginCode(s,{email,code:loginCode},'login-ip');
  assert.equal(verified.email,email);
  assert.equal(verified.name,'免密用户');
  assert.ok(verified.sub);
  const issued=f.auth.issueVerifiedSession(verified,'account','account/');
  assert.ok(issued.cookie.includes('ownwe_session='));
  const token=issued.cookie.match(/ownwe_session=([^;]+)/)?.[1];
  assert.equal(f.auth.identity({headers:{cookie:'ownwe_session='+token}}).email,email);
  await assert.rejects(()=>f.store.verifyLoginCode(s,{email,code:loginCode},'login-ip'),e=>e.http===410);
});

test('browser sessions persist for 30 days with sliding renewal and single-use SSO handoffs honor security epoch',async t=>{
  const f=fixture(t,{registration:'open'});
  const commA='https://comm-a.example',commB='https://comm-b.example';
  f.directory.prepare('INSERT INTO alliance VALUES(?)').run(commA);
  f.directory.prepare('INSERT INTO alliance VALUES(?)').run(commB);
  const authA=authority(f.directory,{origin:commA});
  const authB=authority(f.directory,{origin:commB});
  const sub='sso-user',email='sso@example.test';
  const issued=authA.issueVerifiedSession({sub,email,name:'持久用户'},'publisher','me');
  assert.match(issued.cookie,/Max-Age=2592000/);
  const tokA=issued.cookie.match(/ownwe_session=([^;]+)/)?.[1];
  const hashA=digest(tokA);
  // Simulate session older than 1 hour -> identity() renews expiry and emits _renewedCookie
  const agedExp=Date.now()+10*86400000;
  f.directory.prepare('UPDATE sessions SET expires=? WHERE hash=?').run(agedExp,hashA);
  const uA=authA.identity({headers:{cookie:'ownwe_session='+tokA}});
  assert.ok(uA._renewedCookie&&uA._renewedCookie.includes('ownwe_session='+tokA),'sliding renewal emits refreshed cookie');
  const renewedExp=f.directory.prepare('SELECT expires FROM sessions WHERE hash=?').get(hashA).expires;
  assert.ok(renewedExp>agedExp+15*86400000,'session expiry extended to ~30 days');

  // Single-use SSO handoff from community A -> community B
  const ticketB=authA.createHandoff(uA,commB,'publisher');
  const redeemedB=authB.redeemHandoff(ticketB,'community');
  assert.match(redeemedB.cookie,/Max-Age=2592000/);
  const tokB=redeemedB.cookie.match(/ownwe_session=([^;]+)/)?.[1];
  assert.equal(authB.identity({headers:{cookie:'ownwe_session='+tokB}}).email,email);
  // Replay must fail
  assert.throws(()=>authB.redeemHandoff(ticketB,'community'),e=>e.http===401);

  // Handoff from community A -> account center, invalidated if account_security.version bumps
  const ticketAcc=authA.createHandoff(uA,origin,'account');
  f.directory.prepare('INSERT OR REPLACE INTO account_security VALUES(?,2,0,0)').run(email);
  assert.throws(()=>f.auth.redeemHandoff(ticketAcc,'account/'),e=>e.http===401);
});
