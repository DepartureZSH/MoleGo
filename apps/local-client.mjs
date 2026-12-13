import http from 'node:http';
import { once } from 'node:events';
import { randomBytes, createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { client } from '../packages/sdk/index.mjs';
import { collaborationClient } from '../packages/sdk/collaboration.mjs';
import { LocalSync } from '../packages/sdk/local-sync.mjs';
import { credentials, roleCredentials, communityOrigin, login, transport as communityTransport } from './cli/auth.mjs';
import { esc, themeBoot, themeSwitcher, wordmark } from './workbench.mjs';
import { workspaceList, workspacePage, todosPage, collaborationSummary } from './collaboration-view.mjs';
import { publisherView } from './publisher/view.mjs';
import { fulfillerView } from './fulfiller/view.mjs';
import { sendUiAsset } from './ui/assets.mjs';
import { iconfontSprite } from './ui/icons.mjs';

const names={publisher:'发布端',fulfiller:'对接端'};
const statuses={connected:'已同步',ack_pending:'记录已保存，等待确认同步位置',offline:'离线，显示本地记录',login_required:'需要登录',revoked:'社区权限已失效',not_connected:'尚未连接'};
const draftStatuses={draft:'仅存本地',submitting:'正在提交或结果待核实',uncertain:'结果未知，可用原操作重试',failed:'提交未成功',sent:'已保存到社区',discarded:'已移除'};
const draftNames={issue:'问题草稿',comment:'留言草稿',revision:'版本草稿',task:'任务草稿',command:'操作记录'};
function draftPreview(draft,model) {
  const labels={title:'标题',brief:'要求',text:'内容',change_note:'修改说明',folder:'文件夹外链',mode:'任务模式',format:'交付格式',rail:'结算方式',
    amount:'预算',runtime:'执行环境',expected_version:'基于记录版本',decision:'验收决定',state:'问题状态',request_reply:'需要对方回复'};
  const values={approve:'验收通过',reject:'退回修改',fcfs:'先到先得',proposal_bid:'提案竞标',bounty:'赏金竞赛',unmanaged:'自管',managed:'托管',
    qa_thread:'图文',folder_bundle:'文件夹',open:'待处理',in_progress:'处理中',needs_input:'等待补充',resolved:'待复核',closed:'已关闭'};
  const w=model.workspaces.find(w=>w.id===draft.workspace_id),task=model.tasks.find(t=>draft.route?.includes('/demands/'+t.id+'/'));
  let html=w||task?'<p>任务：'+esc(w?.task.title||task.title)+'</p>':'';
  html+='<dl>'+Object.entries(labels).filter(([key])=>draft.data[key]!==undefined&&draft.data[key]!==null&&draft.data[key]!=='')
    .map(([key,label])=>'<dt>'+esc(label)+'</dt><dd style="white-space:pre-wrap;overflow-wrap:anywhere">'+esc(values[draft.data[key]]||draft.data[key])+'</dd>').join('')+'</dl>';
  if(draft.data.image)html+='<p>本地已保存样稿图片。</p>';
  if(draft.data.revision_id)html+='<p>提交版本：'+esc(w?.revisions.find(r=>r.id===draft.data.revision_id)?.number? 'v'+w.revisions.find(r=>r.id===draft.data.revision_id).number:'指定的已保存版本')+'</p>';
  return html;
}
const hash=value=>createHash('sha256').update(value).digest('hex');
const error=(message,status=400)=>Object.assign(Error(message),{status});
const jsonFile=async(file,fallback)=>{try{return JSON.parse(await fs.readFile(file,'utf8'))}catch(e){if(e.code==='ENOENT')return fallback;throw e}};
const field=(name,value)=>`<input type="hidden" name="${esc(name)}" value="${esc(value)}">`;
const allowedRoute=route=>/^\/molego\/v1\/(?:demands(?:\/[\w-]+\/(?:publish|responses|deliveries|acceptance|award|rank|settle|cancel|expire|consent))?|workspaces\/[\w-]+\/(?:issues|comments|revisions|entry|read)|issues\/[\w-]+|todos\/[^/]+\/(?:complete|read)|preferences)$/.test(route);

async function readBody(req) {
  const chunks=[];let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>700000)throw error('提交内容过大',413);chunks.push(chunk)}
  const bytes=Buffer.concat(chunks),type=req.headers['content-type']||'';
  if(type.startsWith('application/json')){
    let value;try{value=JSON.parse(bytes)}catch{throw error('JSON 无效')}
    if(!value||typeof value!=='object'||Array.isArray(value))throw error('需要对象');return value;
  }
  let fields;
  if(type.startsWith('multipart/form-data'))fields=await new Response(bytes,{headers:{'Content-Type':type}}).formData();
  else if(type.startsWith('application/x-www-form-urlencoded'))fields=new URLSearchParams(bytes.toString());
  else throw error('不支持的提交格式',415);
  const result=Object.fromEntries(fields);
  for(const name of fields.keys())if(name.endsWith('[]')){result[name.slice(0,-2)]=fields.getAll(name);delete result[name]}
  if(fields.has('image')){const file=fields.get('image');result.image=file?.size?'data:'+file.type+';base64,'+Buffer.from(await file.arrayBuffer()).toString('base64'):null}
  return result;
}

