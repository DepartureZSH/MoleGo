import { displayLabels } from '@ownwe/schema';
import {esc,form,input,orderHeading,showcaseConsent,glyph} from './workbench.mjs';
import {icon} from './ui/icons.mjs';
import {avatar,communitySeal} from './ui/community-components.mjs';
import {pageHeader,tabs,consoleSection,navAction,emptyState,authCard,authActionButtons} from './ui/editorial.mjs';
import {communityThemes} from '../services/core/community-appearance.mjs';
import {randomUUID} from 'node:crypto';
import {runtimePicker} from './ui/runtime-picker.mjs';
const hidden=(k,v)=>'<input type="hidden" name="'+k+'" value="'+esc(v)+'">';

export function communityLoginPage({community,role='publisher',next='me',tab='login',error='',emailValue='',adminMode=''}){
 const activeRole=['publisher','fulfiller','admin'].includes(role)?role:'publisher';
 const resolvedAdminMode=adminMode||(activeRole==='admin'?((next==='alliance'||next.startsWith('alliance?')||next==='platform'||next.startsWith('platform?'))?'alliance':'community'):'');
 const accountOrigin=community.accountOrigin||'';
 const loginHtml=(error?'<p role="alert" class="soft-banner">'+esc(error)+'</p>':'')+
  `<div class="auth-login-modes" role="group" aria-label="登录方式">
    <button type="button" class="auth-mode-btn is-active" data-login-mode="password" aria-pressed="true">密码登录</button>
    <button type="button" class="auth-mode-btn" data-login-mode="code" aria-pressed="false">验证码登录</button>
  </div>
  <form method="post" action="/molego/login" data-login-mode-pane="password" data-login-password-form>
    ${hidden('role',activeRole)}
    ${hidden('next',next)}
    <label>账号邮箱<input type="email" name="email" autocomplete="username" required value="${esc(emailValue)}"></label>
    <label>密码<input type="password" name="password" autocomplete="current-password" required></label>
    ${authActionButtons('login')}
  </form>
  <form method="post" action="/molego/login/verify" data-login-mode-pane="code" data-auth-code-form="login" data-code-endpoint="/molego/login/code" data-complete-endpoint="/molego/login/verify" hidden>
    ${hidden('role',activeRole)}
    ${hidden('next',next)}
    <label>账号邮箱<input type="email" name="email" autocomplete="username" required value="${esc(emailValue)}"></label>
    <div class="auth-code-field">
      <label for="community-login-code">邮箱验证码</label>
      <div class="auth-code-row">
        <input id="community-login-code" type="text" name="code" inputmode="numeric" pattern="\\d{6}" maxlength="6" autocomplete="one-time-code" placeholder="6 位数字验证码" required>
        <button type="button" class="secondary auth-send-code" data-send-verify-code>发送验证码</button>
      </div>
    </div>
    ${authActionButtons('login')}
  </form>`;
 const registerHtml=`<form method="post" action="/molego/register/complete" data-auth-code-form="register" data-code-endpoint="/molego/register/code" data-complete-endpoint="/molego/register/complete">
    <p class="auth-hint">输入本人邮箱获取 6 位验证码，设置昵称和密码后即可完成注册并登录。</p>
    <label>本人邮箱<input type="email" name="email" autocomplete="email" required value="${esc(emailValue)}"></label>
    <div class="auth-code-field">
      <label for="community-reg-code">邮箱验证码</label>
      <div class="auth-code-row">
        <input id="community-reg-code" type="text" name="code" inputmode="numeric" pattern="\\d{6}" maxlength="6" autocomplete="one-time-code" placeholder="6 位数字验证码" required>
        <button type="button" class="secondary auth-send-code" data-send-verify-code>发送验证码</button>
      </div>
    </div>
    <label>昵称<input type="text" name="name" maxlength="80" autocomplete="nickname" placeholder="在社区中展示的名称" required></label>
    <div class="auth-field-pair">
      <label>设置密码<input type="password" name="password" minlength="12" autocomplete="new-password" placeholder="至少 12 位字符" required></label>
      <label>确认密码<input type="password" name="confirmation" minlength="12" autocomplete="new-password" placeholder="再次输入密码" required></label>
    </div>
    ${authActionButtons('register')}
  </form>`;
 const resetHtml=`<form method="post" action="/molego/reset/complete" data-auth-code-form="reset" data-code-endpoint="/molego/reset/code" data-complete-endpoint="/molego/reset/complete">
    <p class="auth-hint">输入账号邮箱获取 6 位验证码，重设密码后原有会话将自动退出。</p>
    <label>账号邮箱<input type="email" name="email" autocomplete="email" required value="${esc(emailValue)}"></label>
    <div class="auth-code-field">
      <label for="community-reset-code">邮箱验证码</label>
      <div class="auth-code-row">
        <input id="community-reset-code" type="text" name="code" inputmode="numeric" pattern="\\d{6}" maxlength="6" autocomplete="one-time-code" placeholder="6 位数字验证码" required>
        <button type="button" class="secondary auth-send-code" data-send-verify-code>发送验证码</button>
      </div>
    </div>
    <div class="auth-field-pair">
      <label>新密码<input type="password" name="password" minlength="12" autocomplete="new-password" placeholder="至少 12 位字符" required></label>
      <label>确认新密码<input type="password" name="confirmation" minlength="12" autocomplete="new-password" placeholder="再次输入新密码" required></label>
    </div>
    ${authActionButtons('reset')}
  </form>`;
 return authCard({activeTab:tab,backHref:'/molego/community',backLabel:'返回社区',community,adminMode:resolvedAdminMode,loginHtml,registerHtml,resetHtml});
}

