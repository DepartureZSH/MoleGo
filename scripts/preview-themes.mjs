// Local, synthetic visual review. Never attach to a deployed instance or real accounts.
import {consoleSection, pageHeader, navAction} from '../apps/ui/editorial.mjs';
import {layout, glyph} from '../apps/workbench.mjs';
import {accountHome,inboxPage} from '../services/identity/account-pages.mjs';
import {publisherView} from '../apps/publisher/view.mjs';
import {fulfillerView} from '../apps/fulfiller/view.mjs';
import {showcasePage} from '../services/core/network-pages.mjs';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { once } from 'node:events';
import { liveServer } from '../services/core/server.mjs';
import { digest } from '../services/identity/authority.mjs';
import { editions } from '../apps/ui/editions.mjs';
import { readFileSync } from 'node:fs';

const host = '127.0.0.1';
const routes = [
  ['社区首页','community'],['委托广场','board'],['发布委托','board/new'],['委托详情','demands/first'],
  ['协作空间','workspaces/first'],['我的待办','todos'],['个人中心','me'],['成员名册','members'],
  ['社区搜索','communities'],['友好社区','friends'],['精选展示','showcase'],['社区公告','notices'],
  ['社区公约','charter'],['空结果','board?q=nosuchorder'],['登录','admin/login'],
  ['联盟概览','alliance'],['联盟运营','alliance?tab=admins'],['联盟社区','alliance?tab=communities'],
  ['治理审计','alliance?tab=audit'],['创建联盟','alliance?tab=create'],['插件市场','alliance?tab=market'],
  ['入盟审核','platform'],['权限分配','platform?tab=admins'],['联盟外观','alliance?tab=appearance'],
  ['社区后台','admin'],['委托治理','admin?tab=orders'],['编辑首页','admin?tab=homepage'],['社区设置','admin?tab=settings'],['社区外观','admin?tab=appearance'],
  ['账号中心','account'],['登录与注册','account/?tab=register'],['重设密码','account/?tab=reset'],['收件箱','account/inbox'],
  ['发布人工作台','publisher'],['对接人工作台','fulfiller'],['联盟精选','network/showcase'],['协作列表','workspaces'],
  ['我的委托','me?tab=tasks'],['我的社区','me?tab=access'],['账号设置','me?tab=settings'],
  ['联盟登录','alliance/login'],['编辑公约','admin?tab=charter'],['模板市场','admin?tab=market&cat=ui_template'],
  ['市场审核','platform?tab=market'],['社区搜索空结果','communities?q=nosuchorder'],['加入社区','join'],['运营账号','members/writer'],['组件与状态','ui-samples'],
];
// This catalogue is available only in the local review process.
function components(links) {
  const linksByName = new Map(links);
  const row = body => '<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-top:16px">'+body+'</div>';
  const title = pageHeader({kicker:'MoleGo · UI',title:'组件与状态',description:'试试切换选项、展开菜单，或用 Tab 键检查焦点。这里的输入不会提交。'});
  const actions = consoleSection('操作与标签','',row(`
    <a class="button primary" href="${linksByName.get('发布委托')}">发布委托</a>
    <a class="button" href="${linksByName.get('社区首页')}">社区首页</a>
    <button type="button" class="button primary" disabled>等待审核</button>
    ${navAction('联盟概览',linksByName.get('联盟概览'))}
    ${navAction('成员名册',linksByName.get('成员名册'))}
    `)+row(`
      <span class="pill open">招募中</span><span class="pill working">进行中</span>
      <span class="pill done">已完成</span><span class="pill closed">已关闭</span>
      <span class="pill featured">社区精选</span>`));
  const inputs = consoleSection('表单与反馈','',`
    <div class="me-setting-form">
      <div class="me-setting-fields" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,270px),1fr))">
        <label>作品名称<input class="ed-input" type="text" placeholder="为你的作品起个名字"></label>
        <label>交付模式<select aria-label="交付模式"><option>先到先得</option><option>提案竞标</option><option>赏金竞赛</option></select></label>
      </div>
      ${row('<label><input type="radio" name="access" checked> 公开</label><label><input type="radio" name="access"> 私有</label><label><input type="checkbox" checked> 接收进度提醒</label>')}
      <label>交付说明<textarea class="ed-textarea" aria-describedby="example-error" aria-invalid="true" rows="2" placeholder="填写文件格式和尺寸"></textarea></label>
      <div id="example-error" class="live-form-error" role="alert">请补充交付说明。</div>
      <div class="upload-field"><label><span>样稿图片</span><input type="file" aria-label="样稿图片" accept="image/png,image/jpeg,image/webp">
        <span class="file-surface" aria-hidden="true">${glyph('image','blue')}<span><strong data-file-name>选择样稿图片</strong><small data-file-info>PNG、JPEG 或 WebP</small></span></span></label><button data-quiet data-file-clear type="button" hidden>移除图片</button></div>
      <div class="soft-banner" role="status">样稿已保存，可在工作稿中查看。</div>
    </div>`);
  const paths=consoleSection('更多交互','在业务页面中查看完整组件。',row(['发布委托','协作空间','联盟社区','模板市场','空结果'].map(key=>navAction(key,linksByName.get(key))).join('')));
  return '<div class="editorial-console">'+title+'<div class="console-body">'+actions+inputs+paths+'</div></div>';
}