// Two independent applications share this loopback-only shell and the durable sync SDK.
export async function localClient({role,dir=path.join(os.homedir(),'.ownwe',role),port=0,intervalMs=2000,transport=communityTransport,community}={}) {
  if(!names[role])throw Error('Invalid local client role');
  dir=path.resolve(dir);await fs.mkdir(dir,{recursive:true,mode:0o700});
  const settingsFile=path.join(dir,'settings.json'),credentialsFile=path.join(dir,'credentials.json');
  const settings=await jsonFile(settingsFile,{version:1,communities:[]});
  if(settings.version!==1||!Array.isArray(settings.communities))throw Error('客户端设置版本不兼容');
  settings.communities=[...new Set(settings.communities.map(communityOrigin))];
  const engines=new Map(),logins=new Map();let saving=Promise.resolve(),closing=false;
  const save=()=>saving=saving.catch(()=>{}).then(async()=>{
    const temp=settingsFile+'.'+randomBytes(8).toString('hex');
    await fs.writeFile(temp,JSON.stringify(settings,null,2),{mode:0o600,flag:'wx'});await fs.rename(temp,settingsFile);
  });
  async function boundApi(origin) {
    const record=roleCredentials(await credentials(credentialsFile),origin,role);
    if(!record?.token||record.expires<=Date.now())throw error('请登录该社区的'+names[role],401);
    const request=client(origin,record.token,transport);
    return {...collaborationClient(origin,record.token,transport),request};
  }
  function engine(origin) {
    if(!settings.communities.includes(origin))throw error('请先添加该社区',404);
    if(!engines.has(origin)) {
      const lazy=collaborationClient(origin,null,async(url,options)=>{
        const record=roleCredentials(await credentials(credentialsFile),origin,role);
        if(!record?.token||record.expires<=Date.now())throw error('请登录该社区的'+names[role],401);
        return transport(url,{...options,headers:{...options.headers,Authorization:'Bearer '+record.token}});
      });
      const sync=new LocalSync({filename:path.join(dir,hash(origin)+'.sqlite'),community:origin,role,api:lazy});
      engines.set(origin,sync);sync.start({intervalMs});
    }
    return engines.get(origin);
  }
  async function connect(origin) {
    origin=communityOrigin(origin);
    if(!settings.communities.includes(origin)){
      if(settings.communities.length>=50)throw error('最多添加 50 个社区');
      settings.communities.push(origin);await save();
    }
    return engine(origin);
  }
  if(community)await connect(community);
  for(const origin of settings.communities)engine(origin);
  const cookieName='ownwe_local_'+randomBytes(8).toString('hex'),session=randomBytes(32).toString('base64url');
  let ticket=randomBytes(32).toString('base64url'),localOrigin;
  const browserScript=await fs.readFile(new URL('./local-client-browser.js',import.meta.url));
  const server=http.createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','same-origin');
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');
    const nonce=randomBytes(18).toString('base64url');
    res.setHeader('Content-Security-Policy',`default-src 'self'; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'`);
    const send=(value,status=200,type='application/json')=>{res.writeHead(status,{'Content-Type':type+'; charset=utf-8'});res.end(type==='application/json'?JSON.stringify(value):value)};
    const redirect=target=>{res.writeHead(303,{Location:target});res.end()};
    let origin,sync,model;
    const at=(route,extra={})=>{
      const url=new URL(route,localOrigin);if(origin)url.searchParams.set('community',origin);
      for(const [name,value]of Object.entries(extra))url.searchParams.set(name,value);
      return url.pathname+url.search+url.hash;
    };
    const localForm=(route,label,fields='')=>`<form method="post" action="${esc(at(route))}">${fields}<button>${esc(label)}</button></form>`;
    const localize=body=>body.replace(/\b(href|action)="(\/molego\/[^"#]*)(#[^"]*)?"/g,(_all,attribute,route,anchor='')=>{
      const internal=new RegExp(`^/molego/(?:${role}(?:\\?|$)|workspaces(?:/|$)|todos$|v1/)`).test(route);
      let target=internal?at(route+anchor):origin+route+anchor;
      if(!internal&&route.startsWith('/molego/notifications')){const remote=new URL(target);remote.searchParams.set('role',role);target=remote.href}
      return `${attribute}="${esc(target)}"`;
    }).replace(/href="(\?[^\"]*)"/g,(_all,query)=>`href="${esc(at(new URL(req.url,localOrigin).pathname+query))}"`)
      .replace(/<form\b([^>]*)>([\s\S]*?)<\/form>/g,(_all,attrs,inside)=>{
        if(!/method="post"/i.test(attrs))inside=field('community',origin)+inside;
        const action=attrs.match(/action="([^"]*)"/)?.[1];
        const route=action?new URL(action.replaceAll('&amp;','&'),localOrigin).pathname:'';
        if(route==='/molego/v1/demands'||/^\/molego\/v1\/workspaces\/[\w-]+\/(issues|comments|revisions)$/.test(route))
          inside+='<button class="secondary" data-variant="secondary" name="_local_draft" value="yes" formnovalidate>仅存本地草稿</button>';
        return '<form'+attrs+'>'+inside+'</form>';
      });
    const signature=()=>hash(JSON.stringify({actor:model.actor,context:model.context,tasks:model.tasks,workspaces:model.workspaces,todos:model.todos}));
    const page=body=>{
      const links=[[`/molego/${role}`,'我的任务'],['/molego/workspaces','协作空间'],['/molego/todos','我的待办'],['/local/drafts','本地草稿'],['/local/settings','社区设置']];
      const banner=model?`<section id="sync-status" data-community="${esc(origin)}" data-signature="${signature()}"><strong data-sync-state>${esc(statuses[model.status]||model.status)}</strong><span data-sync-time> · 最后同步 ${esc(model.last_sync||'尚未同步')}</span> · <span data-sync-count>${model.todos.length} 项待办</span><p><a data-new-updates href="${esc(req.url)}" hidden>有更新，刷新后查看</a></p></section>`:'';
      return send(`<!doctype html><html lang="zh-CN" data-theme="atelier"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MoleGo ${names[role]} Client</title><link rel="icon" type="image/svg+xml" href="/molego/ui/favicon.svg">${themeBoot.replace('<script>',`<script nonce="${nonce}">`)}<link rel="stylesheet" href="/molego/ui/workbench.css"><link rel="stylesheet" href="/molego/ui/controls.css"><script defer src="/molego/ui/iconfont.js"></script><script defer src="/molego/ui/controls.js"></script><script defer src="/local/client.js"></script></head><body>${iconfontSprite()}<header class="bar"><div><a class="wordmark" href="/">${wordmark} · ${names[role]}</a><div class="bar-right"><nav aria-label="客户端导航">${links.map(([route,title])=>`<a href="${esc(at(route))}">${title}</a>`).join('')}</nav>${themeSwitcher}</div></div></header><main class="workspace"><p>${esc(origin||'尚未选择社区')}${model?.context?.name?' · '+esc(model.context.name):''}</p>${banner}${localize(body)}</main></body></html>`,res.statusCode||200,'text/html');
    };
    try {
      if(req.headers.host!==new URL(localOrigin).host)throw error('无效的本地访问地址',403);
      const url=new URL(req.url,localOrigin),route=url.pathname;
      if(req.method==='GET'&&ticket&&url.searchParams.get('ticket')===ticket){
        ticket=null;res.setHeader('Set-Cookie',`${cookieName}=${session}; HttpOnly; SameSite=Strict; Path=/`);return redirect('/');
      }
      const cookies=new Map((req.headers.cookie||'').split(';').map(p=>p.trim().split('=')));
      if(cookies.get(cookieName)!==session)throw error('请使用启动时显示的本地入口打开客户端',401);
      if(req.method==='POST'&&req.headers.origin!==localOrigin)throw error('请求来源无效',403);
      if(req.method==='GET'&&route.startsWith('/molego/ui/')&&sendUiAsset(req,res,route.slice('/molego/ui/'.length)))return;
      if(req.method==='GET'&&route==='/local/client.js')return send(browserScript,200,'application/javascript');
      if(url.searchParams.has('community')){origin=communityOrigin(url.searchParams.get('community'));sync=engine(origin);model=sync.read()}
      if(req.method==='GET'&&route==='/local/status'){
        if(!sync)throw error('请选择社区');
        const state=logins.get(origin);
        return send({status:model.status,last_sync:model.last_sync,todos:model.todos.length,signature:signature(),login:state?{status:state.status,url:state.url,error:state.error}:null});
      }
      if(req.method==='GET'&&route==='/local/snapshot'){
        if(!sync)throw error('请选择社区');return send({...model,drafts:sync.drafts()});
      }
      if(req.method==='GET'&&(route==='/'||route==='/local/settings'||!sync)) {
        return page(`<h1>MoleGo ${names[role]} Client</h1><p>本应用在本机保存任务、协作记录和草稿。社区服务保存正式记录。</p><h2>我的社区</h2>`+
          settings.communities.map(c=>`<section><h3><a href="/molego/${role}?community=${encodeURIComponent(c)}">${esc(c)}</a></h3><p>${esc(statuses[engine(c).read().status])}</p><form method="post" action="/local/login?community=${encodeURIComponent(c)}"><button>登录此社区的${names[role]}</button></form></section>`).join('')+
          localForm('/local/connect','添加社区','<label>社区 HTTPS 地址<input type="url" name="origin" required placeholder="https://community.example"></label>')+
          (model?.actor?'<h2>本机任务跟进范围</h2><p>此设置控制本机任务列表。所有未结待办仍会同步，通知设置在社区保存。</p>'+localForm('/local/follow','保存跟进范围',
            `<label><input type="checkbox" name="all" value="yes"${model.follow_all?' checked':''}>自动跟进本账号的全部任务</label>`+
            model.tasks.map(t=>`<label><input type="checkbox" name="task_ids[]" value="${esc(t.id)}"${model.followed_task_ids.includes(t.id)?' checked':''}>${esc(t.title)}</label>`).join('')):'')+
          (origin?localForm('/local/disconnect','断开登录并清除社区缓存',field('confirm','yes')):''));
      }
      if(req.method==='GET'&&route==='/local/login'){
        const state=logins.get(origin);
        return page('<h1>登录社区</h1>'+(state?.status==='pending'&&state.url?`<p><a href="${esc(state.url)}" target="_blank" rel="noopener noreferrer">打开社区登录与授权页面</a></p><p>在社区完成登录后，返回此页面检查同步状态。</p>`:
          `<p>${esc(state?.error||'登录已完成或尚未开始。')}</p>`)+localForm('/local/sync','检查并同步')+`<p><a href="${esc(at('/molego/'+role))}">进入我的任务</a></p>`);
      }
      if(req.method==='GET'&&route==='/local/drafts') {
        const drafts=sync.drafts().filter(d=>d.status!=='discarded').reverse();
        return page('<h1>本地草稿与提交记录</h1><p>离线草稿不会自动发送。结果未知时，重试沿用原操作标识。</p>'+
          drafts.map(d=>`<article class="order-card"><h2>${esc(d.data.title||d.data.change_note||draftNames[d.kind])}</h2><p>${esc(draftStatuses[d.status])}</p>${draftPreview(d,model)}${d.error?`<p role="alert">${esc(d.error)}</p>`:''}`+
            (d.status==='sent'?'<p>已保存到社区，请在任务或空间中查看。</p>':localForm('/local/drafts/'+d.id+'/send',d.status==='uncertain'||d.status==='submitting'?'确认查询或重试原操作':'确认发送此草稿',field('confirm','yes')))+
            (d.status==='sent'||d.status==='submitting'?'':localForm('/local/drafts/'+d.id+'/discard','移除此本地记录',field('confirm','yes')))+'</article>').join('')+(drafts.length?'':'<p>暂无本地草稿。</p>'));
      }
      if(req.method==='GET'&&route==='/molego/workspaces')return page(workspaceList(model));
      if(req.method==='GET'&&route==='/molego/todos')return page(todosPage(model.todos));
      const spaceRoute=route.match(/^\/molego\/workspaces\/([\w-]+)$/);
      if(req.method==='GET'&&spaceRoute){
        const w=model.workspaces.find(w=>w.id===spaceRoute[1]);if(!w)throw error('本地没有此空间，请同步或核对权限',404);
        return page(workspacePage(w,model.actor));
      }
      if(req.method==='GET'&&route==='/molego/'+role) {
        if(['login_required','revoked','not_connected'].includes(model.status))return page('<h1>需要社区授权</h1><p>'+esc(statuses[model.status])+'</p>'+localForm('/local/login','登录对应社区与角色'));
        let tasks=model.tasks.filter(t=>model.followed_task_ids.includes(t.id));
        if(role==='fulfiller'&&url.searchParams.has('q')){
          const api=await boundApi(origin);
          const found=await api.request('/molego/v1/demands/search?'+new URLSearchParams({q:url.searchParams.get('q')||''}));
          const discovered=await Promise.all((found.summaries||[]).slice(0,50).map(t=>api.task(t.id)));
          tasks=[...new Map([...model.tasks,...discovered].map(t=>[t.id,t])).values()];
        }
        return page(collaborationSummary(model)+(role==='publisher'?publisherView(tasks,model.context.templates||[],url.searchParams.get('template')):
          fulfillerView(tasks,{sub:model.actor,query:url.searchParams.get('q')||''})));
      }
      if(req.method!=='POST')throw error('页面不存在',404);
      const fields=await readBody(req);
      if(route==='/local/connect'){
        const added=await connect(fields.origin);return redirect('/local/settings?community='+encodeURIComponent(added.community));
      }
      if(!sync)throw error('请选择社区');
      if(route==='/local/login'){
        if([...logins.values()].some(l=>l.status==='pending'))throw error('已有登录正在进行，请先完成该登录',409);
        const controller=new AbortController();
        const state={status:'pending',url:null,error:null,controller};logins.set(origin,state);
        let announced,failed;
        const ready=new Promise((resolve,reject)=>{announced=resolve;failed=reject});
        login(origin,url=>{state.url=url;announced()},credentialsFile,role,{signal:controller.signal}).then(async()=>{
          state.status='complete';state.url=null;await sync.sync({fresh:true});
        }).catch(e=>{state.status='failed';state.url=null;state.error=String(e.message).slice(0,300);failed(e)});
        await ready;
        return redirect(at('/local/login'));
      }
      if(route==='/local/sync'){await sync.sync({fresh:true});return redirect(at('/molego/'+role))}
      if(route==='/local/follow'){
        sync.follow({all:fields.all==='yes',ids:fields.task_ids||[]});return redirect(at('/molego/'+role));
      }
      if(route==='/local/disconnect'){
        if(fields.confirm!=='yes')throw error('请确认断开');
        await sync.close();sync.db=null;engines.delete(origin);
        const saved=await credentials(credentialsFile);delete saved.origins[origin];
        const temp=credentialsFile+'.'+randomBytes(8).toString('hex');await fs.writeFile(temp,JSON.stringify(saved),{mode:0o600});await fs.rename(temp,credentialsFile);
        const replacement=engine(origin);replacement.clear();return redirect(at('/local/settings'));
      }
      const draftRoute=route.match(/^\/local\/drafts\/([\w-]+)\/(send|discard)$/);
      const dispatch=async(d,body)=>{
        if(!allowedRoute(d.route))throw error('此草稿的操作路径无效');
        const api=await boundApi(origin),fresh=await api.snapshot();
        if(fresh.actor!==sync.connection().actor)throw error('登录账号已改变，请先重新同步并检查草稿归属',409);
        if(['uncertain','submitting'].includes(d.status)){
          const previous=await api.commandResult(d.key);if(previous.found)return previous.result;
        }
        return api.request(d.route,body);
      };
      if(draftRoute){
        if(fields.confirm!=='yes')throw error('请确认本次操作');
        if(draftRoute[2]==='discard')sync.discardDraft(draftRoute[1]);
        else {await sync.sendDraft(draftRoute[1],dispatch);await sync.sync({fresh:true})}
        return redirect(at('/local/drafts'));
      }
      if(!allowedRoute(route))throw error('此操作不可通过客户端执行',404);
      const localOnly=fields._local_draft==='yes';delete fields._local_draft;
      const key=fields.key;delete fields.key;
      const workspace=route.match(/^\/molego\/v1\/workspaces\/([\w-]+)\/(issues|comments|revisions)$/);
      const kind=route==='/molego/v1/demands'?'task':workspace?{issues:'issue',comments:'comment',revisions:'revision'}[workspace[2]]:'command';
      if(localOnly&&kind==='command')throw error('此正式操作不能作为普通离线草稿保存');
      const draft=sync.saveDraft({kind,workspace_id:workspace?.[1]||null,data:fields,route,key});
      let result;
      if(!localOnly){result=await sync.sendDraft(draft.id,dispatch);await sync.sync({fresh:true})}
      return redirect(at(localOnly?'/local/drafts':workspace?'/molego/workspaces/'+workspace[1]:route.includes('/issues/')&&result?.workspace_id?'/molego/workspaces/'+result.workspace_id:route.includes('/todos/')?'/molego/todos':'/molego/'+role));
    } catch(e) {
      const code=e.status||e.http||500;
      if((req.headers.accept||'').includes('text/html')){
        res.statusCode=code;
        return page(`<h1>操作未完成</h1><p role="alert">${esc(code===500?'客户端暂时无法处理此请求':e.message)}</p><p><a href="${esc(at('/local/drafts'))}">检查本地草稿与提交结果</a> · <a href="${esc(at('/local/settings'))}">社区设置</a></p>`);
      }
      return send({message:code===500?'客户端暂时无法处理此请求':e.message},code);
    }
  });
  server.listen(port,'127.0.0.1');await once(server,'listening');
  localOrigin='http://127.0.0.1:'+server.address().port;
  return {server,origin:localOrigin,bootstrapUrl:localOrigin+'/?ticket='+ticket,dir,credentialsFile,
    async close(){if(closing)return;closing=true;for(const state of logins.values())state.controller.abort();await new Promise(resolve=>server.close(resolve));await Promise.all([...engines.values()].map(e=>e.close()));await saving}};
}

export async function runLocalClient(role) {
  const app=await localClient({role,dir:process.env.OWNWE_CLIENT_HOME||undefined,port:Number(process.env.PORT||0),community:process.env.OWNWE_COMMUNITY,
    intervalMs:Number(process.env.OWNWE_SYNC_INTERVAL_MS||2000)});
  console.log(`MoleGo ${names[role]} Client\n${app.bootstrapUrl}\n请在本机浏览器打开此入口。关闭本进程即停止本地同步。`);
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>app.close().then(()=>process.exit(0)));
  return app;
}
