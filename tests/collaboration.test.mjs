import {keys} from '../core/shared/protocol.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { request as httpRequest } from 'node:http';
import { createServer as createSmtpServer } from 'node:net';
import { liveServer } from '../services/core/server.mjs';
import { digest } from '../services/identity/authority.mjs';
import { perform } from '../packages/sdk/lifecycle.mjs';
import { LocalSync } from '../packages/sdk/local-sync.mjs';
import { collaborationClient } from '../packages/sdk/collaboration.mjs';
import { localClient } from '../apps/local-client.mjs';
import { run as cliRun } from '../apps/cli/ownwe.mjs';
import { itemLink } from '../scripts/acceptance/smtp-receiver.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';

// Uses the real C1 HTTP and persistent database; identities are deliberately fixture-issued.
async function fixture(t,overrides={}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ownwe-collaboration-'));
  const filename = path.join(dir, 'core.sqlite');
  const cleanup = [];
  const config = { origin: 'https://collaboration.example', path: filename,...overrides };
  if(process.env.MOLEGO_TEST_KERNEL==='1')config.kernel={kind:'community',name:'Standalone',...keys(),enabled:['web','commission','notify-email','market']};
  let server, address;
  async function start() {
    server = liveServer(config);
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    address = 'http://127.0.0.1:' + server.address().port;
  }
  await start();
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA busy_timeout=3000');
  for (const [sub,role] of [['publisher','publisher'],['maker','fulfiller'],['peer','fulfiller'],['outsider','fulfiller']]) {
    db.prepare('INSERT INTO accounts VALUES(?,?,?,0)').run(sub, sub+'@example.test', sub);
    db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(digest(sub), sub, config.origin, role, Date.now()+600000);
    db.prepare("INSERT INTO members VALUES(?,?,?,'granted')").run(sub, config.origin, role);
  }
  if(!config.kernel)db.prepare('INSERT INTO alliance VALUES(?)').run(config.origin);
  t.after(async () => {
    for(const close of cleanup.reverse()) await close();
    await server.shutdown(); db.close(); await rm(dir,{recursive:true,force:true});
  });
  async function api(sub, route, body, expected=200) {
    const response = await fetch(address+'/molego/v1'+route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer '+sub, 'Content-Type':'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status,expected,route+' '+JSON.stringify(data));
    return data;
  }
  const command = (sub, route, fields={}, expected=200) => api(sub, route,{key:randomUUID(),...fields},expected);
  async function task(mode='proposal_bid') {
    const made = await command('publisher','/demands',{title:'独立协作空间',brief:'完成设计并逐版复核',mode,rail:'unmanaged',format:'qa_thread'});
    await command('publisher','/demands/'+made.id+'/publish');
    return made.id;
  }
  async function respond(id,actor='maker') {
    await command(actor,'/demands/'+id+'/responses',{text:actor+'的方案'});
    return (await api(actor,'/sync/snapshot')).workspaces.find(w=>w.demand_id===id);
  }
  const restart = async () => { await server.shutdown(); await start(); };
  return { api, command, task, respond, db, restart, config, dir, cleanup, get address(){return address},get server(){return server} };
}

async function enableNotifications(f,actor='maker') {
  const test=await f.command(actor,'/notifications/test',{target:'attacker@example.test'});
  await f.server.notifications.tick();
  await f.command(actor,'/notifications/binding',{binding_id:test.binding_id,enabled:true,received:'yes'});
  await f.command(actor,'/notifications/preferences',{enabled:true,summary:true});
  return test;
}

test('server notification worker binds only the owner mailbox, persists receipts and keeps read and completion independent',async t=>{
  let now=Date.now();const messages=[];
  const f=await fixture(t,{notificationAutoStart:false,notificationClock:()=>now,notificationPlugin:{send:async m=>{messages.push(m);return {accepted:true,provider_id:'provider-'+messages.length}}}});
  const id=await f.task(),w=await f.respond(id);
  const test=await f.command('maker','/notifications/test',{target:'attacker@example.test'});
  await f.command('maker','/notifications/binding',{binding_id:test.binding_id,enabled:true,received:'yes'},409);
  await f.server.notifications.tick();
  assert.equal(messages[0].to,'maker@example.test');
  await f.command('maker','/notifications/binding',{binding_id:test.binding_id,enabled:true,received:'yes'});
  await f.command('maker','/notifications/preferences',{enabled:true,summary:false});
  now+=6000;
  const issue=await f.command('publisher','/workspaces/'+w.id+'/issues',{title:'私有问题标题',text:'私有正文绝不能出现在默认通知'});
  await f.server.notifications.tick();
  assert.equal(messages.length,2);assert.equal(messages[1].to,'maker@example.test');
  assert.ok(messages[1].text.includes('/molego/workspaces/'+w.id+'?role=fulfiller'));
  assert.ok(!messages[1].text.includes('私有问题标题'));assert.ok(!messages[1].text.includes('私有正文'));
  const inbox=await f.api('maker','/notifications');assert.equal(inbox.jobs.filter(j=>j.status==='accepted').length,2);
  assert.equal((await f.api('peer','/notifications')).jobs.length,0);
  assert.ok((await f.api('maker','/todos')).items.some(t=>t.object_id===issue.id));
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM collab_read_receipts').get().n,0);
  await f.restart();await f.server.notifications.tick();assert.equal(messages.length,2);
});

