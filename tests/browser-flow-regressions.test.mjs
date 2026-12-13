import {keys,signed,state} from '../core/shared/protocol.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {once} from 'node:events';
import http from 'node:http';
import {parse} from 'parse5';
import {liveServer} from '../services/core/server.mjs';
import {authority,digest} from '../services/identity/authority.mjs';
import {runtimeLabelExtension} from '@ownwe/schema/runtime-catalog';

const walk=n=>[n,...(n.childNodes||[]).flatMap(walk)];
const attr=(n,k)=>n.attrs?.find(a=>a.name===k)?.value;
const text=n=>n.nodeName==='#text'?n.value:(n.childNodes||[]).map(text).join('');
function pageForm(html,label){
  const form=walk(parse(html)).find(n=>n.tagName==='form'&&walk(n).some(x=>x.tagName==='button'&&text(x).trim()===label));
  assert.ok(form,'Visible form missing: '+label);
  const fields={};
  const put=(name,value)=>{if(name.endsWith('[]'))(fields[name.slice(0,-2)]||=[]).push(value);else fields[name]=value};
  for(const node of walk(form)){
    const name=attr(node,'name');if(!name||attr(node,'disabled')!==undefined)continue;
    if(node.tagName==='input'){
      if(['file','submit'].includes(attr(node,'type')))continue;
      if(['checkbox','radio'].includes(attr(node,'type'))&&attr(node,'checked')===undefined)continue;
      put(name,attr(node,'value')||'');
    }else if(node.tagName==='textarea')put(name,text(node));
    else if(node.tagName==='select'){
      const options=walk(node).filter(x=>x.tagName==='option');
      const selected=options.find(x=>attr(x,'selected')!==undefined)||options[0];
      put(name,attr(selected,'value')??text(selected));
    }
  }
  return {action:attr(form,'action'),fields};
}
async function fixture(t,autonomous=false,plugins=false){
  const path='file:'+randomUUID()+'?mode=memory&cache=shared',origin='https://flows.example';
  const db=new DatabaseSync(path),receipts=[];
  let base;
  const spi=http.createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const b=JSON.parse(Buffer.concat(chunks));
    assert.equal(req.headers.authorization,'Bearer fixture-spi');assert.equal(b.unit,'DEMO');
    receipts.push(b);
    res.writeHead(202,{'Content-Type':'application/json'});res.end(JSON.stringify({intent_id:b.idempotency_key}));
    const result=await fetch(base+'/internal/payment/receipts',{method:'POST',headers:{Authorization:'Bearer fixture-spi','Content-Type':'application/json'},body:JSON.stringify({intent_id:b.idempotency_key,status:'executed',external_ref:'mock-'+b.idempotency_key})});
    assert.equal(result.status,200);
  });
  spi.listen(0,'127.0.0.1');await once(spi,'listening');
  const config={path,origin,autonomous,spi:'http://127.0.0.1:'+spi.address().port,spiSecret:'fixture-spi',callback:'fixture-callback',operator:'root@example.test',notificationAutoStart:false,notificationPlugin:{send:async()=>({accepted:true})}};
  if(plugins)config.kernel={kind:'community',...keys(),name:'测试',enabled:['commission','web',...autonomous?[]:['payment-mock']]};
  const server=liveServer(config);
  if(plugins&&!autonomous){
    const union=keys(),body={purpose:'membership',id:randomUUID(),issuer:'https://union.example',key:config.kernel.publicKey,
      community:origin,status:'active',expires:Date.now()+600000};
    state(db).write('membership',{...body,key:union.publicKey,proof:signed(union.privateKey,body)});
  }server.listen(0,'127.0.0.1');await once(server,'listening');base='http://127.0.0.1:'+server.address().port;
  for(const [sub,role]of [['writer','publisher'],['maker','fulfiller'],['peer','fulfiller'],['root','admin'],['alliance','admin'],['outside','publisher']]){
    db.prepare('INSERT INTO accounts VALUES(?,?,?,?)').run(sub,sub+'@example.test',sub,sub==='root'?1:0);
    db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(digest(sub),sub,origin,role,Date.now()+600000);
    if(['writer','maker','peer'].includes(sub))db.prepare("INSERT INTO members VALUES(?,?,?,'granted')").run(sub,origin,role);
  }
  if(!autonomous)db.prepare('INSERT INTO alliance VALUES(?)').run(origin);
  t.after(async()=>{await server.shutdown();await new Promise(resolve=>spi.close(resolve));db.close()});
  const request=(sub,route,body,extra={})=>fetch(base+route,{method:body===undefined?'GET':'POST',headers:{...(sub?{Cookie:'ownwe_session='+sub}:{}),...(body!==undefined?{'Content-Type':'application/json',Origin:origin}:{}),...extra},body:body===undefined?undefined:JSON.stringify(body),redirect:'manual'});
  async function api(sub,route,fields,expected=200){
    const response=await request(sub,'/molego/v1'+route,fields===undefined?undefined:{key:randomUUID(),...fields});
    const data=await response.json();assert.equal(response.status,expected,route+' '+JSON.stringify(data));return data;
  }
  async function page(sub,route,expected=200){const response=await request(sub,route,undefined,{Accept:'text/html'});assert.equal(response.status,expected,route);return response.text()}
  async function submit(sub,html,label,overrides={}){
    const form=pageForm(html,label);
    const response=await request(sub,form.action,{...form.fields,...overrides},{Accept:'application/json'});
    const data=await response.json();assert.equal(response.status,200,label+' '+JSON.stringify(data));return data;
  }
  return {db,origin,base,receipts,api,page,submit,request};
}

