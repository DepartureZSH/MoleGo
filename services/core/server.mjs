import {createKernel} from '../../core/shared/kernel.mjs';
const cookiePrefix=process.env.MOLEGO_COOKIE_PREFIX||'';
import {communityAppearance,communityThemes} from './community-appearance.mjs';
import {adminConsole,personalConsole,publisherComposer,communityLoginPage,communityJoinPage} from '../../apps/console-view.mjs';
import {communityHome,communityBoard,communityFriends,communitySearch,communityCharter,communityDetail,communityMembers,communityMember,communityNotices} from '../../apps/community-view.mjs';
import { sendUiAsset } from '../../apps/ui/assets.mjs';
// C1 sidecar HTTP service.
import http from 'node:http';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { failure } from '@ownwe/schema';
import { authority, redirect, cookie, opaque, digest } from '../identity/authority.mjs';
import { migrateDirectory } from '../identity/directory-migration.mjs';
import { allianceSummary } from './network-feed.mjs';
import { marketplace } from './market.mjs';
import {
  storePage,
  installedSection,
  sellerSection,
  marketReview,
} from './market-pages.mjs';
import { communityOps } from './community-ops.mjs';
import { administration } from '../identity/administration.mjs';
import { allianceRegistry } from '../identity/alliances.mjs';
import { administratorsPanel } from './administration-pages.mjs';
import { allianceConsolePage } from './alliance-pages.mjs';
import { platformConsolePage } from './platform-pages.mjs';
import {communityProfile,profileEditor} from './community-profile.mjs';
import {membershipPanel} from './membership-pages.mjs';
import {
  admissionPage,
  platformPanel,
  policyPanel,
  ordersGovernancePanel,
  showcasePage,
  relationshipsSection,
} from './network-pages.mjs';
import {commission} from '../../plugins/commission/index.mjs';
import {sendView} from '../../core/shared/views.mjs';
import { notifications } from './notifications.mjs';
import { notificationSection } from './notification-pages.mjs';
import { emailPlugin } from '../../plugins/notify-email/index.mjs';
import { workspaceList, workspacePage, todosPage } from '../../apps/collaboration-view.mjs';
import { templates } from '../../packages/sdk/templates.mjs';
import { reject } from '../../packages/sdk/lifecycle.mjs';
import { layout, esc, form, input } from '../../apps/workbench.mjs';