test('notification DND, digest, cancellation and revocation recheck the current pending item before delivery',async t=>{
  let now=Date.parse('2026-12-01T08:00:00Z');const messages=[];
  const f=await fixture(t,{notificationAutoStart:false,notificationClock:()=>now,notificationPlugin:{send:async m=>{messages.push(m);return {accepted:true}}}});
  const id=await f.task(),w=await f.respond(id);await enableNotifications(f);
  await f.command('maker','/notifications/preferences',{enabled:true,mode:'digest',digest_minutes:5,quiet_start:'15:00',quiet_end:'17:00',timezone:'Asia/Shanghai'});
  const issue=await f.command('publisher','/workspaces/'+w.id+'/issues',{title:'等待后取消',text:'无需再提醒已处理事项'});
  await f.server.notifications.tick();assert.equal(messages.length,1);
  assert.equal((await f.api('maker','/notifications')).jobs.find(j=>j.kind==='task').next_attempt,Date.parse('2026-12-01T09:00:00Z'));
  await f.command('maker','/issues/'+issue.id,{state:'resolved',expected_version:1});
  await f.command('publisher','/issues/'+issue.id,{state:'closed',expected_version:2});
  now=Date.parse('2026-12-01T09:01:00Z');await f.server.notifications.tick();
  assert.equal(messages.length,1);assert.equal((await f.api('maker','/notifications')).jobs.find(j=>j.kind==='task').status,'cancelled');
  await f.command('maker','/notifications/preferences',{enabled:true,mode:'digest',quiet_start:'',quiet_end:''});
  await f.command('publisher','/workspaces/'+w.id+'/issues',{title:'即将撤权',text:'发送前再鉴权'});
  await f.server.notifications.tick();
  f.db.prepare("UPDATE members SET status='pending' WHERE sub='maker'").run();
  now+=600000;await f.server.notifications.tick();assert.equal(messages.length,1);
  assert.ok(f.db.prepare("SELECT count(*) AS n FROM notify_jobs WHERE error='ACCESS_REVOKED'").get().n>0);
});

test('notification retries honor provider delays, uncertain sends require replay, and duplicate workers share a durable lease',async t=>{
  let now=Date.now(),mode='ok',release;const messages=[];
  const plugin={send:async m=>{
    messages.push(m);
    if(mode==='rate')throw Object.assign(Error('limit'),{code:'RATE_LIMITED',retry_after:120});
    if(mode==='unknown')throw Object.assign(Error('lost response'),{code:'SMTP_UNKNOWN',ambiguous:true});
    if(mode==='wait')await new Promise(resolve=>{release=resolve});
    return {accepted:true,provider_id:'p-'+messages.length};
  }};
  const f=await fixture(t,{notificationAutoStart:false,notificationClock:()=>now,notificationPlugin:plugin});
  const id=await f.task(),w=await f.respond(id);await enableNotifications(f);now+=6000;
  await f.command('publisher','/workspaces/'+w.id+'/issues',{title:'重试检查',text:'provider delay'});
  mode='rate';await f.server.notifications.tick();
  let job=(await f.api('maker','/notifications')).jobs.find(j=>j.kind==='task');
  assert.equal(job.status,'retry');assert.equal(job.next_attempt,now+120000);
  now+=119000;await f.server.notifications.tick();assert.equal(messages.length,2);
  now+=1001;mode='unknown';await f.server.notifications.tick();
  job=(await f.api('maker','/notifications')).jobs.find(j=>j.kind==='task');assert.equal(job.status,'uncertain');
  now+=200000;await f.server.notifications.tick();assert.equal(messages.length,3);
  await f.command('peer','/notifications/jobs/'+job.id+'/retry',{},404);
  await f.command('maker','/notifications/jobs/'+job.id+'/retry',{});
  const other=liveServer(f.config);other.listen(0,'127.0.0.1');await once(other,'listening');f.cleanup.push(()=>other.shutdown());
  mode='wait';const first=f.server.notifications.tick();
  await new Promise(resolve=>setImmediate(resolve));assert.ok(release);
  await other.notifications.tick();assert.equal(messages.length,4);
  release();await first;
  assert.equal((await f.api('maker','/notifications')).jobs.find(j=>j.id===job.id).status,'accepted');
});