test('composer runtime selections survive JSON creation, native draft editing, and publishing without losing legacy values',async t=>{
  const f=await fixture(t);
  const fields={title:'多个执行环境',brief:'两种环境均可承接',mode:'fcfs',rail:'unmanaged'};
  const made=await f.api('writer','/compose',{...fields,runtime:['claude','codex','claude']});
  const stored=()=>JSON.parse(f.db.prepare('SELECT body FROM orders WHERE id=?').get(made.id).body);
  assert.deepEqual(stored().sidecar.core.targetRuntimes,['claude','codex']);
  const editor=await f.page('writer','/molego/board/new?draft='+made.id);
  assert.deepEqual(pageForm(editor,'保存草稿').fields.runtime,['','claude','codex']);
  const form=pageForm(editor,'保存草稿'),params=new URLSearchParams();
  for(const [name,value]of Object.entries({...form.fields,key:randomUUID(),publish:'no',runtime:['','chatgpt','legacy-engine']})){
    if(Array.isArray(value))for(const item of value)params.append(name+'[]',item);
    else params.append(name,value);
  }
  const saved=await fetch(f.base+form.action,{method:'POST',headers:{Cookie:'ownwe_session=writer',Origin:f.origin,Accept:'application/json','Content-Type':'application/x-www-form-urlencoded'},body:params});
  assert.equal(saved.status,200,await saved.text());
  assert.deepEqual(stored().sidecar.core.targetRuntimes,['chatgpt','legacy-engine']);
  const fresh=await f.page('writer','/molego/board/new?draft='+made.id);
  assert.deepEqual(pageForm(fresh,'保存草稿').fields.runtime,['','chatgpt','legacy-engine']);
  await f.submit('writer',fresh,'确认并发布委托',{publish:'yes'});
  assert.deepEqual(stored().sidecar.core.targetRuntimes,['chatgpt','legacy-engine']);
  assert.equal(stored().state,'open');
  for(const runtime of [[],[''],[null],['invalid runtime']]){
    await f.api('writer','/compose',{...fields,runtime},422);
  }
  const legacy=await f.api('writer','/compose',{...fields,runtime:'claude'});
  assert.deepEqual(JSON.parse(f.db.prepare('SELECT body FROM orders WHERE id=?').get(legacy.id).body).sidecar.core.targetRuntimes,['claude']);
});

