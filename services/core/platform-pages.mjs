import { esc, form } from '../../apps/workbench.mjs';
import { icon } from '../../apps/ui/icons.mjs';
import { pageHeader } from '../../apps/ui/editorial.mjs';

const hidden = (name, value) =>
  '<input type="hidden" name="' + esc(name) + '" value="' + esc(value) + '">';

const pricing = {
  free: '免费',
  once: '买断',
  subscription: '订阅',
  usage: '按调用',
};

const appStates = {
  pending: ['待审核', 'is-pending'],
  approved: ['已入盟', 'is-granted'],
  declined: ['已拒绝', ''],
  revoked: ['已撤销', ''],
};

const shortHost = (domain) => {
  try {
    return new URL(domain).host;
  } catch {
    return domain || '—';
  }
};

export function platformConsolePage({
  tab,
  origin,
  allied,
  accountOrigin,
  ops,
  network,
  market,
  admins,
  nameFor,
}) {
  const validTabs = ['overview', 'market', 'admins'];
  const activeTab = validTabs.includes(tab) ? tab : 'overview';
  const pendingReleases = market.pending();
  const listedItems = market.list();
  const apps = ops.applications();
  const pendingApps = apps.filter((a) => a.status === 'pending').length;

  const headerAction = allied
    ? '<span class="me-badge is-granted plat-node-pill">本节点已入盟</span>'
    : `<div class="plat-head-form">${form('/admin/alliance', '批准本社区入盟', hidden('return_to', '/molego/platform?tab=overview'), { variant: 'primary' })}</div>`;

  let body = '';
  let headCfg = {
    kicker: 'PLATFORM MANAGEMENT',
    title: '入盟审核',
    description: '审核社区入盟申请，查看节点运行概览与模拟托管通道状态。',
    actions: headerAction,
  };

  if (activeTab === 'overview') {
    const metrics = ops.metrics();
    const channel = ops.channel();
    const kpiBar = `<div class="alliance-overview-kpis" aria-label="平台运行概览">
      <div class="alliance-kpi-cell"><strong>${metrics.approvedCommunities}</strong><span>入盟社区</span></div>
      <div class="alliance-kpi-cell"><strong>${network.monthlyPublishingCommunities}</strong><span>活跃发单社区</span></div>
      <div class="alliance-kpi-cell"><strong>${network.monthlyRespondingCommunities}</strong><span>活跃接单社区</span></div>
      <div class="alliance-kpi-cell"><strong>${metrics.localPublished} / ${metrics.localResponded}</strong><span>本月发单 / 有响应</span></div>
    </div>`;

    const initLink =
      accountOrigin && accountOrigin !== origin
        ? `<a class="alliance-op-btn" href="${esc(accountOrigin)}/molego/account/communities">开社初始化审核</a>`
        : '';

    const appRows = apps
      .map((a) => {
        const [stLabel, stCls] = appStates[a.status] || [a.status, ''];
        let actions = '<span class="alliance-td-muted">—</span>';
        if (a.status === 'pending') {
          actions = `<div class="plat-row-actions">
            <span class="alliance-op-form is-primary-submit">${form('/admin/applications', '批准', hidden('id', a.id) + hidden('decision', 'approve') + hidden('return_to', '/molego/platform?tab=overview'), { variant: 'primary' })}</span>
            <span class="alliance-op-form">${form('/admin/applications', '拒绝', hidden('id', a.id) + hidden('decision', 'decline') + hidden('return_to', '/molego/platform?tab=overview'), { variant: 'quiet' })}</span>
          </div>`;
        } else if (a.status === 'approved') {
          actions = `<div class="alliance-op-confirm-wrap" data-revoke-wrap><button type="button" class="alliance-op-btn is-subtle-danger" data-arm-revoke>撤销资格</button><span class="alliance-op-armed" data-revoke-armed hidden><button type="button" class="alliance-op-btn" data-cancel-revoke>取消</button><span class="alliance-op-form is-danger-submit">${form('/admin/applications', '确认撤销', hidden('id', a.id) + hidden('decision', 'revoke') + hidden('return_to', '/molego/platform?tab=overview'), { variant: 'quiet' })}</span></span></div>`;
        }
        return `<tr class="alliance-tr">
          <td class="alliance-td-name" title="${esc(a.reason || a.name)}"><strong>${esc(a.name)}</strong></td>
          <td class="alliance-td-mono" title="${esc(a.domain)}"><span>${esc(shortHost(a.domain))}</span></td>
          <td class="alliance-td-al" title="${esc(a.contact)}"><span>${esc(a.contact)}</span></td>
          <td class="alliance-td-status"><span class="me-badge${stCls ? ' ' + stCls : ''}">${esc(stLabel)}</span></td>
          <td class="alliance-td-actions">${actions}</td>
        </tr>`;
      })
      .join('');

    const appsCard = `<div class="alliance-table-card">
      <div class="plat-card-head">
        <div><h2>入盟申请</h2><span>${esc(metrics.month)} · 本实例目录访问 ${metrics.directoryVisits} 次 · 首次加入 ${metrics.directoryJoins} 次${network.unavailable ? ` · ${network.unavailable} 个社区暂未上报` : ''}</span></div>
        <div class="plat-card-tools">${initLink}<span class="alliance-table-count">共 ${apps.length} 条</span></div>
      </div>
      ${
        apps.length
          ? `<div class="alliance-table-wrap"><table class="alliance-table is-single-line">
              <thead><tr><th>社区名称</th><th>节点域名</th><th>联系人</th><th>状态</th><th class="is-right">操作</th></tr></thead>
              <tbody>${appRows}</tbody>
            </table></div>`
          : '<div class="plat-empty-strip">暂无入盟申请。</div>'
      }
    </div>`;

    const channelActive = channel.enabled && channel.available;
    const channelToggle =
      channel.available || channel.enabled
        ? `<div class="plat-inline-form${channel.enabled ? ' is-quiet' : ''}">${form(
            '/admin/channel',
            channel.enabled ? '停用通道' : '启用模拟通道',
            hidden('enabled', channel.enabled ? 'no' : 'yes') + hidden('return_to', '/molego/platform?tab=overview'),
            { variant: channel.enabled ? 'quiet' : 'primary' },
          )}</div>`
        : '<span class="alliance-td-muted">需先入盟并启用模拟支付插件</span>';

    const receiptsHtml = channel.receipts.length
      ? `<div class="alliance-table-wrap"><table class="alliance-table is-single-line">
          <thead><tr><th>回执编号</th><th>计提基数</th><th>单位</th></tr></thead>
          <tbody>${channel.receipts
            .map(
              (r) =>
                `<tr class="alliance-tr"><td class="alliance-td-mono"><span>${esc(r.reference)}</span></td><td class="alliance-td-mono"><span>${esc(r.base_amount)}</span></td><td class="alliance-td-al"><span>${esc(r.unit)}</span></td></tr>`,
            )
            .join('')}</tbody>
        </table></div>`
      : '';

    const channelCard = `<div class="alliance-table-card">
      <div class="plat-inline-row">
        <div class="plat-inline-copy">
          <div class="plat-inline-title"><strong>模拟托管通道</strong><span class="me-badge${channelActive ? ' is-granted' : ''}">${channelActive ? '已启用' : '未启用'}</span></div>
          <span>仅记录 DEMO 模拟托管回执与计提基数，自管委托在社区自行结单。</span>
        </div>
        <div class="plat-inline-act">${channelToggle}</div>
      </div>
      ${receiptsHtml}
    </div>`;

    body = kpiBar + appsCard + channelCard;
  } else if (activeTab === 'market') {
    headCfg = {
      kicker: 'PLATFORM MANAGEMENT',
      title: '市场审核',
      description: '审核提交上架的插件、Agent 与委托模板，并管理已上架商品。',
      actions: pendingReleases.length ? `<span class="me-badge is-pending plat-node-pill">${pendingReleases.length} 项待审</span>` : '',
    };
    const pendingHtml = pendingReleases.length
      ? `<div class="plat-review-list">${pendingReleases
          .map(
            (r) => `<article class="plat-review-item">
              <div class="plat-review-copy">
                <div class="plat-inline-title"><strong>${esc(r.name)}</strong><span class="me-badge is-pending">待审核</span><span class="plat-mono-meta">${r.kind === 'template' ? '委托模板' : 'Agent'} · v${esc(r.version)} · ${pricing[r.price]}</span></div>
                <p>${esc(r.description)}</p>
                <span class="plat-review-meta">权限：${esc(r.permissions)}${r.priceNote ? ' · ' + esc(r.priceNote) : ''}</span>
              </div>
              <div class="plat-review-actions">
                <span class="alliance-op-form is-primary-submit">${form('/admin/releases', '批准上架', hidden('slug', r.slug) + hidden('version', r.version) + hidden('decision', 'approve') + hidden('return_to', '/molego/platform?tab=market'), { variant: 'primary' })}</span>
                <details class="plat-decline-pop"><summary class="alliance-op-btn">退回</summary><div class="plat-decline-form">${form('/admin/releases', '确认退回', hidden('slug', r.slug) + hidden('version', r.version) + hidden('decision', 'decline') + hidden('return_to', '/molego/platform?tab=market') + '<input name="note" placeholder="填写退回原因..." required>', { variant: 'quiet' })}</div></details>
              </div>
            </article>`,
          )
          .join('')}</div>`
      : '<div class="plat-empty-strip">暂无待审版本。</div>';

    const pendingCard = `<div class="alliance-table-card">
      <div class="plat-card-head">
        <div><h2>待审核版本</h2><span>审核通过后将上架到社区与联盟插件市场。</span></div>
        <span class="alliance-table-count">${pendingReleases.length} 项待审</span>
      </div>
      ${pendingHtml}
    </div>`;

    const listedRows = listedItems
      .map(
        (r) => `<tr class="alliance-tr">
          <td class="alliance-td-name" title="${esc(r.description || r.name)}"><strong>${esc(r.name)}</strong></td>
          <td class="alliance-td-al"><span>${r.kind === 'template' ? '委托模板' : 'Agent'}</span></td>
          <td class="alliance-td-mono"><span>v${esc(r.version)}</span></td>
          <td class="alliance-td-al"><span>${pricing[r.price]}</span></td>
          <td class="alliance-td-actions">
            <div class="alliance-op-confirm-wrap" data-revoke-wrap><button type="button" class="alliance-op-btn is-subtle-danger" data-arm-revoke>下架</button><span class="alliance-op-armed" data-revoke-armed hidden><button type="button" class="alliance-op-btn" data-cancel-revoke>取消</button><span class="alliance-op-form is-danger-submit">${form('/admin/delist', '确认下架', hidden('slug', r.slug) + hidden('return_to', '/molego/platform?tab=market'), { variant: 'quiet' })}</span></span></div>
          </td>
        </tr>`,
      )
      .join('');

    const listedCard = `<div class="alliance-table-card">
      <div class="plat-card-head">
        <div><h2>已上架商品</h2><span>当前全平台可浏览与安装的商品条目。</span></div>
        <span class="alliance-table-count">共 ${listedItems.length} 项</span>
      </div>
      ${
        listedItems.length
          ? `<div class="alliance-table-wrap"><table class="alliance-table is-single-line">
              <thead><tr><th>商品名称</th><th>类型</th><th>版本</th><th>定价</th><th class="is-right">操作</th></tr></thead>
              <tbody>${listedRows}</tbody>
            </table></div>`
          : '<div class="plat-empty-strip">暂无已上架商品。</div>'
      }
    </div>`;

    body = pendingCard + listedCard;
  } else if (activeTab === 'admins') {
    headCfg = {
      kicker: 'PLATFORM MANAGEMENT',
      title: '权限分配',
      description: '委派或撤销平台管理员与社区主理人；首位平台管理员由部署配置指定。',
      actions: `<button type="button" class="button primary me-head-cta" data-toggle-plat-grant>${icon('plus')}<span>授予权限</span></button>`,
    };
    const domainOpts = admins.domains
      .map((d) => `<option value="${esc(d)}">${esc(nameFor ? nameFor(d) : shortHost(d))} (${esc(shortHost(d))})</option>`)
      .join('');

    const grantDrawer = `<div class="alliance-add-drawer" id="platform-grant-admin" hidden>
      <div class="alliance-add-head">
        <div><h3>授予管理权限</h3><p>平台管理员可审核入盟、市场并分配权限；社区主理人仅限管理指定社区。</p></div>
        <button type="button" class="me-row-btn" data-toggle-plat-grant>收起</button>
      </div>
      ${form(
        '/admin/administrators',
        '确认授予权限',
        hidden('enabled', 'yes') +
          hidden('return_to', '/molego/platform?tab=admins') +
          `<div class="plat-grant-grid">
            <label>权限角色<select name="kind" data-plat-kind-select><option value="community"${admins.domains.length ? '' : ' disabled'}>社区主理人</option><option value="platform"${admins.domains.length ? '' : ' selected'}>平台管理员</option></select></label>
            <label>已注册账号邮箱<input type="email" name="email" placeholder="user@example.com" required></label>
            <label data-plat-domain-field${admins.domains.length ? '' : ' hidden'}>目标社区<select name="domain">${domainOpts}</select></label>
          </div>`,
        { variant: 'primary' },
      )}
    </div>`;

    const renderGroup = (title, meta, list, kind) => {
      if (!list.length) return '';
      const rows = list
        .map((row) => {
          const isActive = row.status === 'active';
          const scopeText = kind === 'platform' ? '全平台范围' : (nameFor ? nameFor(row.domain) : shortHost(row.domain));
          const scopeSub = kind === 'platform' ? '' : shortHost(row.domain);
          const op = isActive
            ? `<div class="alliance-op-confirm-wrap" data-revoke-wrap><button type="button" class="alliance-op-btn is-subtle-danger" data-arm-revoke>撤销</button><span class="alliance-op-armed" data-revoke-armed hidden><button type="button" class="alliance-op-btn" data-cancel-revoke>取消</button><span class="alliance-op-form is-danger-submit">${form('/admin/administrators', '确认撤销', hidden('kind', kind) + hidden('sub', row.sub) + hidden('enabled', 'no') + (kind === 'community' ? hidden('domain', row.domain) : '') + hidden('return_to', '/molego/platform?tab=admins'), { variant: 'quiet' })}</span></span></div>`
            : '<span class="alliance-td-muted">—</span>';
          return `<tr class="alliance-tr">
            <td class="alliance-td-name"><strong>${esc(row.name)}</strong></td>
            <td class="alliance-td-mono"><span>${esc(row.email)}</span></td>
            <td class="alliance-td-al" title="${esc(row.domain || '全平台')}"><span>${esc(scopeText)}${scopeSub && scopeSub !== scopeText ? ` · ${esc(scopeSub)}` : ''}</span></td>
            <td class="alliance-td-status"><span class="me-badge${isActive ? ' is-granted' : ''}">${isActive ? '生效中' : '已撤销'}</span></td>
            <td class="alliance-td-actions">${op}</td>
          </tr>`;
        })
        .join('');
      return `<tbody data-alliance-group>
        <tr class="alliance-group-row"><td colspan="5"><div class="alliance-group-head"><span class="alliance-group-title">${icon(kind === 'platform' ? 'shield' : 'people')}<strong>${title}</strong></span><span class="alliance-group-meta">${meta}</span><span class="alliance-group-count">${list.length} 位</span></div></td></tr>
        ${rows}
      </tbody>`;
    };

    const totalRows = admins.platform.length + admins.communities.length;
    const adminsCard = `<div class="alliance-table-card">
      ${
        totalRows
          ? `<div class="alliance-table-wrap"><table class="alliance-table is-single-line">
              <thead><tr><th>成员昵称</th><th>账号邮箱</th><th>管辖范围</th><th>状态</th><th class="is-right">操作</th></tr></thead>
              ${renderGroup('平台管理员', '可审核入盟、市场及分配管理权限', admins.platform, 'platform')}
              ${renderGroup('社区主理人', '仅管理指定社区的成员与配置', admins.communities, 'community')}
            </table></div>`
          : '<div class="plat-empty-strip">尚未委派其他管理员，点击右上角「授予权限」开始分配。</div>'
      }
    </div>`;

    const auditBlock = admins.audit.length
      ? `<details class="plat-audit-details"><summary>最近权限操作记录（${admins.audit.length} 条）</summary><div class="alliance-audit-list">${admins.audit
          .slice(0, 12)
          .map(
            (r) =>
              `<div class="alliance-audit-row"><div class="alliance-audit-meta"><strong>${esc(r.kind)} · ${esc(r.status)}</strong><span>${esc(new Date(r.created).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }))}</span></div><p>${esc(r.target)} · ${esc(r.domain || '平台范围')}</p></div>`,
          )
          .join('')}</div></details>`
      : '';

    body = grantDrawer + adminsCard + auditBlock;
  }

  return `<div class="editorial-console">${pageHeader(headCfg)}<div class="console-body alliance-comm-body" data-console-tab="platform-${activeTab}">${body}</div></div>`;
}
