import { displayLabels } from '@ownwe/schema';
import {form} from './workbench.mjs';
import {icon} from './ui/icons.mjs';
import {brandSymbol} from './ui/brand.mjs';
import {esc,avatar,communitySeal,commissionCard,orderPublishedAt,formatPublishTime,formatBudget} from './ui/community-components.mjs';
import {cover,chapter,navAction,emptyState,pageHeader,tabs,showcaseWorkCard,showcaseCoverUrl} from './ui/editorial.mjs';

const modes = displayLabels.modes;
const states = displayLabels.orderStates;
const formats = displayLabels.formats;
const visibilities = displayLabels.visibilities || { public_community: '公开', participants_only: '私有' };
const rails = displayLabels.rails;
const wsStates = displayLabels.workspaceStates;
const formatMeta = {
  qa_thread: { label: formats.qa_thread || '图文', code: 'qa_thread', glyph: 'message' },
  folder_bundle: { label: formats.folder_bundle || '文件夹', code: 'folder_bundle', glyph: 'folder' },
};
export function commissionBucket(state){
  if(['cancelled','expired'].includes(state))return 'closed';
  if(['settled','closed_unmanaged'].includes(state))return 'done';
  return ['open','collecting'].includes(state)?'open':'working';
}
const action=(href,label,primary=false)=>`<a class="button ${primary?'primary':''}" href="${esc(href)}">${esc(label)}${icon('arrow')}</a>`;
function cards(orders,featuredIds=new Set()){
 return orders.map((o,index)=>{
  const fmtId=o.sidecar?.core?.deliveryFormats?.[0]||'qa_thread';
  const fmt=formatMeta[fmtId]||formatMeta.qa_thread;
  const visId=o.sidecar?.core?.visibility==='participants_only'?'participants_only':'public_community';
  return commissionCard({...o,href:'/molego/demands/'+encodeURIComponent(o.id),
   bucket:commissionBucket(o.state),stateLabel:states[o.state]||o.state,modeLabel:modes[o.mode],
   formatLabel:fmt.label,formatGlyph:fmt.glyph,responseCount:o.responses?.length||0,
   visibility:visId,visibilityLabel:visibilities[visId]||(visId==='participants_only'?'私有':'公开'),
   featured:featuredIds.has(o.id),
   budget:o.sidecar.core.budget.amount,unit:o.sidecar.core.budget.unit,index:index+1});
 }).join('');
}
const empty=(title,note,href,label)=>`<div class="board-empty"><span class="empty-icon">${icon('search')}</span><h3>${esc(title)}</h3><p>${esc(note)}</p>${action(href,label)}</div>`;
function friendCards(friends){
 return friends.map(f=>`<a class="live-friend" href="/molego/visit?domain=${encodeURIComponent(f.domain)}">
   ${communitySeal(f,'friend-art art-atelier')}
   <span class="friend-copy"><strong>${esc(f.name)}</strong><small>${esc(new URL(f.domain).host)}</small></span>
   ${f.alliance_name?'<span class="cap-tag">'+esc(f.alliance_name)+'</span>':''}${icon('chevron')}</a>`).join('');
}
export function communityBoard({orders,showcases=[],query='',state='all',mode='all',format='all',visibility='all'}){
 const featuredIds=new Set(showcases.map(s=>s.id));
 const options=[['all','全部'],['open','招募中'],['working','进行中'],['done','已完成'],['closed','已关闭']];
 const active=state==='featured'?'featured':(options.some(([k])=>k===state)?state:'all');
 const activeMode=mode in modes?mode:'all';
 const activeFormat=format in formats?format:'all';
 const activeVisibility=visibility in visibilities?visibility:'all';
 const orderFormat=o=>o.sidecar?.core?.deliveryFormats?.[0]||'qa_thread';
 const orderVisibility=o=>o.sidecar?.core?.visibility==='participants_only'?'participants_only':'public_community';
 const qLower=query.trim().toLowerCase();
 const filtered=orders.filter(o=>
  (active==='all'||(active==='featured'?featuredIds.has(o.id):commissionBucket(o.state)===active))&&
  (activeMode==='all'||o.mode===activeMode)&&
  (activeFormat==='all'||orderFormat(o)===activeFormat)&&
  (activeVisibility==='all'||orderVisibility(o)===activeVisibility)&&
  (!qLower||(o.title+' '+o.brief+' '+(o.author?.name||'')).toLowerCase().includes(qLower))
 );
 return `<section class="live-board" data-live-board><div class="section-head"><div><h1>委托广场</h1><p class="live-note">浏览本社区的委托，按状态、可见范围、交付模式、交付格式与关键词即时筛选。</p></div>${action('/molego/board/new','发布委托',true)}</div>
 <div class="filters live-filters"><form method="get" action="/molego/board" role="group" aria-label="委托状态筛选"><input type="hidden" name="q" value="${esc(query)}"><input type="hidden" name="mode" value="${esc(activeMode)}"><input type="hidden" name="format" value="${esc(activeFormat)}"><input type="hidden" name="visibility" value="${esc(activeVisibility)}">
 ${options.map(([k,label])=>`<button type="submit" name="state" value="${k}" aria-pressed="${k===active}">${label}</button>`).join('')}</form>
 <form class="live-search" method="get" action="/molego/board"><input type="hidden" name="state" value="${esc(active)}"><select name="visibility" aria-label="按可见范围筛选"><option value="all">可见性</option>${[['public_community',visibilities.public_community],['participants_only',visibilities.participants_only]].map(([id,label])=>'<option value="'+id+'"'+(activeVisibility===id?' selected':'')+'>'+label+'</option>').join('')}</select><select name="mode" aria-label="按交付模式筛选"><option value="all">交付模式</option>${Object.entries(modes).map(([id,label])=>'<option value="'+id+'"'+(activeMode===id?' selected':'')+'>'+label+'</option>').join('')}</select><select name="format" aria-label="按交付格式筛选"><option value="all">交付格式</option>${[['qa_thread',formats.qa_thread],['folder_bundle',formats.folder_bundle]].map(([id,label])=>'<option value="'+id+'"'+(activeFormat===id?' selected':'')+'>'+label+'</option>').join('')}</select><div class="live-search-box"><label class="search">${icon('search')}<input name="q" type="search" aria-label="搜索委托" placeholder="搜索委托" value="${esc(query)}"></label></div></form>
 </div><div class="order-list is-atelier">${filtered.length?cards(filtered,featuredIds):empty('没有符合条件的委托',activeVisibility==='participants_only'?'当前暂无对你可见的私有委托（私有委托仅对登录后的参与双方显示）。':(query?'试试其他关键词，或清除当前筛选。':'可以查看其他状态、可见范围或交付格式，或发布一张新委托。'),'/molego/board','查看全部委托')}</div></section>`;
}
export function communityFriends({friends}){
 return `<section class="live-directory"><div class="section-head"><div><h1>友好社区</h1><p class="live-note">由本社区维护的邻里目录</p></div></div>
 ${friends.length?'<div class="live-friend-grid">'+friendCards(friends)+'</div>':empty('尚未添加友好社区','社区维护者可以在后台添加友好社区链接。','/molego/community','返回社区首页')}</section>`;
}
export function communitySearch({communities=[],query='',scope='all'}){
 const scopes=[['all','全部社区'],['alliance','同盟社区'],['friends','友好社区']];
 const activeScope=scopes.some(([k])=>k===scope)?scope:'all';
 const q=query.trim().toLowerCase();
 const filtered=communities.filter(c=>
  (activeScope==='all'||(activeScope==='alliance'?c.inAlliance:c.isFriend))&&
  (!q||[c.name,c.description||'',c.host||'',c.allianceName||''].join(' ').toLowerCase().includes(q))
 );
 const cardsHtml=filtered.map(c=>`<article class="community-search-card${c.current?' is-current':''}">
  <div class="community-search-head">
   ${communitySeal({name:c.name,domain:c.host||c.domain},'seal art-atelier')}
   <div class="community-search-title">
    <div class="community-search-row"><h2>${esc(c.name)}</h2>${c.current?'<span class="pill open">当前社区</span>':''}${c.allianceName?'<span class="cap-tag">'+esc(c.allianceName)+'</span>':(c.inAlliance?'<span class="cap-tag">同盟节点</span>':'')}${c.isFriend?'<span class="cap-tag">友好邻里</span>':''}</div>
    <span class="community-search-host">${esc(c.host||c.domain)}</span>
   </div>
  </div>
  ${c.description?`<p class="community-search-desc">${esc(c.description)}</p>`:''}
  <div class="community-search-foot">
   <span class="community-search-meta">${icon('people')}<span>${c.memberCount>0?c.memberCount+' 位成员':'公开社区节点'}</span></span>
   ${c.current?`<a class="button" href="/molego/community">返回本社区首页${icon('arrow')}</a>`:`<a class="button primary" href="${esc(c.href)}">进入社区${icon('arrow')}</a>`}
  </div>
 </article>`).join('');
 const clearHref='/molego/communities'+(activeScope!=='all'?'?scope='+encodeURIComponent(activeScope):'');
 return `<section class="community-search-page">
 <header class="community-search-hero">
  <div class="community-search-brand">${brandSymbol('community-search-logo')}<h1>MoleGo</h1><span class="community-search-sub">社区搜索</span></div>
  <form class="community-search-bar" method="get" action="/molego/communities" role="search" aria-label="搜索社区">
   <input type="hidden" name="scope" value="${esc(activeScope)}">
   <span class="community-search-icon" aria-hidden="true">${icon('search')}</span>
   <input type="search" name="q" value="${esc(query)}" aria-label="搜索社区" placeholder="搜索社区名称、简介或域名…" autocomplete="off"${!q?' autofocus':''}>
   ${q?`<a class="community-search-clear" href="${esc(clearHref)}" aria-label="清空搜索" title="清空搜索">${icon('close')}</a>`:''}
   <button type="submit" class="button primary community-search-submit">搜索</button>
  </form>
  <div class="community-search-scopes">
   <form method="get" action="/molego/communities" role="group" aria-label="社区范围筛选"><input type="hidden" name="q" value="${esc(query)}">${scopes.map(([k,label])=>`<button type="submit" name="scope" value="${k}" aria-pressed="${k===activeScope}">${label}</button>`).join('')}</form>
   <a class="community-search-apply" href="/molego/network/apply">申请加入联盟${icon('arrow')}</a>
  </div>
 </header>
 <div class="community-search-results-bar"><span>${q?`找到 ${filtered.length} 个匹配社区`:`共 ${filtered.length} 个可访问社区`}</span></div>
 ${filtered.length?`<div class="community-search-grid">${cardsHtml}</div>`:emptyState('没有找到匹配的社区',q?'试试更换关键词，或切换社区范围筛选。':'当前筛选条件下暂无社区节点。',navAction('查看全部社区','/molego/communities'))}</section>`;
}
export function communityCharter(community){
 const sections=[['charter','社区公约'],['delivery','交付约定']].filter(([field])=>community[field]);
 return `<div class="live-reading"><a class="nav-action" href="/molego/community">${icon('arrow')}返回社区首页</a><h1>社区公约与交付约定</h1>
 ${sections.length?sections.map(([field,title])=>'<section class="live-reading-card"><h2>'+title+'</h2><p>'+esc(community[field])+'</p></section>').join(''):empty('社区约定正在整理中','公开后可在这里阅读。','/molego/community','返回社区首页')}</div>`;
}
function detailLightboxDialog(){
 return `<dialog id="work-lightbox" class="work-modal" aria-labelledby="work-modal-title">
  <div class="modal-head"><div><div class="work-modal-badges"><span class="pill open" id="work-modal-source"></span><span class="work-modal-meta" id="work-modal-meta"></span></div><h2 id="work-modal-title"></h2></div><button type="button" class="modal-close" data-close-work aria-label="关闭预览">${icon('close')}</button></div>
  <div class="work-modal-stage"><img id="work-modal-img" src="" alt=""></div>
  <div class="work-modal-copy"><p id="work-modal-summary"></p><div class="work-tags" id="work-modal-tags"></div></div>
  <div class="modal-foot"><a class="button" id="work-modal-creator" href="#" hidden></a><div class="modal-foot-right"><button type="button" class="button primary" data-close-work>关闭</button></div></div>
 </dialog>`;
}
function renderDetailDeliveryCard(card){
 const fmt=formatMeta[card.format]||formatMeta.qa_thread;
 const tags=(card.tags||[]).slice(0,4);
 const meta=[card.year,fmt.label+'交付',card.modeLabel].filter(Boolean).join(' · ');
 const creator=card.creator;
 const creatorHref=creator?.handle?'/molego/members/'+encodeURIComponent(creator.handle):'';
 const openAttrs=imgSrc=>`data-open-work data-work-title="${esc(card.title)}" data-work-cover="${esc(imgSrc)}" data-work-meta="${esc(meta)}" data-work-summary="${esc(card.summary||'')}" data-work-source="${esc(fmt.label+' · '+card.badgeText)}" data-work-tags="${esc(tags.join(','))}" data-work-creator-name="${esc(creator?.name||'')}" data-work-creator-href="${esc(creatorHref)}"`;
 const headHtml=`<div class="delivery-card-head"><div class="delivery-card-badges"><span class="delivery-format-pill is-${esc(fmt.code)}">${icon(fmt.glyph)}${esc(fmt.label)}交付</span><span class="pill ${card.verified?'open':'working'}">${card.verified?icon('award'):''}${esc(card.badgeText)}</span></div>${card.year||card.modeLabel?`<span class="work-kicker">${esc([card.year,card.modeLabel].filter(Boolean).join(' · '))}</span>`:''}</div>`;
 let bodyHtml='',footActions='';
 if(fmt.code==='folder_bundle'){
  const refBar=card.folderUrl
   ? `<div class="delivery-ref-bar"><span class="delivery-ref-label">${icon('folder')}源文件下载链接</span><span class="delivery-mono">${esc(card.folderUrl)}</span><button type="button" class="delivery-copy-btn" data-copy-handle="${esc(card.folderUrl)}">${icon('copy')}<span>复制链接</span></button></div>`
   : `<div class="delivery-ref-bar is-locked"><span class="delivery-ref-label">${icon('lock')}源文件链接权限保护</span><span class="delivery-lock-note">原始交付目录链接与包内文件清单仅对参与双方可见</span></div>`;
  bodyHtml=`<div class="delivery-format-body${card.cover?' delivery-qa-layout has-media':''}"><div class="delivery-qa-copy"><h3>${esc(card.title)}</h3><p class="delivery-prose">${esc(card.summary||'')}</p>${refBar}</div>${card.cover?`<button type="button" class="delivery-qa-thumb" ${openAttrs(card.cover)} aria-label="放大查验展示图样：${esc(card.title)}"><img src="${esc(card.cover)}" alt="${esc(card.title)}" loading="lazy"><span class="qa-thumb-cap">点击放大</span></button>`:''}</div>`;
  footActions=(card.folderUrl?`<a class="delivery-inspect-btn" href="${esc(card.folderUrl)}" target="_blank" rel="noopener noreferrer">${icon('external')}<span>打开源文件链接</span></a>`:'')+(card.cover?`<button type="button" class="delivery-inspect-btn" ${openAttrs(card.cover)}><span>查验展示大图</span>${icon('arrow')}</button>`:'');
 }else{
  bodyHtml=`<div class="delivery-format-body delivery-qa-layout${card.cover?' has-media':''}"><div class="delivery-qa-copy"><h3>${esc(card.title)}</h3><p class="delivery-prose">${esc(card.summary||'')}</p></div>${card.cover?`<button type="button" class="delivery-qa-thumb" ${openAttrs(card.cover)} aria-label="放大查验交付图样：${esc(card.title)}"><img src="${esc(card.cover)}" alt="${esc(card.title)}" loading="lazy"><span class="qa-thumb-cap">点击放大</span></button>`:''}</div>`;
  footActions=card.cover?`<button type="button" class="delivery-inspect-btn" ${openAttrs(card.cover)}><span>查验附件大图</span>${icon('arrow')}</button>`:'';
 }
 const creatorHtml=creator
  ? (creatorHref
    ? `<a class="work-creator" href="${esc(creatorHref)}">${avatar(creator,'mini-avatar')}<span>${esc(creator.name)}</span>${creator.handle?'<small>@'+esc(creator.handle)+'</small>':''}</a>`
    : `<span class="work-creator">${avatar(creator,'mini-avatar')}<span>${esc(creator.name)}</span></span>`)
  : '<span></span>';
 return `<article class="detail-delivery-card delivery-card-v2 is-format-${esc(fmt.code)}">${headHtml}${bodyHtml}<div class="delivery-card-foot">${creatorHtml}<div class="delivery-foot-actions">${footActions}</div></div></article>`;
}
export function communityDetail({order,author,creator=null,viewer,community={},featured=false,showcaseIndex=-1,canManage=false,canRespond=false,actorName=()=>'社区成员',referral=null,workspaces=[]}){
 const done=['settled','closed_unmanaged','cancelled','expired'].includes(order.state);
 const settled=['accepted','settled','closed_unmanaged'].includes(order.state);
 const owner=Boolean(viewer?.sub&&viewer.sub===order.publisher);
 const fulfiller=Boolean(viewer?.sub&&viewer.sub===order.owner);
 const participant=owner||fulfiller||workspaces.length>0;
 const href=owner?'/molego/me?tab=tasks&scope=published#task-'+order.id:(viewer?'/molego/me?tab=tasks&scope=claimed#task-'+order.id:'/molego/login?role=fulfiller&next='+encodeURIComponent('demands/'+order.id));
 const fmtId=order.sidecar?.core?.deliveryFormats?.[0]||'qa_thread';
 const fmt=formatMeta[fmtId]||formatMeta.qa_thread;
 const modeLabel=modes[order.mode]||order.mode;
 const stateLabel=states[order.state]||order.state;
 const railLabel=rails[order.rail]||'社区自管结算';
 const publishedIso=orderPublishedAt(order);
 const createdText=formatPublishTime(publishedIso);
 const year=publishedIso&&Number.isFinite(Date.parse(publishedIso))?String(new Date(publishedIso).getFullYear()):'2026';
 const authorHref=author.handle?'/molego/members/'+encodeURIComponent(author.handle):'';
 const authorMeta=author.handle&&community.domain?`@${author.handle}@${community.domain}`:(author.handle?'@'+author.handle:community.domain||'');
 const authorBlock=authorHref
  ? `<a class="detail-author detail-author-link" href="${esc(authorHref)}">${avatar(author)}<dl><dt>发布人</dt><dd>${esc(author.name)}</dd>${authorMeta?'<dd class="detail-author-handle">'+esc(authorMeta)+'</dd>':''}</dl><span class="detail-author-cta">查看主页 ${icon('chevron')}</span></a>`
  : `<div class="detail-author">${avatar(author)}<dl><dt>发布人</dt><dd>${esc(author.name)}</dd></dl></div>`;
 const isPrivate=order.sidecar?.core?.visibility==='participants_only';
 const specStrip=`<dl class="detail-spec-strip"><div><dt>可见范围</dt><dd>${isPrivate?'私有（仅参与方可见）':'公开'}</dd></div><div><dt>交付模式</dt><dd>${esc(modeLabel)}</dd></div><div><dt>交付格式</dt><dd>${esc(fmt.label)}</dd></div><div><dt>结算方式</dt><dd>${esc(railLabel)}</dd></div><div><dt>当前响应</dt><dd>${order.responses?.length||0} 条</dd></div>${createdText?'<div><dt>发布时间</dt><dd>'+esc(createdText)+'</dd></div>':''}</dl>`;

 // Build delivery cards strictly respecting R2 privacy rules:
 // - Participants (publisher/owner) may inspect real submitted deliveries & private folder links.
 // - Non-participants on featured showcases only see safe public certification + gallery visual (NEVER private folder URLs or uncurated private text).
 const showcaseCover=featured?showcaseCoverUrl(order,showcaseIndex):'';
 const deliveryCards=[];
 if(participant&&(order.deliveries?.length||0)>0){
  order.deliveries.forEach((d,idx)=>{
   const dFmt=d.folder?'folder_bundle':fmt.code;
   deliveryCards.push({
    title:`${order.title} · 交付成果 #${idx+1}`,
    format:dFmt,
    folderUrl:d.folder||'',
    summary:d.text||'已提交委托交付内容。',
    cover:d.image||(featured&&idx===order.deliveries.length-1?showcaseCover:''),
    year,
    modeLabel,
    creator,
    verified:featured||settled,
    badgeText:featured?'社区交付认证':settled?'已验收交付':'已提交交付',
    tags:[modeLabel,settled?'已验收':'待验收',dFmt==='folder_bundle'?'文件夹交付':'图文交付'],
   });
  });
 }else if(participant&&order.mode==='bounty'&&order.owner&&order.responses?.length){
  const winEntry=order.responses.find(r=>r.actor===order.owner);
  if(winEntry){
   const dFmt=winEntry.folder?'folder_bundle':fmt.code;
   deliveryCards.push({
    title:`${order.title} · 优胜入围交付`,
    format:dFmt,
    folderUrl:winEntry.folder||'',
    summary:winEntry.text||'已提交赏金优胜方案。',
    cover:featured?showcaseCover:'',
    year,
    modeLabel,
    creator,
    verified:featured||settled,
    badgeText:featured?'社区交付认证':'优胜交付',
    tags:[modeLabel,'赏金优胜',dFmt==='folder_bundle'?'文件夹交付':'图文交付'],
   });
  }
 }else if(featured){
  deliveryCards.push({
   title:`${order.title} · 公开精选交付`,
   format:fmt.code,
   folderUrl:'',
   summary:fmt.code==='folder_bundle'
    ? '本委托已按文件夹包形式完成交付并通过发布人验收，经发布人与创作者双方公开授权入选本社区精选作品展。'
    : '本委托已按图文形式完成交付并通过发布人验收，经发布人与创作者双方公开授权入选本社区精选作品展。',
   cover:showcaseCover,
   year,
   modeLabel,
   creator,
   verified:true,
   badgeText:'社区交付认证',
   tags:[modeLabel,fmt.label+'交付','已验收精选'],
  });
 }

 const deliveriesTitle=featured&&!participant
  ? `公开交付成果（${deliveryCards.length}）`
  : featured
    ? `公开与交付成果（${deliveryCards.length}）`
    : `交付成果记录（${deliveryCards.length}）`;
 const deliveriesSub=featured
  ? `按本委托约定交付格式（${fmt.label}交付）呈现经双方公开授权的交付产物${participant?'（你作为参与方可查看完整交付说明与链接）':''}`
  : `仅参与双方可见的正式交付记录（约定格式：${fmt.label}交付）`;
 const deliveriesSection=deliveryCards.length
  ? `<section class="detail-deliveries" aria-labelledby="detail-deliveries-title"><div class="detail-deliveries-head"><div class="detail-deliveries-head-row"><div><h2 id="detail-deliveries-title">${esc(deliveriesTitle)}</h2><small>${esc(deliveriesSub)}</small></div>${featured?navAction('全部精选','/molego/showcase'):''}</div></div><div class="detail-delivery-list">${deliveryCards.map(renderDetailDeliveryCard).join('')}</div></section>`
  : '';
 const statusNote=!deliveryCards.length&&(done||!['open','collecting'].includes(order.state))
  ? `<section class="detail-status-note"><p>本委托当前处于「${esc(stateLabel)}」阶段。私有提案、持续协作讨论、交付文件与验收记录仅对参与双方可见。</p></section>`
  : '';

 // Role-aware footer guidance + CTA buttons (aligned with Demo's .detail-join)
 let joinHint='',footerActions='';
 if(done){
  joinHint=featured?'本委托已归档并入选本社区精选交付展。':`本委托已结束（${stateLabel}）。`;
  footerActions=(participant?action(href,'查看工作台记录'):action('/molego/board','返回委托广场'))+(featured?navAction('全部精选','/molego/showcase'):'')+(referral?action(referral,'访问交付社区'):'');
 }else if(owner){
  joinHint='你是本委托发布人，可在工作台审核响应、推进验收或调整状态。';
  footerActions=action(href,'管理这张委托',true)+(workspaces.length===1?action('/molego/workspaces/'+encodeURIComponent(workspaces[0].id),'进入协作空间'):'')+(referral?action(referral,'访问交付社区'):'');
 }else if(fulfiller){
  joinHint='你正在承接本委托，可在工作台提交正式交付或在协作空间沉淀工作稿。';
  footerActions=action(href,'打开对接工作台',true)+(workspaces.length===1?action('/molego/workspaces/'+encodeURIComponent(workspaces[0].id),'进入协作空间'):'')+(referral?action(referral,'访问交付社区'):'');
 }else if(!viewer){
  joinHint='当前为游客只读视图，登录本社区账号并取得相应身份权限后即可参与响应。';
  footerActions=action(href,'登录并参与委托',true)+(referral?action(referral,'访问交付社区'):'');
 }else if(workspaces.length){
  joinHint=order.mode==='proposal_bid'?'提案已提交，可进入私密空间补充方案并等待发布人选定。':'参赛作品已提交，可在评审开始前更新工作稿。';
  footerActions=action('/molego/workspaces/'+encodeURIComponent(workspaces[0].id),'进入协作空间',true);
 }else if(canRespond&&['open','collecting'].includes(order.state)){
  const responseLabel=order.mode==='fcfs'?'确认接单':order.mode==='proposal_bid'?'提交提案':'提交参赛作品';
  joinHint=order.mode==='fcfs'?'确认接单后建立私密协作空间，按约定推进交付。':'提交后建立你与发布人的私密协作空间，其他响应者无法查看你的内容。';
  footerActions=form('/demands/'+encodeURIComponent(order.id)+'/responses',responseLabel,
   '<input type="hidden" name="expected_version" value="'+esc(order.version||1)+'"><label>响应说明<textarea name="text" maxlength="1500" rows="4" required placeholder="说明你的方案或承接计划"></textarea></label>'+
   (order.mode==='bounty'&&fmtId==='folder_bundle'?'<label>参赛文件夹链接<input type="url" name="folder" required placeholder="https://"></label>':''),{variant:'primary'});
 }else if(canManage){
  joinHint='参与委托需取得本社区相应的发布或接单资格，可在我的后台查看。';
  footerActions=action('/molego/me?tab=access','查看社区资格',true);
 }else{
  joinHint=canRespond?'本委托已停止接收新的响应。':'加入本社区并取得接单资格后，即可在此响应委托。';
  footerActions=canRespond?action('/molego/board','返回委托广场'):action('/molego/join','申请本社区接单资格',true);
 }

 // A compact, participant-only handoff; full history and actions live in the workspace.
 const collabCard=workspaces.length
  ? workspaces.map(w=>{
     const openIssues=w.issues.filter(i=>i.state!=='closed').length;
     const latest=w.revisions.at(-1);
     const readOnly=!['active','proposal','competing'].includes(w.status)||done||order.state==='accepted';
     const latestTime=formatPublishTime(latest?.created);
     const note=latest?.text||latest?.change_note||(readOnly?'协作已结束，可查看历史记录。':'还没有工作稿，进入空间开始协作。');
     const wsUrl='/molego/workspaces/'+encodeURIComponent(w.id);
     return `<section class="console-section detail-collab-summary" aria-labelledby="detail-collab-${esc(w.id)}">
      <div class="collab-summary-copy">
       <div class="collab-summary-heading">${icon('layers')}<h2 id="detail-collab-${esc(w.id)}">协作空间</h2><span class="collab-summary-state collab-space-state">${esc(wsStates[w.status]||'协作中')}</span></div>
       <p class="collab-summary-people">${esc(w.publisher_name||actorName(w.publisher))}<span aria-hidden="true"> · </span>${esc(w.fulfiller_name||actorName(w.fulfiller))}</p>
       <div class="collab-summary-update">
       <div class="collab-summary-meta">${latest?'<span>最新工作稿 v'+esc(String(latest.number))+'</span>':''}${latestTime?'<time datetime="'+esc(latest.created)+'">'+esc(latestTime)+'</time>':''}${!readOnly&&openIssues?'<span class="collab-summary-pending">'+openIssues+' 个问题待处理</span>':''}</div>
       <p class="collab-summary-note">${esc(note)}</p>
       </div>
      </div>
      <div class="collab-summary-action">${readOnly?navAction('查看协作记录',wsUrl):action(wsUrl,'进入协作空间',true)}</div>
     </section>`;
    }).join('')
  : '';

 const hasLightbox=deliveryCards.some(c=>Boolean(c.cover));
 return `<div class="detail-page"><a class="nav-action nav-back" href="/molego/board">${icon('arrow')}返回委托广场</a>
 <article class="detail${featured?' has-featured':''}" aria-labelledby="order-title">
  ${featured?'<span class="commission-ribbon" aria-label="社区精选">社区精选</span>':''}
  <header class="detail-header"><div class="detail-meta"><div class="detail-meta-group"><span class="pill ${commissionBucket(order.state)}">${esc(stateLabel)}</span></div><span class="detail-meta-sep" aria-hidden="true"></span><div class="detail-meta-group"><span class="commission-chip is-visibility ${isPrivate?'is-private':'is-public'}">${icon(isPrivate?'lock':'globe')}<span>${isPrivate?'私有':'公开'}</span></span><span class="commission-chip">${esc(modeLabel)}</span><span class="commission-chip is-format">${icon(fmt.glyph)}<span>${esc(fmt.label)}</span></span></div></div>
  <h1 id="order-title">${esc(order.title)}</h1>${authorBlock}</header>
  <section class="detail-description"><h2>委托说明</h2><p style="white-space:pre-wrap">${esc(order.brief)}</p>${specStrip}</section>
  ${deliveriesSection}
  ${statusNote}
  <footer class="detail-footer"><dl class="detail-budget"><dt>声明预算</dt><dd>${formatBudget(order.sidecar?.core?.budget?.amount||'',order.sidecar?.core?.budget?.unit||'DEMO')}</dd></dl>
  <div class="detail-join">${joinHint?'<small>'+esc(joinHint)+'</small>':''}<div class="detail-footer-actions">${footerActions}</div></div></footer>
 </article>${collabCard}${hasLightbox?detailLightboxDialog():''}</div>`;
}