const profile = {name:'松屿创作社',description:'连接插画、摄影与独立出版的创作者，一起把灵感做成作品。',charter:'尊重原创和署名，在动笔前约定作品的使用范围。',delivery:'提交可编辑源文件和一份预览，附上字体与图片的授权说明。',notice:'冬季小志征稿已开启，欢迎带着你的城市速写加入。'};
const tasks = [
  ['旧港灯塔 · 旅行明信片','画一组记录海港清晨与黄昏的双色明信片。','fcfs',320],
  ['周末印刷课 · 字体海报','为活字印刷工作坊设计一张 A3 招募海报，保留日期与地址。','proposal_bid',260],
  ['岛民手册 · 城市漫游地图','用手绘标出沿岸书店、灯塔与市集，提供可折叠的地图版式。','bounty',1200],
  ['冬至小志 · 封面插画','为冬季诗歌选本绘制双色封面，随书附赠限量版画。','fcfs',480],
];
const setups = [];
for (const [i,theme] of editions.entries()) {
  const port=4381+i, origin='https://songyu.example';
  const path='file:'+randomUUID()+'?mode=memory&cache=shared',db=new DatabaseSync(path);
  const backend=liveServer({path,origin,operator:'root@example.test',notificationAutoStart:false,initialProfile:profile});
  // Seed through the actual domain commands, then detach the private setup listener.
  backend.listen(port,host);
  await once(backend,'listening');
  const base='http://'+host+':'+backend.address().port;
  const tokens={};
  for(const [id,role,name] of [['root','admin','沈宁'],['writer','publisher','林青'],['maker','fulfiller','陈澈'],['studio','publisher','陶然'],['artist','fulfiller','叶笙']]) {
    tokens[id]=randomUUID();
    db.prepare('INSERT INTO accounts VALUES(?,?,?,?)').run(id,id+'@example.test',name,Number(id==='root'));
    db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(digest(tokens[id]),id,origin,role,Date.now()+86400000);
    if(id!=='root') db.prepare("INSERT INTO members VALUES(?,?,?,'granted')").run(id,origin,role);
  }
  async function command(id,url,data) {
    const response=await fetch(base+'/molego/v1'+url,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+tokens[id],'Content-Type':'application/json'},body:data?JSON.stringify({key:randomUUID(),...data}):undefined});
    const body=await response.json();
    if(!response.ok)throw Error(url+' '+JSON.stringify(body));
    return body;
  }
  const alliance=await command('root','/alliance/create',{slug:'coast-art',name:'海岸艺术联盟',edition:'domestic_hosted',description:'沿海城市的插画、印刷和独立出版社区。'});
  await command('root','/alliance/admins',{alliance_id:alliance.id,sub:'root',enabled:true});
  await command('root','/alliance/communities',{alliance_id:alliance.id,domain:origin,aigoPct:2,alliancePct:8,communityPct:10});
  await command('root','/admin/appearance',{template:theme.id,radius:'soft',font:'editorial',expected_version:1});
  db.prepare('UPDATE community_profile SET body=?').run(JSON.stringify(profile));
  await command('root','/admin/friends',{domain:'https://ink.example',name:'山野版画社'});
  let detail,workspace;
  for (const [title,brief,mode,amount] of tasks) {
    const {id}=await command(mode==='proposal_bid'?'studio':'writer','/compose',{title,brief,mode,amount:String(amount),rail:'unmanaged',format:'qa_thread',visibility:'public_community',publish:'yes'});
    detail=id;
    if(!workspace){
      await command('maker','/demands/'+id+'/responses',{text:'我来绘制第一组草图。'});
      workspace=(await command('maker','/sync/snapshot')).workspaces[0];
      const w=await command('maker','/workspaces/'+workspace.id);
      await command('maker','/workspaces/'+workspace.id+'/revisions',{expected_version:w.version,text:'第一版以暖色灯塔为主，远景保留两层山脊。',change_note:'初稿构图与色板'});
    }
  }
  const links=routes.map(([title,url])=>[title,'/molego/'+url.replace('demands/first','demands/'+detail).replace('workspaces/first','workspaces/'+workspace.id)]);
  setups.push({port,theme,links});
  const identity={name:'林青',sub:'writer',email:'writer@example.test'};
  const community={...profile,origin,domain:'songyu.example',appearance:{...theme,template:theme.id}};
  const session={csrf:randomUUID(),return_to:'/molego/community'};
  const store={registration:'open',mailAvailable:true,sessions:()=>[],invited:()=>[],failures:()=>[]};
  // The account and role renderers normally live in separate processes.
  function sample(url) {
    const page=url.pathname, tab=url.searchParams.get('tab');
    const render=(content,role)=>layout(content,role,page,{identity,community,joined:true});
    if(page==='/molego/ui-samples')return render(components(links),'publisher');
    if(page==='/molego/account')return render(accountHome(session,identity,store),'account');
    if(page==='/molego/account/')return render(accountHome(session,null,store,null,{tab}),'account');
    if(page==='/molego/account/inbox')return render(inboxPage(session,[]),'account');
    if(page==='/molego/publisher')return render(publisherView([]),'publisher');
    if(page==='/molego/fulfiller')return render(fulfillerView([],{...identity,query:''},{tier:'初见',score:80,completed:3,min:0,ceiling:90,limit:8}),'fulfiller');
    if(page==='/molego/network/showcase')return render(showcasePage(tasks.map(([title,brief,mode])=>({id:detail,title,brief,mode,creator:identity,domain:origin})),'联盟精选',0,true),'publisher');
  }
  // Forward local reads only. No real cookies, external proxy or writable operations.
  const handler=backend.listeners('request')[0];
  backend.removeListener('request',handler);
  backend.on('request',(req,res)=>{
    if(![host+':'+port,'localhost:'+port].includes(req.headers.host)||req.method!=='GET'||!req.url.startsWith('/molego/')||/^\/molego\/(auth|visit|provisioning-proof)/.test(req.url)) {
      res.writeHead(403,{'Content-Type':'text/plain;charset=utf-8'});return res.end('只读预览，不会提交操作。请返回上一页。');
    }
    delete req.headers.cookie;
    delete req.headers.authorization;
    const url=new URL(req.url,origin);
    const fixture=sample(url);
    if(fixture){res.setHeader('Content-Type','text/html;charset=utf-8');return res.end(fixture)}
    const actor=/\/login$|\/join$/.test(url.pathname)?null:/^\/molego\/(admin|alliance|platform)/.test(url.pathname)?'root':/\/demands\//.test(url.pathname)?'maker':'writer';
    if(actor)req.headers.authorization='Bearer '+tokens[actor];
    return handler(req,res);
  });

}
http.createServer((req,res)=>{
  res.setHeader('Content-Type','text/html; charset=utf-8');
  res.end(readFileSync(new URL('./theme-gallery.html',import.meta.url),'utf8').replace('/*DATA*/',JSON.stringify(setups)));
}).listen(4380,host,()=>console.log('http://127.0.0.1:4380/'));