test('email plugin delivers through a real controlled SMTP receiver while both local Clients are absent',async t=>{
  const received=[],sockets=new Set();let now=Date.now();
  const smtp=createSmtpServer(socket=>{
    sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.setEncoding('utf8');socket.write('220 localhost test SMTP\r\n');
    let buffer='',data=false,lines=[];
    socket.on('data',chunk=>{buffer+=chunk;let boundary;while((boundary=buffer.indexOf('\r\n'))>=0){
      const line=buffer.slice(0,boundary);buffer=buffer.slice(boundary+2);
      if(data){if(line==='.'){received.push(lines.join('\r\n'));lines=[];data=false;socket.write('250 accepted\r\n')}else lines.push(line);continue}
      if(/^EHLO|^HELO/.test(line))socket.write('250-localhost\r\n250 8BITMIME\r\n');
      else if(/^DATA/.test(line)){data=true;socket.write('354 send data\r\n')}
      else if(/^QUIT/.test(line))socket.end('221 bye\r\n');
      else socket.write('250 ok\r\n');
    }});
  });
  smtp.listen(0,'127.0.0.1');await once(smtp,'listening');
  t.after(async()=>{for(const socket of sockets)socket.destroy();await new Promise(resolve=>smtp.close(resolve))});
  const f=await fixture(t,{notificationIntervalMs:100,notificationClock:()=>now,smtpEmail:{host:'127.0.0.1',port:smtp.address().port,from:'notify@example.test',allowInsecureLoopback:true}});
  const wait=async fn=>{for(let n=0;n<100;n++){if(await fn())return;await new Promise(resolve=>setTimeout(resolve,100))}throw Error('SMTP delivery timeout')};
  const id=await f.task(),w=await f.respond(id),made=await f.command('maker','/notifications/test',{});
  await wait(async()=>(await f.api('maker','/notifications')).jobs.some(j=>j.id===made.id&&j.status==='accepted'));
  await f.command('maker','/notifications/binding',{binding_id:made.binding_id,enabled:true,received:'yes'});
  await f.command('maker','/notifications/preferences',{enabled:true,mode:'digest',digest_minutes:5,summary:true});
  const second=await f.task(),other=await f.respond(second);
  await f.command('publisher','/workspaces/'+other.id+'/issues',{title:'另一空间的摘要事项',text:'合并邮件中的第一项'});
  await f.command('publisher','/workspaces/'+w.id+'/issues',{title:'本人离线仍需提醒',text:'有新的问题'});
  await wait(async()=>(await f.api('maker','/notifications')).jobs.filter(j=>j.kind==='task').length===2);
  now+=6*60000;
  await wait(async()=>(await f.api('maker','/notifications')).jobs.some(j=>j.kind==='task'&&j.status==='accepted'));
  assert.equal(received.length,2);assert.match(received[1],/To: maker@example.test/);
  assert.match(received[1],/Content-Type: text\/plain/);assert.match(received[1],/Message-ID:\s+<ownwe-/);
  assert.equal(new URL(itemLink({raw:received[1]},'本人离线仍需提醒')).pathname,'/molego/workspaces/'+w.id);
  assert.equal(new URL(itemLink({raw:received[1]},'另一空间的摘要事项')).pathname,'/molego/workspaces/'+other.id);
  assert.ok((await f.api('maker','/todos')).items.some(t=>t.kind==='issue'));
});

test('digest merges multiple pending items, reminder rounds stop at the configured cap and channel disable cancels queued work',async t=>{
  let now=Date.parse('2026-12-01T10:01:00Z');const messages=[];
  const f=await fixture(t,{notificationAutoStart:false,notificationClock:()=>now,notificationPlugin:{send:async m=>{messages.push(m);return {accepted:true}}}});
  const id=await f.task(),w=await f.respond(id),test=await enableNotifications(f);
  await f.command('maker','/notifications/preferences',{enabled:true,mode:'digest',digest_minutes:5,remind_minutes:15,remind_max:1});
  await f.command('publisher','/workspaces/'+w.id+'/issues',{title:'摘要事项一',text:'A'});
  await f.command('publisher','/workspaces/'+w.id+'/issues',{title:'摘要事项二',text:'B'});
  await f.server.notifications.tick();assert.equal(messages.length,1);
  now=Date.parse('2026-12-01T10:05:01Z');await f.server.notifications.tick();
  assert.equal(messages.length,2);assert.match(messages[1].subject,/2 项/);
  now+=15*60000+1;await f.server.notifications.tick();assert.equal(messages.length,3);
  now+=60*60000;await f.server.notifications.tick();assert.equal(messages.length,3);
  await f.command('publisher','/workspaces/'+w.id+'/issues',{title:'随后停用渠道',text:'C'});
  await f.server.notifications.tick();
  await f.command('maker','/notifications/binding',{binding_id:test.binding_id,enabled:false});
  now+=600000;await f.server.notifications.tick();assert.equal(messages.length,3);
  assert.ok((await f.api('maker','/notifications')).jobs.some(j=>j.status==='cancelled'));
});

async function localFixture(f,role,actor,{name=role,transport}={}) {
  const start=async()=>{
    const app=await localClient({role,dir:path.join(f.dir,name),intervalMs:250,transport:transport||((url,options)=>fetch(f.address+url.pathname+url.search,options)),community:f.config.origin});
    const response=await fetch(app.bootstrapUrl,{redirect:'manual'});
    const cookie=response.headers.get('set-cookie').split(';')[0];
    async function request(route,body,expected=200,extra={}){
      const r=await fetch(app.origin+route,{method:body===undefined?'GET':'POST',redirect:'manual',headers:{Cookie:cookie,Origin:app.origin,Accept:'application/json',...(body===undefined?{}:{'Content-Type':'application/json'}),...extra},body:body===undefined?undefined:JSON.stringify(body)});
      const text=await r.text();assert.equal(r.status,expected,route+' '+text.slice(0,500));
      return {response:r,text,data:r.headers.get('content-type')?.startsWith('application/json')?JSON.parse(text):null};
    }
    return {app,request,cookie};
  };
  let local=await start();
  await writeFile(local.app.credentialsFile,JSON.stringify({origins:{[f.config.origin]:{token:actor,role,expires:Date.now()+600000}}}));
  const q='?community='+encodeURIComponent(f.config.origin);
  await local.request('/local/sync'+q,{},303);
  f.cleanup.push(()=>local.app.close());
  return {q,get app(){return local.app},get cookie(){return local.cookie},request:(...args)=>local.request(...args),
    async restart(){await local.app.close();local=await start();await local.request('/local/sync'+q,{},303)}};
}

