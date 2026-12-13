import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID,randomBytes} from 'node:crypto';
import {authority} from '../services/identity/authority.mjs';
import {accountStore} from '../services/identity/accounts.mjs';
import {bootstrapOperator} from '../services/identity/bootstrap-operator.mjs';
import {installConfig,ownsResources} from '../scripts/operations/install.mjs';
import {healthReport,verifyEndpoints} from '../services/operations/health-report.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {once} from 'node:events';

test('first-operator bootstrap creates a writable identity once; retry preserves changed passwords and never restores revoked community access',async t=>{
  const db=new DatabaseSync(':memory:'),directory=new DatabaseSync(':memory:'),origin='https://community.example',email='owner@example.test',auth=authority(directory,{origin,operator:email});
  let identity,creates=0;const dex={async findPassword(){return identity},async createPassword(value){creates++;identity={...value};return {}},close(){}};
  const store=accountStore({db,directory,auth,dex,origin,key:randomBytes(32),autoStart:false});t.after(async()=>{await store.close();db.close();directory.close()});
  const spec={id:randomUUID(),email,name:'首位运营者',hash:'$2b$12$'+'x'.repeat(53)};
  await bootstrapOperator({db,directory,dex,spec,origin,email});assert.equal(creates,1);assert.equal(auth.isAllied(),true);assert.equal(db.prepare('SELECT user_id FROM account_users').get().user_id,spec.id);
  assert.equal(directory.prepare('SELECT count(*) AS n FROM accounts').get().n,0,'The OIDC subject is created by a verified login, never inferred from a raw Dex user ID');
  directory.exec('DELETE FROM alliance');identity.hash='changed-by-owner';await bootstrapOperator({db,directory,dex,spec:{...spec,hash:undefined,completed:true},origin,email});
  assert.equal(creates,1);assert.equal(identity.hash,'changed-by-owner');assert.equal(auth.isAllied(),false);
  await assert.rejects(()=>bootstrapOperator({db,directory,dex,spec:{...spec,id:randomUUID()},origin,email}),/拒绝覆盖/);
});

test('a fresh installation cannot attach foreign containers, named volumes or networks under a colliding project name',()=>{
  const file=path.resolve('private-install/compose.json'),state={project:'ownwe-main',resourceOwner:'new-installation'},container={Config:{Labels:{'com.docker.compose.project.config_files':file,'ownwe.installation':'new-installation'}}};
  assert.doesNotThrow(()=>ownsResources(state,file,[container],[{Labels:{'ownwe.installation':'new-installation'}}],[{Labels:{'ownwe.installation':'new-installation'}}]));
  assert.throws(()=>ownsResources(state,file,[],[{Labels:{'ownwe.installation':'somebody-else'}}],[]),/拒绝/);
  assert.throws(()=>ownsResources(state,file,[],[],[{Labels:{}}]),/拒绝/);
  assert.throws(()=>ownsResources(state,file,[{Config:{Labels:{'com.docker.compose.project.config_files':path.resolve('other/compose.json'),'ownwe.installation':'new-installation'}}}],[],[]),/其他安装占用/);
});

test('operations checks surface failed mail and missing account SMTP without exposing recipients, payloads or credentials',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'ownwe-health-')),p=path.join(dir,'private.sqlite'),d=path.join(dir,'directory.sqlite'),db=new DatabaseSync(p),directory=new DatabaseSync(d),origin='https://community.example',auth=authority(directory,{origin});
  const store=accountStore({db,directory,auth,origin,key:randomBytes(32),dex:{close(){}},autoStart:false});
  t.after(async()=>{await store.close();db.close();directory.close();await rm(dir,{recursive:true,force:true})});
  db.exec("INSERT INTO account_mail(id,email,payload,ref_kind,status,next_attempt,created,updated) VALUES('mail','private-recipient@example.test','secret-encrypted-payload','notice','failed',1,1,1)");
  const result=healthReport({OWNWE_ACCOUNT_DB:p,AIGO_C2_DB:d,OWNWE_ACCOUNT_KEY:'do-not-log-private-key'});assert.equal(result.operational,true);assert.equal(result.attention,true);assert.equal(result.smtpConfigured,false);assert.equal(result.queues.account_mail.failed,1);
  assert.ok(!/private-recipient|secret-encrypted|do-not-log/.test(JSON.stringify(result)));assert.equal(db.prepare('SELECT payload FROM account_mail').get().payload,'secret-encrypted-payload');
});
test('a reachable endpoint with the wrong identity issuer is reported unhealthy',async t=>{
  const server=http.createServer((req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(req.url.includes('openid-configuration')?{issuer:'https://wrong.example'}:{domain:'http://127.0.0.1:'+server.address().port}))});server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port,endpoints=await verifyEndpoints(base,base+'/identity');assert.equal(endpoints.find(r=>r.route.includes('openid-configuration')).ok,false);assert.equal(endpoints.find(r=>r.route==='/molego/v1/communities/self').ok,true);
});
test('bootstrap refuses an existing identity belonging to another owner and cannot grant access on failure',async t=>{
  const db=new DatabaseSync(':memory:'),directory=new DatabaseSync(':memory:'),origin='https://community.example',email='owner@example.test',auth=authority(directory,{origin,operator:email});
  const dex={async findPassword(){return {user_id:'someone-else'}},async createPassword(){throw Error('must not overwrite')},close(){}};
  const store=accountStore({db,directory,auth,dex,origin,key:randomBytes(32),autoStart:false});t.after(async()=>{await store.close();db.close();directory.close()});
  await assert.rejects(()=>bootstrapOperator({db,directory,dex,spec:{id:randomUUID(),email,name:'运营者',hash:'$2b$12$'+'x'.repeat(53)},origin,email}),/拒绝覆盖密码/);assert.equal(auth.isAllied(),false);
});
test('installation configuration fixes a real HTTPS domain and independent project, with explicit operator and email files',()=>{
  const raw={project:'ownwe-new',origin:'https://community.example',communityName:'新社区',operator:{email:'OWNER@example.test',name:'运营者',passwordFile:'operator.txt'},tlsCert:'tls.crt',tlsKey:'tls.key',smtpConfig:'smtp.json'};
  const parsed=installConfig(raw,process.cwd());assert.equal(parsed.operator.email,'owner@example.test');assert.equal(parsed.listenAddress,'127.0.0.1');assert.equal(parsed.registration,'invite');assert.equal(parsed.port,443);
  for(const origin of ['http://community.example','https://community.example/path','https://user@community.example','https://community.example;return'])assert.throws(()=>installConfig({...raw,origin},process.cwd()));
  assert.throws(()=>installConfig({...raw,project:'aigo-acceptance'},process.cwd()));assert.throws(()=>installConfig({...raw,smtpConfig:null},process.cwd()));
});
