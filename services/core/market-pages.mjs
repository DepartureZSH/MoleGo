export {storePage} from './market-ui.mjs';
import { esc, form, input } from '../../apps/workbench.mjs';
import { hidden } from './network-pages.mjs';
import { consoleSection, navAction, emptyState } from '../../apps/ui/editorial.mjs';

const pricing = {
  free: '免费',
  once: '买断',
  subscription: '订阅',
  usage: '按调用',
};
const tags = (r) =>
  (r.kind === 'template' ? '委托模板' : 'Agent') +
  ' · ' +
  esc(r.version) +
  ' · ' +
  pricing[r.price];
const url = (r) => '/molego/market/' + encodeURIComponent(r.slug);
const card = (r) =>
  '<article class="resource"><small>' +
  tags(r) +
  '</small><h2><a href="' +
  url(r) +
  '">' +
  esc(r.name) +
  '</a></h2><p>' +
  esc(r.description) +
  '</p></article>';
const links =
  '<div class="console-action-strip">' +
  navAction('浏览插件市场', '/molego/market') +
  '</div>';
export function installedSection(m, u, options = {}) {
  const installed = m.installed(u),
    licenses = m.licenses(u);
  const isAdmin = options.isAdmin ?? (u.scope ? u.scope === 'admin' : u.client === 'admin');
  const rowsHtml = installed.length
    ? `<div class="mkt-list">${installed
        .map(
          (r) =>
            `<article class="mkt-item"><div class="mkt-item-main"><div class="mkt-copy"><div class="mkt-title-row"><strong>${esc(r.name)}</strong><span class="mkt-meta">${tags(r)} · ${r.scope === 'client' ? '个人工作台' : '当前社区'}</span></div></div></div><div class="mkt-item-side">${
              r.kind === 'agent'
                ? '<a class="alliance-op-btn" rel="noreferrer" href="' + esc(r.url) + '">打开 Agent</a>'
                : '<a class="alliance-op-btn" href="/molego/board/new?template=' +
                  encodeURIComponent(r.slug + '@' + r.version) +
                  '#draft">使用模板</a>'
            }${
              (r.scope === 'community') === isAdmin
                ? '<div class="alliance-op-confirm-wrap" data-revoke-wrap><button type="button" class="alliance-op-btn is-subtle-danger" data-arm-revoke>卸载</button><span class="alliance-op-armed" data-revoke-armed hidden><button type="button" class="alliance-op-btn" data-cancel-revoke>取消</button><span class="alliance-op-form is-danger-submit">' +
                  form(
                    '/market/uninstall',
                    '确认卸载',
                    hidden('scope', r.scope) +
                      hidden('slug', r.slug) +
                      (options.returnTo ? hidden('return_to', options.returnTo) : ''),
                    { variant: 'quiet' },
                  ) +
                  '</span></span></div>'
                : ''
            }</div></article>`,
        )
        .join('')}</div>`
    : '<div class="plat-empty-strip">尚未安装插件或模板，可在上方分类中选择安装。</div>';
  const licRow = licenses.length
    ? `<div class="mkt-license-strip"><span>已获授权</span><div>${licenses.map((l) => `<span class="me-badge">${esc(l.slug)}</span>`).join('')}</div></div>`
    : '';
  return `<div class="alliance-table-card mkt-installed-card"><div class="plat-card-head"><div><h2>已安装的插件与模板</h2></div><div class="plat-card-tools">${options.embedded ? '' : '<a class="alliance-op-btn" href="/molego/market">浏览市场</a>'}<span class="alliance-table-count">${installed.length} 项</span></div></div>${rowsHtml}${licRow}</div>`;
}
export function installedPage(m, u) {
  return installedSection(m, u);
}
export function sellerSection(m, u) {
  const submissions = m.mine(u);
  const makeForm = (kind) =>
    form(
      '/market/submit',
      '提交审核',
      hidden('kind', kind) +
        input('slug', '商品标识（小写字母、数字或连字符）') +
        input('version', '版本号', '1.0.0') +
        input('name', '商品名称') +
        '<label>介绍<textarea name="description" required maxlength="1000"></textarea></label><label>定价方式<select name="price"><option value="free">免费</option><option value="once">买断</option><option value="subscription">订阅</option><option value="usage">按调用</option></select></label><label>收费商品的定价说明<input name="priceNote"></label>' +
        (kind === 'agent'
          ? '<label>Agent 入口<input name="url" type="url" required></label><label><input type="checkbox" name="compute" value="yes">使用用户自备算力</label>'
          : input('title', '模板标题') +
            '<label>模板正文<textarea name="brief" required></textarea></label><label>交付模式<select name="mode"><option value="fcfs">先到先得</option><option value="proposal_bid">提案竞标</option><option value="bounty">赏金竞赛</option></select></label><label>交付格式<select name="format"><option value="qa_thread">图文</option><option value="folder_bundle">文件夹</option></select></label>'),
    );
  return (
    '<div id="seller">' +
    consoleSection(
      '供应商工作台',
      '提交新的委托模板或 Agent 版本供平台审核，并管理已上架条目与授权。',
      '<details class="notice-tech-details"><summary>提交模板或更新版本</summary>' +
        makeForm('template') +
        '</details><details class="notice-tech-details"><summary>提交 Agent 或更新版本</summary>' +
        makeForm('agent') +
        '</details><h3>我的商品版本</h3>' +
        (submissions.length
          ? '<div class="admin-orders-list">' +
            submissions
              .map(
                (r) =>
                  '<article class="admin-order-row"><div class="admin-order-meta"><h3>' +
                  esc(r.name) +
                  '</h3><p>' +
                  tags(r) +
                  ' · ' +
                  (r.listed
                    ? '已上架'
                    : { approved: '已审核', declined: '已退回', pending: '待审核' }[r.status]) +
                  '</p>' +
                  (r.note ? '<p>' + esc(r.note) + '</p>' : '') +
                  '</div><div class="admin-order-actions">' +
                  (r.listed
                    ? form('/market/withdraw', '下架商品', hidden('slug', r.slug), { variant: 'quiet' })
                    : '') +
                  (r.listed && r.price !== 'free'
                    ? form(
                        '/market/license',
                        '登记已有授权',
                        hidden('slug', r.slug) + input('owner', '账号标识或本社区地址'),
                        { variant: 'secondary' },
                      )
                    : '') +
                  '</div></article>',
              )
              .join('') +
            '</div>'
          : '<p class="section-sub">尚未提交商品。</p>'),
    ) +
    '</div>'
  );
}
export function sellerPage(m, u) {
  return sellerSection(m, u);
}
export function marketReview(m) {
  return (
    '<section><h2>市场审核</h2>' +
    (m
      .pending()
      .map(
        (r) =>
          '<article><h3>' +
          esc(r.name) +
          '</h3><p>' +
          tags(r) +
          '</p><p>' +
          esc(r.description) +
          '</p><p>' +
          esc(r.priceNote) +
          ' · ' +
          esc(r.permissions) +
          '</p><p>' +
          esc(
            r.kind === 'agent'
              ? r.url
              : r.template.title + ' · ' + r.template.brief,
          ) +
          '</p>' +
          '<div class="issue-actions-row">' +
          form(
            '/admin/releases',
            '批准上架',
            hidden('slug', r.slug) +
              hidden('version', r.version) +
              hidden('decision', 'approve'),
            { variant: 'primary' },
          ) +
          form(
            '/admin/releases',
            '退回修改',
            hidden('slug', r.slug) +
              hidden('version', r.version) +
              hidden('decision', 'decline') +
              input('note', '退回原因'),
            { variant: 'danger' },
          ) +
          '</div></article>',
      )
      .join('') || '<p class="empty">暂无待审版本。</p>') +
    '</section><section><h2>已上架商品</h2>' +
    (m
      .list()
      .map(
        (r) =>
          '<article><h3>' +
          esc(r.name) +
          '</h3><p>' +
          tags(r) +
          '</p>' +
          form('/admin/delist', '平台下架', hidden('slug', r.slug)) +
          '</article>',
      )
      .join('') || '<p class="empty">暂无已上架商品。</p>') +
    '</section>'
  );
}
