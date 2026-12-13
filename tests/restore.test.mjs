import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,rm,writeFile,mkdir,access} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomUUID,randomBytes} from 'node:crypto';
import {authority} from '../services/identity/authority.mjs';
import {accountStore} from '../services/identity/accounts.mjs';
import {liveServer} from '../services/core/server.mjs';
import {fenceRestoredDatabase} from '../scripts/operations/restore-fence.mjs';
import {restoreIsolated} from '../scripts/operations/cold-backup.mjs';

test('restore retains business, grants and unread notices while fencing sessions, old security links and pending side effects',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'ownwe-restore-')),identityPath=path.join(dir,'directory.sqlite'),privatePath=path.join(dir,'accounts.sqlite'),corePath=path.join(dir,'core.sqlite');
  let reopened=[];t.after(async()=>{for(const db of reopened)db.close();await rm(dir,{recursive:true,force:true})});
  const directory=new DatabaseSync(identityPath),auth=authority(directory,{origin:'https://community.example'}),db=new DatabaseSync(privatePath);
  const store=accountStore({db,directory,auth,origin:'https://community.example',key:randomBytes(32),dex:{close(){}},autoStart:false});
  directory.exec("INSERT INTO accounts VALUES('owner','owner@example.test','Owner',1); INSERT INTO members VALUES('owner','https://community.example','publisher','granted'); INSERT INTO sessions VALUES('old','owner','https://community.example','publisher',9999999999999)");
  const notice=auth.notices.push({owner:'owner',community:'https://community.example',role:'publisher',kind:'membership',object:'admission',version:1,title:'已批准',message:'待查看'});
  db.exec("INSERT INTO account_tokens VALUES('old-link','reset','owner@example.test',NULL,9999999999999,NULL,NULL); INSERT INTO account_invites VALUES('invitation','owner@example.test','owner','active',9999999999999,1,NULL)");
  db.prepare("INSERT INTO account_jobs(id,browser,email,kind,payload,status,next_attempt,created,updated) VALUES('old-job','browser','owner@example.test','password','encrypted','queued',1,1,1)").run();
  db.prepare("INSERT INTO account_mail(id,email,payload,ref_kind,ref,status,next_attempt,created,updated) VALUES('mail','owner@example.test','encrypted','account_notice',?,'sending',1,1,1)").run(notice);
  await store.close();db.close();directory.close();
  const server=liveServer({path:corePath,identityPath,origin:'https://community.example'});
  const core=new DatabaseSync(corePath),oldEpoch=core.prepare('SELECT epoch FROM collab_sync_state').get().epoch;core.prepare('INSERT INTO orders VALUES(?,?)').run('historic',JSON.stringify({id:'historic',state:'closed_unmanaged',deliveries:[{revision_id:'saved-version'}]}));
  core.prepare('INSERT INTO notify_preferences VALUES(?,?,?)').run('owner','publisher',JSON.stringify({enabled:true,mode:'immediate'}));
  core.prepare("INSERT INTO notify_jobs(id,event,owner,role,binding,binding_version,round,kind,status,next_attempt,attempts,created,updated) VALUES(?,NULL,'owner','publisher','channel',1,0,'task','sending',1,1,'old','old')").run(randomUUID());
  core.close();server.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));await server.shutdown();
  assert.deepEqual(fenceRestoredDatabase(identityPath,10000).kinds,['directory']);assert.deepEqual(fenceRestoredDatabase(privatePath,10000).kinds,['private-accounts']);assert.deepEqual(fenceRestoredDatabase(corePath,10000).kinds,['core']);
  const d=new DatabaseSync(identityPath),p=new DatabaseSync(privatePath),c=new DatabaseSync(corePath);reopened=[d,p,c];
  assert.equal(d.prepare('SELECT count(*) AS n FROM sessions').get().n,0);assert.equal(d.prepare('SELECT status FROM members').get().status,'granted');assert.equal(d.prepare('SELECT read_at FROM account_notices WHERE id=?').get(notice).read_at,null);assert.equal(d.prepare('SELECT mail_queued FROM account_notices WHERE id=?').get(notice).mail_queued,1);
  assert.equal(p.prepare('SELECT used FROM account_tokens').get().used,10000);assert.equal(p.prepare('SELECT status FROM account_invites').get().status,'revoked');assert.equal(p.prepare('SELECT status FROM account_jobs').get().status,'failed');assert.equal(p.prepare('SELECT status FROM account_mail').get().status,'uncertain');
  assert.equal(c.prepare('SELECT status FROM notify_jobs').get().status,'uncertain');assert.equal(JSON.parse(c.prepare('SELECT body FROM notify_preferences').get().body).enabled,false);assert.equal(JSON.parse(c.prepare('SELECT body FROM orders').get().body).deliveries[0].revision_id,'saved-version');
  assert.notEqual(c.prepare('SELECT epoch FROM collab_sync_state').get().epoch,oldEpoch);
});

test('a corrupt backup or path escaping its directory is rejected before creating any restore output or Docker resource',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'ownwe-bad-backup-')),backup=path.join(root,'backup'),output=path.join(root,'restore');await mkdir(backup);t.after(()=>rm(root,{recursive:true,force:true}));
  const m={format:1,status:'complete',helperImage:'sha256:'+'a'.repeat(64),volumes:[],projects:[{file:'project-0.json',sha256:'invalid'}],binds:[]};await writeFile(path.join(backup,'project-0.json'),'tampered');
  await writeFile(path.join(backup,'manifest.json'),JSON.stringify(m));await assert.rejects(()=>restoreIsolated({backup,output,tag:'test-corrupt',confirmed:true}),/校验失败/);await assert.rejects(()=>access(output));
  m.projects[0].file='../outside.json';await writeFile(path.join(backup,'manifest.json'),JSON.stringify(m));await assert.rejects(()=>restoreIsolated({backup,output,tag:'test-corrupt',confirmed:true}),/校验失败/);await assert.rejects(()=>access(output));
});