test('two runnable local applications enforce loopback sessions and scoped role credentials',async t=>{
  const f=await fixture(t),id=await f.task(),w=await f.respond(id);
  const p=await localFixture(f,'publisher','publisher'),m=await localFixture(f,'fulfiller','maker');
  assert.notEqual(p.app.origin,m.app.origin);assert.notEqual(p.cookie,m.cookie);
  const locked=await fetch(p.app.origin+'/local/snapshot'+p.q);assert.equal(locked.status,401);
  const badHost=await new Promise((resolve,reject)=>{
    const req=httpRequest(p.app.origin+'/local/snapshot'+p.q,{headers:{Host:'rebind.example',Cookie:p.cookie}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode))});
    req.on('error',reject);req.end();
  });
  assert.equal(badHost,403);
  await p.request('/local/sync'+p.q,{},403,{Origin:'https://attacker.example'});
  await p.request('/molego/v1/admin/alliance'+p.q,{},404);
  const snapshot=(await m.request('/local/snapshot'+m.q)).data;
  assert.equal(snapshot.actor,'maker');assert.equal(snapshot.tasks[0].id,id);
  assert.equal(snapshot.workspaces[0].id,w.id);
  await p.request('/molego/v1/workspaces/'+w.id+'/issues'+p.q,{key:randomUUID(),title:'客户端追问',text:'请更新版本'},303);
  await m.request('/local/sync'+m.q,{},303);
  assert.ok((await m.request('/local/snapshot'+m.q)).data.todos.some(t=>t.kind==='issue'));
  const html=await m.request('/molego/workspaces/'+w.id+m.q);
  assert.match(html.text,/仅存本地草稿/);assert.match(html.text,/community=/);
  assert.doesNotMatch(html.text,/Bearer maker/);
  const issue=(await f.api('maker','/workspaces/'+w.id)).issues[0];
  const updated=await m.request('/molego/v1/issues/'+issue.id+m.q,{key:randomUUID(),state:'in_progress',expected_version:issue.version},303);
  assert.ok(updated.response.headers.get('location').startsWith('/molego/workspaces/'+w.id+'?'));
  await m.request('/local/follow'+m.q,{all:'no',task_ids:[]},303);
  assert.equal((await m.request('/local/snapshot'+m.q)).data.followed_task_ids.length,0);
  assert.ok((await m.request('/local/snapshot'+m.q)).data.todos.some(t=>t.kind==='issue'));
});

test('local application preserves offline drafts across restarts and never resends an uncertain write as a new operation',async t=>{
  const f=await fixture(t),id=await f.task(),w=await f.respond(id);
  let online=true,loseReply=false;
  const m=await localFixture(f,'fulfiller','maker',{transport:async(url,options)=>{
    if(!online)throw Error('offline');
    const response=await fetch(f.address+url.pathname+url.search,options);
    if(loseReply&&options.method==='POST'&&url.pathname.endsWith('/comments')){loseReply=false;throw Error('response lost after commit')}
    return response;
  }});
  online=false;
  const key=randomUUID(),route='/molego/v1/workspaces/'+w.id+'/comments';
  await m.request(route+m.q,{key,text:'离线起草，等待确认',_local_draft:'yes'},303);
  assert.equal((await f.api('maker','/workspaces/'+w.id)).comments.length,0);
  online=true;await m.restart();
  let drafts=(await m.request('/local/snapshot'+m.q)).data.drafts;
  assert.equal(drafts.length,1);assert.equal(drafts[0].key,key);assert.equal(drafts[0].status,'draft');
  loseReply=true;
  await m.request('/local/drafts/'+drafts[0].id+'/send'+m.q,{confirm:'yes'},500);
  drafts=(await m.request('/local/snapshot'+m.q)).data.drafts;
  assert.equal(drafts[0].status,'uncertain');
  assert.equal((await f.api('maker','/workspaces/'+w.id)).comments.length,1);
  await m.restart();
  await m.request('/local/drafts/'+drafts[0].id+'/send'+m.q,{confirm:'yes'},303);
  assert.equal((await f.api('maker','/workspaces/'+w.id)).comments.length,1);
  assert.equal((await m.request('/local/snapshot'+m.q)).data.drafts[0].status,'sent');
  await m.request(route+m.q,{key,text:'改变了同一操作的内容'},409);
  f.db.prepare("UPDATE members SET status='pending' WHERE sub='maker'").run();
  await m.request('/local/sync'+m.q,{},403);
  const revoked=(await m.request('/local/snapshot'+m.q)).data;
  assert.equal(revoked.status,'revoked');assert.equal(revoked.workspaces.length,0);
});