async function body(req) {
  function formValues(fields) {
    const values = Object.fromEntries(fields);
    for (const name of fields.keys()) if (name.endsWith('[]')) {
      values[name.slice(0,-2)] = fields.getAll(name);
      delete values[name];
    }
    return values;
  }
  const chunks = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > 530000) reject('请求过大', 413);
    chunks.push(c);
  }
  const b = Buffer.concat(chunks),
    type = req.headers['content-type'] || '';
  if (type.startsWith('application/json')) {
    let v;
    try {
      v = JSON.parse(b);
    } catch {
      reject('JSON 无效');
    }
    if (!v || typeof v !== 'object' || Array.isArray(v)) reject('需要对象');
    return v;
  }
  if (type.startsWith('multipart/form-data')) {
    const f = await new Response(b, {
        headers: { 'Content-Type': type },
      }).formData(),
      values = formValues(f),
      file = f.get('image');
    values.image = file?.size
      ? 'data:' +
        file.type +
        ';base64,' +
        Buffer.from(await file.arrayBuffer()).toString('base64')
      : null;
    return values;
  }
  if (type.startsWith('application/x-www-form-urlencoded'))
    return formValues(new URLSearchParams(b.toString()));
  reject('不支持的提交格式', 415);
}
export function liveServer(config) {
  const s = commission.open(config),
    { db } = s,
    directoryDb =
      config.identityPath && config.identityPath !== config.path
        ? new DatabaseSync(config.identityPath)
        : db;
  migrateDirectory(directoryDb,db,config.origin);
  const kernel=config.kernel?createKernel({...config.kernel,origin:config.origin},directoryDb):null;
  if(kernel){
    config.membership=kernel.membership;
    config.autonomous=config.kernel.kind==='community';
    if(!kernel.enabled('notify-email'))config.notificationAutoStart=false;
  }
  const auth = authority(directoryDb, config, db),
    origin = config.origin;
  const ops = communityOps(db, auth, s, origin);
  const administrators = administration(auth,origin);
  const alliances = allianceRegistry(auth,origin);
  const profile=communityProfile(db,auth,origin,config.initialProfile);
  const appearance=communityAppearance(db,auth);
  const collab = commission.attach(s,auth,origin);
  const streams=new Set(),streamCounts=new Map();
  const retentionDays = Number(config.eventRetentionDays ?? 90);
  if (!Number.isSafeInteger(retentionDays) || retentionDays < 1 || retentionDays > 3650)
    throw Error('事件保留天数须为 1 至 3650');
  if(!kernel||kernel.enabled('commission'))collab.prune(new Date(Date.now() - retentionDays * 86400000).toISOString());
  const notify=notifications({db,auth,collab,origin,plugin:config.notificationPlugin||(config.smtpEmail?emailPlugin(config.smtpEmail):null),
    clock:config.notificationClock,intervalMs:config.notificationIntervalMs,autoStart:config.notificationAutoStart});
  const network = () =>
    allianceSummary(
      directoryDb.prepare('SELECT domain FROM alliance ORDER BY domain').all(),
      origin,
      ops.localFeed,
      config.readPublicFeed,
    );
  const market = marketplace(directoryDb, auth, origin);
  const catalog = (u) => kernel&&!kernel.enabled('market')?[]:[...templates, ...market.templatesFor(u)];
  const friends = () =>
    db
      .prepare('SELECT * FROM friends ORDER BY name')
      .all()
      .map((f) => ({ ...f, ...auth.affiliation(f.domain) }));
  const allianceLabel = (f) =>
    f.alliance_name ? ' · ' + esc(f.alliance_name) : '';
  const open = (o) => ['open', 'collecting'].includes(o.state);
  const communityContext=()=>({...profile.get(),origin,domain:new URL(origin).host,accountOrigin:config.accountOrigin||origin,allianceName:auth.affiliation(origin).alliance_name,appearance:appearance.get(),
    memberCount:directoryDb.prepare("SELECT count(DISTINCT sub) AS n FROM members WHERE domain=? AND status='granted'").get(origin).n});
  const slugifyHandle=(email,name,sub)=>{
    const local=String(email||'').split('@')[0]||'';
    const fromEmail=local.toLowerCase().replace(/[^a-z0-9_-]+/g,'-').replace(/^-+|-+$/g,'');
    if(fromEmail)return fromEmail;
    const fromName=String(name||'').toLowerCase().replace(/[^a-z0-9_-]+/g,'-').replace(/^-+|-+$/g,'');
    if(fromName)return fromName;
    return 'member-'+createHash('sha256').update(String(sub||'')).digest('hex').slice(0,6);
  };
  const publicMembers=(preloadedOrders=null)=>{
    const raw=directoryDb.prepare("SELECT DISTINCT a.sub AS id,a.name,a.email FROM accounts a JOIN members m ON m.sub=a.sub WHERE m.domain=? AND m.status='granted' ORDER BY a.sub").all(origin);
    const bases=raw.map(m=>({...m,base:slugifyHandle(m.email,m.name,m.id)}));
    const counts=new Map();
    for(const m of bases)counts.set(m.base,(counts.get(m.base)||0)+1);
    const roleMap=new Map();
    for(const r of directoryDb.prepare("SELECT sub,role FROM members WHERE domain=? AND status='granted'").all(origin)){
      let list=roleMap.get(r.sub);if(!list){list=[];roleMap.set(r.sub,list)}
      list.push(r.role);
    }
    const pubCounts=new Map();
    const allOrders=(preloadedOrders||s.all()).filter(o=>o.state!=='draft'&&o.sidecar.core.visibility==='public_community');
    for(const o of allOrders)pubCounts.set(o.publisher,(pubCounts.get(o.publisher)||0)+1);
    return bases.map(m=>{
      const handle=counts.get(m.base)>1?m.base+'-'+createHash('sha256').update(m.id).digest('hex').slice(0,4):m.base;
      const roles=roleMap.get(m.id)||[];
      return {id:m.id,name:m.name,handle,roles,role:roles.map(r=>({publisher:'发布人',fulfiller:'对接人'})[r]||'社区成员').join(' · '),publishedCount:pubCounts.get(m.id)||0};
    }).sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'));
  };
  const buildAuthorResolver=(members)=>{
    const byId=new Map(members.map(m=>[m.id,{name:m.name,handle:m.handle}]));
    const fallbackCache=new Map();
    return sub=>{
      if(!sub)return {name:'社区成员',handle:''};
      const hit=byId.get(sub);
      if(hit)return hit;
      if(fallbackCache.has(sub))return fallbackCache.get(sub);
      const row=directoryDb.prepare('SELECT name,email FROM accounts WHERE sub=?').get(sub);
      const val={name:row?.name||'社区成员',handle:row?slugifyHandle(row.email,row.name,sub):''};
      fallbackCache.set(sub,val);
      return val;
    };
  };
  const authorFor=sub=>buildAuthorResolver(publicMembers())(sub);
  const isOrderParticipant=(o,u)=>Boolean(u?.sub&&(o.publisher===u.sub||o.owner===u.sub||(o.responses||[]).some(r=>r.actor===u.sub)));
  const publicCommunity=()=>{
    const allOrders=s.all();
    const members=publicMembers(allOrders);
    const resolveAuthor=buildAuthorResolver(members);
    const publicOrders=allOrders.filter(o=>o.state!=='draft'&&o.sidecar.core.visibility==='public_community');
    return {
      community:communityContext(),
      friends:friends(),
      members,
      showcases:ops.showcaseRows(false,allOrders).filter(r=>r.featured).map(r=>({...r,creator:resolveAuthor(r.owner||r.publisher)})),
      orders:publicOrders.map(o=>({...o,author:{...resolveAuthor(o.publisher),id:o.publisher}})),
    };
  };
  const sendBody=(req,res,contentType,text)=>{
    const buf=Buffer.isBuffer(text)?text:Buffer.from(String(text),'utf8');
    res.setHeader('Content-Type',contentType);
    if(buf.length>=1024&&/\bgzip\b/i.test(String(req.headers['accept-encoding']||''))){
      const gz=gzipSync(buf,{level:4});
      res.setHeader('Content-Encoding','gzip');
      res.setHeader('Vary','Accept-Encoding');
      res.setHeader('Content-Length',String(gz.length));
      return res.end(gz);
    }
    res.setHeader('Content-Length',String(buf.length));
    res.end(buf);
  };
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'self'; object-src 'none'; base-uri 'self'");
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    const url = new URL(req.url, origin),
      rawPath = url.pathname,
      p = rawPath === '/ownwe' ? '/molego' : rawPath.startsWith('/ownwe/') ? '/molego' + rawPath.slice(6) : rawPath,
      method = req.method;
    if (
      method === 'GET' &&
      (rawPath === '/ownwe' || rawPath.startsWith('/ownwe/')) &&
      !rawPath.startsWith('/ownwe/v1/') &&
      !rawPath.startsWith('/ownwe/auth/') &&
      !rawPath.startsWith('/ownwe/ui/') &&
      rawPath !== '/ownwe/health' &&
      req.headers.accept?.includes('text/html')
    ) {
      const upgraded = [];
      const oldTok = cookie(req, cookiePrefix+'ownwe_session');
      if (oldTok) {
        try {
          auth.identity(req);
          upgraded.push(
            cookiePrefix+'ownwe_session=' +
              oldTok +
              (origin.startsWith('https:') ? '; Secure' : '') +
              '; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000',
          );
        } catch {}
      }
      return redirect(res, (p === '/molego' ? '/molego/community' : p) + url.search, upgraded.length ? upgraded : undefined);
    }
    if (method === 'GET' && p === '/molego')
      return redirect(res, '/molego/community');
    if (
      p.startsWith('/molego/ui/') &&
      sendUiAsset(req, res, p.slice('/molego/ui/'.length))
    )
      return;
    const json = (x, type = 'application/json') => {
      sendBody(req, res, type + '; charset=utf-8', JSON.stringify(x));
    };
    const viewModel=(fn,...args)=>config.kernel&&process.env.VIEW_KEY?{name:fn.name,args}:fn(...args);
    const html = (x, preloadedCommunity = null, extraOpts = {}) => {
      let role,platform=false,identity,availableRoles=[],allianceAdmin=false,todosCount=0;
      try {
        const actor=auth.identity(req);
        auth.applyRenewedCookie(res, actor);
        role=auth.role(actor);
        platform=auth.isPlatform(actor);
        allianceAdmin=auth.isAnyAllianceAdmin(actor);
        availableRoles=auth.availableRoles(actor);
        identity=actor;
        if(auth.localAccess()&&(!kernel||kernel.enabled('commission'))){
          const todoIds=new Set();
          for(const r of ['publisher','fulfiller']){
            if(auth.member(actor,r)==='granted'){
              try{for(const td of collab.listTodos(Object.defineProperty({...actor,scope:r},'_session',{value:actor._session})))todoIds.add(td.id)}catch{}
            }
          }
          todosCount=todoIds.size;
        }
      } catch (e) {
        if (e.code !== 'AIGO_E_UNAUTHENTICATED') throw e;
      }
      let community=preloadedCommunity||communityContext();
      const canManage=!!identity&&(auth.isPlatform(identity)||auth.isCommunityAdmin(identity)||auth.isAllianceAdmin(identity));
      const joined=!!identity&&(canManage||auth.member(identity,'publisher')==='granted'||auth.member(identity,'fulfiller')==='granted');
      const preview=canManage&&communityThemes.find(t=>t.id===url.searchParams.get('preview_tpl'));
      let banner='';
      if(preview){community={...community,appearance:{...community.appearance,...preview}};banner='<div class="wp-preview-bar"><div class="wp-preview-copy"><span class="pill open">实时预览中</span><strong>'+esc(preview.name)+'</strong><small>仅当前预览可见</small></div><a class="button" href="/molego/'+(p==='/molego/alliance'?'alliance':'admin')+'?tab=appearance">返回外观管理</a></div>'}
      const options={preview:!!preview,features:config.kernel?.enabled,...{platform,allianceAdmin,identity,availableRoles,todosCount,manage:canManage,joined,community,activeTab:url.searchParams.get('tab')||'',...extraOpts}};
      const send=body=>sendBody(req,res,'text/html; charset=utf-8',body);
      if(config.kernel&&process.env.VIEW_KEY)return sendView({body:x,role,path:p,options,banner},send,()=>{res.statusCode=503;res.end('页面服务暂时不可用')});
      send(layout(banner+x,role,p,options));
    };
    try {
      if(kernel&&await kernel.handle({req,res,p,method,url,auth,body,json}))return;
      if (method === 'POST' && p === '/internal/payment/receipts') {
        s.receive(req.headers.authorization, await body(req));
        return json({ ok: true });
      }
      if (method === 'GET' && p === '/') return redirect(res, '/molego/community');
      if (p !== '/molego' && !p.startsWith('/molego/')) throw failure('NOT_FOUND');
      if (method === 'GET' && p === '/molego/health')
        return json({ service: 'C1' });
      if(method==='GET'&&p==='/molego/provisioning-proof'){
        if(!config.provisionRequest||!config.provisionKey)throw failure('NOT_FOUND');
        const nonce=url.searchParams.get('nonce');if(!/^[-\w]{43}$/.test(nonce||''))reject('验证请求无效');
        const proof={protocol:1,request:config.provisionRequest,origin,issuer:config.issuer,client_prefix:config.clientPrefix||'aigo-',name:profile.get().name,nonce};
        return json({proof,signature:createHmac('sha256',config.provisionKey).update(JSON.stringify(proof)).digest('base64url')});
      }
      if(method==='GET'&&['/molego/account','/molego/account/communities'].includes(p)){
        if(config.accountOrigin&&config.accountOrigin!==origin)return redirect(res,config.accountOrigin+p+'?return_to='+encodeURIComponent(origin+'/molego/community'));
        reject('账户服务尚未配置',503);
      }
      const isAllianceNext = (next = '') =>
        next === 'alliance' || next.startsWith('alliance?') || next === 'platform' || next.startsWith('platform?');
      const loginUrl = (role = 'publisher', next = '') => {
        if (role === 'admin') {
          const isAlliance = isAllianceNext(next);
          const base = isAlliance ? '/molego/alliance/login' : '/molego/admin/login';
          return next && next !== (isAlliance ? 'alliance' : 'admin')
            ? base + '?next=' + encodeURIComponent(next)
            : base;
        }
        return (
          '/molego/login?role=' +
          encodeURIComponent(role) +
          (next ? '&next=' + encodeURIComponent(next) : '')
        );
      };
      if (
        method === 'GET' &&
        (p === '/molego/login' || p === '/molego/admin/login' || p === '/molego/alliance/login')
      ) {
        const isAllianceLogin = p === '/molego/alliance/login';
        const isAdminLogin = p === '/molego/admin/login' || isAllianceLogin;
        const requestedRole = isAdminLogin
          ? 'admin'
          : url.searchParams.get('role') || 'publisher';
        const requestedNext =
          url.searchParams.get('next') ||
          (isAllianceLogin ? 'alliance' : isAdminLogin ? 'admin' : 'me');
        const adminMode =
          requestedRole === 'admin'
            ? isAllianceLogin || isAllianceNext(requestedNext)
              ? 'alliance'
              : 'community'
            : '';
        let signedInNonAdmin = null;
        if (!url.searchParams.has('switch')) {
          try {
            const existing = auth.identity(req);
            const canUseAdmin = auth.role(existing) === 'admin' || auth.canSwitchRole(existing, 'admin');
            const hasAccess =
              (requestedNext === 'platform' || requestedNext.startsWith('platform?'))
                ? canUseAdmin && auth.isPlatform(existing)
                : adminMode === 'alliance'
                  ? canUseAdmin && (auth.isPlatform(existing) || auth.isAnyAllianceAdmin(existing))
                  : adminMode === 'community'
                    ? canUseAdmin && (auth.isPlatform(existing) || auth.isCommunityAdmin(existing) || auth.isAllianceAdmin(existing))
                    : true;
            if (hasAccess) {
              const safeNext = /^(?:me(?:\?[a-zA-Z0-9_=&%-]+)?|community|join|board(?:\/new(?:\?(?:template|draft)=[a-zA-Z0-9@._%-]+)?)?|demands\/[\w-]+|publisher|fulfiller|workspaces(?:\/[\w-]+|\?state=[a-z]+)?|todos(?:\?tab=[a-z]+)?|market(?:\/[a-z][a-z0-9-]{1,47})?|admin(?:\?tab=[a-z]+(?:&cat=[a-z_]+)?|\/market(?:\/[a-z][a-z0-9-]{1,47})?)?|alliance(?:\?tab=[a-z]+(?:&cat=[a-z_]+)?)?|platform(?:\?tab=[a-z]+)?|relationships)$/.test(
                requestedNext,
              )
                ? '/molego/' + requestedNext
                : adminMode === 'alliance'
                  ? '/molego/alliance'
                  : adminMode === 'community'
                    ? '/molego/admin'
                    : '/molego/me';
              return redirect(res, safeNext, existing._renewedCookie);
            }
            signedInNonAdmin = existing;
          } catch (e) {
            if (e.code !== 'AIGO_E_UNAUTHENTICATED') throw e;
          }
        }
        const comm = communityContext();
        const noticeMap = { password_changed: '密码已更新，请使用新密码重新登录。' };
        let loginNotice = noticeMap[url.searchParams.get('notice') || ''] || '';
        if (!loginNotice && signedInNonAdmin && adminMode) {
          loginNotice =
            '当前登录账号「' +
            (signedInNonAdmin.name || signedInNonAdmin.email) +
            '」没有' +
            (requestedNext === 'platform' || requestedNext.startsWith('platform?') ? '平台审核' : adminMode === 'alliance' ? '联盟后台' : '社区后台') +
            '管理权限，请使用管理员账号登录。';
        }
        return html(
          communityLoginPage({
            community: comm,
            role: requestedRole,
            next: requestedNext,
            tab: url.searchParams.get('tab') || 'login',
            error: loginNotice,
            adminMode,
          }),
          comm,
          adminMode ? { standaloneAuth: adminMode } : {},
        );
      }
      if (method === 'GET' && p === '/molego/auth/handoff') {
        let actor;
        try {
          actor = auth.identity(req);
        } catch {
          return redirect(res, loginUrl('publisher', 'me'));
        }
        const targetParam = url.searchParams.get('target') || '';
        const accOrigin = config.accountOrigin || origin;
        if (targetParam === 'account') {
          const returnTo = url.searchParams.get('return_to') || origin + '/molego/community';
          try {
            const ticket = auth.createHandoff(actor, accOrigin, 'account');
            return redirect(
              res,
              accOrigin +
                '/molego/account/auth/sso?ticket=' +
                encodeURIComponent(ticket) +
                '&return_to=' +
                encodeURIComponent(returnTo),
            );
          } catch {
            return redirect(
              res,
              accOrigin + '/molego/account/?return_to=' + encodeURIComponent(returnTo),
            );
          }
        }
        let targetOrigin = '';
        try {
          targetOrigin = new URL(targetParam).origin;
        } catch {}
        const rawNext = url.searchParams.get('next') || '/molego/community';
        const safeNext = /^\/molego\/[a-zA-Z0-9/_?=&%-]*$/.test(rawNext)
          ? rawNext
          : '/molego/community';
        if (!targetOrigin) return redirect(res, '/molego/communities');
        if (targetOrigin === origin) return redirect(res, safeNext);
        if (auth.isAllied(targetOrigin)) {
          try {
            const ticket = auth.createHandoff(actor, targetOrigin, 'publisher');
            return redirect(
              res,
              targetOrigin +
                '/molego/auth/sso?ticket=' +
                encodeURIComponent(ticket) +
                '&next=' +
                encodeURIComponent(safeNext),
            );
          } catch {}
        }
        return redirect(res, targetOrigin + safeNext);
      }
      if (method === 'GET' && p === '/molego/auth/sso') {
        const rawNext = url.searchParams.get('next') || '/molego/community';
        const safeNext = /^\/molego\/[a-zA-Z0-9/_?=&%-]*$/.test(rawNext)
          ? rawNext
          : '/molego/community';
        try {
          const completed = auth.redeemHandoff(
            url.searchParams.get('ticket') || '',
            'community',
          );
          return redirect(res, safeNext, completed.cookie);
        } catch {
          return redirect(res, safeNext);
        }
      }
      if (method === 'POST' && p === '/molego/login') {
        if (req.headers.origin && req.headers.origin !== origin)
          throw failure('ROLE_NOT_GRANTED');
        const b = await body(req);
        const role = ['publisher', 'fulfiller', 'admin'].includes(b.role)
          ? b.role
          : 'publisher';
        const next = String(b.next || role);
        const email = String(b.email || '').trim().toLowerCase();
        const password = String(b.password || '');
        const comm = communityContext();
        const errAdminMode =
          role === 'admin'
            ? isAllianceNext(next)
              ? 'alliance'
              : 'community'
            : '';
        const renderErr = (status, msg) => {
          res.statusCode = status;
          return html(
            communityLoginPage({
              community: comm,
              role,
              next,
              error: msg,
              emailValue: email,
              adminMode: errAdminMode,
            }),
            comm,
            errAdminMode ? { standaloneAuth: errAdminMode } : {},
          );
        };
        if (!email || !password) return renderErr(400, '请输入账号邮箱和密码。');
        const jar = new Map();
        const saveCookies = (r) => {
          for (const c of r.headers.getSetCookie?.() || []) {
            const [pair] = c.split(';');
            const i = pair.indexOf('=');
            if (i > 0) jar.set(pair.slice(0, i), pair.slice(i + 1));
          }
        };
        const jarHeader = () =>
          [...jar.entries()].map(([k, v]) => k + '=' + v).join('; ');
        const step = async (target, opts = {}) => {
          const headers = { ...(opts.headers || {}) };
          const ck = jarHeader();
          if (ck) headers.Cookie = ck;
          const r = await fetch(target, {
            ...opts,
            headers,
            redirect: 'manual',
            signal: AbortSignal.timeout(10000),
          });
          saveCookies(r);
          return r;
        };
        let state, authorizeUrl, cur, resp;
        try {
          ({ state, authorizeUrl } = await auth.beginDirectLogin(role, next));
          cur = authorizeUrl;
          for (let i = 0; i < 6; i++) {
            resp = await step(cur);
            if ([301, 302, 303, 307, 308].includes(resp.status)) {
              const loc = resp.headers.get('location');
              if (!loc) break;
              cur = new URL(loc, cur).href;
              continue;
            }
            break;
          }
        } catch (err) {
          return renderErr(err.http || 502, err.http ? err.message : '身份认证服务暂时不可用，请稍后重试。');
        }
        const formHtml = await resp.text();
        const actionMatch = formHtml.match(/<form[^>]+action="([^"]+)"/i);
        if (!actionMatch)
          return renderErr(502, '身份认证服务暂时不可用，请稍后重试。');
        const postUrl = new URL(
          actionMatch[1].replaceAll('&amp;', '&'),
          cur,
        ).href;
        let postResp = await step(postUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ login: email, password }),
        });
        const expectedCb = origin + '/molego/auth/callback/' + role;
        const legacyCb = origin + '/ownwe/auth/callback/' + role;
        let callbackUrl = null;
        for (let i = 0; i < 6; i++) {
          if ([301, 302, 303, 307, 308].includes(postResp.status)) {
            const loc = postResp.headers.get('location');
            if (!loc) break;
            const nextUrl = new URL(loc, postUrl).href;
            if (nextUrl.startsWith(expectedCb) || nextUrl.startsWith(legacyCb)) {
              callbackUrl = nextUrl;
              break;
            }
            postResp = await step(nextUrl);
            continue;
          }
          break;
        }
        if (!callbackUrl) return renderErr(401, '邮箱或密码不正确，请重试。');
        try {
          const completed = await auth.completeDirectLogin(
            callbackUrl,
            state,
            role,
          );
          return redirect(res, completed.destination, completed.cookie);
        } catch (err) {
          if (err.code === 'AIGO_E_ROLE_NOT_GRANTED')
            return renderErr(
              403,
              '该账号不具备所选管理身份权限，请切换为发布人或对接人身份登录。',
            );
          return renderErr(401, err.message || '登录未完成，请重试。');
        }
      }
      if (
        method === 'POST' &&
        [
          '/molego/login/code',
          '/molego/login/verify',
          '/molego/register/code',
          '/molego/register/complete',
          '/molego/reset/code',
          '/molego/reset/complete',
        ].includes(p)
      ) {
        if (req.headers.origin && req.headers.origin !== origin)
          throw failure('ROLE_NOT_GRANTED');
        const b = await body(req);
        const accOrigin = config.accountOrigin || origin;
        const fwdIp = String(
          req.headers['x-forwarded-for'] || req.socket.remoteAddress || '',
        );
        const stRes = await fetch(accOrigin + '/molego/account/api/state', {
          headers: fwdIp ? { 'X-Forwarded-For': fwdIp } : {},
          signal: AbortSignal.timeout(10000),
        });
        const cookies = (stRes.headers.getSetCookie?.() || [])
          .map((c) => c.split(';')[0])
          .filter(Boolean)
          .join('; ');
        const st = await stRes.json().catch(() => ({}));
        if (!stRes.ok || !st.csrf) {
          res.statusCode = 502;
          return json({
            code: 'AIGO_E_UPSTREAM',
            message: '账号服务暂时不可用，请稍后重试。',
          });
        }
        const targetMap = {
          '/molego/login/code': '/molego/account/login/code',
          '/molego/login/verify': '/molego/account/login/verify',
          '/molego/register/code': '/molego/account/register',
          '/molego/register/complete': '/molego/account/register/complete',
          '/molego/reset/code': '/molego/account/reset',
          '/molego/reset/complete': '/molego/account/reset/complete',
        };
        const target = targetMap[p];
        const isSendCode =
          p === '/molego/login/code' ||
          p === '/molego/register/code' ||
          p === '/molego/reset/code';
        const payload = isSendCode
          ? {
              csrf: st.csrf,
              key: String(b.key || randomUUID()),
              email: String(b.email || '').trim().toLowerCase(),
              mode: 'code',
            }
          : p === '/molego/login/verify'
            ? {
                csrf: st.csrf,
                key: String(b.key || randomUUID()),
                email: String(b.email || '').trim().toLowerCase(),
                code: String(b.code || '').trim(),
              }
            : {
                csrf: st.csrf,
                key: String(b.key || randomUUID()),
                email: String(b.email || '').trim().toLowerCase(),
                code: String(b.code || '').trim(),
                ...(p === '/molego/register/complete'
                  ? { name: String(b.name || '').trim() }
                  : {}),
                password: String(b.password || ''),
                confirmation: String(b.confirmation || ''),
              };
        const upRes = await fetch(accOrigin + target, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Origin: accOrigin,
            ...(cookies ? { Cookie: cookies } : {}),
            ...(fwdIp ? { 'X-Forwarded-For': fwdIp } : {}),
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(15000),
        });
        const upBody = await upRes.json().catch(() => ({
          message: '账号服务返回异常，请稍后重试。',
        }));
        if (p === '/molego/login/verify' && upRes.ok && upBody.sub) {
          const role = ['publisher', 'fulfiller', 'admin'].includes(b.role)
            ? b.role
            : 'publisher';
          const next = String(b.next || 'me');
          try {
            const completed = auth.issueVerifiedSession(
              {
                sub: upBody.sub,
                email: upBody.email,
                name: upBody.name,
              },
              role,
              next,
            );
            if (req.headers['content-type']?.startsWith('application/json')) {
              res.setHeader('Set-Cookie', completed.cookie);
              return json({ ok: true, destination: completed.destination });
            }
            return redirect(res, completed.destination, completed.cookie);
          } catch (err) {
            const msg =
              err.code === 'AIGO_E_ROLE_NOT_GRANTED'
                ? '该账号不具备所选管理身份权限，请切换为管理员账号或前往社区前台登录。'
                : err.message || '登录未完成，请重试。';
            res.statusCode = err.code === 'AIGO_E_ROLE_NOT_GRANTED' ? 403 : 401;
            if (!req.headers['content-type']?.startsWith('application/json')) {
              const comm = communityContext();
              const mode = role === 'admin' ? (isAllianceNext(next) ? 'alliance' : 'community') : '';
              return html(
                communityLoginPage({ community: comm, role, next, error: msg, emailValue: String(b.email || ''), adminMode: mode }),
                comm,
                mode ? { standaloneAuth: mode } : {},
              );
            }
            return json({ code: err.code || 'AIGO_E_UNAUTHENTICATED', message: msg });
          }
        }
        res.statusCode = upRes.status;
        return json(upBody);
      }
      const flow = p.match(
        /^\/molego\/auth\/(login|callback)\/(publisher|fulfiller|cli|admin)$/,
      );
      if (method === 'GET' && flow)
        return await auth[flow[1] === 'login' ? 'login' : 'finish'](
          req,
          res,
          url,
          flow[2],
        );
      if (p === '/molego/auth/exchange' && method === 'POST')
        return json(auth.exchange(await body(req)));
      if (method === 'GET' && p === '/molego/v1/communities/self')
        return json({
          domain: origin,
          allied: auth.isAllied(),
          payment: s.payment(),
          identitySource: config.issuer,
          profile:profile.get(),
          appearance: appearance.get(),
        });
      if (method === 'GET' && p === '/molego/v1/friends')
        return json({ items: friends() });
      if (method === 'GET' && p === '/molego/v1/public-summary')
        return json(ops.localFeed());
      if (method === 'GET' && p === '/molego/v1/network/application')
        return json(ops.receipt(url.searchParams.get('receipt') || ''));
      if (method === 'GET' && p === '/molego/network/apply')
        return html(
          admissionPage(
            url.searchParams.has('receipt')
              ? ops.receipt(url.searchParams.get('receipt'))
              : null,
          ),
        );
      if (method === 'POST' && p === '/molego/v1/network/applications') {
        if (req.headers.origin && req.headers.origin !== origin)
          throw failure('ROLE_NOT_GRANTED');
        const result = ops.apply(await body(req));
        const receiptDest = '/molego/network/apply?receipt=' + encodeURIComponent(result.id);
        if (req.headers['content-type']?.startsWith('application/json')) {
          res.statusCode = 201;
          return json({ ...result, redirect: receiptDest });
        }
        return redirect(res, receiptDest);
      }
      if (
        method === 'GET' &&
        [
          '/molego/showcase',
          '/molego/network/showcase',
          '/molego/v1/showcase',
          '/molego/v1/network/showcase',
        ].includes(p)
      ) {
        const alliance = p.includes('/network/');
        const feed = alliance ? await network() : ops.localFeed();
        const resolveAuthor = alliance ? null : buildAuthorResolver(publicMembers());
        return p.includes('/v1/')
          ? json(feed)
          : html(
              showcasePage(
                alliance
                  ? feed.items
                  : feed.items.map((r) => ({
                      ...r,
                      creator: resolveAuthor(r.owner || r.publisher),
                    })),
                alliance ? '联盟精选交付' : '社区精选交付',
                feed.unavailable,
                alliance,
                {
                  mode: url.searchParams.get('mode') || 'all',
                  format: url.searchParams.get('format') || 'all',
                  query: url.searchParams.get('q') || '',
                },
              ),
            );
      }
      if (method === 'GET' && p === '/molego/visit') {
        const dest = ops.visit(url.searchParams.get('domain') || '');
        if (!req.headers.authorization) {
          try {
            const viewer = auth.identity(req);
            const parsedDest = new URL(dest);
            if (parsedDest.origin !== origin && auth.isAllied(parsedDest.origin)) {
              const ticket = auth.createHandoff(viewer, parsedDest.origin, 'publisher');
              return redirect(
                res,
                parsedDest.origin +
                  '/molego/auth/sso?ticket=' +
                  encodeURIComponent(ticket) +
                  '&next=' +
                  encodeURIComponent(parsedDest.pathname + parsedDest.search),
              );
            }
          } catch {}
        }
        return redirect(res, dest);
      }
      if (method === 'GET' && p === '/molego/community') {
        const via = url.searchParams.get('via');
        if (ops.validVisit(via))
          return redirect(res,
            '/molego/community',
            'ownwe_discovery=' +
              via +
              (origin.startsWith('https:') ? '; Secure' : '') +
              '; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000',
          );
        let viewer;try{viewer=auth.identity(req)}catch(error){if(error.code!=='AIGO_E_UNAUTHENTICATED')throw error}
        const canManageHome=!!viewer&&(auth.isPlatform(viewer)||auth.isCommunityAdmin(viewer)||auth.isAllianceAdmin(viewer));
        const pub = publicCommunity();
        return html(viewModel(communityHome,{...pub,manage:canManageHome}), pub.community);
      }
      if(method==='GET'&&p==='/molego/board'){
        let viewer;try{viewer=auth.identity(req)}catch(error){if(error.code!=='AIGO_E_UNAUTHENTICATED')throw error}
        const allOrders=s.all();
        const members=publicMembers(allOrders);
        const resolveAuthor=buildAuthorResolver(members);
        const boardOrders=allOrders
          .filter(o=>o.state!=='draft'&&(o.sidecar.core.visibility==='public_community'||(o.sidecar.core.visibility==='participants_only'&&isOrderParticipant(o,viewer))))
          .map(o=>({...o,author:{...resolveAuthor(o.publisher),id:o.publisher}}));
        const comm=communityContext();
        const showcases=ops.showcaseRows(false,allOrders).filter(r=>r.featured).map(r=>({...r,creator:resolveAuthor(r.owner||r.publisher)}));
        return html(viewModel(communityBoard,{orders:boardOrders,showcases,mode:url.searchParams.get('mode')||'all',format:url.searchParams.get('format')||'all',visibility:url.searchParams.get('visibility')||'all',query:url.searchParams.get('q')||'',state:url.searchParams.get('state')||'all'}), comm);
      }
      if(method==='GET'&&p==='/molego/friends'){
        let viewer;try{viewer=auth.identity(req)}catch(error){if(error.code!=='AIGO_E_UNAUTHENTICATED')throw error}
        return html(viewModel(communityFriends,{friends:friends(),manage:!!viewer&&(auth.isPlatform(viewer)||auth.isCommunityAdmin(viewer)||auth.isAllianceAdmin(viewer))}));
      }
      if(method==='GET'&&p==='/molego/communities'){
        let viewer=null;try{viewer=auth.identity(req)}catch{}
        const cur=communityContext();
        const byDomain=new Map();
        const memberCounts=new Map();
        try{
          for(const r of directoryDb.prepare("SELECT domain, count(DISTINCT sub) AS n FROM members WHERE status='granted' GROUP BY domain").all())
            memberCounts.set(r.domain,r.n);
        }catch{}
        const metaByDomain=new Map();
        try{
          for(const r of directoryDb.prepare("SELECT domain, name, description FROM community_requests WHERE status='ready' ORDER BY updated DESC").all())
            if(!metaByDomain.has(r.domain))metaByDomain.set(r.domain,{name:r.name,description:r.description||''});
        }catch{}
        try{
          for(const r of directoryDb.prepare("SELECT domain, name FROM community_instances WHERE status='ready'").all()){
            const prev=metaByDomain.get(r.domain);
            if(!prev)metaByDomain.set(r.domain,{name:r.name,description:''});
            else if(r.name&&!prev.name)prev.name=r.name;
          }
        }catch{}
        try{
          for(const r of directoryDb.prepare("SELECT domain, name FROM applications WHERE status='approved'").all())
            if(!metaByDomain.has(r.domain))metaByDomain.set(r.domain,{name:r.name,description:''});
        }catch{}
        const safeHost=d=>{try{return new URL(d).host}catch{return d}};
        byDomain.set(origin,{
          domain:origin,host:cur.domain,name:cur.name,description:cur.description||'',
          allianceName:cur.allianceName||'',inAlliance:auth.isAllied(),isFriend:false,
          current:true,memberCount:cur.memberCount,href:'/molego/community',
        });
        for(const r of directoryDb.prepare('SELECT domain FROM alliance ORDER BY domain').all()){
          const dom=r.domain;
          if(byDomain.has(dom)){byDomain.get(dom).inAlliance=true;continue;}
          const meta=metaByDomain.get(dom)||{};
          const aff=auth.affiliation(dom);
          byDomain.set(dom,{
            domain:dom,host:safeHost(dom),name:meta.name||safeHost(dom),description:meta.description||'',
            allianceName:aff.alliance_name||'',inAlliance:true,isFriend:false,
            current:false,memberCount:memberCounts.get(dom)||0,
            href:viewer?'/molego/auth/handoff?target='+encodeURIComponent(dom)+'&next=%2Fmolego%2Fcommunity':dom+'/molego/community',
          });
        }
        for(const f of friends()){
          const existing=byDomain.get(f.domain);
          if(existing){
            existing.isFriend=true;
            if(f.name&&existing.name===existing.host)existing.name=f.name;
            if(!existing.current)existing.href='/molego/visit?domain='+encodeURIComponent(f.domain);
          }else{
            const meta=metaByDomain.get(f.domain)||{};
            byDomain.set(f.domain,{
              domain:f.domain,host:safeHost(f.domain),name:f.name||meta.name||safeHost(f.domain),description:meta.description||'',
              allianceName:f.alliance_name||'',inAlliance:Boolean(f.in_alliance),isFriend:true,
              current:false,memberCount:memberCounts.get(f.domain)||0,href:'/molego/visit?domain='+encodeURIComponent(f.domain),
            });
          }
        }
        const list=[...byDomain.values()].sort((a,b)=>(b.current?1:0)-(a.current?1:0)||a.name.localeCompare(b.name,'zh-CN'));
        return html(viewModel(communitySearch,{communities:list,query:url.searchParams.get('q')||'',scope:url.searchParams.get('scope')||'all'}),cur);
      }
      if(method==='GET'&&p==='/molego/join'){
        let viewer=null;try{viewer=auth.identity(req)}catch(error){if(error.code!=='AIGO_E_UNAUTHENTICATED')throw error}
        const comm=communityContext();
        const pubState=viewer?auth.membershipState(viewer.sub,'publisher'):null;
        const fulState=viewer?auth.membershipState(viewer.sub,'fulfiller'):null;
        return html(viewModel(communityJoinPage,{community:comm,viewer,allied:auth.localAccess(),pubState,fulState,submitted:url.searchParams.get('submitted')==='1'}),comm);
      }
      if(method==='GET'&&p==='/molego/charter')return html(viewModel(communityCharter,communityContext()));
      if(method==='GET'&&p==='/molego/notices')return html(viewModel(communityNotices,communityContext()));
      if(method==='GET'&&p==='/molego/members')return html(viewModel(communityMembers,{members:publicMembers(),query:url.searchParams.get('q')||'',role:url.searchParams.get('role')||'all'}));
      if(method==='GET'&&p.startsWith('/molego/members/')){
        let handle;try{handle=decodeURIComponent(p.slice('/molego/members/'.length))}catch{reject('成员标识无效',400)}
        const pub=publicCommunity();
        const member=pub.members.find(m=>m.handle===handle);if(!member)reject('成员不存在',404);
        const memberOrders=pub.orders.filter(o=>o.publisher===member.id);
        const memberShowcases=pub.showcases.filter(r=>r.owner===member.id||r.publisher===member.id);
        const featuredIds=new Set(pub.showcases.map(r=>r.id));
        return html(viewModel(communityMember,{member,orders:memberOrders,showcases:memberShowcases,featuredIds,tab:url.searchParams.get('tab')||''}),pub.community);
      }
      if(method==='GET'&&p==='/molego/board/new'){
        let actor;try{actor=auth.identity(req)}catch{return redirect(res, loginUrl('publisher','board/new'+url.search))}
        if(auth.member(actor,'publisher')!=='granted')return redirect(res, '/molego/me?tab=tasks&scope=published');
        if(auth.role(actor)!=='publisher'){
          if(auth.canSwitchRole(actor,'publisher')){auth.switchRole(actor,'publisher');actor=auth.identity(req)}
          else return redirect(res, '/molego/me?tab=access');
        }
        let draftOrder=null;
        if(url.searchParams.has('draft')){
          draftOrder=s.order(url.searchParams.get('draft'));
          if(draftOrder.publisher!==actor.sub)throw failure('NOT_FOUND');
          if(draftOrder.state!=='draft')throw failure('MODE_LOCKED');
        }
        return html(viewModel(publisherComposer,{community:communityContext(),user:actor,templates:catalog(actor),selectedTemplate:url.searchParams.get('template'),draftOrder,payment:s.payment()&&auth.isAllied()}));
      }
      if (method === 'GET' && p === '/molego/v1/friends/login') {
        const d = url.searchParams.get('domain');
        if (!friends().some((f) => f.domain === d))
          reject('未列入本社区目录', 404);
        if (!auth.isAllied(d)) throw failure('NOT_IN_ALLIANCE');
        return json({ community: d, login: d + '/molego/auth/login/fulfiller' });
      }
      if (method === 'GET' && p.startsWith('/molego/templates/')) {
        let slug;try{slug=decodeURIComponent(p.slice('/molego/templates/'.length))}catch{reject('模板标识无效',400)}
        const t =
          templates.find((t) => slug === t.slug) || market.templateInfo(slug);
        if (!t) reject('模板版本不存在', 404);
        return json(t);
      }
      const canonical = p.match(/^\/molego\/demands\/([^/]+)$/);
      if (canonical && method === 'GET') {
        let demandId;
        try { demandId = decodeURIComponent(canonical[1]); } catch { reject('委托编号无效', 400); }
        const o = s.order(demandId);
        if (o.state === 'draft') reject('未公开', 404);
        let viewer;try{viewer=auth.identity(req)}catch(error){if(error.code!=='AIGO_E_UNAUTHENTICATED')throw error}
        if (o.sidecar?.core?.visibility === 'participants_only' && !isOrderParticipant(o, viewer))
          reject('未公开', 404);
        const referral = ops.referral(o.id);
        if (
          referral &&
          url.searchParams.get('from') === 'referral' &&
          req.headers.accept?.includes('text/html')
        )
          return redirect(res, referral);
        if(req.headers.accept?.includes('text/html')&&!req.headers.accept.includes('application/ld+json')){
          let workspaces=[];
          if(viewer){
            try{workspaces=collab.snapshot(viewer).workspaces.filter(w=>w.demand_id===o.id)}catch{}
          }
          const featured=Boolean(ops.approval(o.id)?.featured);
          const showcaseIndex=featured?ops.showcaseRows().findIndex(r=>r.id===o.id):-1;
          const resolveAuthor=buildAuthorResolver(publicMembers());
          const creator=o.owner?resolveAuthor(o.owner):null;
          const canManage=!!viewer&&(auth.isPlatform(viewer)||auth.isCommunityAdmin(viewer)||auth.isAllianceAdmin(viewer));
          const actorName=sub=>resolveAuthor(sub)?.name||'社区成员';
          const comm=communityContext();
          const canRespond=!!viewer&&auth.localAccess()&&auth.member(viewer,'fulfiller')==='granted';
          return html(viewModel(communityDetail,{order:o,author:resolveAuthor(o.publisher),creator,viewer,community:comm,featured,showcaseIndex,canManage,canRespond,actorName,referral,workspaces}),comm);
        }
        return json(
          referral
            ? {
                ...o.sidecar,
                extensions: {
                  ...o.sidecar.extensions,
                  'x-referral.aigo.example': { community: referral },
                },
              }
            : o.sidecar,
          'application/ld+json',
        );
      }
      const publicListing = /^\/molego\/(v1\/)?market(?:\/([a-z0-9-]+))?$/.exec(
        p,
      );
      if (
        method === 'GET' &&
        publicListing &&
        !['installed', 'seller', 'licenses'].includes(publicListing[2])
      ) {
        const slug = publicListing[2];
        if (publicListing[1])
          return json(slug ? market.detail(slug) : { items: market.list() });
        let viewer;
        try {
          viewer = auth.identity(req);
        } catch (e) {
          if (e.code !== 'AIGO_E_UNAUTHENTICATED') throw e;
          return redirect(
            res,
            loginUrl('publisher', p.slice('/molego/'.length)),
          );
        }
        const canManageMarket =
          auth.isPlatform(viewer) ||
          auth.isCommunityAdmin(viewer) ||
          auth.isAllianceAdmin(viewer);
        const canBrowseMarket =
          canManageMarket ||
          auth.isAnyAllianceAdmin(viewer) ||
          (auth.localAccess() && (auth.member(viewer, 'publisher') === 'granted' || auth.member(viewer, 'fulfiller') === 'granted'));
        if (!canBrowseMarket) {
          if (!req.headers.authorization) return redirect(res, '/molego/me?tab=access');
          throw failure('ROLE_NOT_GRANTED');
        }
        return html(storePage(market,viewer,slug,false,{cat:url.searchParams.get('cat'),canManage:canManageMarket}));
      }
      if(method==='POST'&&p==='/molego/auth/logout'){
        if(req.headers.origin!==origin)throw failure('ROLE_NOT_GRANTED');
        let logoutNext='/molego/community';
        try{
          const b=await body(req);
          if(typeof b.next==='string'&&/^\/molego\/(?:admin\/login|alliance\/login|community|login)$/.test(b.next))logoutNext=b.next;
        }catch{}
        let cleared=cookiePrefix+'ownwe_session=; '+(origin.startsWith('https:')?'Secure; ':'')+'HttpOnly; SameSite=Lax; Path=/; Max-Age=0';
        try{cleared=auth.logout(req)}catch{}
        return redirect(res,logoutNext,cleared);
      }
      const page = p.match(/^\/molego\/(admin|platform|alliance)$/);
      let u;
      try {
        u = auth.identity(req);
        auth.applyRenewedCookie(res, u);
      } catch (e) {
        if (method === 'GET' && /^\/molego\/(?:me|workspaces(?:\/[\w-]+)?|todos|notifications)$/.test(p)) {
          const targetRole = url.searchParams.get('role') === 'publisher' ? 'publisher' : 'fulfiller';
          return redirect(res, loginUrl(targetRole, p === '/molego/notifications' ? 'me?tab=settings' : p.slice('/molego/'.length) + url.search));
        }
        if (['/molego/market/seller', '/molego/market/installed'].includes(p))
          return redirect(res, loginUrl('publisher', 'me?tab=tools'));
        if (
          /^\/molego\/admin\/market(?:\/[a-z][a-z0-9-]{1,47})?$/.test(p)
        )
          return redirect(res, loginUrl('admin', p.slice('/molego/'.length) + url.search));
        if (p === '/molego/relationships')
          return redirect(res, loginUrl('fulfiller', 'me?tab=access'));
        if (!page) throw e;
      }
      const communityMarket =
        /^\/molego\/admin\/market(?:\/([a-z0-9-]+))?$/.exec(p);
      if(method==='POST'&&p==='/molego/v1/session/role'){
        if(req.headers.origin&&req.headers.origin!==origin)throw failure('ROLE_NOT_GRANTED');
        const b=await body(req);
        const switched=auth.switchRole(u,String(b.role||''));
        if(req.headers['content-type']?.startsWith('application/json'))return json(switched);
        const defaultDest={publisher:'/molego/me?tab=tasks&scope=published',fulfiller:'/molego/me?tab=tasks&scope=claimed',admin:'/molego/admin'}[switched.role]||'/molego/me';
        const requested=typeof b.next==='string'&&/^\/molego\/[a-zA-Z0-9/_?=&%-]*$/.test(b.next)?b.next:defaultDest;
        return redirect(res,requested);
      }
      const resolveCommunityName = (dom) => {
        if (dom === origin) return profile.get().name;
        const fr = friends().find((f) => f.domain === dom);
        if (fr?.name) return fr.name;
        try {
          const reqRow = directoryDb.prepare("SELECT name FROM community_requests WHERE domain=? AND status='ready' ORDER BY updated DESC LIMIT 1").get(dom);
          if (reqRow?.name) return reqRow.name;
        } catch {}
        try {
          const instRow = directoryDb.prepare("SELECT name FROM community_instances WHERE domain=? AND status='ready' LIMIT 1").get(dom);
          if (instRow?.name) return instRow.name;
        } catch {}
        try {
          const appRow = directoryDb.prepare("SELECT name FROM applications WHERE domain=? AND status='approved' LIMIT 1").get(dom);
          if (appRow?.name) return appRow.name;
        } catch {}
        try { return new URL(dom).host; } catch { return dom; }
      };
      const ensureWebRole = (actor, targetRole) => {
        if (!actor || !['publisher', 'fulfiller'].includes(targetRole)) return actor;
        if (req.headers.authorization || actor.client === 'cli' || actor.client === 'account') return actor;
        if (auth.role(actor) !== targetRole && auth.canSwitchRole(actor, targetRole)) {
          auth.switchRole(actor, targetRole);
          return auth.identity(req);
        }
        return actor;
      };
      const listUserSessions = (actor, currentHash) => {
        const rows = directoryDb
          .prepare('SELECT * FROM sessions WHERE sub=? AND expires>? ORDER BY expires DESC')
          .all(actor.sub, Date.now());
        return rows.map((row) => {
          directoryDb.prepare('INSERT OR IGNORE INTO session_info VALUES(?,?,NULL)').run(row.hash, opaque());
          const info = directoryDb.prepare('SELECT * FROM session_info WHERE hash=?').get(row.hash);
          const scope = directoryDb.prepare('SELECT scope FROM session_scopes WHERE hash=?').get(row.hash)?.scope || row.client;
          return {
            id: info.id,
            community: row.domain,
            client: row.client,
            scope,
            expires: row.expires,
            created: info.created,
            current: row.hash === currentHash,
          };
        });
      };
      const relayAccountAction = async (actor, accPath, payload) => {
        const accOrigin = config.accountOrigin || origin;
        const fwdIp = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '');
        const ticket = auth.createHandoff(actor, accOrigin, 'account');
        let tempAccToken = null;
        try {
          const jar = new Map();
          const save = (r) => {
            for (const c of r.headers.getSetCookie?.() || []) {
              const [pair] = c.split(';');
              const i = pair.indexOf('=');
              if (i > 0) jar.set(pair.slice(0, i), pair.slice(i + 1));
            }
          };
          const hdr = () => [...jar.entries()].map(([k, v]) => k + '=' + v).join('; ');
          const ssoRes = await fetch(
            accOrigin + '/molego/account/auth/sso?ticket=' + encodeURIComponent(ticket),
            {
              headers: fwdIp ? { 'X-Forwarded-For': fwdIp } : {},
              redirect: 'manual',
              signal: AbortSignal.timeout(10000),
            },
          );
          save(ssoRes);
          tempAccToken = jar.get(cookiePrefix+'ownwe_account_session') || null;
          const stRes = await fetch(accOrigin + '/molego/account/api/state', {
            headers: {
              ...(hdr() ? { Cookie: hdr() } : {}),
              ...(fwdIp ? { 'X-Forwarded-For': fwdIp } : {}),
            },
            signal: AbortSignal.timeout(10000),
          });
          save(stRes);
          const st = await stRes.json().catch(() => ({}));
          if (!stRes.ok || !st.csrf)
            return { ok: false, status: 502, body: { message: '账号服务暂时不可用，请稍后重试。' } };
          const postRes = await fetch(accOrigin + accPath, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
              Origin: accOrigin,
              ...(hdr() ? { Cookie: hdr() } : {}),
              ...(fwdIp ? { 'X-Forwarded-For': fwdIp } : {}),
            },
            body: JSON.stringify({ csrf: st.csrf, key: randomUUID(), ...payload }),
            signal: AbortSignal.timeout(15000),
          });
          const postBody = await postRes.json().catch(() => ({ message: '操作未完成，请稍后重试。' }));
          return { ok: postRes.ok, status: postRes.status, body: postBody };
        } finally {
          if (tempAccToken) {
            const h = digest(tempAccToken);
            for (const tbl of ['session_scopes', 'session_versions', 'session_info', 'sessions']) {
              try { directoryDb.prepare('DELETE FROM ' + tbl + ' WHERE hash=?').run(h); } catch {}
            }
          }
        }
      };
      if(method==='GET'&&p==='/molego/me'){
        const requestedRole=url.searchParams.get('role');
        if(['publisher','fulfiller'].includes(requestedRole)&&auth.role(u)!==requestedRole){
          if(auth.canSwitchRole(u,requestedRole)){auth.switchRole(u,requestedRole);u=auth.identity(req)}
        }
        const curRole=auth.role(u);
        const roleView=r=>Object.defineProperty({...u,scope:r},'_session',{value:u._session});
        const pubState=auth.membershipState(u.sub,'publisher');
        const fulState=auth.membershipState(u.sub,'fulfiller');
        const pubGranted=auth.localAccess()&&pubState.status==='granted';
        const fulGranted=auth.localAccess()&&fulState.status==='granted';
        const anyGranted=pubGranted||fulGranted;
        const tab=url.searchParams.get('tab')||'overview';
        const scope=url.searchParams.get('scope')||'';
        const allOrders=s.all();
        const resolveAuthor=buildAuthorResolver(publicMembers(allOrders));
        const enrichOrder=(o,asRole)=>({
          ...(asRole==='fulfiller'?s.visible(o,u.sub):o),
          responses:(o.responses||[]).map(r=>({...r,actor_name:resolveAuthor(r.actor).name})),
          ...(['accepted','settled','closed_unmanaged'].includes(o.state)&&(asRole==='publisher'||o.owner===u.sub)?{showcase:ops.approval(o.id)}:{}),
        });
        const publishedOrders=pubGranted?allOrders.filter(o=>o.publisher===u.sub).map(o=>enrichOrder(o,'publisher')):[];
        const claimedOrders=fulGranted?allOrders.filter(o=>o.owner===u.sub||(o.responses||[]).some(r=>r.actor===u.sub)).map(o=>enrichOrder(o,'fulfiller')):[];
        const wsMap=new Map(),todoMap=new Map();
        for(const [ok,r] of [[pubGranted,'publisher'],[fulGranted,'fulfiller']]){
          if(!ok||kernel&&!kernel.enabled('commission'))continue;
          const ru=roleView(r);
          try{for(const w of collab.snapshot(ru).workspaces)if(!wsMap.has(w.id))wsMap.set(w.id,w)}catch{}
          try{for(const td of collab.listTodos(ru))if(!todoMap.has(td.id))todoMap.set(td.id,td)}catch{}
        }
        const workspaces=[...wsMap.values()];
        const todos=[...todoMap.values()];
        const notifyActor=['publisher','fulfiller'].includes(curRole)&&auth.member(u,curRole)==='granted'?u:(pubGranted?roleView('publisher'):(fulGranted?roleView('fulfiller'):null));
        const nState=notifyActor?notify.state(notifyActor):null;
        const comm=communityContext();
        const wantAccess=tab==='access';
        const wantRel=wantAccess||tab==='tasks';
        const wantTools=tab==='tools';
        const relationships=(wantRel?ops.relationships(u):[]).map(r=>({...r,name:r.domain===origin?(comm.name||r.name):(r.name===new URL(r.domain).host?resolveCommunityName(r.domain):r.name)}));
        const relationshipsHtml=wantAccess?relationshipsSection(relationships):'';
        let toolsHtml='';
        if(wantTools){
          try{toolsHtml=installedSection(market,notifyActor||u,{isAdmin:false,returnTo:'/molego/me?tab=tools'})+(anyGranted?sellerSection(market,notifyActor||u):'')}catch{}
        }
        const notificationHtml=tab==='settings'?(nState?notificationSection(nState):'<section class="me-setting-row"><div class="me-setting-intro"><h2>社区邮件提醒</h2><p>获得本社区的发布或接单资格后，可配置该社区的提醒偏好与测试邮件。</p></div><a class="button secondary" href="/molego/join">申请加入社区</a></section>'):'';
        const sessions=tab==='settings'?listUserSessions(u,auth.sessionHash(req)):[];
        const reputation=fulGranted?ops.reputation(roleView('fulfiller')):null;
        const pubTemplates=pubGranted?catalog(roleView('publisher')):[];
        return html(viewModel(personalConsole,{
          tab,
          scope,
          user:u,
          activeRole:curRole,
          availableRoles:auth.availableRoles(u),
          community:comm,
          membership:auth.member(u,curRole)||'outside',
          publisherStatus:pubState.status,
          publisherReason:pubState.reason,
          fulfillerStatus:fulState.status,
          fulfillerReason:fulState.reason,
          allied:auth.isAllied(),localAccess:auth.localAccess(),
          publishedOrders,
          claimedOrders,
          orders:[...publishedOrders,...claimedOrders.filter(c=>!publishedOrders.some(p=>p.id===c.id))],
          templates:pubTemplates,
          workspaces,
          todos,
          reputation,
          notifyState:nState,
          relationships,
          relationshipsHtml,
          toolsHtml,
          notificationHtml,
          sessions,
          saved:url.searchParams.get('saved')||'',
          error:url.searchParams.get('error')||'',
        }));
      }
      if (method === 'GET' && /^\/molego\/(?:workspaces(?:\/[\w-]+)?|todos|notifications)$/.test(p)) {
        const requestedRole = url.searchParams.get('role');
        if (['publisher','fulfiller'].includes(requestedRole) && auth.role(u) !== requestedRole) {
          if (auth.canSwitchRole(u, requestedRole)) {
            auth.switchRole(u, requestedRole);
            u = auth.identity(req);
          } else {
            return redirect(res, loginUrl(requestedRole, p === '/molego/notifications' ? 'me?tab=settings' : p.slice('/molego/'.length) + url.search));
          }
        }
        if (p === '/molego/notifications') return redirect(res, '/molego/me?tab=settings' + (requestedRole ? '&role=' + encodeURIComponent(requestedRole) : ''));
        if (p === '/molego/workspaces') {
          const roleView = (r) => Object.defineProperty({ ...u, scope: r }, '_session', { value: u._session });
          const wsMap = new Map();
          const pubGranted = auth.localAccess() && auth.member(u, 'publisher') === 'granted';
          const fulGranted = auth.localAccess() && auth.member(u, 'fulfiller') === 'granted';
          let baseSnap = null;
          for (const [ok, r] of [[pubGranted, 'publisher'], [fulGranted, 'fulfiller']]) {
            if (!ok) continue;
            try {
              const snap = collab.snapshot(roleView(r));
              if (!baseSnap) baseSnap = snap;
              for (const w of snap.workspaces) if (!wsMap.has(w.id)) wsMap.set(w.id, w);
            } catch {}
          }
          const snapData = baseSnap ? { ...baseSnap, workspaces: [...wsMap.values()] } : { workspaces: [] };
          return html(viewModel(workspaceList,snapData, {
            joined: pubGranted || fulGranted,
            pubGranted,
            fulGranted,
            filter: url.searchParams.get('state') || 'all',
            userSub: u.sub,
            communityName: profile.get().name,
          }));
        }
        if (p === '/molego/todos'){
          const role=auth.role(u);
          const roleView = (r) => Object.defineProperty({ ...u, scope: r }, '_session', { value: u._session });
          const pubGranted = auth.localAccess() && auth.member(u, 'publisher') === 'granted';
          const fulGranted = auth.localAccess() && auth.member(u, 'fulfiller') === 'granted';
          const todoMap = new Map();
          const noteMap = new Map();
          for (const [ok, r] of [[pubGranted, 'publisher'], [fulGranted, 'fulfiller']]) {
            if (ok) {
              try { for (const td of collab.listTodos(roleView(r))) if (!todoMap.has(td.id)) todoMap.set(td.id, td); } catch {}
            }
            for (const n of auth.notices.list(u.sub, { community: origin, role: r, unread: false, history: false }))
              if (!noteMap.has(n.id)) noteMap.set(n.id, n);
          }
          for (const n of auth.notices.list(u.sub, { community: origin, role, unread: false, history: false }))
            if (!noteMap.has(n.id)) noteMap.set(n.id, n);
          const isAdminViewer = auth.isPlatform(u) || auth.isCommunityAdmin(u) || auth.isAllianceAdmin(u);
          const adminPendingCount = isAdminViewer
            ? directoryDb.prepare("SELECT count(*) AS n FROM members WHERE domain=? AND status='pending'").get(origin).n
            : 0;
          return html(viewModel(todosPage,[...todoMap.values()],[...noteMap.values()],{
            tab:url.searchParams.get('tab')||'tasks',
            accountOrigin:config.accountOrigin||origin,
            communityName:profile.get().name,
            joined:pubGranted||fulGranted||isAdminViewer,
            adminPendingCount,
          }));
        }
        const wsId = p.split('/').at(-1);
        const wsRow = db.prepare('SELECT publisher,fulfiller FROM collab_workspaces WHERE id=?').get(wsId);
        if(!wsRow || (wsRow.publisher!==u.sub && wsRow.fulfiller!==u.sub))throw failure('NOT_FOUND');
        if (wsRow) {
          if (wsRow.publisher === u.sub) u = ensureWebRole(u, 'publisher');
          else if (wsRow.fulfiller === u.sub) u = ensureWebRole(u, 'fulfiller');
        }
        return html(viewModel(workspacePage,collab.view(u, wsId), u.sub));
      }
      if (method === 'GET' && communityMarket) {
        const canManageCur = auth.isPlatform(u) || auth.isCommunityAdmin(u) || auth.isAllianceAdmin(u);
        if (!canManageCur) {
          if (!req.headers.authorization) return redirect(res, loginUrl('admin', p.slice('/molego/'.length) + url.search));
          throw failure('ROLE_NOT_GRANTED');
        }
        if (auth.role(u) !== 'admin') {
          if (auth.canSwitchRole(u, 'admin')) { auth.switchRole(u, 'admin'); u = auth.identity(req); }
          else if (!req.headers.authorization) return redirect(res, loginUrl('admin', p.slice('/molego/'.length) + url.search));
        }
        auth.admin(u);
        return html(storePage(market,u,communityMarket[1],true,{cat:url.searchParams.get('cat'),payment:s.payment(),allied:auth.isAllied(),appearance:appearance.get(),returnTo:'/molego/admin?tab=market'}));
      }
      if (method === 'GET' && p === '/molego/market/seller') {
        return redirect(res, '/molego/me?tab=tools#seller');
      }
      if (method === 'GET' && p === '/molego/market/installed')
        return redirect(res, '/molego/me?tab=tools');
      if (method === 'GET' && p === '/molego/v1/market/installed')
        return json({
          items: market.installed(u),
          licenses: market.licenses(u),
        });
      if (method === 'GET' && p === '/molego/relationships')
        return redirect(res, '/molego/me?tab=access');
      if (method === 'GET' && p === '/molego/v1/relationships')
        return json({ items: ops.relationships(u) });
      if (method === 'GET' && p === '/molego/v1/sync/snapshot')
        return json({...collab.snapshot(u),context:{name:u.name,
          templates:auth.role(u)==='publisher'?catalog(u):[]}});
      if (method === 'GET' && p === '/molego/v1/sync/events')
        return json(collab.events(u, { cursor: url.searchParams.get('cursor'), limit: url.searchParams.get('limit') || 100 }));
      if(method==='GET'&&p==='/molego/v1/sync/stream'){
        let cursor=url.searchParams.get('cursor')||req.headers['last-event-id'];
        collab.events(u,{cursor,limit:1});
        const key=u.sub+':'+auth.role(u),count=streamCounts.get(key)||0;
        if(count>=4||streams.size>=200){res.setHeader('Retry-After','5');reject('在线连接过多，请稍后重试',429)}
        streamCounts.set(key,count+1);streams.add(res);
        res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store','Connection':'keep-alive','X-Accel-Buffering':'no'});
        res.flushHeaders();let ended=false,draining=false;
        const send=(event,data)=>{if(!ended&&!res.writableEnded){
          // Disconnect slow consumers; their durable HTTPS cursor remains the recovery source.
          if(res.writableLength>64000){res.end();return}
          res.write('event: '+event+'\ndata: '+JSON.stringify(data)+'\n\n');
        }};
        const pump=()=>{
          if(ended||draining)return;draining=true;
          try{
            const active=auth.identity(req),batch=collab.events(active,{cursor,limit:200});cursor=batch.cursor;
            if(batch.items.length)send('changed',{cursor});
            if(batch.has_more)setImmediate(pump);
          }catch(e){
            if(e.code==='AIGO_E_CURSOR_EXPIRED'){
              try{cursor=collab.snapshot(auth.identity(req)).cursor;send('resync',{cursor})}
              catch(error){send('access_lost',{status:error.http||403});res.end()}
            }else{send('access_lost',{status:e.http||403});res.end()}
          }finally{draining=false}
        };
        const unsubscribe=collab.subscribe(pump),poll=setInterval(pump,2000),heartbeat=setInterval(()=>{if(!ended){if(res.writableLength>64000)res.end();else res.write(': keepalive\n\n')}},15000);
        poll.unref();heartbeat.unref();
        const stop=()=>{if(ended)return;ended=true;clearInterval(poll);clearInterval(heartbeat);unsubscribe();streams.delete(res);
          const remaining=(streamCounts.get(key)||1)-1;if(remaining)streamCounts.set(key,remaining);else streamCounts.delete(key)};
        res.once('close',stop);res.once('error',stop);send('ready',{});pump();return;
      }
      if (method === 'GET' && p === '/molego/v1/todos'){
        const role=auth.role(u),granted=['publisher','fulfiller'].includes(role)&&auth.localAccess()&&auth.member(u,role)==='granted';
        return json({items:granted?collab.listTodos(u,url.searchParams.get('include_done')==='yes'):[],notices:auth.notices.list(u.sub,{community:origin,role,unread:true,history:false})});
      }
      if(method==='GET'&&p==='/molego/v1/notices')return json({items:auth.notices.list(u.sub,{community:origin,role:auth.role(u)})});
      if (method === 'GET' && p === '/molego/v1/notifications')return json(notify.state(u));
      const commandResultRoute=p.match(/^\/molego\/v1\/commands\/([^/]+)$/);
      if(method==='GET'&&commandResultRoute){
        let key;try{key=decodeURIComponent(commandResultRoute[1])}catch{reject('原操作标识无效')}
        return json(collab.commandResult(u,key));
      }
      const workspaceRoute = p.match(/^\/molego\/v1\/workspaces\/([\w-]+)(?:\/(issues|comments|revisions|read|entry))?$/);
      const issueRoute = p.match(/^\/molego\/v1\/issues\/([\w-]+)$/);
      const todoRoute = p.match(/^\/molego\/v1\/todos\/([^/]+)\/(complete|read)$/);
      const noticeRoute=p.match(/^\/molego\/v1\/notices\/([\w-]+)\/read$/);
      if (method === 'GET' && workspaceRoute && !workspaceRoute[2])
        return json(collab.view(u, workspaceRoute[1]));
      if (method === 'GET' && p === '/molego/v1/alliance') {
        return json(alliances.listFor(u));
      }
      if (method === 'GET' && p === '/molego/v1/admin/channel') {
        auth.platform(u);
        return json(ops.channel());
      }
      if (method === 'GET' && p === '/molego/v1/admin/metrics') {
        auth.platform(u);
        const { items, ...totals } = await network();
        return json({ ...ops.metrics(), ...totals });
      }
      if (page && method === 'GET') {
        const role = 'admin';
        const nextDest = page[1] + url.search;
        if (!u) return redirect(res, loginUrl(role, nextDest));
        const hasTargetPriv =
          page[1] === 'platform'
            ? auth.isPlatform(u)
            : page[1] === 'alliance'
              ? auth.isPlatform(u) || auth.isAnyAllianceAdmin(u)
              : auth.isPlatform(u) || auth.isCommunityAdmin(u) || auth.isAllianceAdmin(u);
        if (!hasTargetPriv) {
          if (!req.headers.authorization || auth.role(u) !== 'admin') return redirect(res, loginUrl(role, nextDest));
          throw failure('ROLE_NOT_GRANTED');
        }
        if (role !== auth.role(u)) {
          if (auth.canSwitchRole(u, role)) auth.switchRole(u, role);
          else return redirect(res, loginUrl(role, nextDest));
        }
        u = auth.identity(req);
        if (page[1] === 'alliance') {
          alliances.requireConsole(u);
          const alTab = url.searchParams.get('tab') || 'overview';
          const canManageCur = auth.isPlatform(u) || auth.isCommunityAdmin(u) || auth.isAllianceAdmin(u);
          if(alTab==='appearance') {
            auth.platform(u);
            return html(viewModel(adminConsole,{tab:'appearance',community:communityContext(),appearance:appearance.get(),panels:{},alliance:true}));
          }
          const marketHtml = alTab === 'market'
            ? storePage(market, u, null, true, {
                cat: url.searchParams.get('cat'),
                payment: s.payment(),
                allied: auth.isAllied(),
                appearance: appearance.get(),
                embedded: true,
                tabBase: '/molego/alliance?tab=market&cat=',
                allowAppearance: auth.isPlatform(u),
                detailBase: canManageCur ? '/molego/admin/market' : '/molego/market',
                returnTo: '/molego/alliance?tab=market&cat=' + encodeURIComponent(url.searchParams.get('cat') || 'plugin'),
              }) +
              (canManageCur ? installedSection(market, u, { embedded: true, isAdmin: true, returnTo: '/molego/alliance?tab=market' }) : '')
            : '';
          return html(allianceConsolePage(alliances.listFor(u), origin, { tab: alTab, marketHtml, nameFor: resolveCommunityName }));
        }
        auth.admin(u);
        if (page[1] === 'platform') {
          auth.platform(u);
          return html(
            platformConsolePage({
              tab: url.searchParams.get('tab') || 'overview',
              origin,
              allied: auth.isAllied(),
              accountOrigin: config.accountOrigin,
              ops,
              network: await network(),
              market,
              admins: administrators.list(u),
              nameFor: resolveCommunityName,
            }),
          );
        }
        const friendPanel='<section><h2>友好社区</h2>'+
          (friends().length
            ? friends().map(f=>'<div class="admin-order-row"><div class="admin-order-meta"><strong>'+esc(f.name)+'</strong><p>'+esc(f.domain)+allianceLabel(f)+'</p></div><div class="admin-order-actions">'+form('/admin/friends/remove','移除','<input type="hidden" name="domain" value="'+esc(f.domain)+'">',{variant:'quiet'})+'</div></div>').join('')
            : '<p class="empty">尚未添加友好社区。</p>')+
          form('/admin/friends','保存友好关系',input('domain','社区 HTTPS 地址')+input('name','社区名称'))+'</section>';
        const paymentPanel=kernel?'<section><h2>模拟托管结算</h2><p>'+ (s.payment()?'已启用':'未启用')+' · 由站点命令行管理</p></section>':auth.isAllied()?'<section><h2>模拟托管结算插件</h2><p class="section-sub">当前状态：'+(s.payment()?'已启用（仅作演示与流程验证，不处理真实资金）':'未启用')+'</p>'+form('/admin/payment',s.payment()?'停用模拟托管':'启用模拟托管','<input type="hidden" name="enabled" value="'+(s.payment()?'false':'true')+'">',{variant:'secondary'})+'</section>':'';
        const activeTab=url.searchParams.get('tab')||'members';
        const comm=communityContext();
        const panels={};
        if(activeTab==='members')panels.members=membershipPanel(auth,origin);
        else if(activeTab==='orders'){const allRows=s.all();panels.orders=ordersGovernancePanel(allRows,ops,buildAuthorResolver(publicMembers(allRows)))}
        else if(activeTab==='market')panels.market=storePage(market,u,null,true,{cat:url.searchParams.get('cat'),payment:s.payment(),allied:auth.isAllied(),appearance:appearance.get(),embedded:true,tabBase:'/molego/admin?tab=market&cat=',returnTo:'/molego/admin?tab=market&cat='+encodeURIComponent(url.searchParams.get('cat')||'plugin')})+installedSection(market,u,{embedded:true,isAdmin:true,returnTo:'/molego/admin?tab=market'});
        else if(activeTab==='homepage')panels.homepage=profileEditor(profile.get(),'homepage');
        else if(activeTab==='charter')panels.charter=profileEditor(profile.get(),'charter');
        else if(activeTab==='settings')panels.settings=friendPanel+policyPanel(ops)+paymentPanel;
        return html(viewModel(adminConsole,{tab:activeTab,community:comm,appearance:appearance.get(),panels}),comm);
      }
      if (method === 'GET' && p === '/molego/v1/workbench') {
        const role = url.searchParams.get('role');
        if (!['publisher', 'fulfiller'].includes(role))
          throw failure('ROLE_NOT_GRANTED');
        const status = auth.member(u, role) || 'outside';
        if (auth.role(u) !== role) {
          if (auth.canSwitchRole(u, role)) {
            auth.switchRole(u, role);
            u = auth.identity(req);
          } else if (status === 'granted' || u.client === 'cli' || u.client === 'account') {
            throw failure('ROLE_NOT_GRANTED');
          }
        }
        const model = {
            name: u.name,
            community:communityContext(),
            manage:auth.isPlatform(u)||auth.isCommunityAdmin(u)||auth.isAllianceAdmin(u),
            platform:auth.isPlatform(u),
            allianceAdmin:auth.isAnyAllianceAdmin(u),
            availableRoles:auth.availableRoles(u),
            email:u.email,
            actor: u.sub,
            role,
            activeRole: auth.role(u),
            status,
            allied: auth.isAllied(),
            membership_version:auth.membershipState(u.sub,role).version,
            membership_reason:auth.membershipState(u.sub,role).reason,
          };
        if (status !== 'granted') return json(model);
        auth.access(u, role);
        if (role === 'fulfiller') auth.rate(u, ops.reputation(u).limit);
        const q = url.searchParams.get('q') || '',
          rows = s.all();
        const orders =
          role === 'publisher'
            ? rows.filter((o) => o.publisher === u.sub)
            : rows
                .filter(
                  (o) =>
                    (open(o) || o.responses.some((r) => r.actor === u.sub)) &&
                    o.title.includes(q),
                )
                .map((o) => s.visible(o, u.sub));
        const resolveAuthor = buildAuthorResolver(publicMembers(rows));
        return json({
          ...model,
          ...(role === 'publisher'
            ? {
                templates: catalog(u),
                selectedTemplate: url.searchParams.get('template'),
              }
            : {}),
          workspaces: collab.snapshot(u).workspaces.map(w => ({ id: w.id, demand_id: w.demand_id, status: w.status })),
          todos: collab.listTodos(u),
          orders: orders.map((o) => ({
            ...o,
            responses: (o.responses || []).map((r) => ({
              ...r,
              actor_name: resolveAuthor(r.actor).name,
            })),
            ...(['accepted', 'settled', 'closed_unmanaged'].includes(o.state) &&
            (role === 'publisher' || o.owner === u.sub)
              ? { showcase: ops.approval(o.id) }
              : {}),
          })),
          ...(role === 'fulfiller' ? { reputation: ops.reputation(u) } : {}),
        });
      }
      if (method === 'GET' && p === '/molego/v1/membership')
        return json({
          actor: u.sub,
          domain: origin,
          role: auth.role(u)||u.client,
          status: auth.member(u) || 'outside',
          version:auth.membershipState(u.sub,auth.role(u)).version,
          reason:auth.membershipState(u.sub,auth.role(u)).reason,
        });
      if (method === 'GET' && p === '/molego/v1/communities')
        return json({
          items:
            auth.localAccess() && auth.member(u, auth.role(u)) === 'granted'
              ? [origin]
              : [],
        });
      if (method === 'GET' && p === '/molego/v1/admin/pending') {
        auth.admin(u);
        return json({
          items: directoryDb
            .prepare(
              "SELECT m.*,coalesce(v.version,1) AS version FROM members m LEFT JOIN membership_versions v ON v.sub=m.sub AND v.domain=m.domain AND v.role=m.role WHERE m.status='pending' AND m.domain=?",
            )
            .all(origin),
        });
      }
      if(method==='GET'&&p==='/molego/v1/admin/administrators')return json(administrators.list(u));
      if (method === 'GET' && p === '/molego/v1/reputation/self') {
        auth.access(u, auth.role(u));
        return json(ops.reputation(u));
      }
      if (method === 'GET' && p === '/molego/v1/admin/reputation') {
        auth.platform(u);
        ops.syncReputation(true);
        return json({
          items: directoryDb
            .prepare(
              'SELECT domain,count(*) AS accounts,sum(completed) AS completed FROM reputation_totals GROUP BY domain',
            )
            .all(),
          accounts: directoryDb
            .prepare(
              'SELECT sub AS account,sum(completed) AS completed FROM reputation_totals GROUP BY sub',
            )
            .all(),
        });
      }
      if (method === 'GET' && p === '/molego/v1/demands/search') {
        auth.access(u, 'fulfiller');
        auth.rate(u, ops.reputation(u).limit);
        const q = url.searchParams.get('q') || '',
          mode = url.searchParams.get('mode'),
          since = url.searchParams.get('since');
        const rows = s
          .all()
          .filter(
            (o) =>
              open(o) &&
              (o.sidecar.core.visibility === 'public_community' || isOrderParticipant(o, u)) &&
              (!mode || o.mode === mode) &&
              (!since || o.created >= since) &&
              (o.title.includes(q) || o.brief.includes(q)),
          );
        return json({
          items: rows.map((o) => o.sidecar),
          summaries: rows.map((o) => ({
            id: o.id,
            title: o.title,
            mode: o.mode,
          })),
        });
      }
      const demand = p.match(/^\/molego\/v1\/demands\/([\w-]+)(?:\/([\w-]+))?$/);
      if (demand && method === 'GET') {
        auth.access(u, auth.role(u));
        const o = s.order(demand[1]);
        if (o.state === 'draft' && o.publisher !== u.sub)
          reject('委托不存在', 404);
        if (o.sidecar?.core?.visibility === 'participants_only' && !isOrderParticipant(o, u))
          reject('委托不存在', 404);
        if (!demand[2]) return json(s.visible(o, u.sub));
        if (demand[2] === 'ledger') {
          if (![o.publisher, o.owner].includes(u.sub))
            throw failure('ROLE_NOT_GRANTED');
          return json({
            items: o.ledger,
            events: o.events.map((e) => e.state),
          });
        }
      }
      if (method !== 'POST') return reject('接口不存在', 404);
      if (!req.headers.authorization && req.headers.origin !== origin)
        throw failure('ROLE_NOT_GRANTED');
      const b = await body(req);
      if (req.headers['idempotency-key']) b.key = req.headers['idempotency-key'];
      let result = { ok: true },
        target = '/molego/me';
      const safeReturnTo =
        typeof b.return_to === 'string' && /^\/molego\/[a-zA-Z0-9/_?=&%#-]*$/.test(b.return_to)
          ? b.return_to
          : null;
      if (p === '/molego/v1/me/profile') {
        const nextName = String(b.name || '').trim();
        if (!nextName || nextName.length > 80) {
          if (req.headers['content-type']?.startsWith('application/json')) reject('昵称须为 1 至 80 个字符', 400);
          return redirect(res, '/molego/me?tab=settings&error=' + encodeURIComponent('昵称须为 1 至 80 个字符'));
        }
        try {
          const out = await relayAccountAction(u, '/molego/account/profile', { name: nextName });
          if (!out.ok) {
            if (req.headers['content-type']?.startsWith('application/json')) { res.statusCode = out.status; return json(out.body); }
            return redirect(res, '/molego/me?tab=settings&error=' + encodeURIComponent(out.body?.message || '保存昵称失败，请重试。'));
          }
          result = out.body;
        } catch {
          directoryDb.prepare('INSERT INTO account_profiles VALUES(?,?) ON CONFLICT(email) DO UPDATE SET name=excluded.name').run(u.email.toLowerCase(), nextName);
          directoryDb.prepare('UPDATE accounts SET name=? WHERE lower(email)=?').run(nextName, u.email.toLowerCase());
          result = { ok: true, name: nextName };
        }
        target = '/molego/me?tab=settings&saved=profile';
        result = { ...result, redirect: target };
      } else if (p === '/molego/v1/me/password') {
        const curPass = String(b.current_password || ''), nextPass = String(b.password || ''), conf = String(b.confirmation || '');
        if (!curPass || nextPass.length < 12 || nextPass !== conf) {
          const msg = !curPass ? '请输入当前密码。' : nextPass.length < 12 ? '新密码至少需要 12 个字符。' : '两次输入的新密码不一致。';
          if (req.headers['content-type']?.startsWith('application/json')) reject(msg, 400);
          return redirect(res, '/molego/me?tab=settings&error=' + encodeURIComponent(msg));
        }
        const out = await relayAccountAction(u, '/molego/account/password', { current_password: curPass, password: nextPass, confirmation: conf });
        if (!out.ok) {
          if (req.headers['content-type']?.startsWith('application/json')) { res.statusCode = out.status; return json(out.body); }
          return redirect(res, '/molego/me?tab=settings&error=' + encodeURIComponent(out.body?.message || '修改密码失败，请核对当前密码。'));
        }
        const cleared = cookiePrefix+'ownwe_session=; ' + (origin.startsWith('https:') ? 'Secure; ' : '') + 'HttpOnly; SameSite=Lax; Path=/; Max-Age=0';
        if (req.headers['content-type']?.startsWith('application/json')) {
          res.setHeader('Set-Cookie', cleared);
          return json({ ...out.body, redirect: '/molego/login?notice=password_changed' });
        }
        return redirect(res, '/molego/login?notice=password_changed', cleared);
      } else if (p === '/molego/v1/me/sessions/revoke') {
        const sid = String(b.session_id || '').trim();
        const row = directoryDb.prepare('SELECT s.hash FROM sessions s JOIN session_info i ON i.hash=s.hash WHERE i.id=? AND s.sub=?').get(sid, u.sub);
        if (!row) throw failure('NOT_FOUND');
        directoryDb.exec('BEGIN IMMEDIATE');
        try {
          for (const tbl of ['session_versions', 'session_scopes', 'session_info'])
            directoryDb.prepare('DELETE FROM ' + tbl + ' WHERE hash=?').run(row.hash);
          directoryDb.prepare('DELETE FROM sessions WHERE hash=?').run(row.hash);
          directoryDb.exec('COMMIT');
        } catch (err) { directoryDb.exec('ROLLBACK'); throw err; }
        target = '/molego/me?tab=settings&saved=session';
        result = { revoked: true, redirect: target };
      } else if (p === '/molego/v1/me/sessions/revoke-others') {
        const keepHash = auth.sessionHash(req);
        const others = directoryDb.prepare('SELECT hash FROM sessions WHERE sub=? AND hash!=?').all(u.sub, keepHash || '');
        directoryDb.exec('BEGIN IMMEDIATE');
        try {
          for (const { hash } of others) {
            for (const tbl of ['session_versions', 'session_scopes', 'session_info'])
              directoryDb.prepare('DELETE FROM ' + tbl + ' WHERE hash=?').run(hash);
            directoryDb.prepare('DELETE FROM sessions WHERE hash=?').run(hash);
          }
          directoryDb.exec('COMMIT');
        } catch (err) { directoryDb.exec('ROLLBACK'); throw err; }
        target = '/molego/me?tab=settings&saved=sessions';
        result = { revoked: others.length, redirect: target };
      } else if(p.startsWith('/molego/v1/notifications/')){
        if (auth.member(u, auth.role(u)) !== 'granted') {
          if (auth.member(u, 'publisher') === 'granted') u = ensureWebRole(u, 'publisher');
          else if (auth.member(u, 'fulfiller') === 'granted') u = ensureWebRole(u, 'fulfiller');
        }
        const retry=p.match(/^\/molego\/v1\/notifications\/jobs\/([\w-]+)\/retry$/);
        if(p==='/molego/v1/notifications/preferences')result=notify.setPreferences(u,b);
        else if(p==='/molego/v1/notifications/test')result=notify.test(u,b);
        else if(p==='/molego/v1/notifications/binding')result=notify.enableBinding(u,b);
        else if(retry)result=notify.retry(u,retry[1],b);
        else reject('接口不存在',404);
        target='/molego/me?tab=settings';
      } else if (workspaceRoute) {
        const id = workspaceRoute[1];
        const wsRow = db.prepare('SELECT publisher,fulfiller FROM collab_workspaces WHERE id=?').get(id);
        if (wsRow) {
          if (wsRow.publisher === u.sub) u = ensureWebRole(u, 'publisher');
          else if (wsRow.fulfiller === u.sub) u = ensureWebRole(u, 'fulfiller');
        }
        const handler = { issues: collab.createIssue, comments: collab.comment, revisions: collab.revision, read: collab.read, entry: collab.submitEntry }[workspaceRoute[2]];
        if (!handler) reject('接口不存在', 404);
        result = await handler(u, id, b);
        target = '/molego/workspaces/' + id;
      } else if (issueRoute) {
        const issRow = db.prepare('SELECT w.publisher,w.fulfiller FROM collab_issues i JOIN collab_workspaces w ON w.id=i.workspace WHERE i.id=?').get(issueRoute[1]);
        if (issRow) {
          if (issRow.publisher === u.sub) u = ensureWebRole(u, 'publisher');
          else if (issRow.fulfiller === u.sub) u = ensureWebRole(u, 'fulfiller');
        }
        result = collab.changeIssue(u, issueRoute[1], b);
        target = '/molego/workspaces/' + result.workspace_id;
      } else if(p==='/molego/v1/notices/read-all'){
        result=auth.notices.readAll(u.sub,{community:origin});target='/molego/todos?tab=notices';
      } else if(noticeRoute){
        result=auth.notices.read(u.sub,noticeRoute[1],{community:origin});target='/molego/todos?tab=notices';
      } else if (todoRoute) {
        let todoId;try{todoId=decodeURIComponent(todoRoute[1])}catch{reject('待办标识无效',400)}
        if (!req.headers.authorization) {
          const tdRow = db.prepare('SELECT role FROM collab_todos WHERE id=? AND owner=?').get(todoId, u.sub);
          if (tdRow?.role) u = ensureWebRole(u, tdRow.role);
        }
        result = todoRoute[2] === 'read'
          ? collab.read(u, todoId)
          : collab.completeTodo(u, todoId, b);
        target = '/molego/todos';
      }
      else if (p === '/molego/v1/sync/ack') result = collab.acknowledge(u, b);
      else if (p === '/molego/v1/membership/join') {
        const rawRoles = Array.isArray(b.roles) ? b.roles : (typeof b.roles === 'string' && b.roles ? [b.roles] : null);
        if (rawRoles !== null || b.return_to === '/molego/join') {
          const picked = [...new Set((rawRoles || []).filter((r) => ['publisher', 'fulfiller'].includes(r)))];
          if (!picked.length) reject('请至少勾选一项参与身份', 400);
          const states = picked.map((r) => auth.join(u, r));
          ops.trackApplication(u.sub, cookie(req, 'ownwe_discovery'));
          target = '/molego/join?submitted=1';
          const redir = safeReturnTo
            ? safeReturnTo + (safeReturnTo.includes('?') ? '&submitted=1' : '?submitted=1')
            : target;
          result = { roles: states, status: states[0]?.status || 'pending', redirect: redir };
          target = redir;
        } else {
          const joinRole = ['publisher', 'fulfiller'].includes(b.role) ? b.role : undefined;
          result=auth.join(u, joinRole);
          ops.trackApplication(u.sub, cookie(req, 'ownwe_discovery'));
          target = joinRole ? '/molego/me?tab=tasks&scope=' + (joinRole === 'publisher' ? 'published' : 'claimed') : '/molego/me?tab=access';
        }
      } else if (p === '/molego/v1/membership/leave') {
        auth.leave(u);
        const cleared = cookiePrefix+'ownwe_session=; ' + (origin.startsWith('https:') ? 'Secure; ' : '') + 'HttpOnly; SameSite=Lax; Path=/; Max-Age=0';
        target = '/molego/community';
        if (!req.headers.authorization) {
          res.setHeader('Set-Cookie', cleared);
          result = { ok: true, redirect: target };
        }
      } else if (p.startsWith('/molego/v1/market/')) {
        const cmd = p.slice('/molego/v1/market/'.length);
        target = b.scope === 'community' ? '/molego/admin?tab=market' : '/molego/me?tab=tools';
        if (b.scope === 'client' && auth.member(u, auth.role(u)) !== 'granted') {
          if (auth.member(u, 'publisher') === 'granted') u = ensureWebRole(u, 'publisher');
          else if (auth.member(u, 'fulfiller') === 'granted') u = ensureWebRole(u, 'fulfiller');
        }
        if (cmd === 'install') result = market.install(u, b);
        else if (cmd === 'uninstall') result = market.uninstall(u, b);
        else if (cmd === 'submit') {
          result = market.submit(u, b);
          target = '/molego/me?tab=tools#seller';
        } else if (cmd === 'withdraw') {
          result = market.withdraw(u, String(b.slug));
          target = '/molego/me?tab=tools#seller';
        } else if (cmd === 'license') {
          result = market.entitle(u, b);
          target = '/molego/me?tab=tools#seller';
        } else reject('接口不存在', 404);
      } else if (p === '/molego/v1/preferences') {
        u = ensureWebRole(u, 'fulfiller');
        result = ops.preference(u, b);
      } else if (demand?.[2] === 'consent') {
        if (!['yes', 'no'].includes(b.enabled)) reject('请选择是否允许公开');
        try {
          const curOrder = s.order(demand[1]);
          if (curOrder.publisher === u.sub) u = ensureWebRole(u, 'publisher');
          else if (curOrder.owner === u.sub) u = ensureWebRole(u, 'fulfiller');
        } catch {}
        result = ops.consent(u, demand[1], b.enabled === 'yes');
      } else if (p.startsWith('/molego/v1/alliance/')) {
        target = '/molego/alliance?tab=overview';
        if (p === '/molego/v1/alliance/create') { result = alliances.create(u, b); target = '/molego/alliance?tab=overview'; }
        else if (p === '/molego/v1/alliance/admins') { result = alliances.assignAdmin(u, b); target = '/molego/alliance?tab=admins'; }
        else if (p === '/molego/v1/alliance/communities') { result = alliances.addCommunity(u, b); target = '/molego/alliance?tab=communities'; }
        else if (p === '/molego/v1/alliance/communities/remove') { result = alliances.removeCommunity(u, b); target = '/molego/alliance?tab=communities'; }
        else if (p === '/molego/v1/alliance/split') { result = alliances.updateSplit(u, b); target = '/molego/alliance?tab=communities'; }
        else reject('接口不存在', 404);
      } else if (p.startsWith('/molego/v1/admin/')) {
        auth.admin(u);
        target = '/molego/admin';
        if(p==='/molego/v1/admin/appearance'){
          if(b.scope==='alliance')auth.platform(u);
          result=appearance.update(u,b,req.headers['idempotency-key']||b.key);
          target=b.scope==='alliance'?'/molego/alliance?tab=appearance':'/molego/admin?tab=appearance';
        }
        else if(p==='/molego/v1/admin/profile'){result=profile.update(u,b,req.headers['idempotency-key']||b.key);target=b.section==='charter'?'/molego/admin?tab=charter':'/molego/admin?tab=homepage';}
        else if(p==='/molego/v1/admin/administrators'){
          result=administrators.assign(u,b,req.headers['idempotency-key']||b.key);target='/molego/platform';
        }else if (p === '/molego/v1/admin/channel') {
          result = ops.setChannel(u, b.enabled === 'yes' || b.enabled === true);
          target = '/molego/platform';
        } else if (p === '/molego/v1/admin/delist') {
          result = market.withdraw(u, String(b.slug));
          target = '/molego/platform';
        } else if (p === '/molego/v1/admin/releases') {
          result = market.review(u, b);
          target = '/molego/platform';
        } else if (p === '/molego/v1/admin/applications') {
          result = ops.review(u, b);
          target = '/molego/platform';
        } else if (p === '/molego/v1/admin/policy') { result = ops.setPolicy(u, b); target = '/molego/admin?tab=settings'; }
        else if (p === '/molego/v1/admin/curate') {
          result = ops.curate(u, b.id, b.enabled === 'yes');
          target = '/molego/admin?tab=orders';
        } else if (p.endsWith('/alliance')) {
          auth.registry(u, origin, true);
          target = '/molego/platform';
        } else if (['/molego/v1/admin/grant','/molego/v1/admin/decline-member','/molego/v1/admin/revoke-member'].includes(p)) {
          directoryDb.exec('BEGIN IMMEDIATE');
          try {
            result=auth.decide(u,b.sub,b.role,p.endsWith('/grant')?'grant':p.endsWith('/decline-member')?'decline':'revoke',b.expected_version,b.reason);
            if(p.endsWith('/grant'))ops.firstGrant(b.sub);
            directoryDb.exec('COMMIT');
          } catch (e) {
            directoryDb.exec('ROLLBACK');
            throw e;
          }
        } else if (p.endsWith('/payment')) {
          if (!auth.isAllied()) throw failure('NOT_IN_ALLIANCE');
          s.setPayment(b.enabled === true || b.enabled === 'true');
          target = '/molego/admin?tab=settings';
        } else if (p === '/molego/v1/admin/friends/remove') {
          const d = new URL(String(b.domain || ''));
          db.prepare('DELETE FROM friends WHERE domain=?').run(d.origin);
          result = { removed: d.origin };
          target = '/molego/admin?tab=settings';
        } else if (p.endsWith('/friends')) {
          if ('in_alliance' in b || 'allied' in b || 'alliance_name' in b)
            reject('联盟标记只读');
          const d = new URL(b.domain);
          if (
            d.protocol !== 'https:' ||
            d.username ||
            d.password ||
            !b.name ||
            b.name.length > 100
          )
            reject('目录条目无效');
          db.prepare(
            'INSERT INTO friends VALUES(?,?) ON CONFLICT(domain) DO UPDATE SET name=excluded.name',
          ).run(d.origin, b.name);
          target = '/molego/admin?tab=settings';
        } else reject('接口不存在', 404);
      } else {
        const key = req.headers['idempotency-key'] || b.key;
        if (typeof key !== 'string' || !key || key.length > 100)
          reject('需要请求编号');
        if (p === '/molego/v1/demands' || p === '/molego/v1/compose') {
          u = ensureWebRole(u, 'publisher');
          auth.access(u, 'publisher');
          result = b.draft_id && p==='/molego/v1/compose'
            ? await s.updateDraft(u,b,key,auth.isAllied(),catalog(u),()=>auth.access(u,'publisher'))
            : s.create(u, b, key, auth.isAllied(), catalog(u));
          if(p==='/molego/v1/compose'){
            const id=result.id;
            if(b.publish==='yes'){
              try{result=await s.action(id,u,'publish',{},key.slice(0,90)+':publish',()=>auth.access(u,'publisher'))}
              catch(error){error.draft_id=id;throw error}
              target='/molego/demands/'+encodeURIComponent(id);
            }else target='/molego/me?tab=tasks&scope=published#task-'+encodeURIComponent(id);
          }
        } else if (demand) {
          const cmd = {
            responses: 'respond',
            deliveries: 'deliver',
            acceptance:
              b.decision === 'reject'
                ? 'reject'
                : b.decision === 'approve'
                  ? 'approve'
                  : null,
            publish: 'publish',
            cancel: 'cancel',
            expire: 'expire',
            award: 'award',
            rank: 'rank',
            review: 'begin_review',
            settle: 'settle',
          }[demand[2]];
          if (!cmd) reject('操作无效');
          if (typeof b.ranking === 'string')
            b.ranking = b.ranking.split(',').map((x) => x.trim()).filter(Boolean);
          else if (Array.isArray(b.ranking))
            b.ranking = b.ranking.map((x) => String(x).trim()).filter(Boolean);
          const neededRole = ['respond', 'deliver'].includes(cmd) ? 'fulfiller' : 'publisher';
          u = ensureWebRole(u, neededRole);
          const authz = () => auth.access(u, neededRole);
          result = await s.action(demand[1], u, cmd, b, key, authz);
          if(cmd==='publish')target='/molego/demands/'+encodeURIComponent(demand[1]);
          if(cmd==='respond'){
            const workspace=collab.snapshot(u).workspaces.find(w=>w.demand_id===demand[1]);
            if(workspace)target='/molego/workspaces/'+encodeURIComponent(workspace.id);
          }
          ops.syncReputation();
        } else reject('接口不存在', 404);
      }
      if (!req.headers['content-type']?.startsWith('application/json'))
        return redirect(res, result?.redirect || safeReturnTo || target);
      return json(req.headers.accept?.includes('application/json')&&result&&typeof result==='object'
        ? {...result,redirect:result.redirect||safeReturnTo||target}:result);
    } catch (e) {
      res.statusCode = e.http || 500;
      if (e.retry_after) res.setHeader('Retry-After', String(e.retry_after));
      if (!e.http) console.error('C1 request failed', e.message);
      if (
        req.headers.accept?.includes('text/html') &&
        !req.headers['content-type']?.startsWith('application/json')
      )
        return html(
          '<h1>操作未完成</h1><p role="alert">' +
            esc(e.http ? e.message : '服务暂时无法处理请求') +
            '</p><p><a href="/molego/community">返回社区</a></p>',
          null,
          { errorPage: true },
        );
      let conflictMeta = {};
      if (e.http === 409 || e.code === 'AIGO_E_CONFLICT') {
        try {
          const dm = p.match(/^\/molego\/v1\/demands\/([\w-]+)/);
          if (dm) {
            const cur = s.order(dm[1]);
            conflictMeta = { current_state: cur.state, current_version: cur.version };
          }
        } catch {}
      }
      return json({
        code: e.code || 'AIGO_E_INTERNAL',
        message: e.http ? e.message : '内部服务错误',
        retry_after: e.retry_after,
        ...conflictMeta,
        ...(e.draft_id?{draft_id:e.draft_id}:{}),
      });
    }
  });
  let cleanup;
  server.notifications=notify;
  server.once('close', () => {cleanup=(async()=>{
    kernel?.close();
    await notify.close();
    if (directoryDb !== db) directoryDb.close();
    db.close();
  })()});
  server.shutdown=async()=>{for(const response of streams)response.end();await new Promise(resolve=>server.close(resolve));await cleanup};
  return server;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const origin = process.env.AIGO_ORIGIN;
  const server=liveServer({
    kernel:process.env.MOLEGO_SITE?JSON.parse(readFileSync(process.env.MOLEGO_SITE,'utf8')):null,
    path: process.env.AIGO_DB,
    identityPath: process.env.AIGO_C2_DB,
    accountOrigin:process.env.OWNWE_ACCOUNT_ORIGIN,
    origin,
    spi: process.env.MOCK_ENDPOINT,
    spiSecret: process.env.AIGO_SPI_SECRET,
    callback: process.env.MOCK_CALLBACK,
    issuer: process.env.AIGO_ISSUER,
    allianceName: process.env.AIGO_ALLIANCE_NAME,
    secret: process.env.AIGO_CLIENT_SECRET,
    clientPrefix:process.env.OWNWE_OIDC_CLIENT_PREFIX,
    provisionRequest:process.env.OWNWE_PROVISION_REQUEST,
    provisionKey:process.env.OWNWE_PROVISION_KEY,
    initialProfile:{name:process.env.OWNWE_COMMUNITY_NAME,description:process.env.OWNWE_COMMUNITY_DESCRIPTION},
    operator: process.env.AIGO_OPERATOR_EMAIL,
    eventRetentionDays: process.env.OWNWE_EVENT_RETENTION_DAYS,
    smtpEmail:process.env.OWNWE_SMTP_CONFIG?JSON.parse(readFileSync(process.env.OWNWE_SMTP_CONFIG,'utf8')):null,
    notificationIntervalMs:Number(process.env.OWNWE_NOTIFICATION_INTERVAL_MS||1000),
  }).listen(4010, '0.0.0.0');
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{
    const deadline=setTimeout(()=>process.exit(1),40000);deadline.unref();
    server.shutdown().then(()=>process.exit(0),()=>process.exit(1));
  });
}
