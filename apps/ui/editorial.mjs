import { displayLabels } from '@ownwe/schema';
import {esc,avatar,communitySeal} from './community-components.mjs';
import {icon} from './icons.mjs';
import {assetUrl} from './assets.mjs';
import {brandSymbol} from './brand.mjs';

const workCovers=['work-typography.jpg','work-atelier.jpg','work-ceramics.jpg','work-architecture.jpg'];
export function showcaseCoverUrl(item,index=0){
  let idx=index;
  if(idx<0){
    const s=String(item?.id||item?.title||'0');
    let h=0;for(let i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))>>>0;
    idx=h%workCovers.length;
  }
  const coverFile=item?.cover||workCovers[Math.abs(idx)%workCovers.length];
  return coverFile.startsWith('/')?coverFile:assetUrl(coverFile);
}
export function showcaseWorkCard(item,index=0){
  const modes=displayLabels.modes,formats=displayLabels.formats;
  const coverUrl=showcaseCoverUrl(item,index);
  const href=item.url||('/molego/demands/'+encodeURIComponent(item.id));
  const modeId=item.mode||'fcfs';
  const fmtId=item.format||'qa_thread';
  const modeLabel=modes[modeId]||modeId;
  const fmtLabel=formats[fmtId]||fmtId;
  const year=item.created&&Number.isFinite(Date.parse(item.created))?String(new Date(item.created).getFullYear()):'2026';
  let host='';try{host=item.domain?new URL(item.domain).host:''}catch{}
  const summary=(item.brief||item.summary||'经发布人与创作者双方公开授权展示的社区交付成品。').replace(/\s+/g,' ').trim();
  const creator=item.creator||null;
  const searchKey=[item.title,summary,modeLabel,fmtLabel,creator?.name||'',host].join(' ').toLowerCase();
  return `<article class="work-card" data-work-item data-mode="${esc(modeId)}" data-format="${esc(fmtId)}" data-search="${esc(searchKey)}"><a class="work-card-trigger" href="${esc(href)}" aria-label="查看精选交付：${esc(item.title)}"><div class="work-cover"><img src="${esc(coverUrl)}" alt="${esc(item.title)}" loading="lazy" decoding="async"><span class="work-badge is-verified">${icon('award')}社区交付认证</span></div><div class="work-body"><span class="work-kicker">${esc([year,fmtLabel+'交付',modeLabel].filter(Boolean).join(' · '))}</span><h3>${esc(item.title)}</h3><p>${esc(summary)}</p></div></a></article>`;
}

