import { icon } from './icons.mjs';
import { brandSymbol } from './brand.mjs';

export const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

const avatarTones = ['sage', 'ochre', 'slate', 'lavender', 'sand'];
const avatarSymbols = ['avatarMember', 'avatarCreator', 'avatarPublisher'];
const communitySymbols = ['communityAtelier', 'communityHub', 'communityPress', 'community'];
function stableHash(str = '') {
  let h = 0;
  for (const ch of String(str)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

export function avatar(person = {}, className = 'avatar') {
  if (person.avatarData) return `<span class="${esc(className)} has-photo" aria-hidden="true"><img src="${esc(person.avatarData)}" alt=""></span>`;
  const key = person.handle || person.id || person.name || 'guest';
  const roleStr = String(person.role || '') + ' ' + (Array.isArray(person.roles) ? person.roles.join(' ') : '');
  const isGuest = person.guest || key === 'guest' || person.name === '游客';
  let sym = 'avatarMember';
  if (isGuest) sym = 'avatarGuest';
  else if (/admin|运营|平台|维护/.test(roleStr)) sym = 'avatarAdmin';
  else if (/publisher|发布/.test(roleStr) && !/fulfiller|对接/.test(roleStr)) sym = 'avatarPublisher';
  else if (/fulfiller|对接|创作/.test(roleStr)) sym = 'avatarCreator';
  else sym = avatarSymbols[stableHash(key) % avatarSymbols.length];
  const tone = person.color || (isGuest ? 'sand' : avatarTones[stableHash(key) % avatarTones.length]);
  return `<span class="${esc(className)} ${esc(tone)} is-symbol" aria-hidden="true">${icon(sym)}</span>`;
}

export function communitySeal(community = {}, className = 'seal art-atelier') {
  const key = community.domain || community.origin || community.name || 'ownwe';
  const sym = communitySymbols[stableHash(key) % communitySymbols.length];
  return `<span class="${esc(className)} is-symbol" aria-hidden="true">${icon(sym)}</span>`;
}

export function navigationItem({href,label,glyph,current=false}) {
  return `<a href="${esc(href)}"${current?' aria-current="page"':''}>${icon(glyph)}<span>${esc(label)}</span></a>`;
}

export function orderPublishedAt(order) {
  const pub = Array.isArray(order?.events) ? order.events.find((e) => e.event === 'publish' && e.at) : null;
  return pub?.at || order?.publishedAt || order?.created || order?.events?.[0]?.at || '';
}

export function formatPublishTime(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return '';
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(new Date(value))
    .replace(/\//g, '-');
}

export function formatBudget(amount, unit = 'DEMO') {
  const num = esc(amount ?? '');
  const u = String(unit || 'DEMO').trim().toUpperCase();
  if (u === 'CNY' || u === 'RMB') {
    return `<span class="currency">￥</span><strong>${num}</strong>`;
  }
  return `<strong>${num}</strong><small> ${esc(unit)}</small>`;
}

export function commissionCard(order) {
  const who=order.author || {name:'社区成员'};
  const byline=avatar(who,'mini-avatar')+'<span>'+esc(who.name)+'</span>';
  const publishedIso=orderPublishedAt(order);
  const publishedText=formatPublishTime(publishedIso);
  const bylineEl=order.authorUrl?'<a class="byline byline-link" href="'+esc(order.authorUrl)+'">'+byline+'</a>':'<div class="byline">'+byline+'</div>';
  const timeEl=publishedText?`<time class="commission-time" datetime="${esc(publishedIso)}" title="发布时间：${esc(publishedText)}">${icon('clock')}<span>发布于 ${esc(publishedText)}</span></time>`:'';
  const replyEl=order.responseCount>0?`<span class="commission-replies">${icon('message')}<span>${order.responseCount} 条响应</span></span>`:'';
  const formatChip=order.formatLabel?`<span class="commission-chip is-format">${icon(order.formatGlyph||'message')}<span>${esc(order.formatLabel)}</span></span>`:'';
  const isPrivate=order.visibility==='participants_only';
  const visibilityChip=`<span class="commission-chip is-visibility ${isPrivate?'is-private':'is-public'}">${icon(isPrivate?'lock':'globe')}<span>${esc(order.visibilityLabel||(isPrivate?'私有':'公开'))}</span></span>`;
  return `<article class="commission${order.featured?' has-featured':''}" data-bucket="${esc(order.bucket)}" data-mode="${esc(order.mode)}" data-visibility="${esc(isPrivate?'participants_only':'public_community')}" data-title="${esc(order.title+' '+order.brief+' '+who.name)}">
    ${order.featured?'<span class="commission-ribbon" aria-label="社区精选">社区精选</span>':''}
    <div class="commission-head">
      <div class="commission-status">
        <span class="pill ${esc(order.bucket)}">${esc(order.stateLabel)}</span>
      </div>
      <div class="commission-price" aria-label="声明预算">${formatBudget(order.budget,order.unit)}</div>
    </div>
    <div class="commission-body">
      <a href="${esc(order.href)}" class="item-title">${esc(order.title)}</a>
      <p>${esc(order.brief)}</p>
    </div>
    <div class="commission-specs">
      ${visibilityChip}
      <span class="commission-chip">${esc(order.modeLabel)}</span>
      ${formatChip}
    </div>
    <div class="commission-foot">
      <div class="commission-foot-meta">${bylineEl}${timeEl}${replyEl}</div>
      <span class="commission-cta" aria-hidden="true"><span>查看详情</span>${icon('arrow')}</span>
    </div>
  </article>`;
}

const roles={publisher:'发布人',fulfiller:'对接人',admin:'社区运营',account:'账号管理'};
export function communityShell(body,{features,community={},identity,role,path='',activeTab='',standaloneAuth='',errorPage=false,platform=false,manage=false,allianceAdmin=false,joined=false,availableRoles=[],todosCount=0,title='社区',themeControl=''}) {
  if(path==='/molego/board/new'&&!errorPage)return body;
  if(!errorPage&&(standaloneAuth||path==='/molego/admin/login'||path==='/molego/alliance/login')){
    const mode=standaloneAuth||(path==='/molego/alliance/login'?'alliance':'community');
    return `<div class="admin-auth-page" data-console-mode="${mode}"><a class="live-skip" href="#main-content">跳到主要内容</a><main id="main-content" class="admin-auth-main workspace live-workspace" tabindex="-1">${body}</main></div>`;
  }
  const name=community.name || 'MoleGo 社区';
  const domain=community.domain || (community.origin?new URL(community.origin).host:'');
  const mark=community.mark || name.match(/[AB]$/)?.[0] || Array.from(name)[0];
  const member = identity
    ? { id: identity.sub || identity.email || identity.name, name: identity.name || '社区成员', role: role || '', color: '' }
    : { name: '游客', guest: true, color: 'sand' };
  if(role==='account'){
    const accNav=[
      ['/molego/account','账号概览','shield'],
      ['/molego/account/inbox','消息通知','bell'],
      ['/molego/account/communities','开社与接入','network'],
    ].map(([href,label,glyph])=>{
      const cur=href==='/molego/account'?(path==='/molego/account'||path==='/molego/account/'):path.startsWith(href);
      return `<a href="${href}"${cur?' aria-current="page"':''}>${icon(glyph)}<span>${label}</span></a>`;
    }).join('');
    const accSidebar=`<aside class="sidebar admin-sidebar" id="navigation">
      <div class="admin-brand-row"><a class="brandmark" href="/molego/account" aria-label="MoleGo 账号中心">${brandSymbol('brand-symbol')}<strong>MoleGo</strong><span class="admin-mode-pill">账号中心</span></a></div>
      <nav aria-label="账号中心导航"><div class="nav-group nav-primary">${accNav}</div></nav>
      <div class="sidefoot"><a class="side-account" href="/molego/account">${avatar(member,'mini-avatar')}<span class="side-account-copy"><span class="side-account-head"><b>${esc(member.name)}</b></span><small>${esc(identity?.email||'统一账号')}</small></span>${icon('chevron')}</a></div>
    </aside>`;
    return `<div class="admin-standalone-shell" data-console-mode="community"><a class="live-skip" href="#main-content">跳到主要内容</a>${accSidebar}
      <button class="live-nav-scrim" data-live-nav-close hidden aria-label="收起导航"></button>
      <div class="shell"><header class="top admin-topbar"><button type="button" class="mobile-nav" data-live-nav aria-controls="navigation" aria-expanded="false" aria-label="展开导航">${icon('menu')}</button>
        <div class="crumb"><span class="admin-crumb-badge">账号中心</span><i aria-hidden="true">/</i><b>${esc(title)}</b></div>
        <div class="top-tools"></div></header>
        <main id="main-content" class="content workspace live-workspace admin-main" tabindex="-1">${body}</main>
      </div></div>`;
  }
  const isCommunityAdminPage=path==='/molego/admin'||path.startsWith('/molego/admin/');
  const isAllianceAdminPage=path==='/molego/alliance'||path==='/molego/platform';
  const showAdminShell=(isCommunityAdminPage&&(!errorPage||manage))||(isAllianceAdminPage&&(!errorPage||allianceAdmin||platform));
  const logoutNext=isAllianceAdminPage?'/molego/alliance/login':isCommunityAdminPage?'/molego/admin/login':'';
  const profile=identity
    ? `<details class="profile live-profile"><summary>${avatar(member,'mini-avatar')}<span>${esc(identity.name)}</span>${icon('chevron')}</summary>
      <div class="profile-menu"><span>${esc(identity.email||'我的账号')}</span>
        <a href="/molego/me">我的后台</a>
        <form method="post" action="/molego/auth/logout">${logoutNext?'<input type="hidden" name="next" value="'+logoutNext+'">':''}<button type="submit">退出登录</button></form>
      </div></details>`
    : `<a class="profile-guest-link" href="/molego/login?role=publisher&next=me">${avatar(member,'mini-avatar')}<span>登录 / 注册</span>${icon('chevron')}</a>`;
  if(showAdminShell){
    const mode=isAllianceAdminPage?'alliance':'community';
    const consoleLabel=mode==='alliance'?'联盟后台':'社区后台';
    const navGroups=mode==='alliance'
      ? [
          {
            label:'联盟治理',
            items:[
              ['overview','联盟概览','/molego/alliance?tab=overview','network'],
              ['admins','联盟运营','/molego/alliance?tab=admins','people'],
              ['communities','联盟社区','/molego/alliance?tab=communities','board'],
            ],
          },
          {
            label:'生态与记录',
            items:[
              ['market','插件市场','/molego/alliance?tab=market','layers'],
              ['audit','治理审计','/molego/alliance?tab=audit','paper'],
              ...(platform?[['appearance','外观主题','/molego/alliance?tab=appearance','palette']]:[]),
            ],
          },
          ...(platform?[{
            label:'平台管理',
            items:[
              ['plat_overview','入盟审核','/molego/platform','network'],
              ['plat_market','市场审核','/molego/platform?tab=market','layers'],
              ['plat_admins','权限分配','/molego/platform?tab=admins','shield'],
            ],
          }]:[]),
        ]
      : [
          {
            label:'社区运营',
            items:[
              ['members','成员准入','/molego/admin?tab=members','people'],
              ['orders','委托治理','/molego/admin?tab=orders','board'],
              ['market','插件市场','/molego/admin?tab=market','layers'],
            ],
          },
          {
            label:'门户与展示',
            items:[
              ['homepage','首页与公告','/molego/admin?tab=homepage','home'],
              ['charter','公约与规范','/molego/admin?tab=charter','book'],
              ['appearance','外观主题','/molego/admin?tab=appearance','palette'],
            ],
          },
          {
            label:'系统',
            items:[['settings','社区设置','/molego/admin?tab=settings','settings']],
          },
        ];
    const flatNav=navGroups.flatMap(g=>g.items);
    const platTabId=activeTab==='market'?'plat_market':activeTab==='admins'?'plat_admins':'plat_overview';
    const defaultTab=mode==='alliance'?(path==='/molego/platform'?platTabId:'overview'):(path.startsWith('/molego/admin/market')?'market':'members');
    const isCreateSubpage=mode==='alliance'&&activeTab==='create'&&platform;
    const currentTab=path==='/molego/platform'?platTabId:(isCreateSubpage?'overview':(flatNav.some(([id])=>id===activeTab)?activeTab:defaultTab));
    const currentSectionTitle=isCreateSubpage?'创建联盟':(flatNav.find(([id])=>id===currentTab)?.[1]||title);
    const navHtml=navGroups.map(g=>`<div class="admin-nav-section"><span class="admin-nav-label">${esc(g.label)}</span><div class="nav-group">${g.items.filter(([id])=>!features||!['orders','market'].includes(id)||features.includes(id==='orders'?'commission':'market')).map(([id,label,href,glyph])=>`<a href="${esc(href)}"${currentTab===id?' aria-current="page"':''}>${icon(glyph)}<span>${esc(label)}</span></a>`).join('')}</div></div>`).join('');
    const scopeTitle=mode==='alliance'?(platform?'联盟控制中心':(community.allianceName||'MoleGo 联盟')):name;
    const scopeSub=mode==='alliance'?(platform?'多联盟与平台治理':'联盟运营工作台'):(domain||'当前社区节点');
    const contextCard=mode==='alliance'
      ? `<div class="admin-scope-card" title="${esc(scopeTitle+' · '+scopeSub)}"><span class="admin-scope-icon">${icon('network')}</span><span class="admin-scope-copy"><b>${esc(scopeTitle)}</b><span>${esc(scopeSub)}</span></span></div>`
      : `<div class="admin-scope-card" title="${esc(scopeTitle+' · '+scopeSub)}">${communitySeal({name,domain},'seal art-atelier admin-scope-seal')}<span class="admin-scope-copy"><b>${esc(scopeTitle)}</b><span>${esc(scopeSub)}</span></span></div>`;
    const switchLink=mode==='alliance'
      ? (manage?`<a class="admin-util-link" href="/molego/admin">${icon('settings')}<span>社区后台</span></a>`:'')
      : (allianceAdmin||platform?`<a class="admin-util-link" href="/molego/alliance">${icon('network')}<span>联盟后台</span></a>`:'');
    const adminSidebar=`<aside class="sidebar admin-sidebar" id="navigation">
      <div class="admin-brand-row"><a class="brandmark" href="${mode==='alliance'?'/molego/alliance':'/molego/admin'}" aria-label="MoleGo ${consoleLabel}">${brandSymbol('brand-symbol')}<strong>MoleGo</strong><span class="admin-mode-pill">${consoleLabel}</span></a></div>
      ${contextCard}
      <nav aria-label="${consoleLabel}导航">
        <div class="admin-nav-groups">${navHtml}</div>
        <div class="nav-group nav-secondary">
          ${switchLink}
          <a class="admin-util-link" href="/molego/community">${icon('home')}<span>返回社区前台</span></a>
        </div>
      </nav>
      <div class="sidefoot"><a class="side-account" href="/molego/me">${avatar(member,'mini-avatar')}
        <span class="side-account-copy"><span class="side-account-head"><b>${esc(member.name)}</b></span><small>${esc(identity?.email||'管理员')}</small></span>${icon('chevron')}</a>
      </div>
    </aside>`;
    return `<div class="admin-standalone-shell" data-console-mode="${mode}"><a class="live-skip" href="#main-content">跳到主要内容</a>${adminSidebar}
      <button class="live-nav-scrim" data-live-nav-close hidden aria-label="收起后台导航"></button>
      <div class="shell"><header class="top admin-topbar"><button type="button" class="mobile-nav" data-live-nav aria-controls="navigation" aria-expanded="false" aria-label="展开后台导航">${icon('menu')}</button>
        <div class="crumb"><span class="admin-crumb-badge">${consoleLabel}</span><i aria-hidden="true">/</i><b>${esc(currentSectionTitle)}</b></div>
        <div class="top-tools">${profile}</div></header>
        <main id="main-content" class="content workspace live-workspace admin-main" tabindex="-1">${body}</main>
      </div></div>`;
  }
  const item=(href,label,glyph,currentPath=href,badge=0,extraClass='')=>{
    if(features&&!features.includes('commission')&&['board','showcase','workspaces','todos'].includes(href.split('/').pop()))return '';
    const current=path===currentPath
      || (href==='/molego/board'&&path.startsWith('/molego/demands/'))
      || (href==='/molego/showcase'&&path==='/molego/network/showcase')
      || (href==='/molego/market'&&(path.startsWith('/molego/market/')))
      || (href==='/molego/friends'&&path==='/molego/network/apply')
      || (href==='/molego/members'&&path.startsWith('/molego/members/'))
      || (href==='/molego/workspaces'&&path.startsWith('/molego/workspaces/'))
      || (currentPath==='/molego/me?tab=access'&&path==='/molego/me'&&activeTab==='access');
    return `<a${extraClass?' class="'+esc(extraClass)+'"':''} href="${esc(href)}"${current?' aria-current="page"':''}>${icon(glyph)}<span>${esc(label)}</span>${badge>0?'<span class="nav-count-badge" aria-label="'+badge+' 项待处理">'+badge+'</span>':''}</a>`;
  };
  const sidebar=`<aside class="sidebar" id="navigation">
    <a class="brandmark" href="/molego/community" aria-label="MoleGo 社区首页">${brandSymbol('brand-symbol')}<strong>MoleGo</strong><span>社区网络</span></a>
    <a class="instance" href="/molego/community" aria-label="${esc('进入 '+name+' 社区首页')}" title="${esc(name+(domain?' · '+domain:''))}">${communitySeal({name,domain},'seal art-atelier')}<span class="instance-copy"><b class="instance-name">${esc(name)}</b><span class="instance-sub">当前社区 · 首页</span></span>${icon('chevron')}</a>
    <nav aria-label="社区导航">
      <div class="nav-group nav-primary">
        ${item('/molego/community','社区首页','home')}
        ${item('/molego/showcase','精选展示','spark')}
        ${item('/molego/board','委托广场','board')}
        ${identity&&role!=='account'?'<div class="nav-divider" aria-hidden="true"></div>'+item('/molego/workspaces','协作空间','message')+item('/molego/todos','我的待办','bell','/molego/todos',todosCount):''}
        ${allianceAdmin||platform?'<div class="nav-divider" aria-hidden="true"></div>':''}
        ${allianceAdmin||platform?item('/molego/alliance','联盟后台','network'):''}
      </div>
      <div class="nav-group nav-secondary">
        ${!joined&&role!=='account'?item('/molego/join','加入社区','plus','/molego/join',0,'nav-join'):''}
        ${item('/molego/friends','友好社区','network')}
        ${item('/molego/members','成员名册','people')}
      </div>
    </nav>
    <div class="sidefoot"><a class="side-account" href="${esc(identity?'/molego/me':'/molego/login?role=publisher&next=me')}"${(path==='/molego/login'||path==='/molego/me'||path.startsWith('/molego/account'))?' aria-current="page"':''}>${avatar(member,'mini-avatar')}
      <span class="side-account-copy"><span class="side-account-head"><b>${esc(member.name)}</b></span><small>${identity?'我的后台':'登录与注册'}</small></span>${icon('chevron')}</a>
    </div>
  </aside>`;
  const communityPage=['/molego/community','/molego/communities','/molego/board','/molego/friends','/molego/charter','/molego/notices','/molego/showcase','/molego/network/showcase'].includes(path)||path.startsWith('/molego/demands/')||path.startsWith('/molego/members');
  const searchBtn=`<a class="top-search-btn${path==='/molego/communities'?' is-active':''}" href="/molego/communities" aria-label="社区搜索" title="社区搜索">${icon('search')}</a>`;
  return `<a class="live-skip" href="#main-content">跳到主要内容</a>${sidebar}
    <button class="live-nav-scrim" data-live-nav-close hidden aria-label="收起社区导航"></button>
    <div class="shell"><header class="top"><button type="button" class="mobile-nav" data-live-nav aria-controls="navigation" aria-expanded="false" aria-label="展开社区导航">${icon('menu')}</button>
      <div class="crumb"><span>${esc(name)}</span><i aria-hidden="true">/</i><b>${esc(title)}</b></div><div class="top-tools">${searchBtn}${profile}</div></header>
      <main id="main-content" class="content ${communityPage?'live-community':'workspace live-workspace'}" tabindex="-1">
        <div class="az-meta-strip" role="note" aria-label="社区刊物元信息"><span class="az-meta-left"><i class="az-pulse-dot" aria-hidden="true"></i>当前节点 · ${esc(domain||name)}</span><span class="az-meta-right">${esc(community.allianceName||'独立社区节点')} · <b class="az-star" aria-hidden="true">★</b> MoleGo</span></div>
        ${body}
      </main>
    </div>`;
}