test('custom environment names survive form editing and publishing, escape HTML, and cannot rename catalog entries',async t=>{
  const f=await fixture(t),id='custom-team-agent';
  const fields={title:'自定义环境委托',brief:'支持社区工作流',mode:'fcfs',rail:'unmanaged',runtime:['dify',id],runtimeLabels:{[id]:'团队 Agent <内部>',unused:'未选择环境'}};
  const made=await f.api('writer','/compose',fields);
  const stored=()=>JSON.parse(f.db.prepare('SELECT body FROM orders WHERE id=?').get(made.id).body);
  assert.deepEqual(stored().sidecar.extensions[runtimeLabelExtension].runtimeLabels,{[id]:'团队 Agent <内部>'});
  const editor=await f.page('writer','/molego/board/new?draft='+made.id);
  assert.ok(editor.includes('团队 Agent &lt;内部&gt;'));
  assert.ok(!editor.includes('团队 Agent <内部>'));
  assert.ok(editor.includes('data-runtime-search-input'));
  assert.ok(editor.includes('data-runtime-custom-input'));
  const form=pageForm(editor,'保存草稿');
  assert.deepEqual(form.fields.runtime,['','dify',id]);
  assert.deepEqual(JSON.parse(form.fields.runtimeLabels),{[id]:'团队 Agent <内部>'});
  await f.submit('writer',editor,'保存草稿',{publish:'no'});
  const fresh=await f.page('writer','/molego/board/new?draft='+made.id);
  await f.submit('writer',fresh,'确认并发布委托',{publish:'yes'});
  assert.equal(stored().state,'open');
  assert.deepEqual(stored().sidecar.core.targetRuntimes,['dify',id]);
  assert.deepEqual(stored().sidecar.extensions[runtimeLabelExtension].runtimeLabels,{[id]:'团队 Agent <内部>'});
  for(const runtimeLabels of ['{broken',[],null,{[id]:''},{[id]:'x'.repeat(81)},{[id]:'bad\nname'},{[id]:1},{dify:'冒名改写'}]){
    await f.api('writer','/compose',{...fields,runtimeLabels},422);
  }
});

test('a saved draft can be edited, replayed, and published with the same identity; stale and foreign edits are refused',async t=>{
  const f=await fixture(t);
  const fields={title:'草稿原文',brief:'验收要求第一版',mode:'fcfs',rail:'unmanaged',format:'qa_thread',visibility:'public_community',amount:'40'};
  const made=await f.api('writer','/compose',fields);
  const tasks=await f.page('writer','/molego/me?tab=tasks&scope=published');
  assert.ok(tasks.includes('/molego/board/new?draft='+made.id));
  const editor=await f.page('writer','/molego/board/new?draft='+made.id);
  assert.ok(editor.includes('value="草稿原文"'));
  const form=pageForm(editor,'保存草稿');
  const update={...form.fields,...fields,title:'草稿修订版',brief:'验收要求第二版',publish:'no'};
  const sent=await f.request('writer',form.action,update,{Accept:'application/json'});assert.equal(sent.status,200);
  const updated=await sent.json();assert.equal(updated.id,made.id);assert.equal(updated.version,2);
  assert.deepEqual(await(await f.request('writer',form.action,update,{Accept:'application/json'})).json(),updated);
  await f.api('writer','/compose',{...update,key:randomUUID()},409);
  await f.api('maker','/compose',{...update,key:randomUUID()},403);
  const fresh=await f.page('writer','/molego/board/new?draft='+made.id);
  await f.submit('writer',fresh,'确认并发布委托',{publish:'yes'});
  assert.equal(f.db.prepare('SELECT count(*) n FROM orders').get().n,1);
  const stored=JSON.parse(f.db.prepare('SELECT body FROM orders WHERE id=?').get(made.id).body);
  assert.equal(stored.title,'草稿修订版');assert.equal(stored.state,'open');assert.equal(stored.sidecar.id,f.origin+'/molego/demands/'+made.id);
  await f.api('writer','/compose',{...update,expected_version:stored.version,key:randomUUID()},409);
});

test('autonomy preserves local roles and rejects managed commissions',async t=>{
  const f=await fixture(t,true);
  assert.equal((await f.api('maker','/communities/self')).allied,false);
  assert.deepEqual((await f.api('maker','/communities')).items,[f.origin]);
  const draft={title:'本地',brief:'自管',mode:'fcfs',rail:'unmanaged',format:'qa_thread',amount:'40'};
  await f.api('outside','/compose',draft,403);
  await f.api('writer','/compose',{...draft,rail:'managed'},403);
});

test('search hides private summaries and sidecars from unrelated community members',async t=>{
  const f=await fixture(t);
  const input={title:'私有样稿',brief:'未发布资料',mode:'proposal_bid',rail:'unmanaged',format:'qa_thread',amount:'40',publish:'yes'};
  const hidden=await f.api('writer','/compose',{...input,visibility:'participants_only'});
  const shown=await f.api('writer','/compose',{...input,title:'公开样稿',visibility:'public_community'});
  const rows=await f.api('peer','/demands/search');
  assert.deepEqual(rows.summaries.map(r=>r.id),[shown.id]);
  assert.equal(rows.items.length,1);
  assert.equal(JSON.stringify(rows).includes(hidden.id),false);
  await f.api('peer','/demands/'+hidden.id,undefined,404);
});