export function communityJoinPage({community,viewer=null,allied=true,pubState=null,fulState=null,submitted=false}){
 const pubSt=pubState?.status||'outside';
 const fulSt=fulState?.status||'outside';
 const pubReason=pubState?.reason||'';
 const fulReason=fulState?.reason||'';
 const pubGranted=allied&&pubSt==='granted';
 const fulGranted=allied&&fulSt==='granted';
 const pubPending=allied&&pubSt==='pending';
 const fulPending=allied&&fulSt==='pending';
 const canSelectFul=allied&&!fulGranted&&!fulPending;
 const canSelectPub=allied&&!pubGranted&&!pubPending;
 const canSubmit=Boolean(viewer&&(canSelectFul||canSelectPub));
 const stTag=st=>({granted:'已获权',pending:'待审核',declined:'上次未通过',revoked:'资格已撤销'})[st]||'';
 const metaParts=[
  Number(community.memberCount)>0?`${community.memberCount} 位成员`:'',
  community.allianceName||community.domain||'',
 ].filter(Boolean).join(' · ');
 const header=`<div class="join-head">
  <div class="join-head-row">
   <div class="join-head-id">
    ${communitySeal(community,'seal art-atelier join-seal')}
    <div class="join-head-copy">
     <h1>加入 ${esc(community.name)}</h1>
     ${metaParts?`<p class="join-meta">${esc(metaParts)}</p>`:''}
    </div>
   </div>
   <a class="me-head-link join-charter-link" href="/molego/charter"><span>社区公约</span>${icon('arrow')}</a>
  </div>
  ${community.description?`<p class="join-desc">${esc(community.description)}</p>`:''}
 </div>`;
 const banner=submitted?`<p role="status" class="soft-banner join-banner">已提交加入「${esc(community.name)}」的申请，等待社区管理员审核。</p>`:'';
 const roleCard=(roleKey,title,subLabel,desc,st,reason,defaultChecked,isGuest)=>{
  const selectable=!isGuest&&st!=='granted'&&st!=='pending';
  const badge=stTag(st);
  const badgeCls=st==='granted'?' is-granted':st==='pending'?' is-pending':'';
  const glyph=roleKey==='fulfiller'?'spark':'board';
  if(isGuest){
   return `<div class="join-option is-static">
    <div class="join-option-head"><span class="join-option-icon">${icon(glyph)}</span><span class="join-option-role">${esc(subLabel)}</span></div>
    <div class="join-option-body"><strong>${esc(title)}</strong><p>${esc(desc)}</p></div>
   </div>`;
  }
  if(!selectable){
   return `<div class="join-option is-static">
    <div class="join-option-head"><span class="join-option-icon">${icon(glyph)}</span><span class="me-badge${badgeCls}">${esc(badge)}</span></div>
    <div class="join-option-body"><strong>${esc(title)}</strong><p>${esc(desc)}</p></div>
   </div>`;
  }
  return `<label class="join-option is-checkable">
   <input type="checkbox" name="roles[]" value="${roleKey}"${defaultChecked?' checked':''}>
   <div class="join-option-head">
    <span class="join-option-icon">${icon(glyph)}</span>
    <span class="join-option-head-right">${badge?`<span class="me-badge">${esc(badge)}</span>`:''}<span class="join-option-box" aria-hidden="true">${icon('check')}</span></span>
   </div>
   <div class="join-option-body">
    <strong>${esc(title)}</strong>
    <p>${esc(desc)}</p>
    ${reason?'<small class="join-option-note">审核说明：'+esc(reason)+'</small>':''}
   </div>
  </label>`;
 };
 let body='';
 if(!allied){
  body=`<div class="join-state-box"><p>「${esc(community.name)}」正在等待联盟审核，暂未开放成员加入。</p><div class="join-links"><a class="button secondary" href="/molego/community">返回社区首页</a></div></div>`;
 }else if(!viewer){
  body=`<div class="join-body">
   <div class="join-section-label">加入后可参与</div>
   <div class="join-options">
    ${roleCard('fulfiller','承接委托','对接人','响应公开委托，在协作空间推进版本交付并积累信誉。','outside','',false,true)}
    ${roleCard('publisher','发布委托','发布人','发布社区需求、筛选提案并完成交付验收。','outside','',false,true)}
   </div>
  </div>
  <div class="join-foot">
   <p class="join-foot-note">使用统一 MoleGo 账号登录，即可勾选身份一次提交申请。</p>
   <div class="join-foot-actions"><a class="button primary join-submit" href="/molego/login?role=fulfiller&amp;next=join"><span>登录并加入社区</span>${icon('arrow')}</a></div>
  </div>`;
 }else if(pubGranted&&fulGranted){
  body=`<div class="join-state-box is-done"><span class="join-state-icon">${icon('check')}</span><h3>你已是本社区成员</h3><p>你已获得「${esc(community.name)}」的发布与接单资格，可以直接开始协作。</p><div class="join-links"><a class="button primary" href="/molego/board">前往委托广场</a><a class="button secondary" href="/molego/me">进入我的后台</a></div></div>`;
 }else if(!canSubmit){
  body=`<div class="join-body">
   <div class="join-section-label">当前申请进度</div>
   <div class="join-options">
    ${roleCard('fulfiller','承接委托','对接人','响应公开委托，在协作空间推进版本交付并积累信誉。',fulSt,fulReason,false,false)}
    ${roleCard('publisher','发布委托','发布人','发布社区需求、筛选提案并完成交付验收。',pubSt,pubReason,false,false)}
   </div>
  </div>
  <div class="join-foot">
   <p class="join-foot-note">等待「${esc(community.name)}」管理员审核，通过后将在待办中提醒。</p>
   <div class="join-foot-actions"><a class="button secondary" href="/molego/board">先逛逛委托广场</a><a class="me-head-link" href="/molego/me?tab=access"><span>我的社区</span>${icon('arrow')}</a></div>
  </div>`;
 }else{
  const defaultFul=canSelectFul;
  const defaultPub=!canSelectFul&&canSelectPub;
  body=`<form method="post" action="/molego/v1/membership/join" class="join-form">
   ${hidden('key',randomUUID())}
   ${hidden('return_to','/molego/join')}
   <div class="join-body">
    <div class="join-section-label">选择参与身份（可多选，一次提交）</div>
    <div class="join-options">
     ${roleCard('fulfiller','承接委托','对接人','响应公开委托，在协作空间推进版本交付并积累信誉。',fulSt,fulReason,defaultFul,false)}
     ${roleCard('publisher','发布委托','发布人','发布社区需求、筛选提案并完成交付验收。',pubSt,pubReason,defaultPub,false)}
    </div>
   </div>
   <div class="join-foot">
    <p class="join-foot-note">提交后由「${esc(community.name)}」管理员审核，通过即生效。</p>
    <div class="join-foot-actions"><button type="submit" class="primary join-submit">提交加入申请</button></div>
   </div>
  </form>`;
 }
 return `<div class="join-stage"><div class="join-card">${header}${banner}${body}</div></div>`;
}