export const navAction=(label,href,back=false)=>`<a class="nav-action${back?' nav-back':''}" href="${esc(href)}">${back?icon('arrow'):''}<span>${esc(label)}</span>${back?'':icon('arrow')}</a>`;
export const chapter=(number,label)=>`<div class="az-sec-rule" aria-hidden="true"><span class="az-roman">${esc(number)}</span><span class="az-rule-line"></span><span class="az-kicker">${esc(label)}</span></div>`;
export const dateline=(domain,alliance)=>`<div class="az-meta-strip" role="note" aria-label="社区刊物元信息"><span class="az-meta-left"><i class="az-pulse-dot" aria-hidden="true"></i>当前节点 · ${esc(domain)}</span><span class="az-meta-right">${esc(alliance||'独立社区节点')} · <b class="az-star" aria-hidden="true">★</b> MoleGo</span></div>`;
export function cover({domain,name,description='',theme='atelier',isAtelier=true,tags=[],actions='',alliance,memberCount,joinPolicy='人工审批准入'}){
  return `<section class="hero hero-${esc(theme)}${isAtelier?' is-atelier-hero':''}">${isAtelier?'<span class="az-plate-mark" aria-hidden="true">PLATE Nº 01 · ATELIER ZERO</span>':''}<div class="hero-copy"><span class="hero-domain">${icon('network')} ${esc(domain)}</span><h1>${esc(name)}</h1><div class="hero-manifesto home-manifesto"><p class="hero-intro-body">${esc(description)}</p>${tags.length?'<div class="hero-tags">'+tags.map(t=>'<span class="hero-tag">#'+esc(t)+'</span>').join('')+'</div>':''}</div><div class="hero-foot"><div class="hero-actions">${actions}</div><div class="hero-meta">${alliance?'<span class="hero-alliance">'+icon('shield')+' '+esc(alliance)+'</span>':''}<span>${icon('people')} ${esc(memberCount)} 位成员</span><span>${icon('settings')} ${esc(joinPolicy)}</span></div></div></div></section>`;
}
export const emptyState=(title,note,actions='',glyph='layers')=>`<div class="board-empty live-empty"><span class="empty-icon">${icon(glyph)}</span><h3 role="status">${esc(title)}</h3>${note?'<p>'+esc(note)+'</p>':''}${actions}</div>`;
export const pageHeader=({kicker,title,description='',actions=''})=>`<header class="console-header"><div class="console-header-top"><div class="console-identity"><div class="console-title-group"><div class="console-eyebrow">${icon('network')}${esc(kicker||'COMMUNITY WORKSPACE')}</div><h1>${esc(title)}</h1>${description?'<p>'+esc(description)+'</p>':''}</div></div>${actions?'<div class="console-header-actions">'+actions+'</div>':''}</div></header>`;
export const tabs=(items,current,label='页面栏目')=>`<nav class="console-tabs" aria-label="${esc(label)}">${items.map(([key,title,href,glyph])=>'<a class="console-tab'+(key===current?' is-active':'')+'" href="'+esc(href)+'"'+(key===current?' aria-current="page"':'')+'>'+icon(glyph||'layers')+'<span>'+esc(title)+'</span></a>').join('')}</nav>`;
export const consoleSection=(title,description,content,extra='')=>`<section class="console-section ${esc(extra)}"><header class="console-section-head"><div><h2>${esc(title)}</h2>${description?'<p>'+esc(description)+'</p>':''}</div></header>${content}</section>`;
export const personCard=p=>`<a class="home-person-card" href="/molego/members/${encodeURIComponent(p.handle||p.id)}">${avatar(p)}<div class="home-person-copy"><div class="home-person-head"><b>${esc(p.name)}</b>${p.role?'<span class="cap-tag">'+esc(p.role)+'</span>':''}</div><div class="home-person-sub">${p.handle?'<span class="home-person-handle">@'+esc(p.handle)+'</span>':''}${p.publishedCount>0?'<span>'+p.publishedCount+' 项公开委托</span>':''}</div></div>${icon('chevron')}</a>`;
export function authActionButtons(current){
  if(current==='login'){
    return `<div class="auth-form-aux"><button type="button" class="auth-text-link" data-auth-tab="reset">忘记密码？</button></div><div class="auth-actions"><button type="submit" class="primary auth-submit" data-auth-current="login">登录</button></div>`;
  }
  if(current==='register'){
    return `<div class="auth-actions"><button type="submit" class="primary auth-submit" data-auth-current="register">注册</button></div><div class="auth-foot-note">已有账号？<button type="button" class="auth-text-link" data-auth-tab="login">立即登录</button></div>`;
  }
  return `<div class="auth-actions"><button type="submit" class="primary auth-submit" data-auth-current="reset">重设密码</button></div>`;
}
export function authCard({activeTab='login',backHref='/molego/community',backLabel='返回社区',community=null,adminMode='',loginHtml,registerHtml,resetHtml}){
  const isAdminAuth=adminMode==='community'||adminMode==='alliance';
  const tab=(!isAdminAuth&&['login','register','reset'].includes(activeTab))?activeTab:(activeTab==='reset'?'reset':'login');
  const commName=community?.name||'MoleGo 账号中心';
  const commDomain=community?.domain||(community?.origin?(()=>{try{return new URL(community.origin).host}catch{return ''}})():'');
  const alliance=community?.allianceName||'MoleGo 协作网络';
  const commDesc=(community?.description||'统一管理个人账号、社区角色与跨社区协作空间。').trim();
  const memberCount=Number.isFinite(Number(community?.memberCount))&&Number(community.memberCount)>0?Number(community.memberCount):null;
  const thirdMeta=memberCount!==null
    ? {label:'社区规模',value:`${memberCount} 位成员`}
    : {label:'身份范围',value:'联盟社区通行'};
  const showcaseTitle=adminMode==='alliance'?(community?.allianceName||'MoleGo 联盟')+' · 联盟后台':adminMode==='community'?commName+' · 社区后台':commName;
  const showcaseLead=adminMode==='alliance'
    ?'独立联盟治理入口：管理联盟下属社区、协议分成规则、联盟插件市场与平台入盟审核。'
    :adminMode==='community'
      ?'独立社区治理入口：审核成员准入、治理委托与精选、配置外观主题与社区插件市场。'
      :commDesc;
  const showcaseEyebrow=adminMode==='alliance'?'ALLIANCE CONSOLE · 联盟后台':adminMode==='community'?'COMMUNITY CONSOLE · 社区后台':alliance;
  const specItems=isAdminAuth
    ? `<div class="auth-spec-item"><dt>登录范围</dt><dd>${adminMode==='alliance'?'联盟运营 / 平台管理员':'社区 / 联盟 / 平台管理员'}</dd></div>
       <div class="auth-spec-item"><dt>认证方式</dt><dd>密码 · 6 位验证码</dd></div>
       <div class="auth-spec-item"><dt>独立页面</dt><dd>与社区前台分离</dd></div>`
    : `<div class="auth-spec-item"><dt>认证方式</dt><dd>密码 · 6 位验证码</dd></div>
       <div class="auth-spec-item"><dt>会话保持</dt><dd>30 天自动续期</dd></div>
       <div class="auth-spec-item"><dt>${esc(thirdMeta.label)}</dt><dd>${esc(thirdMeta.value)}</dd></div>`;
  const footHtml=adminMode==='alliance'
    ? `<span class="auth-foot-brand">${brandSymbol('auth-foot-symbol')}<span>联盟治理与插件中心</span></span><a class="auth-foot-switch" href="/molego/admin/login">切换到社区后台 →</a>`
    : adminMode==='community'
      ? `<span class="auth-foot-brand">${brandSymbol('auth-foot-symbol')}<span>独立社区后台入口</span></span><a class="auth-foot-switch" href="/molego/alliance/login">切换到联盟后台 →</a>`
      : `<span class="auth-foot-brand">${brandSymbol('auth-foot-symbol')}<span>一处账号，通行联盟协作社区</span></span>`;
  const brandHtml=isAdminAuth
    ? `<div class="auth-brand">${brandSymbol('auth-brand-symbol')}<strong>MoleGo</strong><span class="admin-mode-pill">${adminMode==='alliance'?'联盟后台':'社区后台'}</span></div>`
    : `<div class="auth-brand">${brandSymbol('auth-brand-symbol')}<strong>MoleGo</strong></div>`;
  const tabsHtml=isAdminAuth
    ? `<div class="auth-admin-heading" data-auth-tabs${tab==='reset'?' hidden':''}><h2>${adminMode==='alliance'?'联盟后台登录':'社区后台登录'}</h2><p>请使用具备管理权限的 MoleGo 账号登录。</p></div>`
    : `<div class="auth-tabs" role="tablist" aria-label="登录或注册" data-auth-tabs${tab==='reset'?' hidden':''}>
        <button type="button" class="auth-tab${tab==='login'?' is-active':''}" role="tab" aria-selected="${tab==='login'?'true':'false'}" data-auth-tab="login" data-auth-nav="login">登录</button>
        <button type="button" class="auth-tab${tab==='register'?' is-active':''}" role="tab" aria-selected="${tab==='register'?'true':'false'}" data-auth-tab="register" data-auth-nav="register">注册</button>
      </div>`;
  return `<div class="auth-stage${isAdminAuth?' is-admin-auth':''}" data-auth-panel>
    <aside class="auth-showcase" aria-label="${isAdminAuth?'管理后台认证说明':'社区认证说明'}">
      <div class="auth-showcase-top">
        ${backHref?navAction(isAdminAuth?'返回社区前台':backLabel,backHref,true):'<span></span>'}
        ${commDomain?`<span class="auth-node-tag">${icon('network')}<span>${esc(commDomain)}</span></span>`:''}
      </div>
      <div class="auth-showcase-body">
        <div class="auth-identity-head">
          ${adminMode==='alliance'?`<span class="admin-scope-icon auth-admin-icon">${icon('network')}</span>`:communitySeal({name:commName,domain:commDomain},'seal art-atelier auth-seal-lg')}
          <span class="auth-alliance-eyebrow">${esc(showcaseEyebrow)}</span>
        </div>
        <h1 class="auth-showcase-title">${esc(showcaseTitle)}</h1>
        <p class="auth-showcase-lead">${esc(showcaseLead)}</p>
        <dl class="auth-spec-grid" aria-label="登录概览">
          ${specItems}
        </dl>
      </div>
      <div class="auth-showcase-foot">
        ${footHtml}
      </div>
    </aside>
    <section class="auth-card" aria-label="MoleGo 账号认证">
      ${brandHtml}
      ${tabsHtml}
      <div class="auth-reset-bar" data-auth-reset-bar${tab==='reset'?'':' hidden'}>
        <button type="button" class="auth-text-link" data-auth-tab="login">← 返回登录</button>
        <strong>找回密码</strong>
      </div>
      <div class="auth-pane" data-auth-pane="login"${tab==='login'?'':' hidden'}>${loginHtml}</div>
      ${isAdminAuth?'':`<div class="auth-pane" data-auth-pane="register"${tab==='register'?'':' hidden'}>${registerHtml}</div>`}
      <div class="auth-pane" data-auth-pane="reset"${tab==='reset'?'':' hidden'}>${resetHtml}</div>
    </section>
  </div>`;
}