export function communityHome({community,orders,showcases=[]}){
 const count=bucket=>orders.filter(o=>commissionBucket(o.state)===bucket).length;
 const romans=['I.','II.','III.'];
 let chapIdx=0;
 const nextChapter=(label)=>chapter(romans[chapIdx++]||String(chapIdx)+'.',label);
 const guideCards=[['charter','shield','社区共识与协议',community.name+'协作公约','阅读社区公约'],['delivery','book','社区交付规范','委托交付与验收规范','查看交付规范']];
 const intro=cover({domain:community.domain,name:community.name,description:community.description,alliance:community.allianceName,memberCount:community.memberCount,
  actions:action('/molego/board','前往委托广场',true)+action('/molego/members','认识社区成员')});
 const guideSection=`<section class="home-section">${nextChapter('ABOUT COMMUNITY · 社区导读')}
 <div class="guide-pair-grid">${guideCards.map(([field,glyph,kicker,title,label])=>`<article class="ugc-card guide-card"><div class="guide-card-top"><span class="ugc-kicker">${icon(glyph)}${kicker}</span><span class="guide-ver">v${community.version}</span></div><h3>${esc(title)}</h3><p>${esc(community[field]||'社区维护者正在整理此项约定。')}</p>${community[field]?navAction(label,'/molego/charter#'+field):'<span class="section-sub">即将公开</span>'}</article>`).join('')}</div>
 <div class="home-notices-panel"><div class="home-notices-head"><div><span class="ugc-kicker">${icon('bell')}社区公告与动态</span><h3>近期公告</h3></div>${navAction('进入公告板','/molego/notices')}</div>${community.notice?'<div class="home-notices-list"><a class="home-notice-row" href="/molego/notices"><div class="home-notice-badges"><span class="pill working">置顶</span></div><div class="home-notice-copy"><strong>'+esc(community.notice)+'</strong></div>'+icon('chevron')+'</a></div>':'<p class="home-notices-empty">本社区暂未发布公告。</p>'}</div></section>`;
 const featuredIds=new Set(showcases.map(s=>s.id));
 const showcaseSection=showcases.length?`<section class="home-section">${nextChapter('COMMUNITY SHOWCASE · 精选交付展')}<div class="section-head"><div><h2>精选交付作品展</h2><p class="section-sub">经发布人与创作者双方公开授权展示的社区代表交付成品</p></div>${navAction('全部精选','/molego/showcase')}</div><div class="work-grid${showcases.length>=3?' is-three':''}">${showcases.slice(0,6).map((r,i)=>showcaseWorkCard(r,i)).join('')}</div></section>`:'';
 const pulseSection=`<section class="home-section">${nextChapter('COLLABORATION PULSE · 协作脉搏')}<div class="home-pulse"><div class="home-pulse-copy"><span class="home-pulse-kicker">委托广场实时概况</span><h2>寻找开放委托或发起新的社区协作</h2><div class="home-pulse-metrics"><span><strong>${count('open')}</strong> 招募中</span><span><strong>${count('working')}</strong> 进行中</span><span><strong>${count('done')}</strong> 已完成</span></div></div><div class="home-pulse-actions">${action('/molego/board/new','发布委托',true)}${navAction('进入委托广场','/molego/board')}</div></div>
 <div class="section-head live-latest-heading"><h2>最新委托</h2>${navAction('查看全部','/molego/board')}</div><div class="order-list is-atelier">${orders.length?cards(orders.slice(0,4),featuredIds):emptyState('社区还没有公开委托','发布需求，与本社区成员开始协作。',action('/molego/board/new','发布第一张委托',true))}</div></section>`;
 return intro+guideSection+showcaseSection+pulseSection;
}