export function adminConsole({tab='members',community,panels,appearance,alliance=false}){
 const sections=[['members','成员准入','审核发布人与接单资格申请，管理当前社区成员角色。'],['orders','委托治理','巡检本社区委托状态、处理争议并维护社区精选。'],['market','插件市场','为本社区浏览、启用与管理插件、Agent 和委托模板。'],['homepage','首页与公告','维护本社区首页展示内容、简介与最新公告。'],['charter','公约与规范','编辑本社区协作公约、交付规范与成员准则。'],['appearance','外观主题','自定义本社区的视觉主题、圆角风格与排版字体。'],['settings','社区设置','管理友好社区关系、搜域引流规则与结算插件配置。']];
 const activeEntry=sections.find(([id])=>id===tab)||sections[0];
 const active=activeEntry[0];
 const radiusOpts=[['soft','柔和圆角（默认）'],['sharp','锐利出版'],['pill','胶囊轻盈']];
 const fontOpts=[['editorial','衬线刊物（默认）'],['modern','现代无衬线'],['mono','等宽技术']];
 const previewPath=alliance?'/molego/alliance?preview_tpl=':'/molego/community?preview_tpl=';
 const scopeField=alliance?hidden('scope','alliance'):'';
 const styleBar=`<div class="appearance-controls-bar">${form('/admin/appearance','保存排版与圆角',scopeField+hidden('template',appearance.template)+hidden('expected_version',appearance.version)+`<div class="appearance-fields-grid"><label>组件圆角<select name="radius">${radiusOpts.map(([v,l])=>`<option value="${v}"${appearance.radius===v?' selected':''}>${l}</option>`).join('')}</select></label><label>排版字体<select name="font">${fontOpts.map(([v,l])=>`<option value="${v}"${appearance.font===v?' selected':''}>${l}</option>`).join('')}</select></label></div>`,{variant:'secondary'})}</div>`;
 const themePanel=()=>consoleSection(alliance?'联盟界面主题':'社区界面主题','预览仅自己可见。启用后，本实例的前台和后台会一起更新。',styleBar+`<div class="wp-theme-grid">${communityThemes.map(t=>{const activeTheme=appearance.template===t.id;return `<article class="wp-theme-card${activeTheme?' is-active':''}"><a class="wp-theme-preview" href="${previewPath}${t.id}" aria-label="预览${esc(t.name)}"><div class="live-theme-thumb" data-theme="${t.theme}"><span class="live-thumb-rail"></span><span class="live-thumb-cover">MoleGo</span><span class="live-thumb-row"></span><span class="live-thumb-row"></span></div></a><div class="wp-theme-info"><h3>${esc(t.name)}</h3><p>${esc(t.description)}</p><div class="wp-theme-actions">${navAction('实时预览',previewPath+t.id)}${form('/admin/appearance',activeTheme?'当前生效':'启用主题',scopeField+hidden('template',t.id)+hidden('radius',appearance.radius)+hidden('font',appearance.font)+hidden('expected_version',appearance.version),{variant:activeTheme?'secondary':'primary',disabled:activeTheme})}</div></div></article>`}).join('')}</div>`);
 return `<div class="editorial-console">${pageHeader({kicker:alliance?'ALLIANCE CONSOLE':'COMMUNITY CONSOLE · '+community.name,title:activeEntry[1],description:alliance?'选择当前联盟站点的界面风格。':activeEntry[2]})}<div class="console-body" data-console-tab="${active}">${active==='appearance'?themePanel():panels[active]||''}</div></div>`;
}
export function personalConsole({
 tab='overview',
 scope='',
 user,
 activeRole,
 availableRoles=[],
 community,
 membership,
 publisherStatus='outside',
 publisherReason='',
 fulfillerStatus='outside',
 fulfillerReason='',
 allied=true,localAccess=allied,
 publishedOrders=[],
 claimedOrders=[],
 orders=[],
 templates=[],
 workspaces=[],
 todos=[],
 reputation=null,
 notifyState=null,
 relationships=[],
 relationshipsHtml='',
 toolsHtml='',
 notificationHtml='',
 sessions=[],
 saved='',
 error='',
}){
 const sections=[['overview','概览','home'],['tasks','我的委托','board'],['access','我的社区','shield'],['settings','账号与设置','settings']];
 const active=tab==='tools'?'tools':(tab==='workspaces'?'workspaces':(sections.some(([id])=>id===tab)?tab:'overview'));
 const navActive=sections.some(([id])=>id===active)?active:'access';
 const pubGranted=localAccess&&publisherStatus==='granted';
 const fulGranted=localAccess&&fulfillerStatus==='granted';
 const statusLabel=st=>({granted:'已获权',pending:'待审核',declined:'申请未通过',revoked:'资格已撤销',outside:'尚未申请'})[st]||st;
 const formatTime=ts=>ts?new Date(ts).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'—';
 const cleanHost=u=>{try{return new URL(u).host}catch{return u}};
 const clientMeta=c=>({
  publisher:{label:'社区网页',icon:'globe'},
  fulfiller:{label:'社区网页',icon:'globe'},
  admin:{label:'管理会话',icon:'settings'},
  cli:{label:'CLI / 客户端',icon:'layers'},
  account:{label:'账号会话',icon:'shield'},
 })[c]||{label:c,icon:'globe'};
 const returnField=dest=>hidden('return_to',dest);
 const renderPublishedCard=o=>{
  const p='/demands/'+o.id;
  const ver=hidden('expected_version',o.version||1)+returnField('/molego/me?tab=tasks&scope=published');
  let h=orderHeading(o);
  if(o.state==='draft')h+='<div class="issue-actions-row"><a class="button secondary" href="/molego/board/new?draft='+encodeURIComponent(o.id)+'">继续编辑草稿</a>'+form(p+'/publish','确认发布到社区',hidden('expected_version',o.version||1)+returnField('/molego/demands/'+encodeURIComponent(o.id)),{variant:'primary'})+'</div>';
  if(o.state!=='draft')h+='<div class="issue-actions-row"><a class="button secondary" href="/molego/demands/'+encodeURIComponent(o.id)+'">查看委托详情</a>'+(o.state==='accepted'?form(p+'/settle','确认结算',ver,{variant:'primary'}):'')+'</div>';
  if(o.state==='open'&&o.mode==='proposal_bid'){
   for(const r of o.responses||[])h+=form(p+'/award','选定此提案',ver+'<p><strong>'+esc(r.actor_name||r.actor)+'</strong>：'+esc(r.text)+'</p>'+hidden('winner',r.actor),{variant:'primary'});
  }
  if(o.state==='collecting'&&(o.responses||[]).length)h+=form(p+'/review','开始评审并锁定作品',ver+'<p>开始评审后停止接收新作品与版本更新，再确认完整排名。</p>',{variant:'primary'});
  if(o.state==='judging'&&(o.responses||[]).length){
   const rankSelects=o.responses.map((r,idx)=>'<label>第 '+(idx+1)+' 名<select name="ranking[]" aria-label="第 '+(idx+1)+' 名">'+o.responses.map(cand=>'<option value="'+esc(cand.actor)+'"'+(cand.actor===r.actor?' selected':'')+'>'+esc(cand.actor_name||cand.actor)+'</option>').join('')+'</select></label>').join('');
   h+=form(p+'/rank','确认完整排名',ver+o.responses.map(r=>'<p><strong>'+esc(r.actor_name||r.actor)+'</strong> · '+esc(r.text)+'</p>').join('')+'<div class="rank-builder-list">'+rankSelects+'</div>',{variant:'primary'});
  }
  for(const d of o.state==='acceptance'?(o.deliveries||[]).slice(-1):[])h+='<p>'+esc(d.text)+'</p>'+(d.image?'<img alt="交付样稿" src="'+esc(d.image)+'">':'');
  for(const d of [...(o.deliveries||[]),...(o.mode==='bounty'?(o.responses||[]):[])])if(d.folder)h+='<p><a rel="noreferrer" href="'+esc(d.folder)+'">查收交付文件夹</a></p>';
  if(o.state==='acceptance'){
   h+='<div class="issue-actions-row">'+form(p+'/acceptance','验收通过',ver+hidden('decision','approve'),{variant:'primary'})+form(p+'/acceptance','要求修改',ver+hidden('decision','reject')+input('text','修改意见'),{variant:'secondary'})+'</div>';
  }
  if(!(o.responses||[]).length&&['open','collecting','reviewing'].includes(o.state)){
   h+='<details><summary>关闭这张委托</summary><p>关闭后停止招募。</p>'+form(p+'/cancel','确认关闭委托',ver,{variant:'danger'})+'</details>';
  }
  h+=showcaseConsent(o,'publisher');
  return h+'</article>';
 };
 const renderClaimedCard=o=>{
  const p='/demands/'+o.id;
  const ver=hidden('expected_version',o.version||1)+returnField('/molego/me?tab=tasks&scope=claimed');
  const folder=o.sidecar?.core?.deliveryFormats?.includes('folder_bundle')?'<label>交付文件夹链接<input type="url" name="folder" placeholder="https://" required></label>':'';
  let h=orderHeading(o);
  h+='<div class="issue-actions-row"><a class="button secondary" href="/molego/demands/'+encodeURIComponent(o.id)+'">查看委托详情</a></div>';
  if(o.owner===user.sub&&o.state==='in_fulfillment'){
   const lastReview=o.reviews?.at(-1);
   if(lastReview?.note)h+='<section class="review-note"><h3>发布人要求修改</h3><p style="white-space:pre-wrap">'+esc(lastReview.note)+'</p></section>';
   h+=form(p+'/deliveries','提交交付',ver+input('text','交付说明')+folder+'<div class="upload-field"><label><span>样稿图片</span><input type="file" aria-label="样稿图片" accept="image/png,image/jpeg,image/webp" name="image"><span class="file-surface" aria-hidden="true">'+glyph('image','blue')+'<span><strong data-file-name>选择样稿图片</strong><small data-file-info>PNG、JPEG 或 WebP</small></span></span></label><button data-quiet data-file-clear type="button" hidden>移除图片</button></div>',true);
  }
  for(const d of [...(o.deliveries||[]),...(o.responses||[])])if(d.folder)h+='<p><a rel="noreferrer" href="'+esc(d.folder)+'">打开已提交的文件夹</a></p>';
  h+=showcaseConsent(o,'fulfiller');
  return h+'</article>';
 };
 let body='';
 if(active==='overview'){
  const roleBadges=[pubGranted?'发布人':'',fulGranted?'对接人':''].filter(Boolean);
  const statusPill=roleBadges.length
   ? `<a class="me-status-pill is-joined" href="/molego/me?tab=access"><i aria-hidden="true"></i><span>${esc(community.name)} · ${esc(roleBadges.join(' / '))}</span></a>`
   : `<a class="me-status-pill" href="/molego/me?tab=access"><i aria-hidden="true"></i><span>尚未加入 ${esc(community.name)}</span>${icon('chevron')}</a>`;
  const metric=(href,num,label,glyphName)=>`<a class="me-stat-link" href="${href}"><div class="me-stat-top"><span>${esc(label)}</span>${icon(glyphName)}</div><strong>${num}</strong></a>`;
  body=`<div class="me-overview-shell">
   <div class="me-overview-head">
    <div class="me-overview-user">
     ${avatar(user,'avatar avatar-lg')}
     <div class="me-overview-copy">
      <h2>${esc(user.name)}</h2>
      <p>${esc(user.email||community.name)}</p>
     </div>
    </div>
    ${statusPill}
   </div>
   <div class="me-metric-grid">
    ${metric('/molego/me?tab=tasks&amp;scope=published',publishedOrders.length,'我发布的','board')}
    ${metric('/molego/me?tab=tasks&amp;scope=claimed',claimedOrders.length,'我承接的','spark')}
    ${metric('/molego/workspaces',workspaces.length,'协作空间','message')}
    ${metric('/molego/todos',todos.length,'待处理事项','bell')}
   </div>
  </div>`;
 }
 if(active==='tasks'){
  const activeScope=scope==='claimed'||(scope!=='published'&&!publishedOrders.length&&claimedOrders.length)?'claimed':'published';
  const headAction=activeScope==='published'&&pubGranted
   ? `<a class="button primary me-head-cta" href="/molego/board/new">${icon('plus')}<span>发布委托</span></a>`
   : `<a class="me-head-link" href="/molego/board"><span>前往委托广场</span>${icon('arrow')}</a>`;
  const tasksHead=`<div class="me-tasks-head"><div class="me-underline-tabs" role="tablist" aria-label="委托分类"><a class="me-underline-tab${activeScope==='published'?' is-active':''}" role="tab" aria-selected="${activeScope==='published'?'true':'false'}" href="/molego/me?tab=tasks&amp;scope=published"><span>我发布的</span><em>${publishedOrders.length}</em></a><a class="me-underline-tab${activeScope==='claimed'?' is-active':''}" role="tab" aria-selected="${activeScope==='claimed'?'true':'false'}" href="/molego/me?tab=tasks&amp;scope=claimed"><span>我承接的</span><em>${claimedOrders.length}</em></a></div><div class="me-tasks-head-actions">${headAction}</div></div>`;
  const renderScopeMatrix=roleKey=>{
   const isPub=roleKey==='publisher';
   const baseList=relationships.length
    ? relationships
    : [{domain:community.origin,name:community.name,in_alliance:allied,alliance_name:community.allianceName||'',roles:[]}];
   const roleStatus=r=>{
    if(r.domain===community.origin)return isPub?publisherStatus:fulfillerStatus;
    return (r.roles||[]).find(x=>x.role===roleKey)?.status||'outside';
   };
   const relevant=baseList.filter(r=>r.domain===community.origin||roleStatus(r)!=='outside');
   const rank=r=>{
    const st=roleStatus(r);
    if(st==='granted')return r.domain===community.origin?0:1;
    if(r.domain===community.origin)return 2;
    if(st==='pending')return 3;
    return 4;
   };
   const sorted=[...relevant].sort((a,b)=>rank(a)-rank(b));
   const grantedCount=sorted.filter(r=>roleStatus(r)==='granted').length;
   const pendingCount=sorted.filter(r=>roleStatus(r)==='pending').length;
   const summaryPill=grantedCount>0
    ? `<span class="me-badge is-granted">可在 ${grantedCount} 个社区${isPub?'发布':'承接'}</span>`
    : pendingCount>0
      ? `<span class="me-badge is-pending">${pendingCount} 个社区审核中</span>`
      : `<span class="me-badge">暂无${isPub?'发布':'接单'}资格</span>`;
   const rows=sorted.map(r=>{
    const st=roleStatus(r);
    const isCur=r.domain===community.origin;
    const reason=isCur?(isPub?publisherReason:fulfillerReason):'';
    const badgeCls=st==='granted'?' is-granted':st==='pending'?' is-pending':'';
    const badgeText=st==='granted'?(isPub?'可发布':'可承接'):statusLabel(st);
    const dest=isPub?'/molego/board/new':'/molego/board';
    const goHref=isCur?dest:(r.in_alliance?'/molego/auth/handoff?target='+encodeURIComponent(r.domain)+'&next='+encodeURIComponent(dest):r.domain+dest);
    const applyHref=r.in_alliance?'/molego/auth/handoff?target='+encodeURIComponent(r.domain)+'&next='+encodeURIComponent('/molego/me?tab=access'):r.domain+'/molego/me?tab=access';
    let rightEl='';
    if(st==='granted'){
     rightEl=`<a class="me-scope-action" href="${esc(goHref)}"><span>${isPub?'去发布委托':'去广场接单'}</span>${icon('arrow')}</a>`;
    }else if(st==='pending'){
     rightEl=`<span class="me-scope-wait">等待该社区审核</span>`;
    }else if(isCur){
     rightEl=localAccess
      ? `<div class="me-scope-form">${form('/membership/join',isPub?'申请发布资格':'申请接单资格',hidden('role',roleKey)+returnField('/molego/me?tab=tasks&scope='+(isPub?'published':'claimed')),{variant:'secondary'})}</div>`
      : `<span class="me-scope-wait">社区尚未入盟</span>`;
    }else{
     rightEl=`<a class="me-head-link" href="${esc(applyHref)}"><span>前往申请</span>${icon('arrow')}</a>`;
    }
    return `<div class="me-scope-row">
     <div class="me-scope-left">
      ${communitySeal({name:r.name,domain:cleanHost(r.domain)},'seal art-atelier me-rel-seal')}
      <div class="me-scope-copy">
       <div class="me-scope-title"><strong>${esc(r.name)}</strong><span class="me-badge${badgeCls}">${esc(badgeText)}</span>${isCur?'<span class="me-badge">当前社区</span>':''}</div>
       <p>${esc(cleanHost(r.domain))}${r.alliance_name?' · '+esc(r.alliance_name):''}</p>
       ${reason?'<small class="me-scope-reason">审核说明：'+esc(reason)+'</small>':''}
      </div>
     </div>
     <div class="me-scope-right">${rightEl}</div>
    </div>`;
   }).join('');
   return `<div class="me-scope-matrix">
    <div class="me-scope-head">
     <div class="me-scope-head-title"><h3>${isPub?'可在哪里发布':'可在哪里承接'}</h3>${summaryPill}</div>
     <a class="me-head-link" href="/molego/communities"><span>发现更多社区</span>${icon('arrow')}</a>
    </div>
    <div class="me-scope-list">${rows}</div>
   </div>`;
  };
  let panelBody='';
  if(activeScope==='published'){
   const matrix=renderScopeMatrix('publisher');
   if(!pubGranted){
    panelBody=matrix;
   }else{
    const tplStrip=templates.length?`<div class="me-tpl-strip"><span class="me-tpl-label">快捷模板</span><div class="me-tpl-chips">${templates.map(t=>'<a class="preset-chip" href="/molego/board/new?template='+encodeURIComponent(t.slug)+'#draft">'+esc(t.name)+'</a>').join('')}</div></div>`:'';
    panelBody=matrix+tplStrip+(publishedOrders.length?`<div class="me-orders-stack">${publishedOrders.map(renderPublishedCard).join('')}</div>`:emptyState('在「'+community.name+'」还没有发布过委托','从社区模板或空白文稿开始发布第一张委托。','<a class="button primary" href="/molego/board/new"><span>发布委托</span>'+icon('arrow')+'</a>'));
   }
  }else{
   const matrix=renderScopeMatrix('fulfiller');
   if(!fulGranted){
    panelBody=matrix;
   }else{
    const repBar=reputation?`<div class="me-rep-inline"><div class="me-rep-copy"><strong>社区信誉：${esc(reputation.tier)}</strong><span>${reputation.score} 分 · 已验收 ${reputation.completed} 次</span></div>${form('/preferences','保存频率',returnField('/molego/me?tab=tasks&scope=claimed')+'<label>每分钟搜域次数<input type="number" name="limit" min="'+reputation.min+'" max="'+reputation.ceiling+'" value="'+reputation.limit+'" required></label>',{variant:'secondary'})}</div>`:'';
    panelBody=matrix+repBar+(claimedOrders.length?`<div class="me-orders-stack">${claimedOrders.map(renderClaimedCard).join('')}</div>`:emptyState('在「'+community.name+'」还没有承接过委托','去委托广场浏览招募中的公开委托并响应。',navAction('前往委托广场','/molego/board')));
   }
  }
  body=`<div class="me-tasks-shell">${tasksHead}<div class="me-tasks-body">${panelBody}</div></div>`;
 }
 if(active==='workspaces'){
  const recentWs=workspaces.slice(0,6).map(w=>`<article class="admin-order-row"><div class="admin-order-meta"><h3><a href="/molego/workspaces/${encodeURIComponent(w.id)}">${esc(w.title||w.demand_title||'协作空间')}</a></h3><p>${esc(displayLabels.workspaceStates[w.state]||w.state||'进行中')} · ${w.unread||0} 条未读</p></div><div class="admin-order-actions">${navAction('打开协作空间','/molego/workspaces/'+encodeURIComponent(w.id))}</div></article>`).join('');
  const topTodos=todos.slice(0,6).map(t=>`<article class="admin-order-row"><div class="admin-order-meta"><h3>${esc(t.title)}</h3><p>${esc(t.summary||'')}</p></div><div class="admin-order-actions">${t.workspace_id?navAction('去处理','/molego/workspaces/'+encodeURIComponent(t.workspace_id)):navAction('查看待办','/molego/todos')}</div></article>`).join('');
  body=`<section class="console-section"><header class="console-section-head"><div><h2>协作空间摘要</h2><p>最近参与的持续协作空间，支持问题追踪与版本迭代。</p></div>${navAction('全部协作空间（'+workspaces.length+'）','/molego/workspaces')}</header>${recentWs||emptyState('暂无协作空间','发布或响应委托后，这里会展示你的专属协作空间。',navAction('浏览委托广场','/molego/board'))}</section><section class="console-section"><header class="console-section-head"><div><h2>待处理事项（前 6 项）</h2><p>需要你回复、评审或验收的事项。</p></div>${navAction('全部待办（'+todos.length+'）','/molego/todos')}</header>${topTodos||'<p class="empty">当前没有未处理待办。</p>'}</section>`;
 }
 if(active==='access'){
  const qualCard=(roleKey,title,desc,st,reason,glyphName)=>`<div class="me-qual-card"><div class="me-qual-head"><div class="me-qual-title"><span class="me-qual-icon">${icon(glyphName)}</span><strong>${esc(title)}</strong></div><span class="me-badge${st==='granted'?' is-granted':st==='pending'?' is-pending':''}">${esc(statusLabel(st))}</span></div><p>${esc(desc)}</p>${reason?'<small class="me-qual-note">审核说明：'+esc(reason)+'</small>':''}<div class="me-qual-actions">${st==='granted'?`<a class="me-head-link" href="/molego/me?tab=tasks&amp;scope=${roleKey==='publisher'?'published':'claimed'}"><span>${roleKey==='publisher'?'管理发布委托':'查看承接委托'}</span>${icon('arrow')}</a>`:(allied&&st!=='pending'?form('/membership/join','申请'+title,hidden('role',roleKey)+returnField('/molego/me?tab=access'),{variant:'primary'}):'<span class="me-qual-hint">'+(st==='pending'?'已提交申请，等待「'+esc(community.name)+'」管理员审核':'当前社区尚未开放申请')+'</span>')}</div></div>`;
  const leaveBtn=(pubGranted||fulGranted)?`<div class="me-comm-leave">${form('/membership/leave','退出本社区',returnField('/molego/me?tab=access'),{variant:'quiet'})}</div>`:'';
  const relStatus={joined:'已加入',pending:'申请中',browsing:'可浏览'};
  const myRels=relationships.filter(r=>r.domain===community.origin||r.status!=='browsing'||(r.roles||[]).length>0);
  const relList=myRels.length
   ? `<div class="me-rel-list">${myRels.map(r=>{
      const isCur=r.domain===community.origin;
      const visitHref=isCur?'/molego/community':(r.in_alliance?'/molego/auth/handoff?target='+encodeURIComponent(r.domain)+'&next=%2Fmolego%2Fcommunity':r.domain+'/molego/community');
      const pSt=isCur?publisherStatus:((r.roles||[]).find(x=>x.role==='publisher')?.status||'outside');
      const fSt=isCur?fulfillerStatus:((r.roles||[]).find(x=>x.role==='fulfiller')?.status||'outside');
      const rolePills=[
       pSt==='granted'?'<span class="me-badge is-granted">可发布</span>':pSt==='pending'?'<span class="me-badge is-pending">发布待审核</span>':'',
       fSt==='granted'?'<span class="me-badge is-granted">可承接</span>':fSt==='pending'?'<span class="me-badge is-pending">接单待审核</span>':'',
      ].filter(Boolean).join('');
      return `<div class="me-rel-row"><div class="me-rel-info">${communitySeal({name:r.name,domain:cleanHost(r.domain)},'seal art-atelier me-rel-seal')}<div class="me-rel-copy"><div class="me-rel-title"><strong>${esc(r.name)}</strong>${rolePills||`<span class="me-badge">${esc(relStatus[r.status]||r.status)}</span>`}${isCur?'<span class="me-badge">当前节点</span>':''}</div><p>${esc(cleanHost(r.domain))}${r.alliance_name?' · '+esc(r.alliance_name):''}</p></div></div><a class="me-head-link" href="${esc(visitHref)}"><span>${isCur?'进入首页':'访问社区'}</span>${icon('arrow')}</a></div>`;
     }).join('')}</div>`
   : '<p class="me-empty-note">暂无其他关联社区记录，可前往「友好社区」发现更多节点。</p>';
  body=`<div class="me-community-stack">
   <div class="me-comm-card">
    <div class="me-comm-hero">
     <div class="me-comm-identity">
      ${communitySeal(community,'seal art-atelier me-comm-seal')}
      <div>
       <span class="me-comm-eyebrow">${esc(community.allianceName||'独立社区节点')}</span>
       <h2>${esc(community.name)}</h2>
       <p>${esc(community.domain||'')}${reputation?` · 社区信誉 ${esc(reputation.tier)}（${reputation.score} 分 / 已验收 ${reputation.completed} 次）`:''}</p>
      </div>
     </div>
     ${leaveBtn}
    </div>
    <div class="me-qual-grid">
     ${qualCard('publisher','发布资格','发布社区委托、筛选提案、组织赏金评审并完成验收结算。',publisherStatus,publisherReason,'board')}
     ${qualCard('fulfiller','接单资格','响应社区公开委托、进入协作空间交付作品并积累社区信誉。',fulfillerStatus,fulfillerReason,'spark')}
    </div>
   </div>
   <div class="me-rel-card">
    <div class="me-rel-head">
     <div><h3>我与社区的关系</h3><p>汇总当前账号在联盟及友好社区中的加入与申请状态。</p></div>
     <a class="me-head-link" href="/molego/friends"><span>友好社区</span>${icon('arrow')}</a>
    </div>
    ${relList}
   </div>
  </div>`;
 }
 if(active==='tools'){
  body=toolsHtml||consoleSection('工具与授权','插件市场与社区工具管理已迁移至社区后台与联盟控制台。',navAction('返回我的社区','/molego/me?tab=access'));
 }
 if(active==='settings'){
  const savedBanner=({profile:'昵称已保存，将在联盟内各社区同步更新。',session:'已退出所选设备会话。',sessions:'已退出其他所有登录会话。'})[saved]||'';
  const feedbackHtml=(savedBanner?'<p role="status" class="soft-banner">'+esc(savedBanner)+'</p>':'')+(error?'<p role="alert" class="soft-banner live-form-error">'+esc(error)+'</p>':'');
  const otherCount=sessions.filter(s=>!s.current).length;
  const sessionList=sessions.length
   ? `<div class="me-session-list">${sessions.map(s=>{
      const meta=clientMeta(s.client);
      return `<div class="me-session-row"><div class="me-session-left"><span class="me-session-icon">${icon(meta.icon)}</span><div class="me-session-meta"><div class="me-session-title"><strong>${esc(meta.label)}</strong>${s.current?'<span class="me-badge is-granted">当前会话</span>':''}</div><p>${esc(cleanHost(s.community))} · 有效期至 ${esc(formatTime(s.expires))}</p></div></div>${s.current?'':`<form method="post" action="/molego/v1/me/sessions/revoke" class="me-session-revoke">${hidden('session_id',s.id)}<button type="submit" class="me-row-btn">退出</button></form>`}</div>`;
     }).join('')}</div>`
   : '<p class="me-empty-note">暂无其他活跃会话。</p>';
  const revokeOthersForm=otherCount>0?`<form method="post" action="/molego/v1/me/sessions/revoke-others" class="me-revoke-others"><button type="submit" class="secondary">退出其他全部 ${otherCount} 个会话</button></form>`:'';
  body=feedbackHtml+`<div class="me-settings-sheet">
   <div class="me-setting-row">
    <div class="me-setting-intro"><h2>个人资料</h2><p>修改后的昵称将同步展示在你加入的所有社区中。</p></div>
    <div class="me-setting-panel"><form method="post" action="/molego/v1/me/profile" class="me-setting-form"><div class="me-setting-fields"><label>账号邮箱<input type="email" value="${esc(user.email||'')}" disabled></label><label>昵称<input type="text" name="name" maxlength="80" required value="${esc(user.name||'')}"></label></div><div class="me-setting-actions"><button type="submit" class="primary">保存昵称</button></div></form></div>
   </div>
   <div class="me-setting-row">
    <div class="me-setting-intro"><h2>修改密码</h2><p>密码至少 12 个字符；修改成功后需要用新密码重新登录。</p></div>
    <div class="me-setting-panel"><form method="post" action="/molego/v1/me/password" class="me-setting-form"><div class="me-setting-fields"><label>当前密码<input type="password" name="current_password" autocomplete="current-password" required></label><div class="auth-field-pair"><label>新密码<input type="password" name="password" autocomplete="new-password" minlength="12" required></label><label>确认新密码<input type="password" name="confirmation" autocomplete="new-password" minlength="12" required></label></div></div><div class="me-setting-actions"><button type="submit" class="secondary">更新密码</button></div></form></div>
   </div>
   <div class="me-setting-row">
    <div class="me-setting-intro"><h2>已登录设备与会话</h2><p>查看你在各 MoleGo 社区与客户端上的活跃登录状态，可随时单独或批量退出。</p></div>
    <div class="me-setting-panel">${sessionList}${revokeOthersForm}</div>
   </div>
  </div>`+notificationHtml;
 }
 return `<div class="editorial-console">${pageHeader({kicker:'PERSONAL WORKSPACE',title:'我的后台',description:'统一管理我的委托、社区资格与个人账号设置。'})}${tabs(sections.map(([id,label,glyph])=>[id,label,'/molego/me?tab='+id,glyph]),navActive,'我的后台栏目')}<div class="console-body" data-console-tab="${active}">${body}</div></div>`;
}