test('private spaces, issue history and version iteration survive restart without granting another responder access',async t=>{
  const f=await fixture(t), id=await f.task(), maker=await f.respond(id), peer=await f.respond(id,'peer');
  assert.notEqual(maker.id,peer.id);
  await f.api('peer','/workspaces/'+maker.id,undefined,404);
  await f.api('outsider','/workspaces/'+maker.id,undefined,404);
  const issue=await f.command('publisher','/workspaces/'+maker.id+'/issues',{title:'修改配色',text:'请改为蓝色',assignee:'maker'});
  await f.command('maker','/issues/'+issue.id,{state:'closed',expected_version:1},403);
  const working=await f.command('maker','/issues/'+issue.id,{state:'in_progress',expected_version:1});
  await f.command('maker','/issues/'+issue.id,{state:'resolved',expected_version:1},409);
  const v1=await f.command('maker','/workspaces/'+maker.id+'/revisions',{expected_version:maker.version,text:'蓝色 v1',change_note:'处理配色',issue_ids:[issue.id]});
  const fixed=await f.command('maker','/issues/'+issue.id,{state:'resolved',expected_version:working.version,resolved_revision_id:v1.id});
  await f.command('publisher','/issues/'+issue.id,{state:'closed',expected_version:fixed.version});
  const before=await f.api('publisher','/workspaces/'+maker.id);
  assert.equal(before.issue_history.length,4);
  assert.equal(before.revisions[0].requirements.brief,'完成设计并逐版复核');
  assert.equal(before.issues[0].state,'closed');
  assert.equal((await f.api('peer','/workspaces/'+peer.id)).issues.length,0);
  await f.restart();
  const after=await f.api('maker','/workspaces/'+maker.id);
  assert.deepEqual(after.revisions,before.revisions);
  assert.deepEqual(after.issue_history,before.issue_history);
  const reopened=await f.command('publisher','/issues/'+issue.id,{state:'open',expected_version:4});
  assert.equal(reopened.version,5);
  assert.ok((await f.api('maker','/todos')).items.some(x=>x.object_id===issue.id));
});

test('writes and their events are atomic, retries are idempotent, and a failing write leaves no partial comment',async t=>{
  const f=await fixture(t), id=await f.task(), w=await f.respond(id);
  const before=await f.api('publisher','/sync/snapshot');
  const args={key:randomUUID(),text:'请解释本版',request_reply:true};
  const first=await f.api('publisher','/workspaces/'+w.id+'/comments',args);
  assert.deepEqual(await f.api('publisher','/workspaces/'+w.id+'/comments',args),first);
  await f.api('publisher','/workspaces/'+w.id+'/comments',{...args,text:'不同的操作'},409);
  const events=await f.api('maker','/sync/events?cursor='+encodeURIComponent(before.cursor));
  assert.equal(events.items.filter(e=>e.kind==='comment.created').length,1);
  const previous=(await f.api('publisher','/workspaces/'+w.id)).comments.length;
  await f.command('publisher','/workspaces/'+w.id+'/comments',{text:'不应保存',reply_to:'missing'},404);
  assert.equal((await f.api('publisher','/workspaces/'+w.id)).comments.length,previous);
  const response=await f.command('maker','/workspaces/'+w.id+'/comments',{text:'已说明',reply_to:first.id});
  assert.equal(response.reply_to,first.id);
  assert.equal((await f.api('maker','/todos')).items.filter(x=>x.kind==='reply').length,0);
  const recorded=await f.api('publisher','/commands/'+encodeURIComponent(args.key));
  assert.equal(recorded.found,true);assert.deepEqual(recorded.result,first);
  assert.equal((await f.api('peer','/commands/'+encodeURIComponent(args.key))).found,false);
  assert.equal((await f.api('publisher','/commands/not-yet-recorded')).state,'not_recorded');
  f.db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(digest('dual-role'), 'publisher',f.config.origin,'fulfiller',Date.now()+600000);
  f.db.prepare("INSERT INTO members VALUES(?,?,?,'granted')").run('publisher',f.config.origin,'fulfiller');
  await f.api('dual-role','/commands/'+encodeURIComponent(args.key),undefined,404);
});

test('device cursors, read receipts and task completion are independent and revoke applies to history',async t=>{
  const f=await fixture(t), id=await f.task(), w=await f.respond(id);
  const snapshot=await f.api('maker','/sync/snapshot');
  await f.command('publisher','/workspaces/'+w.id+'/issues',{title:'补材料',text:'请补充说明'});
  const events=await f.api('maker','/sync/events?cursor='+encodeURIComponent(snapshot.cursor));
  await f.api('maker','/sync/ack',{device:'desktop',cursor:events.cursor});
  await f.api('maker','/sync/ack',{device:'laptop',cursor:snapshot.cursor});
  const positions=f.db.prepare('SELECT device,cursor FROM collab_consumers WHERE sub=? ORDER BY device').all('maker');
  assert.ok(positions[0].cursor>positions[1].cursor);
  await f.command('maker','/workspaces/'+w.id+'/read');
  assert.ok((await f.api('maker','/todos')).items.some(x=>x.kind==='issue'));
  const replay=await f.api('maker','/sync/events?cursor='+encodeURIComponent(snapshot.cursor));
  assert.deepEqual(replay.items,events.items);
  f.db.prepare("UPDATE members SET status='pending' WHERE sub='maker'").run();
  await f.api('maker','/workspaces/'+w.id,undefined,403);
  await f.api('maker','/sync/events?cursor='+encodeURIComponent(snapshot.cursor),undefined,403);
});

