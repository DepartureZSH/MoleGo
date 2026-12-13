import { esc, form } from '../../apps/workbench.mjs';
import { icon } from '../../apps/ui/icons.mjs';
import { pageHeader, tabs, navAction } from '../../apps/ui/editorial.mjs';
import { communityThemes } from './community-appearance.mjs';

const hidden = (name, value) =>
  '<input type="hidden" name="' + name + '" value="' + esc(value) + '">';

const priceNames = { free: '免费', once: '买断', subscription: '订阅', usage: '按调用' };

export function storePage(m, u, slug, community = false, options = {}) {
  const base = options.detailBase || (community ? '/molego/admin/market' : '/molego/market');
  const tabBase = options.tabBase || base + '?cat=';
  const categories = community
    ? [
        ['plugin', '社区插件', 'layers'],
        ['agent', '社区 Agent', 'spark'],
        ['ui_template', 'UI 模板', 'palette'],
        ['template', '委托模板', 'paper'],
      ]
    : [
        ['agent', 'Agent', 'spark'],
        ['template', '委托模板', 'paper'],
      ];
  const cat = categories.some(([key]) => key === options.cat)
    ? options.cat
    : community
      ? 'plugin'
      : 'agent';
  const heading = options.embedded
    ? ''
    : pageHeader({
        kicker: 'COMMUNITY MARKETPLACE',
        title: community ? '社区插件市场' : 'MoleGo 市场',
        description: '核对版本、用途与权限，按需安装到当前社区。',
        actions: community
          ? navAction('返回社区后台', '/molego/admin', true)
          : options.canManage
            ? navAction('进入社区后台', '/molego/admin?tab=market')
            : '',
      });
  const isAdminActor = Boolean(u && (u.scope || u.client) === 'admin');

  if (slug) {
    const r = m.detail(slug);
    return `<div class="editorial-console">${navAction('返回插件市场', options.backHref || (community ? '/molego/admin?tab=market' : base), true)}${pageHeader({ kicker: 'PLUGIN DETAILS', title: r.name, description: 'v' + r.version + ' · ' + priceNames[r.price] })}<div class="alliance-table-card mkt-detail-card"><div class="mkt-detail-body"><p>${esc(r.description)}</p><dl class="live-market-spec"><div><dt>定价</dt><dd>${esc(r.priceNote || priceNames[r.price])}</dd></div><div><dt>权限</dt><dd>${esc(r.permissions)}</dd></div><div><dt>算力</dt><dd>${r.compute ? '用户自备算力' : '无需额外算力'}</dd></div></dl></div><div class="mkt-detail-foot">${
      u && (community || !isAdminActor)
        ? form(
            '/market/install',
            community ? '安装到本社区' : '安装到我的工作台',
            hidden('scope', community ? 'community' : 'client') +
              hidden('slug', slug) +
              hidden('version', r.version) +
              (options.returnTo ? hidden('return_to', options.returnTo) : '') +
              '<label class="mkt-confirm-check"><input type="checkbox" name="confirm" value="yes" required><span>我已核对版本与所需权限</span></label>',
            { variant: 'primary' },
          )
        : navAction('登录工作台', '/molego/login?role=publisher&next=market/' + encodeURIComponent(slug))
    }</div></div></div>`;
  }

  const returnTo = options.returnTo || tabBase + cat;
  let cardContent = '';
  let countLabel = '';

  if (cat === 'plugin') {
    countLabel = '1 项可用';
    const enabled = Boolean(options.payment);
    const toggleAction = options.allied
      ? `<div class="plat-inline-form${enabled ? ' is-quiet' : ''}">${form(
          '/admin/payment',
          enabled ? '停用' : '启用',
          hidden('enabled', !enabled) + hidden('return_to', returnTo),
          { variant: enabled ? 'quiet' : 'primary' },
        )}</div>`
      : '<span class="alliance-td-muted">入盟后可启用</span>';
    cardContent = `<div class="mkt-list"><article class="mkt-item">
      <div class="mkt-item-main">
        <span class="mkt-icon">${icon('layers')}</span>
        <div class="mkt-copy">
          <div class="mkt-title-row"><strong>payment-mock</strong><span class="mkt-meta">模拟支付插件 · 免费 · 测试用途</span></div>
          <p>演示托管预算的冻结、捕获与回执，仅使用 DEMO 测试单位，无需额外算力。</p>
        </div>
      </div>
      <div class="mkt-item-side">
        <span class="me-badge${enabled ? ' is-granted' : ''}">${enabled ? '已启用' : '未启用'}</span>
        ${toggleAction}
      </div>
    </article></div>`;
  } else if (cat === 'ui_template') {
    const canEdit = options.allowAppearance !== false;
    const themeScope = tabBase.startsWith('/molego/alliance') ? 'alliance' : 'admin';
    countLabel = `${communityThemes.length} 套主题`;
    cardContent = `<div class="mkt-theme-grid">${communityThemes
      .map(
        (t) => `<article class="mkt-theme-item">
          <${canEdit?'a':'div'} class="wp-theme-preview"${canEdit?` href="/molego/${themeScope==='alliance'?'alliance':'community'}?preview_tpl=${t.id}" aria-label="预览${esc(t.name)}"`:''}>
            <div class="live-theme-thumb" data-theme="${t.theme}"><span class="live-thumb-rail"></span><span class="live-thumb-cover">MoleGo</span><span class="live-thumb-row"></span><span class="live-thumb-row"></span></div>
          </${canEdit?'a':'div'}>
          <div class="mkt-theme-copy">
            <strong>${esc(t.name)}</strong>
            <p>${esc(t.description)}</p>
            ${canEdit?`<a class="alliance-op-btn" href="/molego/${themeScope}?tab=appearance">预览与启用</a>`:''}
          </div>
        </article>`,
      )
      .join('')}</div>`;
  } else {
    const items = m.list().filter((r) => r.kind === cat);
    countLabel = `共 ${items.length} 项`;
    const rowsHtml = items
      .map(
        (r) => `<article class="mkt-item" data-market-item data-search="${esc((r.name + ' ' + r.description + ' ' + r.permissions).toLowerCase())}">
          <div class="mkt-item-main">
            <span class="mkt-icon">${icon(cat === 'agent' ? 'spark' : 'paper')}</span>
            <div class="mkt-copy">
              <div class="mkt-title-row"><a href="${base + '/' + encodeURIComponent(r.slug)}"><strong>${esc(r.name)}</strong></a><span class="mkt-meta">v${esc(r.version)} · ${priceNames[r.price]} · ${r.compute ? '自备算力' : '无需算力'}</span></div>
              <p>${esc(r.description)}</p>
            </div>
          </div>
          <div class="mkt-item-side">
            <a class="alliance-op-btn" href="${base + '/' + encodeURIComponent(r.slug)}">查看详情</a>
          </div>
        </article>`,
      )
      .join('');
    cardContent = items.length
      ? `<div class="alliance-table-toolbar">
          <label class="alliance-search-box">${icon('search')}<input type="search" aria-label="搜索市场条目" placeholder="搜索名称、说明或权限..." data-live-market-search></label>
          <span class="alliance-table-count">${countLabel}</span>
        </div>
        <div class="mkt-list">${rowsHtml}</div>
        <div class="plat-empty-strip live-market-empty" hidden>没有找到匹配的条目，试试其他关键词。</div>`
      : '<div class="plat-empty-strip">该分类暂无已上架条目。</div>';
  }

  const headToolbar =
    cat === 'plugin' || cat === 'ui_template'
      ? `<div class="plat-card-head"><div><h2>${cat === 'plugin' ? '社区插件' : 'UI 主题模板'}</h2></div><span class="alliance-table-count">${countLabel}</span></div>`
      : '';

  const bodyHtml = `${tabs(
    categories.map(([key, label, glyph]) => [key, label, tabBase + key, glyph]),
    cat,
    '市场分类',
  )}<div class="alliance-table-card mkt-card">${headToolbar}${cardContent}</div>`;

  return options.embedded
    ? `<div class="market-page market-embedded">${bodyHtml}</div>`
    : `<div class="editorial-console market-page">${heading}${bodyHtml}</div>`;
}