export function publisherComposer({community,user,templates=[],selectedTemplate,draftOrder=null,payment}){
 const draftTemplate=draftOrder?.sidecar?.template?.id?.split('/').at(-1);
 const selected=templates.find(t=>t.slug===(draftTemplate||selectedTemplate));
 const initial=draftOrder?{title:draftOrder.title,brief:draftOrder.brief,mode:draftOrder.mode,rail:draftOrder.rail,format:draftOrder.sidecar.core.deliveryFormats[0],visibility:draftOrder.sidecar.core.visibility,amount:draftOrder.sidecar.core.budget.amount,runtime:draftOrder.sidecar.core.targetRuntimes}:selected;
 const value=(key,fallback='')=>esc(initial?.[key]??fallback);
 const choice=(name,options,current)=>options.map(([id,title,desc,glyph])=>`<label class="live-choice"><input type="radio" name="${name}" value="${id}"${id===current?' checked':''} required><span>${icon(glyph||'layers')}<b>${title}</b><small>${desc}</small></span></label>`).join('');
 const confirmBox=selected?`<div class="soft-banner"><label><input type="checkbox" name="templateConfirmed" value="yes" required> 我已核对「${esc(selected.name)}」模板的交付条款并确认套用</label></div>`:'';
 const selectedRuntimes=new Set(Array.isArray(initial?.runtime)?initial.runtime:[initial?.runtime||'claude']);
 const budgetFields=`<div class="composer-sheet composer-terms" role="group" aria-label="预算与结算"><div class="composer-terms-grid">
  <div class="composer-term"><label class="composer-term-label" for="composer-budget">声明预算</label><div class="composer-budget-control"><input id="composer-budget" type="number" name="amount" min="1" max="1000000" value="${value('amount','40')}" aria-describedby="composer-budget-hint" required><span>DEMO</span></div><p id="composer-budget-hint" class="composer-term-hint">测试单位，仅用于流程验证。</p></div>
  <div class="composer-term"><label class="composer-term-label" for="composer-rail">结算方式</label><select id="composer-rail" name="rail" aria-describedby="composer-rail-hint"><option value="unmanaged"${initial?.rail!=='managed'?' selected':''}>${esc(displayLabels.rails.unmanaged)}</option>${payment?'<option value="managed"'+(initial?.rail==='managed'?' selected':'')+'>'+esc(displayLabels.rails.managed)+'</option>':''}</select><p id="composer-rail-hint" class="composer-term-hint" data-composer-rail-hint>${initial?.rail==='managed'?'使用模拟托管完成结算，不涉及真实资金。':'由社区按约定完成自管结单。'}</p></div>
 </div></div>`;
 const runtimeField=runtimePicker(selectedRuntimes,draftOrder?.sidecar);
 return `<div class="composer-shell"><header class="composer-topbar"><div class="composer-topbar-left"><a class="composer-back" href="/molego/board">${icon('arrow')}<span>返回委托广场</span></a><span class="composer-sep"></span><span class="composer-site">${communitySeal(community,'seal art-atelier')}<span class="composer-site-copy"><b>${esc(community.name)}</b><small>${esc(community.domain)}</small></span></span></div><div class="composer-status" aria-live="polite"><i class="az-pulse-dot"></i><span>草稿编辑中 · 发布前请核对需求</span></div><div class="composer-topbar-right"><button form="commission-composer-form" type="submit" class="button primary" name="publish" value="yes">确认并发布委托</button></div></header><main class="composer-main"><div class="composer-canvas"><div class="composer-presets"><span class="composer-presets-label">${icon('paper')}委托模板</span><div class="composer-presets-row">${templates.map(t=>'<a class="preset-chip'+(selected?.slug===t.slug?' is-active':'')+'" href="/molego/board/new?template='+encodeURIComponent(t.slug)+'">'+esc(t.name)+'</a>').join('')||'<span>从空白文稿开始</span>'}</div></div><div class="composer-workspace"><form id="commission-composer-form" class="composer-form" action="/molego/v1/compose" method="post" data-live-composer>${hidden('key',randomUUID())}${draftOrder?hidden('draft_id',draftOrder.id)+hidden('expected_version',draftOrder.version||1):''}${selected?hidden('template',selected.slug):''}${confirmBox}<section class="composer-section"><div class="az-sec-rule"><span class="az-roman">I.</span><span class="az-rule-line"></span><span class="az-kicker">COMMISSION MANUSCRIPT · 委托文稿</span></div><div class="composer-sheet"><div class="composer-field-block"><label class="composer-editor-label" for="composer-title">委托标题</label><input id="composer-title" class="composer-title-input" name="title" value="${value('title')}" maxlength="120" required placeholder="用一句话说明希望完成的事"></div><div class="composer-field-block"><label class="composer-editor-label" for="composer-brief">委托说明与验收标准</label><textarea id="composer-brief" class="composer-brief-input" name="brief" maxlength="1500" required rows="10" placeholder="项目背景、交付清单和验收标准">${value('brief')}</textarea></div></div></section><section class="composer-section"><div class="az-sec-rule"><span class="az-roman">II.</span><span class="az-rule-line"></span><span class="az-kicker">COLLABORATION RULES · 协作约定</span></div><fieldset class="live-choice-field"><legend>交付模式</legend><div class="live-choice-grid">${choice('mode',[['fcfs','先到先得','首位确认的成员直接开工','pin'],['proposal_bid','提案竞标','先收集方案，再由发布人选人','paper'],['bounty','赏金竞赛','征集作品并按完整排名验收','layers']],initial?.mode||'fcfs')}</div></fieldset><fieldset class="live-choice-field"><legend>交付格式</legend><div class="live-choice-grid is-two">${choice('format',[['qa_thread','图文','说明、截图与逐版讨论','message'],['folder_bundle','文件夹','源文件、预览稿与目录说明','folder']],initial?.format||'qa_thread')}</div></fieldset><fieldset class="live-choice-field"><legend>可见范围</legend><div class="live-choice-grid is-two">${choice('visibility',[['public_community','公开','公开展示于委托广场，所有成员均可浏览与响应','globe'],['participants_only','私有','仅发布人与参与协作双方可见，不向无关访客公开','lock']],initial?.visibility||'public_community')}</div></fieldset>${budgetFields}${runtimeField}</section><footer class="composer-submit-bar"><p>发布后公开至本社区委托广场。有人响应后，按原交付模式走完此单。</p><div><button type="submit" class="button secondary" name="publish" value="no">保存草稿</button><button type="submit" class="button primary" name="publish" value="yes">确认并发布委托</button></div></footer></form><aside class="composer-sidebar"><section class="composer-preview-card"><span class="ugc-kicker">LIVE PREVIEW · 委托预览</span><h2 data-preview-title>你的委托标题</h2><p data-preview-brief>填写清楚背景、交付清单与验收标准。</p><div class="detail-author">${avatar(user)}<div><small>发布人</small><strong>${esc(user.name)}</strong></div></div><div class="budget"><strong data-preview-amount>40</strong><small>DEMO</small></div></section><section class="composer-tip-card"><h3>发布前核对</h3><ul><li>说明要完成什么</li><li>列出需要交付的文件</li><li>写明通过验收的标准</li></ul></section></aside></div></div></main></div>`;
}