test('SSE supplies an immediate authorized hint, HTTPS supplies durable data, and a revoked stream closes',async t=>{
  const f=await fixture(t),id=await f.task(),w=await f.respond(id),initial=await f.api('maker','/sync/snapshot');
  const controller=new AbortController();
  const response=await fetch(f.address+'/molego/v1/sync/stream?cursor='+encodeURIComponent(initial.cursor),{headers:{Authorization:'Bearer maker'},signal:controller.signal});
  assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/^text\/event-stream/);
  const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='';
  const event=async name=>{
    const timeout=AbortSignal.timeout(5000);
    while(!timeout.aborted){
      const {value,done}=await Promise.race([reader.read(),new Promise((_,reject)=>timeout.addEventListener('abort',()=>reject(Error('SSE timeout')),{once:true}))]);
      if(done)throw Error('Stream ended before '+name);
      buffer+=decoder.decode(value,{stream:true});
      let at;
      while((at=buffer.indexOf('\n\n'))>=0){const block=buffer.slice(0,at);buffer=buffer.slice(at+2);if(block.includes('event: '+name+'\n'))return block}
    }
  };
  try{
    await event('ready');
    const key=randomUUID();await f.api('publisher','/workspaces/'+w.id+'/comments',{key,text:'不在推送提示内泄露的私有正文',request_reply:true});
    const hint=await event('changed');assert.ok(!hint.includes('私有正文'));assert.ok(!hint.includes('text'));
    const durable=await f.api('maker','/sync/events?cursor='+encodeURIComponent(initial.cursor));
    assert.ok(durable.items.some(e=>e.kind==='comment.created'));
    f.db.prepare("UPDATE members SET status='pending' WHERE sub='maker'").run();
    const lost=await event('access_lost');assert.match(lost,/403/);
    assert.equal((await reader.read()).done,true);
  }finally{controller.abort();await reader.cancel().catch(()=>{});reader.releaseLock()}
});

test('stale, foreign and pruned cursors require a fresh snapshot instead of silently losing pending work',async t=>{
  const f=await fixture(t), id=await f.task(), w=await f.respond(id);
  const snapshot=await f.api('maker','/sync/snapshot');
  await f.command('publisher','/workspaces/'+w.id+'/issues',{title:'仍待处理',text:'重新同步应保留此问题'});
  f.db.prepare("UPDATE collab_events SET created='2000-01-01T00:00:00.000Z'").run();
  await f.restart();
  await f.api('maker','/sync/events?cursor='+encodeURIComponent(snapshot.cursor),undefined,410);
  const restored=await f.api('maker','/sync/snapshot');
  assert.ok(restored.todos.some(t=>t.kind==='issue'));
  assert.equal((await f.api('maker','/sync/events?cursor='+encodeURIComponent(restored.cursor))).items.length,0);
  const foreign=Buffer.from(JSON.stringify(['another-community',0])).toString('base64url');
  await f.api('maker','/sync/events?cursor='+foreign,undefined,410);
});

test('work revisions cannot bypass proposal awards and a formal delivery references its exact stored version',async t=>{
  const f=await fixture(t), id=await f.task(), w=await f.respond(id);
  await f.respond(id,'peer');
  const v=await f.command('maker','/workspaces/'+w.id+'/revisions',{expected_version:w.version,text:'原始版本内容',change_note:'首次方案'});
  await f.command('maker','/demands/'+id+'/deliveries',{revision_id:v.id},403);
  await f.command('publisher','/demands/'+id+'/award',{winner:'maker'});
  const order=await f.api('publisher','/demands/'+id);
  await f.command('maker','/demands/'+id+'/deliveries',{revision_id:v.id,expected_version:order.version,text:'试图替换版本正文'});
  const delivered=await f.api('publisher','/demands/'+id);
  assert.equal(delivered.deliveries[0].text,'原始版本内容');
  assert.equal(delivered.deliveries[0].revision_id,v.id);
  assert.equal((await f.api('maker','/workspaces/'+w.id)).revisions.length,1);
  const loser=(await f.api('peer','/sync/snapshot')).workspaces[0];
  assert.equal(loser.status,'not_selected');
  await f.command('peer','/workspaces/'+loser.id+'/comments',{text:'不应继续写入'},409);
  await f.command('publisher','/demands/'+id+'/acceptance',{decision:'reject',text:'请加说明'});
  assert.ok((await f.api('maker','/todos')).items.some(t=>t.kind==='fulfillment'));
  await f.command('maker','/demands/'+id+'/deliveries',{text:'修改后的正式版本'});
  await f.command('publisher','/demands/'+id+'/acceptance',{decision:'approve',expected_version:delivered.version},409);
  const latest=await f.api('publisher','/demands/'+id);
  await f.command('publisher','/demands/'+id+'/acceptance',{decision:'approve',expected_version:latest.version});
});

test('bounty entry updates require an explicit stored version and stop at the judging window',async t=>{
  const f=await fixture(t), id=await f.task('bounty'), w=await f.respond(id);
  assert.equal(w.revisions.length,1);
  const next=await f.command('maker','/workspaces/'+w.id+'/revisions',{expected_version:w.version,text:'参赛作品 v2',change_note:'修订作品'});
  let task=await f.api('maker','/demands/'+id);
  await f.command('maker','/workspaces/'+w.id+'/entry',{revision_id:next.id,expected_version:task.version});
  task=await f.api('maker','/demands/'+id);
  assert.equal(task.responses[0].text,'参赛作品 v2');
  assert.equal(task.responses[0].revision_id,next.id);
  await f.command('publisher','/demands/'+id+'/rank',{ranking:['maker']});
  await f.command('maker','/workspaces/'+w.id+'/entry',{revision_id:next.id,expected_version:task.version},409);
});