export function communityMembers({members,query='',role='all'}){
 const roleOptions=[['all','全部成员'],['publisher','发布人'],['fulfiller','对接人']];
 const activeRole=roleOptions.some(([v])=>v===role)?role:'all';
 const q=query.trim().toLowerCase();
 const filtered=members.filter(m=>(activeRole==='all'||m.roles.includes(activeRole))&&(!q||m.name.toLowerCase().includes(q)||(m.handle||'').toLowerCase().includes(q)));
 return `<div class="members-page" data-live-members>${pageHeader({kicker:'PEOPLE & COMMUNITY',title:'成员名册',description:'认识本社区获准参与协作的成员。'})}<div class="filters live-filters"><form method="get" action="/molego/members" role="group" aria-label="成员角色筛选"><input type="hidden" name="q" value="${esc(query)}">${roleOptions.map(([value,label])=>`<button type="submit" name="role" value="${value}" aria-pressed="${value===activeRole}">${label}</button>`).join('')}</form><form class="live-search" method="get" action="/molego/members"><input type="hidden" name="role" value="${esc(activeRole)}"><label class="search">${icon('search')}<input type="search" name="q" value="${esc(query)}" aria-label="搜索成员" placeholder="搜索成员"></label></form></div><div class="members-grid live-member-grid">${filtered.map(m=>`<article class="member-card"><div class="member-card-head">${avatar(m)}<div><h2><a href="/molego/members/${encodeURIComponent(m.handle)}">${esc(m.name)}</a></h2><span class="section-sub">@${esc(m.handle)} · ${esc(m.role)}</span></div></div><div class="member-card-meta"><span>${m.publishedCount} 张公开委托</span></div>${navAction('查看成员主页','/molego/members/'+encodeURIComponent(m.handle))}</article>`).join('')||emptyState('没有符合条件的成员','更换关键词或查看全部成员。',navAction('全部成员','/molego/members'))}</div></div>`;
}
export function communityMember({member,orders=[],showcases=[],featuredIds=new Set(),tab=''}){
 const defaultTab=orders.length?'orders':(showcases.length?'showcases':'orders');
 const activeTab=['orders','showcases'].includes(tab)?tab:defaultTab;
 const memberHref='/molego/members/'+encodeURIComponent(member.handle);
 const roleTags=(member.role||'社区成员').split('·').map(s=>s.trim()).filter(Boolean);
 const tabItems=[
  ['orders','公开委托（'+orders.length+'）',memberHref+'?tab=orders','board'],
  ['showcases','精选交付（'+showcases.length+'）',memberHref+'?tab=showcases','spark'],
 ];
 const body=activeTab==='showcases'
  ? `<section id="member-showcases" class="member-section"><div class="section-head"><div><h2>参与的精选交付作品</h2><p class="section-sub">经发布人与创作者双方公开授权展示的代表交付成品</p></div><span class="section-sub">${showcases.length} 件</span></div>${showcases.length?`<div class="work-grid${showcases.length>=3?' is-three':''}">${showcases.map((r,i)=>showcaseWorkCard(r,i)).join('')}</div>`:emptyState('暂无公开精选交付','双方公开授权并经社区精选的交付作品将展示在这里。',navAction('浏览精选展示','/molego/showcase'))}</section>`
  : `<section id="member-orders" class="member-section"><div class="section-head"><div><h2>发布的公开委托</h2><p class="section-sub">仅展示已公开发布的社区委托，私有协作内容仅参与方可见</p></div><span class="section-sub">${orders.length} 张</span></div><div class="order-list is-atelier">${orders.length?cards(orders,featuredIds):emptyState('尚未发布公开委托','成员的私有协作内容不会展示在这里。',navAction('前往委托广场','/molego/board'))}</div></section>`;
 return `<div class="member-profile-page">${navAction('返回成员名册','/molego/members',true)}<header class="member-profile-header live-member-header"><div class="member-header-main">${avatar(member,'avatar avatar-lg')}<div class="member-header-copy"><span class="ugc-kicker">COMMUNITY MEMBER</span><h1>${esc(member.name)}</h1><div class="member-header-meta"><span class="home-person-handle">@${esc(member.handle)}</span>${roleTags.map(t=>`<span class="cap-tag">${esc(t)}</span>`).join('')}</div></div></div><dl class="member-profile-stats"><div><dt>公开委托</dt><dd>${orders.length}</dd></div><div><dt>精选交付</dt><dd>${showcases.length}</dd></div></dl></header>${tabs(tabItems,activeTab,'成员公开内容')}${body}</div>`;
}
export function communityNotices(community){
 return `<div class="notices-page">${pageHeader({kicker:'COMMUNITY BULLETIN',title:'社区公告',description:community.name+' 的最新通知'})}${community.notice?'<article class="notice-card"><div class="meta"><span class="pill working">置顶公告</span><span>资料版本 v'+community.version+'</span></div><h2>社区通知</h2><p class="live-prose">'+esc(community.notice)+'</p></article>':emptyState('社区暂未发布公告','新的社区通知将在此展示。',navAction('返回社区首页','/molego/community'))}</div>`;
}
