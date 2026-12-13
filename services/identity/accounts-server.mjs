import http from 'node:http';
import { gzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync,mkdirSync,chmodSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import { authority,cookie,redirect } from './authority.mjs';
import { accountStore } from './accounts.mjs';
import { dexAdmin } from './dex-admin.mjs';
import { provisioning } from './provisioning.mjs';
import { communityRequests } from './provisioning-pages.mjs';
import { emailPlugin } from '../../plugins/notify-email/index.mjs';
import { layout,esc } from '../../apps/workbench.mjs';
import { sendUiAsset } from '../../apps/ui/assets.mjs';
import { accountHome,credentialPage,operationPage,recentOperations,inboxPage } from './account-pages.mjs';
import { failure } from '@ownwe/schema';
import { reject } from '../../packages/sdk/lifecycle.mjs';

const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
async function body(req){
  const chunks=[];let count=0;for await(const chunk of req){count+=chunk.length;if(count>16000)reject('请求过大',413);chunks.push(chunk)}
  const bytes=Buffer.concat(chunks),type=req.headers['content-type']||'';
  if(type.startsWith('application/json')){let value;try{value=JSON.parse(bytes)}catch{reject('JSON 无效')}
    if(!value||typeof value!=='object'||Array.isArray(value))reject('需要对象');return value}
  if(type.startsWith('application/x-www-form-urlencoded'))return Object.fromEntries(new URLSearchParams(bytes.toString()));
  reject('不支持的提交格式',415);
}
export function accountsServer(config) {
  const origin=new URL(config.origin).origin;
  for(const filename of [config.path,config.directoryPath])mkdirSync(path.dirname(path.resolve(filename)),{recursive:true,mode:0o700});
  const db=new DatabaseSync(config.path),directory=new DatabaseSync(config.directoryPath);
  chmodSync(config.path,0o600);chmodSync(config.directoryPath,0o600);
  directory.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000');
  const auth=authority(directory,{...config,flowCookieName:'ownwe_account_oidc',sessionCookieName:'ownwe_account_session',cookiePath:'/'},db);
  const store=accountStore({db,directory,auth,dex:config.dex||dexAdmin(config.dexConfig),mailer:config.mailer||(config.smtpEmail?emailPlugin(config.smtpEmail):null),
    origin,key:config.key,registration:config.registration,clock:config.clock,autoStart:config.autoStart,intervalMs:config.intervalMs});
  const communities=provisioning({db:directory,auth,clock:config.clock});
  const script=readFileSync(new URL('./account-browser.js',import.meta.url));
  const browserCookie=(token,max=2592000)=>(process.env.MOLEGO_COOKIE_PREFIX||'')+'ownwe_account_browser='+token+(origin.startsWith('https:')?'; Secure':'')+'; HttpOnly; SameSite=Lax; Path=/; Max-Age='+max;
  const server=http.createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','same-origin');res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'");res.setHeader('X-Frame-Options','DENY');
    const url=new URL(req.url,origin),rawPath=url.pathname,p=rawPath==='/ownwe'?'/molego':rawPath.startsWith('/ownwe/')?'/molego'+rawPath.slice(6):rawPath;
    const json=(value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value))};
    let session,identity;
    const html=content=>{
      const target=session?.return_to;
      const bodyStr=layout(content+(target?'<p><a href="'+esc(target)+'">返回原社区</a></p>':''),'account',p,{identity,community:{name:'MoleGo 账号中心',origin,accountOrigin:origin}}).replace('</head>','<script defer src="/molego/account/browser.js"></script></head>');
      const buf=Buffer.from(bodyStr,'utf8');
      res.setHeader('Content-Type','text/html; charset=utf-8');
      if(buf.length>=1024&&/\bgzip\b/i.test(String(req.headers['accept-encoding']||''))){
        const gz=gzipSync(buf,{level:4});
        res.setHeader('Content-Encoding','gzip');res.setHeader('Vary','Accept-Encoding');res.setHeader('Content-Length',String(gz.length));
        return res.end(gz);
      }
      res.setHeader('Content-Length',String(buf.length));
      res.end(buf);
    };
    try{
      if(req.method==='GET'&&p==='/molego/account/health')return json({service:'C2-accounts'});
      if(p!=='/molego/account'&&!p.startsWith('/molego/account/')&&!p.startsWith('/molego/ui/'))throw failure('NOT_FOUND');
      if(req.headers.host!==new URL(origin).host)reject('访问地址无效',403);
      if(req.method==='GET'&&p==='/molego/account')return redirect(res,'/molego/account/'+url.search);
      if(p.startsWith('/molego/ui/')&&sendUiAsset(req,res,p.slice('/molego/ui/'.length)))return;
      if(req.method==='GET'&&p==='/molego/account/browser.js'){res.setHeader('Content-Type','application/javascript; charset=utf-8');return res.end(script)}
      const ip=config.trustProxy?req.headers['x-forwarded-for']||req.socket.remoteAddress:req.socket.remoteAddress;
      session=store.browser(cookie(req,(process.env.MOLEGO_COOKIE_PREFIX||'')+'ownwe_account_browser'),String(ip));
      res.setHeader('Set-Cookie',browserCookie(session.token));
      if(req.method==='GET'&&url.searchParams.has('return_to'))store.returnTo(session,url.searchParams.get('return_to'));
      if(req.method==='GET'&&p==='/molego/account/auth/login')return await auth.login(req,res,url,'account');
      if(req.method==='GET'&&p==='/molego/account/auth/callback')return await auth.finish(req,res,url,'account');
      if(req.method==='GET'&&p==='/molego/account/auth/sso'){
        try{
          const completed=auth.redeemHandoff(url.searchParams.get('ticket')||'','account/');
          return redirect(res,completed.destination,completed.cookie);
        }catch{return redirect(res,'/molego/account/')}
      }
      const link=p.match(/^\/molego\/account\/link\/(invite|verify|reset)$/);
      if(req.method==='GET'&&link){
        const flow=store.capture(session,link[1],url.searchParams.get('token'));
        if(link[1]==='invite')return redirect(res,'/molego/account/?tab=register&flow='+flow);
        return redirect(res,'/molego/account/'+(link[1]==='verify'?'activate':'reset/confirm')+'?flow='+flow);
      }
      let u;try{u=auth.identity(req);if(u.client!=='account')throw failure('UNAUTHENTICATED');auth.applyRenewedCookie(res,u)}catch(e){if(e.code!=='AIGO_E_UNAUTHENTICATED')throw e;u=null}
      identity=u;
      const operation=p.match(/^\/molego\/account\/(api\/)?operations\/([\w-]+)(?:\/(retry))?$/);
      if(req.method==='GET'){
        if(p==='/molego/account/inbox')return u?html(inboxPage(session,store.inbox(u))):redirect(res,'/molego/account/?tab=login');
        if(p==='/molego/account/api/inbox')return json({items:store.inbox(u)});
        if(p==='/molego/account/communities')return u?html(communityRequests(session,u,communities,auth)):redirect(res,'/molego/account/?tab=login');
        if(p==='/molego/account/api/communities')return json({items:communities.list(u)});
        if(p==='/molego/account'||p==='/molego/account/')return html(accountHome(session,u,store,auth.sessionHash(req),{tab:url.searchParams.get('tab')||'login',flowId:url.searchParams.get('flow'),emailValue:url.searchParams.get('email')||''}));
        if(p==='/molego/account/register'){const flow=url.searchParams.get('flow');return redirect(res,'/molego/account/?tab=register'+(flow?'&flow='+encodeURIComponent(flow):''))}
        if(p==='/molego/account/reset')return redirect(res,'/molego/account/?tab=reset');
        if(p==='/molego/account/activate'||p==='/molego/account/reset/confirm')return html(credentialPage(session,store,url.searchParams.get('flow'),p.endsWith('/activate')?'verify':'reset'));
        if(p==='/molego/account/operations')return html(recentOperations(session,store.recent(session)));
        if(operation&&!operation[3]){const result=store.operation(session,operation[2]);return operation[1]?json(result):html(operationPage(session,result))}
        if(p==='/molego/account/api/state')return json({csrf:session.csrf,registration:store.registration,mailAvailable:store.mailAvailable,
          user:u?{sub:u.sub,email:u.email,name:u.name,admin:!!u.admin}:null,sessions:u?store.sessions(u,auth.sessionHash(req)):[],recent:store.recent(session),...(u?.admin?{invites:store.invited(u)}:{})});
        reject('页面不存在',404);
      }
      if(req.method!=='POST')reject('接口不存在',404);
      if(req.headers.origin!==origin)throw failure('ROLE_NOT_GRANTED');
      const b=await body(req);if(!same(b.csrf,session.csrf))throw failure('ROLE_NOT_GRANTED');
      let result;
      const recheck=()=>auth.identity(req);
      const communityAction=p.match(/^\/molego\/account\/communities\/([\w-]+)\/(review|revise)$/);
      const inboxAction=p.match(/^\/molego\/account\/inbox\/([\w-]+)\/(read|retry)$/);
      if(inboxAction)result=inboxAction[2]==='read'?store.readNotice(u,inboxAction[1]):store.retryNotice(u,session,inboxAction[1],b);
      else if(p==='/molego/account/communities')result=communities.submit(u,b,b.key);
      else if(communityAction)result=communities[communityAction[2]](u,communityAction[1],b,b.key);
      else if(p==='/molego/account/login'){
        const email=String(b.email||'').trim().toLowerCase(),password=String(b.password||'');
        if(!email||!password){
          if(req.headers['content-type']?.startsWith('application/json'))return json({code:'AIGO_E_INVALID',message:'请输入账号邮箱和密码'},400);
          res.statusCode=400;return html(accountHome(session,null,store,null,{tab:'login',loginError:'请输入账号邮箱和密码。',emailValue:email}));
        }
        const jar=new Map();
        const saveCookies=r=>{for(const c of r.headers.getSetCookie?.()||[]){const [pair]=c.split(';');const i=pair.indexOf('=');if(i>0)jar.set(pair.slice(0,i),pair.slice(i+1))}};
        const jarHeader=()=>[...jar.entries()].map(([k,v])=>k+'='+v).join('; ');
        const step=async(target,opts={})=>{
          const headers={...(opts.headers||{})};const ck=jarHeader();if(ck)headers.Cookie=ck;
          const r=await fetch(target,{...opts,headers,redirect:'manual',signal:AbortSignal.timeout(10000)});
          saveCookies(r);return r;
        };
        const {state,authorizeUrl}=await auth.beginDirectLogin('account','account/');
        let cur=authorizeUrl,resp;
        for(let i=0;i<6;i++){
          resp=await step(cur);
          if([301,302,303,307,308].includes(resp.status)){
            const loc=resp.headers.get('location');if(!loc)break;
            cur=new URL(loc,cur).href;continue;
          }
          break;
        }
        const formHtml=await resp.text();
        const actionMatch=formHtml.match(/<form[^>]+action="([^"]+)"/i);
        if(!actionMatch)throw Object.assign(Error('身份认证服务暂时不可用'),{http:502,code:'AIGO_E_UPSTREAM'});
        const postUrl=new URL(actionMatch[1].replaceAll('&amp;','&'),cur).href;
        let postResp=await step(postUrl,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({login:email,password})});
        let callbackUrl=null;
        for(let i=0;i<6;i++){
          if([301,302,303,307,308].includes(postResp.status)){
            const loc=postResp.headers.get('location');if(!loc)break;
            const nextUrl=new URL(loc,postUrl).href;
            if(nextUrl.startsWith(origin+'/molego/account/auth/callback')||nextUrl.startsWith(origin+'/ownwe/account/auth/callback')){callbackUrl=nextUrl;break}
            postResp=await step(nextUrl);continue;
          }
          break;
        }
        if(!callbackUrl){
          if(req.headers['content-type']?.startsWith('application/json'))return json({code:'AIGO_E_UNAUTHENTICATED',message:'邮箱或密码不正确，请重试。'},401);
          res.statusCode=401;return html(accountHome(session,null,store,null,{tab:'login',loginError:'邮箱或密码不正确，请重试。',emailValue:email}));
        }
        const completed=await auth.completeDirectLogin(callbackUrl,state,'account');
        if(req.headers['content-type']?.startsWith('application/json')){
          res.setHeader('Set-Cookie',completed.cookie);return json({ok:true,destination:completed.destination});
        }
        return redirect(res,completed.destination,completed.cookie);
      }
      else if(p==='/molego/account/login/code')result=await store.loginCodeRequest(session,b,String(ip));
      else if(p==='/molego/account/login/verify'){
        const verified=await store.verifyLoginCode(session,b,String(ip));
        const completed=auth.issueVerifiedSession(verified,'account','account/');
        if(req.headers['content-type']?.startsWith('application/json')){
          res.setHeader('Set-Cookie',completed.cookie);
          return json({ok:true,sub:verified.sub,email:verified.email,name:verified.name,destination:completed.destination});
        }
        return redirect(res,completed.destination,completed.cookie);
      }
      else if(p==='/molego/account/register')result=store.register(session,b,String(ip));
      else if(p==='/molego/account/register/complete')result=await store.activateWithCode(session,b,String(ip));
      else if(p==='/molego/account/reset')result=await store.resetRequest(session,b,String(ip));
      else if(p==='/molego/account/reset/complete')result=await store.resetWithCode(session,b,String(ip));
      else if(p==='/molego/account/activate')result=await store.activate(session,b);
      else if(p==='/molego/account/reset/confirm')result=await store.reset(session,b);
      else if(operation?.[3]==='retry')result=store.retryOperation(u,session,operation[2],b);
      else if(p==='/molego/account/logout'){
        let cleared=browserCookie('',0);
        try{cleared=auth.logout(req)}catch{}
        store.forgetBrowser(session);
        return redirect(res,'/molego/account',[cleared,browserCookie('',0)]);
      }else{
        if(!u)throw failure('UNAUTHENTICATED');
        const revoke=p.match(/^\/molego\/account\/sessions\/([\w-]+)\/revoke$/),invite=p.match(/^\/molego\/account\/invites\/([\w-]+)\/revoke$/);
        if(p==='/molego/account/invites')result=store.invite(u,session,b);
        else if(invite)result=store.revokeInvite(u,session,invite[1],b);
        else if(p==='/molego/account/profile')result=await store.profile(u,session,b,recheck);
        else if(p==='/molego/account/password')result=await store.password(u,session,b,recheck);
        else if(p==='/molego/account/sessions/revoke-others')result=await store.revokeOthers(u,session,b,auth.sessionHash(req),recheck);
        else if(revoke)result=store.revokeSession(u,revoke[1]);
        else reject('接口不存在',404);
      }
      if(result.id&&['prepared','queued'].includes(result.status)&&!p.endsWith('/invites'))store.ready(result.id);
      if((p==='/molego/account/register/complete'||p==='/molego/account/reset/complete'||(req.headers['content-type']?.startsWith('application/json')&&(p==='/molego/account/profile'||p==='/molego/account/password'||p==='/molego/account/sessions/revoke-others')))&&result.id){
        for(let i=0;i<15;i++){
          await store.tick();
          const cur=store.operation(session,result.id);
          if(['done','failed','superseded'].includes(cur.status)){result=cur;break;}
          await new Promise(r=>setTimeout(r,150));
        }
        if(result.status==='failed')throw Object.assign(Error(p==='/molego/account/reset/complete'||p==='/molego/account/password'?'身份服务暂时无法完成密码修改，请稍后重试':p==='/molego/account/profile'?'身份服务暂时无法保存昵称，请稍后重试':'身份服务暂时无法完成开户，请稍后重试'),{http:502,code:result.error||'IDENTITY_UNAVAILABLE'});
      }
      if(req.headers['content-type']?.startsWith('application/json'))return json(result);
      if(inboxAction)return redirect(res,'/molego/account/inbox');
      if(p==='/molego/account/communities'||communityAction)return redirect(res,'/molego/account/communities');
      if((p==='/molego/account/register/complete'||p==='/molego/account/reset/complete')&&result.status==='done')return redirect(res,'/molego/account/?tab=login&email='+encodeURIComponent(String(b.email||'').trim().toLowerCase()));
      if(result.id&&result.status==='prepared')return redirect(res,'/molego/account/operations/'+result.id);
      if(result.message)return html('<h1>请查看本人邮箱</h1><p>'+esc(result.message)+'</p><p><a href="/molego/account">返回账号入口</a></p>');
      return redirect(res,'/molego/account');
    }catch(e){
      res.statusCode=e.http||500;if(e.retry_after)res.setHeader('Retry-After',String(e.retry_after));
      const message=e.http?e.message:'账户服务暂时无法处理请求';
      if(req.headers['content-type']?.startsWith('application/json')||p.includes('/api/'))return json({code:e.code||'AIGO_E_INTERNAL',message},res.statusCode);
      return html('<h1>操作未完成</h1><p role="alert">'+esc(message)+'</p><p><a href="/molego/account/operations">查看本浏览器近期操作</a> · <a href="/molego/account">返回账号入口</a></p>');
    }
  });
  let cleanup;
  server.store=store;server.directory=directory;
  server.once('close',()=>{cleanup=(async()=>{await store.close();db.close();directory.close()})()});
  server.shutdown=async()=>{await new Promise(resolve=>server.close(resolve));await cleanup};
  return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const server=accountsServer({origin:process.env.OWNWE_ACCOUNT_ORIGIN,path:process.env.OWNWE_ACCOUNT_DB,directoryPath:process.env.AIGO_C2_DB,
    issuer:process.env.AIGO_ISSUER,secret:process.env.OWNWE_ACCOUNT_CLIENT_SECRET,operator:process.env.AIGO_OPERATOR_EMAIL,
    key:readFileSync(process.env.OWNWE_ACCOUNT_KEY),registration:process.env.OWNWE_REGISTRATION||'invite',trustProxy:true,
    dexConfig:{address:process.env.OWNWE_DEX_GRPC,ca:process.env.OWNWE_DEX_CA,cert:process.env.OWNWE_DEX_CERT,key:process.env.OWNWE_DEX_KEY},
    smtpEmail:process.env.OWNWE_SMTP_CONFIG?JSON.parse(readFileSync(process.env.OWNWE_SMTP_CONFIG,'utf8')):null,
  }).listen(Number(process.env.PORT||4030),'0.0.0.0');
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{setTimeout(()=>process.exit(1),40000).unref();server.shutdown().then(()=>process.exit(0),()=>process.exit(1))});
}