test('CLI work revision uploads preserve an explicit image through stored-version formal delivery',async t=>{
  const f=await fixture(t),id=await f.task('fcfs'),w=await f.respond(id);
  const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1EAAAAASUVORK5CYII=','base64');
  const file=path.join(f.dir,'sample.png');await writeFile(file,bytes);
  const revision=await cliRun(['workspace','revision',w.id,'--text','有样稿的工作版本','--image',file,'--version',String(w.version),'--key',randomUUID(),'--confirm'],{origin:f.address,token:'maker'});
  assert.equal(revision.image,'data:image/png;base64,'+bytes.toString('base64'));
  await f.command('maker','/demands/'+id+'/deliveries',{revision_id:revision.id});
  assert.equal((await f.api('publisher','/demands/'+id)).deliveries.at(-1).image,revision.image);
});

test('legacy responses and deliveries acquire stable identities only once across restarts',async t=>{
  const f=await fixture(t), id=await f.task('fcfs');
  const o=JSON.parse(f.db.prepare('SELECT body FROM orders WHERE id=?').get(id).body);
  perform(o,'maker','respond',{text:'旧响应'});
  delete o.responses[0].id;
  perform(o,'maker','deliver',{text:'旧版本'});
  f.db.prepare('UPDATE orders SET body=? WHERE id=?').run(JSON.stringify(o),id);
  await f.restart();
  const first=(await f.api('maker','/sync/snapshot')).workspaces[0];
  assert.ok(first.response_id); assert.equal(first.revisions.length,1);
  await f.restart();
  const second=(await f.api('maker','/sync/snapshot')).workspaces[0];
  assert.equal(second.id,first.id);
  assert.equal(second.response_id,first.response_id);
  assert.deepEqual(second.revisions,first.revisions);
});

test('local Client joins an existing manual task, persists drafts offline, and recovers an interrupted projection update',async t=>{
  const f=await fixture(t),id=await f.task(),w=await f.respond(id);
  let offline=false, failSnapshot=false;
  const transport=async(url,options)=>{
    if(offline||failSnapshot&&url.pathname.endsWith('/snapshot'))throw Error('模拟断线');
    return fetch(f.address+url.pathname+url.search,options);
  };
  const api=collaborationClient(f.config.origin,'maker',transport);
  const filename=path.join(f.dir,'maker-client.sqlite');
  let local=new LocalSync({filename,community:f.config.origin,role:'fulfiller',api,device:'maker-desktop'});
  f.cleanup.push(async()=>{await local.close()});
  let data=await local.sync();
  assert.ok(data.tasks.some(t=>t.id===id));
  const prior=data.cursor;
  offline=true;
  await assert.rejects(local.sync(),/模拟断线/);
  assert.equal(local.read().status,'offline');
  const draft=local.saveDraft({kind:'comment',workspace_id:w.id,data:{text:'离线保留的草稿'}});
  assert.equal((await f.api('maker','/workspaces/'+w.id)).comments.length,0);
  offline=false;
  await f.command('publisher','/workspaces/'+w.id+'/issues',{title:'客户端应看到的新问题',text:'请继续修改'});
  failSnapshot=true;
  await assert.rejects(local.sync(),/模拟断线/);
  assert.equal(local.connection().cursor,prior);
  assert.equal(local.db.prepare('SELECT count(*) AS n FROM client_inbox WHERE applied=0').get().n,1);
  await local.close();
  failSnapshot=false;
  local=new LocalSync({filename,community:f.config.origin,role:'fulfiller',api});
  data=await local.sync();
  assert.equal(data.device,'maker-desktop');
  assert.equal(data.workspaces.find(x=>x.id===w.id).issues.length,1);
  assert.equal(local.db.prepare('SELECT count(*) AS n FROM client_inbox').get().n,1);
  assert.equal(local.db.prepare('SELECT count(*) AS n FROM client_inbox WHERE applied=0').get().n,0);
  assert.equal(local.drafts()[0].id,draft.id);
});

test('a post-write refresh waits for a pre-write snapshot and then reads the newly committed state',{timeout:15000},async t=>{
  const f=await fixture(t),id=await f.task(),w=await f.respond(id);
  let freeze=false,captured,release;
  const paused=new Promise(resolve=>{captured=resolve}),resume=new Promise(resolve=>{release=resolve});
  const api=collaborationClient(f.config.origin,'maker',async(url,options)=>{
    const response=await fetch(f.address+url.pathname+url.search,options);
    if(freeze&&url.pathname.endsWith('/snapshot')){
      freeze=false;const bytes=await response.arrayBuffer();captured();await resume;
      return new Response(bytes,{status:response.status,headers:response.headers});
    }
    return response;
  });
  const local=new LocalSync({filename:path.join(f.dir,'causal-client.sqlite'),community:f.config.origin,role:'fulfiller',api});
  f.cleanup.push(()=>local.close());await local.sync();
  freeze=true;const background=local.sync();
  try{
    await paused;
    const message=await f.command('maker','/workspaces/'+w.id+'/comments',{text:'写入以后必须立即回读'});
    const afterWrite=local.sync({fresh:true});release();
    assert.equal((await background).workspaces[0].comments.length,0,'The blocked response really predates the write');
    const current=await afterWrite;
    assert.ok(current.workspaces[0].comments.some(c=>c.id===message.id),'A successful write must not render the in-flight older snapshot');
    assert.equal(current.status,'connected');
  }finally{release();await background.catch(()=>{})}
});

