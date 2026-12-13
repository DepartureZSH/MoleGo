import { existsSync, readFileSync } from 'node:fs';

/**
 * MoleGo Unified Iconfont Symbol Library (https://www.iconfont.cn/ Symbol 规范)
 *
 * - Every UI icon renders as `<svg class="ico iconfont-icon" aria-hidden="true"><use href="#icon-xxx"></use></svg>`.
 * - Symbol IDs strictly follow iconfont.cn `icon-*` convention.
 * - Supports drop-in sync/replacement with any Symbol `iconfont.js` exported from https://www.iconfont.cn/
 *   via `node scripts/iconfont-sync.mjs import ./iconfont.js`.
 */

const rawSymbols = {
  home: { id: 'icon-home', label: '社区首页', d: 'M3 10l9-7 9 7v10h-6v-7H9v7H3z' },
  board: { id: 'icon-board', label: '委托广场', d: 'M4 5h16v15H4z M8 3v4m8-4v4M7 11h10m-10 4h7' },
  network: {
    id: 'icon-network',
    label: '社区网络',
    d: 'M5 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm14 12a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM5 9v4a5 5 0 0 0 5 5h6m2-14v6m-3-3h6',
  },
  people: {
    id: 'icon-people',
    label: '成员名册',
    d: 'M9 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 8c0-4 3-6 7-6s7 2 7 6m0-15a4 4 0 0 1 0 7m2 2c3 0 4 3 4 6',
  },
  studio: { id: 'icon-studio', label: '工作台', d: 'M3 5h18v14H3z M3 9h18m-6 0v10' },
  guide: { id: 'icon-guide', label: '导览', d: 'M3 5l6-2 6 3 6-2v15l-6 2-6-3-6 2z M9 3v15m6-12v15' },
  search: { id: 'icon-search', label: '搜索', d: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zm5-2 5 5' },
  close: { id: 'icon-close', label: '关闭', d: 'M6 6l12 12M18 6L6 18' },
  reset: { id: 'icon-reset', label: '重置', d: 'M4 10a8 8 0 1 1 1 8M4 4v6h6' },
  settings: { id: 'icon-settings', label: '设置', d: 'M4 7h16M4 17h16M8 4v6m8 4v6' },
  leaf: { id: 'icon-leaf', label: '青瓷', d: 'M20 3C9 2 3 6 4 14c1 7 13 10 16-11zM4 20l11-12' },
  grid: { id: 'icon-grid', label: '工具', d: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z' },
  switch: { id: 'icon-switch', label: '切换', d: 'M5 8h14l-4-4m4 12H5l4 4' },
  shield: { id: 'icon-shield', label: '安全认证', d: 'M12 3l8 3v6c0 4-3 7-8 10-5-3-8-6-8-10V6z M8 12l3 3 5-6' },
  layers: { id: 'icon-layers', label: '插件与层级', d: 'M3 8l9-5 9 5-9 5z M3 12l9 5 9-5M3 16l9 5 9-5' },
  menu: { id: 'icon-menu', label: '菜单', d: 'M3 6h18M3 12h18M3 18h18' },
  person: { id: 'icon-person', label: '个人', d: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-8 9c0-5 3-7 8-7s8 2 8 7' },
  chevron: { id: 'icon-chevron', label: '右箭头', d: 'm9 5 7 7-7 7' },
  chevronDown: { id: 'icon-chevron-down', label: '下拉箭头', d: 'm6 9 6 6 6-6' },
  arrow: { id: 'icon-arrow', label: '前进箭头', d: 'M4 12h15m-6-6 6 6-6 6' },
  route: { id: 'icon-route', label: '流程路线', d: 'M8 5h8a4 4 0 0 1 0 8H8a3 3 0 0 0 0 6h8 M5 5h.01M19 19h.01' },
  pin: {
    id: 'icon-pin',
    label: '图钉',
    d: 'M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0zm-5 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  },
  palette: {
    id: 'icon-palette',
    label: '主题外观',
    d: 'M12 3a9 9 0 0 0 0 18h1.5a2.5 2.5 0 0 0 0-5H12a2 2 0 0 1 0-4h6a3 3 0 0 0 3-3A6 6 0 0 0 12 3z',
  },
  spark: { id: 'icon-spark', label: '精选闪耀', d: 'M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z' },
  paper: { id: 'icon-paper', label: '文档模板', d: 'M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8m-8 4h6' },
  bell: { id: 'icon-bell', label: '公告通知', d: 'M6 17h12l-1.5-2.5V10a4.5 4.5 0 1 0-9 0v4.5z M10 20a2 2 0 0 0 4 0' },
  camera: {
    id: 'icon-camera',
    label: '影像',
    d: 'M4 8h3l2-3h6l2 3h3a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zm8 9a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  },
  image: {
    id: 'icon-image',
    label: '样稿图片',
    d: 'M3 4h18v16H3z M3 17l6-6 5 5 3-3 4 4 M15 8h.01',
  },
  edit: { id: 'icon-edit', label: '编辑', d: 'M12 20h9 M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z' },
  copy: { id: 'icon-copy', label: '复制', d: 'M9 9h10v10H9z M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1' },
  book: { id: 'icon-book', label: '公约规范', d: 'M4 5.5A2.5 2.5 0 0 1 6.5 3H20v18H6.5A2.5 2.5 0 0 1 4 18.5z M4 18.5A2.5 2.5 0 0 1 6.5 16H20' },
  plus: { id: 'icon-plus', label: '新建', d: 'M12 5v14M5 12h14' },
  trash: { id: 'icon-trash', label: '删除', d: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13' },
  award: { id: 'icon-award', label: '交付认证', d: 'M12 14a5 5 0 1 0 0-10 5 5 0 0 0 0 10z M8.5 13.5 7 21l5-2.5L17 21l-1.5-7.5' },
  external: { id: 'icon-external', label: '外部链接', d: 'M14 5h5v5 M10 14 19 5 M19 14v5H5V5h5' },
  folder: { id: 'icon-folder', label: '文件夹', d: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' },
  file: { id: 'icon-file', label: '文件', d: 'M6 3h8l5 5v13H6z M14 3v5h5' },
  terminal: { id: 'icon-terminal', label: '插件终端', d: 'M4 17l6-5-6-5 M12 19h8' },
  check: { id: 'icon-check', label: '确认勾选', d: 'M5 13l4 4L19 7' },
  play: { id: 'icon-play', label: '运行预览', d: 'M8 5v14l11-7z' },
  message: { id: 'icon-message', label: '协作对话', d: 'M4 5h16v11H7l-3 3z' },
  clock: { id: 'icon-clock', label: '发布时间', d: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 7v5l3 2' },
  globe: { id: 'icon-globe', label: '公开可见', d: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M3 12h18 M12 3a14 14 0 0 1 0 18 M12 3a14 14 0 0 0 0 18' },
  lock: { id: 'icon-lock', label: '权限保护', d: 'M7 11V7a5 5 0 0 1 10 0v4 M5 11h14v9H5z' },
  community: {
    id: 'icon-community',
    label: '社区徽标',
    d: 'M3 20h18 M5 20V9l7-5 7 5v11 M9 20v-6h6v6 M9.5 10.5h5',
  },
  communityAtelier: {
    id: 'icon-community-atelier',
    label: '工坊社区徽标',
    d: 'M4 20h16 M6 20V8l6-4 6 4v12 M10 12h4 M10 16h4 M12 4v3',
  },
  communityHub: {
    id: 'icon-community-hub',
    label: '节点社区徽标',
    d: 'M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z M12 12l8-4.5 M12 12v9 M12 12L4 7.5',
  },
  communityPress: {
    id: 'icon-community-press',
    label: '出版社区徽标',
    d: 'M4 6a2 2 0 0 1 2-2h5a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4V6z M20 6a2 2 0 0 0-2-2h-5a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h7V6z',
  },
  avatarGuest: {
    id: 'icon-avatar-guest',
    label: '游客头像',
    d: 'M12 12a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M6.5 19.5a5.5 5.5 0 0 1 11 0',
  },
  avatarMember: {
    id: 'icon-avatar-member',
    label: '成员头像',
    d: 'M12 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M5.5 19.5c0-3.3 2.9-5.5 6.5-5.5s6.5 2.2 6.5 5.5 M12 14v5',
  },
  avatarCreator: {
    id: 'icon-avatar-creator',
    label: '创作者头像',
    d: 'M10.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M4.5 19.5c0-3.2 2.7-5.5 6-5.5 1.8 0 3.4.7 4.5 1.9 M18.5 5.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z',
  },
  avatarPublisher: {
    id: 'icon-avatar-publisher',
    label: '发布人头像',
    d: 'M10.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M4.5 19.5c0-3.2 2.7-5.5 6-5.5 1.8 0 3.4.7 4.5 1.9 M16 14h5v5h-5z M17.5 16.5h2',
  },
  avatarAdmin: {
    id: 'icon-avatar-admin',
    label: '维护者头像',
    d: 'M10.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M4.5 19.5c0-3.2 2.7-5.5 6-5.5 1.6 0 3 .5 4.1 1.4 M18 12l3 1.2v2.4c0 1.8-1.2 3.2-3 4.1-1.8-.9-3-2.3-3-4.1v-2.4z',
  },
};

export const ICONFONT_CATALOG = Object.freeze(rawSymbols);

let cachedSprite = null;

const customSpriteUrl = new URL('./iconfont-custom.svg', import.meta.url);

export function iconfontSymbolsMarkup() {
  let customSymbols = '';
  const definedIds = new Set();
  if (existsSync(customSpriteUrl)) {
    const raw = readFileSync(customSpriteUrl, 'utf8');
    const matches = [...raw.matchAll(/<symbol\b[^>]*\bid="([^"]+)"[\s\S]*?<\/symbol>/gi)];
    for (const m of matches) {
      definedIds.add(m[1]);
      customSymbols += m[0];
    }
  }
  const fallback = Object.values(rawSymbols)
    .filter((s) => !definedIds.has(s.id))
    .map(
      (s) =>
        `<symbol id="${s.id}" viewBox="0 0 24 24"><path d="${s.d}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></symbol>`,
    )
    .join('');
  return customSymbols + fallback;
}

export function iconfontSprite() {
  if (!cachedSprite) {
    cachedSprite =
      '<svg id="ownwe-iconfont-sprite" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false" style="position:absolute;width:0;height:0;overflow:hidden;pointer-events:none">' +
      iconfontSymbolsMarkup() +
      '</svg>';
  }
  return cachedSprite;
}

export function iconfontBundleJs() {
  const svgStr =
    '<svg id="ownwe-iconfont-sprite" aria-hidden="true" focusable="false" style="position:absolute;width:0;height:0;overflow:hidden;pointer-events:none">' +
    iconfontSymbolsMarkup() +
    '</svg>';
  return `/* MoleGo Iconfont Symbol Bundle (https://www.iconfont.cn/ Symbol standard) */\n!function(w){var s=${JSON.stringify(svgStr)};function mount(){if(document.getElementById('ownwe-iconfont-sprite'))return;var d=document.createElement('div');d.innerHTML=s;var n=d.firstChild;if(n&&document.body)document.body.insertBefore(n,document.body.firstChild);}if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount);else mount();}(window);\n`;
}

export function iconId(k) {
  return (rawSymbols[k] || rawSymbols.layers).id;
}

export function icon(k, extraClass = '') {
  const symId = iconId(k);
  const cls = extraClass ? 'ico iconfont-icon ' + extraClass : 'ico iconfont-icon';
  return `<svg aria-hidden="true" focusable="false" class="${cls}"><use href="#${symId}"></use></svg>`;
}
