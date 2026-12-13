import { randomUUID } from 'node:crypto';
import { displayLabels } from '@ownwe/schema';
import { brandSymbol } from './ui/brand.mjs';
import { icon, iconfontSprite } from './ui/icons.mjs';
import { assetUrl } from './ui/assets.mjs';
import {communityShell,esc,orderPublishedAt,formatPublishTime} from './ui/community-components.mjs';
export {esc} from './ui/community-components.mjs';
export const input = (name, label, value = '') =>
  '<label>' +
  esc(label) +
  '<input name="' +
  esc(name) +
  '" required value="' +
  esc(value) +
  '"></label>';
export const form = (p, label, fields = '', options = false) => {
  const opts = typeof options === 'boolean' ? { upload: options } : (options || {});
  const variant = opts.variant || 'primary';
  const cls = variant === 'primary' ? 'primary' : variant;
  const attrs = [
    `class="${esc(cls)}"`,
    `data-variant="${esc(variant)}"`,
    opts.disabled ? 'disabled' : '',
    opts.extra || '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    '<form method="post" ' +
    (opts.upload ? 'enctype="multipart/form-data"' : '') +
    ' action="/molego/v1' +
    p +
    '"><input type="hidden" name="key" value="' +
    randomUUID() +
    '">' +
    fields +
    '<button ' +
    attrs +
    '>' +
    esc(label) +
    '</button></form>'
  );
};
export function showcaseConsent(order, role) {
  if (!order.showcase) return '';
  const enabled =
    role === 'publisher'
      ? order.showcase.publisher_ok
      : order.showcase.worker_ok;
  return (
    '<section><h3>公开精选</h3><p>双方同意后，社区维护者可展示委托标题和公开帖子。交付文件、提案和验收意见仅参与方可见。</p>' +
    form(
      '/demands/' + order.id + '/consent',
      enabled ? '撤回公开同意' : '同意用于社区精选',
      '<input type="hidden" name="enabled" value="' +
        (enabled ? 'no' : 'yes') +
        '"><input type="hidden" name="return_to" value="/molego/me?tab=tasks&amp;scope=' +
        (role === 'publisher' ? 'published' : 'claimed') +
        '#task-' +
        esc(order.id) +
        '">',
    ) +
    '</section>'
  );
}
export function glyph(name, tone = '') {
  return (
    '<span class="glyph ' +
    esc(tone) +
    '" aria-hidden="true">' +
    icon(name) +
    '</span>'
  );
}
export const wordmark = brandSymbol('mark') + 'MoleGo';
const stateNames = displayLabels.orderStates;
const modeNames = displayLabels.modes;
export function orderHeading(order) {
  const tone = ['acceptance', 'reviewing', 'accepted'].includes(order.state)
    ? 'pending'
    : ['open', 'collecting', 'in_fulfillment'].includes(order.state)
      ? 'active'
      : '';
  const publishedIso = orderPublishedAt(order);
  const publishedText = formatPublishTime(publishedIso);
  const timeLabel = order.state === 'draft' ? '创建于 ' : '发布于 ';
  const timeHtml = publishedText
    ? '<time class="order-time" datetime="' + esc(publishedIso) + '">' + icon('clock') + '<span>' + esc(timeLabel + publishedText) + '</span></time>'
    : '';
  return (
    '<article class="order-card" id="task-' + esc(order.id) + '"><div class="order-meta"><span class="state-chip ' +
    tone +
    '">' +
    esc(stateNames[order.state] || order.state) +
    '</span>' +
    esc(modeNames[order.mode]) +
    timeHtml +
    '</div><h2>' +
    esc(order.title) +
    '</h2><p>' +
    esc(order.brief) +
    '</p>'
  );
}
import { editions } from './ui/editions.mjs';
export const themeSwitcher =
  '<div class="theme-switcher" role="group" aria-label="切换界面主题">' +
  '<button type="button" class="theme-chip" data-theme-pick="atelier" aria-pressed="false">印坊</button>' +
  '<button type="button" class="theme-chip is-active" data-theme-pick="paper" aria-pressed="true"><span class="theme-dot paper"></span>暖纸</button>' +
  '<button type="button" class="theme-chip" data-theme-pick="ink" aria-pressed="false"><span class="theme-dot ink"></span>墨夜</button>' +
  '<button type="button" class="theme-chip" data-theme-pick="celadon" aria-pressed="false"><span class="theme-dot celadon"></span>青瓷</button>' +
  editions.map(({theme,name})=>`<button type="button" class="theme-chip" data-theme-pick="${theme}" aria-pressed="false"><span class="theme-dot ${theme}"></span>${name.slice(0,2)}</button>`).join('') +
  '</div>';

export const themeBoot =
  "<script>try{var t=localStorage.getItem('ownwe-theme');if(['atelier','ink','celadon','paper','tide','grid','lunar'].includes(t))document.documentElement.dataset.theme=t;}catch(e){}</script>";

export function layout(body, role, path = '', options = {}) {
  const platformTitle=options.activeTab==='market'?'市场审核':options.activeTab==='admins'?'权限分配':'入盟审核';
  const titles={'/molego/community':'社区首页','/molego/communities':'社区搜索','/molego/join':'加入社区','/molego/board':'委托广场','/molego/showcase':'精选展示','/molego/network/showcase':'联盟精选','/molego/network/apply':'申请加入联盟','/molego/market':'插件市场','/molego/friends':'友好社区','/molego/board/new':'发布委托','/molego/login':options.standaloneAuth==='alliance'?'联盟后台登录':options.standaloneAuth==='community'?'社区后台登录':'登录社区','/molego/admin/login':'社区后台登录','/molego/alliance/login':'联盟后台登录','/molego/me':'我的后台','/molego/members':'成员名册','/molego/notices':'社区公告','/molego/charter':'社区公约','/molego/publisher':'发布人工作台','/molego/fulfiller':'对接人工作台','/molego/workspaces':'协作空间','/molego/todos':'我的待办','/molego/admin':'社区后台','/molego/admin/market':'社区市场','/molego/alliance':'联盟后台','/molego/platform':platformTitle};
  const title=titles[path] || (path.startsWith('/molego/demands/')?'委托详情':path.startsWith('/molego/members/')?'成员主页':path.startsWith('/molego/admin/market/')?'社区市场':path.startsWith('/molego/market/')?'插件详情':path.startsWith('/molego/account')?'我的账号':body.match(/<h1>([^<]+)/)?.[1] || '社区工作台');
  const content=communityShell(body,{...options,role,path,title,themeControl:themeSwitcher,manage:options.manage ?? role==='admin'});
  return `<!doctype html><html lang="zh-CN" data-theme="${esc(options.community?.appearance?.theme||'atelier')}" data-community-theme="${esc(options.community?.appearance?.theme||'atelier')}" data-community-template="${esc(options.community?.appearance?.template||'ui-atelier-zero')}" data-layout="${esc(options.community?.appearance?.layout||'atelier')}" data-radius="${esc(options.community?.appearance?.radius||'soft')}" data-font="${esc(options.community?.appearance?.font||'editorial')}" data-hero="banner"${options.preview?' data-appearance-preview':''}${role==='account'?' data-account-page':''}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · MoleGo</title><link rel="icon" type="image/svg+xml" href="${assetUrl('favicon.svg')}"><link rel="stylesheet" href="${assetUrl('app.css')}"><script defer src="${assetUrl('app.js')}"></script></head><body class="live-app">${iconfontSprite()}${content}</body></html>`;
}