test('two local Clients have independent cursors and clear remote projections after revocation',async t=>{
  const f=await fixture(t),id=await f.task(),w=await f.respond(id);
  const api=collaborationClient(f.config.origin,'maker',(url,options)=>fetch(f.address+url.pathname+url.search,options));
  const first=new LocalSync({filename:path.join(f.dir,'desktop.sqlite'),community:f.config.origin,role:'fulfiller',api,device:'desktop'});
  const second=new LocalSync({filename:path.join(f.dir,'laptop.sqlite'),community:f.config.origin,role:'fulfiller',api,device:'laptop'});
  f.cleanup.push(async()=>{await first.close();await second.close()});
  await first.sync();await second.sync();
  await f.command('publisher','/workspaces/'+w.id+'/comments',{text:'两个设备都应收到',request_reply:true});
  await first.sync();
  assert.equal(second.read().workspaces[0].comments.length,0);
  await second.sync();
  assert.equal(second.read().workspaces[0].comments.length,1);
  const rows=f.db.prepare('SELECT cursor FROM collab_consumers WHERE sub=?').all('maker');
  assert.equal(rows.length,2);assert.equal(rows[0].cursor,rows[1].cursor);
  f.db.prepare("UPDATE members SET status='pending' WHERE sub='maker'").run();
  await assert.rejects(first.sync(),{status:403});
  assert.equal(first.read().status,'revoked');
  assert.equal(first.read().workspaces.length,0);
});

test('publisher CLI credentials use their own grant and cannot act as a fulfiller',async t=>{
  const f=await fixture(t);
  f.db.prepare("INSERT INTO sessions VALUES(?,?,?,?,?)").run(digest('publisher-cli'),'publisher',f.config.origin,'cli',Date.now()+60000);
  f.db.prepare('INSERT INTO session_scopes VALUES(?,?)').run(digest('publisher-cli'),'publisher');
  const id=await f.task();
  assert.equal((await f.api('publisher-cli','/demands/'+id)).id,id);
  assert.equal((await f.api('publisher-cli','/sync/snapshot')).role,'publisher');
  await f.command('publisher-cli','/demands/'+id+'/responses',{text:'不能跨角色接单'},403);
});

test('MCP publisher and collaboration tools use real role credentials, explicit approval and stable write keys',async t=>{
  const f=await fixture(t),id=await f.task(),w=await f.respond(id);
  f.db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(digest('publisher-cli'),'publisher',f.config.origin,'cli',Date.now()+60000);
  f.db.prepare('INSERT INTO session_scopes VALUES(?,?)').run(digest('publisher-cli'),'publisher');
  const filename=path.join(f.dir,'credentials.json');
  await writeFile(filename,JSON.stringify({origins:{[f.address]:{token:'maker',roles:{publisher:{token:'publisher-cli'},fulfiller:{token:'maker'}}}}}),{mode:0o600});
  const transport=new StdioClientTransport({command:process.execPath,args:['apps/cli/ownwe.mjs','mcp','serve'],
    env:{...process.env,AIGO_CORE_URL:f.address,AIGO_CREDENTIALS:filename}});
  const mcp=new Client({name:'r2-role-verification',version:'1.0.0'},{capabilities:{elicitation:{form:{}}}});
  let approve=true,confirmations=0;
  mcp.setRequestHandler(ElicitRequestSchema,async()=>{confirmations++;return approve?{action:'accept',content:{approved:true}}:{action:'decline'};});
  await mcp.connect(transport);
  f.cleanup.push(()=>mcp.close());
  const call=async(name,args={})=>{
    const result=await mcp.callTool({name,arguments:args});
    assert.equal(result.isError,undefined,JSON.stringify(result));
    return JSON.parse(result.content[0].text);
  };
  const draft=await call('publisher_draft',{key:'publisher-draft',title:'MCP 发布草稿',brief:'通过发布角色创建',mode:'fcfs',rail:'unmanaged',format:'qa_thread'});
  assert.equal((await f.api('publisher','/demands/'+draft.id)).title,'MCP 发布草稿');
  assert.equal((await call('workspace_show',{id:w.id,role:'publisher'})).id,w.id);
  const args={id:w.id,role:'publisher',key:'stable-mcp-issue',title:'需要补充',text:'请解释方案',assignee:'maker'};
  const issue=await call('issue_create',args);
  assert.deepEqual(await call('issue_create',args),issue);
  assert.equal((await f.api('maker','/workspaces/'+w.id)).issues.length,1);
  const version=await call('revision_create',{id:w.id,version:w.version,text:'MCP 工作版本',change_note:'补充方案',issues:[issue.id]});
  assert.equal(version.number,1);
  approve=false;
  assert.deepEqual(await call('comment_create',{id:w.id,role:'publisher',text:'未确认的留言'}),{submitted:false});
  assert.equal((await f.api('publisher','/workspaces/'+w.id)).comments.length,0);
  assert.ok(confirmations>=5);
});