for(const plugins of [false,true])for(const rail of ['unmanaged','managed'])for(const mode of ['fcfs','proposal_bid','bounty']){
  test((plugins?'kernel ':'legacy ')+'visible page forms complete '+mode+' '+rail+' with private stored revisions, review and settlement',async t=>{
    const f=await fixture(t,rail==='unmanaged',plugins);
    if(rail==='managed'&&!plugins)await f.api('root','/admin/payment',{enabled:true});
    const made=await f.api('writer','/compose',{title:mode+'闭环',brief:'提交 v1，返工后交付 v2',mode,rail,format:'qa_thread',visibility:'public_community',amount:'40',publish:'yes'});
    const detail='/molego/demands/'+made.id;
    const label={fcfs:'确认接单',proposal_bid:'提交提案',bounty:'提交参赛作品'}[mode];
    const detailPage=await f.page('maker',detail);
    assert.ok(detailPage.includes('<small> DEMO</small>'));
    assert.ok(!detailPage.includes('<span class="currency">￥</span>'));
    const joined=await f.submit('maker',detailPage,label,{text:'maker 的方案'});
    if(plugins&&mode==='fcfs'&&rail==='managed'){
      state(f.db).write('membership',{status:'left'});
      assert.equal((await f.api('maker','/communities/self')).allied,false);
    }
    assert.match(joined.redirect,/^\/molego\/workspaces\//);
    if(mode!=='fcfs')await f.submit('peer',await f.page('peer',detail),label,{text:'peer 的方案'});
    const ws=(await f.api('maker','/sync/snapshot')).workspaces.find(w=>w.demand_id===made.id);
    assert.ok((await f.page('maker',joined.redirect)).includes('data-collaboration-live'));
    await f.page('peer',joined.redirect,404);
    if(mode==='proposal_bid')await f.submit('writer',await f.page('writer','/molego/me?tab=tasks&scope=published'),'选定此提案');
    const revision=async(text)=>{
      const w=await f.api('maker','/workspaces/'+ws.id);
      return f.api('maker','/workspaces/'+ws.id+'/revisions',{expected_version:w.version,text,change_note:text});
    };
    let rev=await revision('工作稿 v1');
    if(mode==='bounty'){
      let w=await f.api('maker','/workspaces/'+ws.id);
      await f.api('maker','/workspaces/'+ws.id+'/entry',{revision_id:rev.id,expected_version:w.task.version});
      rev=await revision('工作稿 v2');w=await f.api('maker','/workspaces/'+ws.id);
      await f.api('maker','/workspaces/'+ws.id+'/entry',{revision_id:rev.id,expected_version:w.task.version});
      await f.submit('writer',await f.page('writer','/molego/me?tab=tasks&scope=published'),'开始评审并锁定作品');
      const judgingPage=await f.page('maker',joined.redirect);
      assert.ok(judgingPage.includes('任务状态：评审中'));
      assert.ok(!judgingPage.includes('确认使用工作稿 v2 更新参赛作品'));
      await f.api('maker','/workspaces/'+ws.id+'/entry',{revision_id:rev.id},409);
      await f.api('maker','/workspaces/'+ws.id+'/revisions',{text:'迟到的工作稿',change_note:'不应保存'},409);
      await f.submit('writer',await f.page('writer','/molego/me?tab=tasks&scope=published'),'确认完整排名',{ranking:['maker','peer']});
    }else{
      await f.submit('maker',await f.page('maker',joined.redirect),'以工作稿 v1 正式交付');
      await f.submit('writer',await f.page('writer','/molego/me?tab=tasks&scope=published'),'要求修改',{text:'请补充交付清单'});
      rev=await revision('工作稿 v2');
      await f.submit('maker',await f.page('maker',joined.redirect),'以工作稿 v2 正式交付');
      await f.submit('writer',await f.page('writer','/molego/me?tab=tasks&scope=published'),'验收通过');
    }
    await f.submit('writer',await f.page('writer','/molego/me?tab=tasks&scope=published'),'确认结算');
    const stored=JSON.parse(f.db.prepare('SELECT body FROM orders WHERE id=?').get(made.id).body);
    assert.equal(stored.state,rail==='managed'?'settled':'closed_unmanaged');
    if(rail==='managed'){assert.deepEqual(f.receipts.map(r=>r.intent),['hold','capture']);assert.ok(stored.ledger.every(i=>i.status==='executed'))}
    else assert.equal(f.receipts.length,0);
  });
}

test('reply todo exposes a valid command key, completes independently of read, and member settings expose notification preferences',async t=>{
  const f=await fixture(t);
  const made=await f.api('writer','/compose',{title:'留言待办',brief:'需要回复',mode:'fcfs',rail:'unmanaged',publish:'yes'});
  await f.submit('maker',await f.page('maker','/molego/demands/'+made.id),'确认接单',{text:'承接'});
  const ws=(await f.api('maker','/sync/snapshot')).workspaces[0];
  await f.api('maker','/workspaces/'+ws.id+'/comments',{text:'请确认',request_reply:'yes'});
  const todos=await f.page('writer','/molego/todos');
  const form=pageForm(todos,'标记已处理');assert.match(form.fields.key,/^[\w-]{36}$/);
  await f.submit('writer',todos,'标记已处理');
  assert.ok((await f.api('writer','/todos')).items.every(x=>x.kind!=='reply'||x.status==='done'));
  const settings=await f.page('writer','/molego/me?tab=settings');
  assert.ok(settings.includes('保存提醒偏好'));assert.ok(settings.includes('发送测试邮件到我的邮箱'));
  const outside=await f.page('outside','/molego/me?tab=settings');assert.ok(outside.includes('获得本社区的发布或接单资格后'));
});

test('alliance operators reach a stable denied login for every platform query tab, without a redirect loop',async t=>{
  const f=await fixture(t);
  const alliance=await f.api('root','/alliance/create',{slug:'qa-alliance',name:'测试联盟',edition:'domestic_hosted'});
  await f.api('root','/alliance/admins',{alliance_id:alliance.id,email:'alliance@example.test',enabled:true});
  for(const route of ['/molego/platform','/molego/platform?tab=market','/molego/platform?tab=admins']){
    const first=await f.request('alliance',route);
    assert.equal(first.status,303);assert.match(first.headers.get('location'),/^\/molego\/alliance\/login/);
    const page=await f.request('alliance',first.headers.get('location'),undefined,{Accept:'text/html'});
    assert.equal(page.status,200);assert.ok((await page.text()).includes('没有平台审核管理权限'));
  }
});

test('verified sign-in preserves authorized console tabs and draft targets, and refuses external destinations',async t=>{
  const f=await fixture(t);
  const alliance=await f.api('root','/alliance/create',{slug:'redirect-alliance',name:'回跳测试联盟',edition:'domestic_hosted'});
  await f.api('root','/alliance/admins',{alliance_id:alliance.id,email:'alliance@example.test',enabled:true});
  const auth=authority(f.db,{origin:f.origin,operator:'root@example.test'});
  const root={sub:'root',email:'root@example.test',name:'root'};
  const member={sub:'alliance',email:'alliance@example.test',name:'alliance'};
  assert.equal(auth.issueVerifiedSession(root,'admin','platform?tab=admins').destination,'/molego/platform?tab=admins');
  assert.equal(auth.issueVerifiedSession(member,'admin','alliance?tab=market&cat=delivery').destination,'/molego/alliance?tab=market&cat=delivery');
  assert.equal(auth.issueVerifiedSession(member,'admin','platform?tab=admins').destination,'/molego/alliance');
  const maker={sub:'maker',email:'maker@example.test',name:'maker'};
  assert.equal(auth.issueVerifiedSession(maker,'fulfiller','board/new?draft=qa-draft').destination,'/molego/board/new?draft=qa-draft');
  assert.equal(auth.issueVerifiedSession(maker,'fulfiller','https://outside.example/').destination,'/molego/me');
});

test('community reputation thresholds are configurable locally and invalid tier ordering is rejected',async t=>{
  const f=await fixture(t);
  await f.api('root','/admin/policy',{min:20,max:60,skilled:2,senior:5});
  f.db.prepare('INSERT INTO reputation(sub,domain,completed) VALUES(?,?,3)').run('maker',f.origin);
  const rep=await f.api('maker','/reputation/self');assert.equal(rep.tier,'熟练');assert.equal(rep.ceiling,40);
  await f.api('root','/admin/policy',{min:20,max:60,skilled:5,senior:3},422);
  assert.ok((await f.page('root','/molego/admin?tab=settings')).includes('name="skilled" required value="2"'));
});
