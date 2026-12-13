import { displayLabels } from '@ownwe/schema';
import { esc, form, input } from '../../apps/workbench.mjs';
import { pageHeader, tabs, consoleSection, navAction, emptyState, showcaseWorkCard } from '../../apps/ui/editorial.mjs';
import { icon } from '../../apps/ui/icons.mjs';

export const hidden = (name, value) =>
  '<input type="hidden" name="' + esc(name) + '" value="' + esc(value) + '">';
const empty = (text) => '<p class="empty">' + esc(text) + '</p>';
export function admissionPage(receipt) {
  if (receipt)
    return (
      '<div class="editorial-console">' +
      navAction('返回友好社区', '/molego/friends', true) +
      pageHeader({
        kicker: 'ALLIANCE ADMISSION',
        title: '入盟申请进度',
        description: '保存本页地址可随时查看最新审核状态。',
        actions: navAction('返回社区首页', '/molego/community'),
      }) +
      consoleSection(
        receipt.name,
        receipt.domain,
        '<div class="identity-strip"><span class="state-chip">' +
          esc(states[receipt.status]) +
          '</span><strong>' +
          esc(receipt.domain) +
          '</strong></div>',
      ) +
      '</div>'
    );
  return (
    '<div class="editorial-console">' +
    navAction('返回友好社区', '/molego/friends', true) +
    pageHeader({
      kicker: 'ALLIANCE ADMISSION',
      title: '申请加入联盟',
      description: '由社区维护者提交。平台审核入盟资格，各社区自行决定友好目录和成员准入。',
    }) +
    consoleSection(
      '提交社区资料',
      '请提供可公开访问的 HTTPS 根地址与维护者联系邮箱。',
      form(
        '/network/applications',
        '提交入盟申请',
        input('name', '社区名称') +
          '<label>社区 HTTPS 根地址<input type="url" name="domain" placeholder="https://community.example" required></label><label>维护者联系邮箱<input name="contact" type="email" autocomplete="email" required></label><label>社区介绍与申请理由<textarea name="reason" maxlength="1200" required></textarea></label>',
      ),
    ) +
    '</div>'
  );
}
const states = {
  pending: '待审核',
  approved: '已入盟',
  declined: '已拒绝',
  revoked: '资格已撤销',
};
export function platformPanel(ops, network) {
  const metrics = ops.metrics(),
    apps = ops.applications(),
    channel = ops.channel();
  const ledger =
    '<section><h2>抽成通道 · 模拟账本</h2><p>记录获确认的模拟托管回执和计提基数。自管委托在社区自行结单。</p><p>通道' +
    (channel.enabled && channel.available ? '已启用' : '未启用') +
    '</p>' +
    (channel.available || channel.enabled
      ? form(
          '/admin/channel',
          channel.enabled ? '停用模拟通道' : '启用模拟通道',
          hidden('enabled', channel.enabled ? 'no' : 'yes'),
        )
      : '<p>待社区入盟并安装模拟支付插件后可启用。</p>') +
    (channel.receipts.length
      ? '<ul>' +
        channel.receipts
          .map(
            (r) =>
              '<li>' +
              esc(r.reference) +
              ' · ' +
              esc(r.base_amount) +
              ' ' +
              esc(r.unit) +
              '</li>',
          )
          .join('') +
        '</ul>'
      : '<p>暂无模拟托管回执。</p>') +
    '</section>';
  return (
    '<section class="metrics-box"><div class="metrics-heading"><h2>联盟运营</h2><small>' +
    esc(metrics.month) +
    '</small></div><dl class="metrics-grid">' +
    [
      ['入盟社区', metrics.approvedCommunities],
      ['活跃发单社区', network.monthlyPublishingCommunities],
      ['活跃接单社区', network.monthlyRespondingCommunities],
    ]
      .map(
        ([label, value]) =>
          '<div><dt>' + label + '</dt><dd>' + value + '</dd></div>',
      )
      .join('') +
    '</dl><p>本实例本月发单 ' +
    metrics.localPublished +
    ' 张，其中有响应的委托 ' +
    metrics.localResponded +
    ' 张。友好目录访问 ' +
    metrics.directoryVisits +
    ' 次，首次加入 ' +
    metrics.directoryJoins +
    ' 次。</p>' +
    (network.unavailable
      ? '<p>暂有 ' + network.unavailable + ' 个社区未能取得当月数据。</p>'
      : '') +
    '</section><section><h2>入盟申请</h2>' +
    (apps
      .map(
        (a) =>
          '<article><h3>' +
          esc(a.name) +
          '</h3><p>' +
          esc(a.domain) +
          ' · ' +
          states[a.status] +
          '</p><p>' +
          esc(a.contact) +
          '</p><p>' +
          esc(a.reason) +
          '</p>' +
          (a.status === 'pending'
            ? '<p>请核实联系人的社区维护权限后审核。</p><div class="issue-actions-row">' +
              form(
                '/admin/applications',
                '批准入盟',
                hidden('id', a.id) + hidden('decision', 'approve'),
                { variant: 'primary' },
              ) +
              form(
                '/admin/applications',
                '拒绝申请',
                hidden('id', a.id) + hidden('decision', 'decline'),
                { variant: 'danger' },
              ) +
              '</div>'
            : a.status === 'approved'
              ? '<div class="issue-actions-row">' +
                form(
                  '/admin/applications',
                  '撤销入盟资格',
                  hidden('id', a.id) + hidden('decision', 'revoke'),
                  { variant: 'danger' },
                ) +
                '</div>'
              : '') +
          '</article>',
      )
      .join('') || empty('暂无入盟申请。')) +
    '</section>' +
    ledger
  );
}
export function showcasePage(rows, title, unavailable = 0, alliance = false, filters = {}) {
  const modes = displayLabels.modes;
  const formats = displayLabels.formats;
  const activeMode = filters.mode && filters.mode in modes ? filters.mode : 'all';
  const activeFormat = filters.format && filters.format in formats ? filters.format : 'all';
  const query = String(filters.query || '').trim();
  const basePath = alliance ? '/molego/network/showcase' : '/molego/showcase';
  const qLower = query.toLowerCase();
  const filtered = rows.filter(
    (r) =>
      (activeMode === 'all' || (r.mode || 'fcfs') === activeMode) &&
      (activeFormat === 'all' || (r.format || 'qa_thread') === activeFormat) &&
      (!qLower ||
        [r.title, r.brief || '', r.creator?.name || '', r.domain || '']
          .join(' ')
          .toLowerCase()
          .includes(qLower)),
  );
  const modeOptions = [['all', '全部模式'], ...Object.entries(modes)];
  return (
    '<div class="editorial-console" data-showcase-board>' +
    pageHeader({
      kicker: alliance ? 'ALLIANCE SHOWCASE' : 'COMMUNITY SHOWCASE',
      title,
      description: alliance
        ? '跨入盟社区聚合展示、经发布人与创作者双方公开授权的已验收交付。'
        : '经发布人与创作者双方公开授权展示的社区代表交付成品，按交付模式、格式与关键词即时筛选。',
    }) +
    '<div class="filters live-filters">' +
    '<form method="get" action="' +
    basePath +
    '" role="group" aria-label="按交付模式筛选精选">' +
    hidden('format', activeFormat) +
    hidden('q', query) +
    modeOptions
      .map(
        ([k, label]) =>
          '<button type="submit" name="mode" value="' +
          esc(k) +
          '" data-showcase-mode="' +
          esc(k) +
          '" aria-pressed="' +
          String(k === activeMode) +
          '">' +
          esc(label) +
          '</button>',
      )
      .join('') +
    '</form>' +
    '<form class="live-search" method="get" action="' +
    basePath +
    '">' +
    hidden('mode', activeMode) +
    '<select name="format" aria-label="按交付格式筛选" data-showcase-format><option value="all">全部交付格式</option>' +
    [
      ['qa_thread', formats.qa_thread],
      ['folder_bundle', formats.folder_bundle],
    ]
      .map(
        ([id, label]) =>
          '<option value="' +
          esc(id) +
          '"' +
          (activeFormat === id ? ' selected' : '') +
          '>' +
          esc(label) +
          '</option>',
      )
      .join('') +
    '</select><label class="search">' +
    icon('search') +
    '<input name="q" type="search" aria-label="搜索精选交付" placeholder="搜索精选作品" value="' +
    esc(query) +
    '" data-showcase-search></label></form></div>' +
    (unavailable
      ? '<div class="soft-banner" role="status"><span>暂有 ' +
        unavailable +
        ' 个联盟社区未能取得最新精选数据。</span></div>'
      : '') +
    (rows.length
      ? '<div class="work-grid' +
        (rows.length >= 3 ? ' is-three' : '') +
        '" data-showcase-grid' +
        (filtered.length ? '' : ' hidden') +
        '>' +
        (filtered.length
          ? filtered.map((r, i) => showcaseWorkCard(r, i)).join('')
          : '') +
        '</div>' +
        '<div data-showcase-empty' +
        (filtered.length ? ' hidden' : '') +
        '>' +
        emptyState(
          '没有符合筛选条件的精选交付',
          '试试切换交付模式、交付格式或清除关键词筛选。',
          navAction('查看全部精选', basePath),
        ) +
        '</div>'
      : emptyState(
          '暂无精选交付',
          '双方同意公开且经社区维护者精选的已验收交付将展示在这里。',
          navAction('浏览委托广场', '/molego/board'),
        )) +
    '</div>'
  );
}
export function policyPanel(ops) {
  const policy = ops.policy();
  return (
    '<section><h2>搜域与引流</h2><p>信誉按账号与本社区独立计算，以已验收次数划分等级；联盟只读汇总。</p>' +
    form(
      '/admin/policy',
      '保存社区设置',
      input('min', '最低搜域次数 / 分钟', policy.min) +
        input('max', '最高搜域次数 / 分钟', policy.max) +
        input('skilled', '熟练等级所需验收次数', policy.skilled) +
        input('senior', '资深等级所需验收次数', policy.senior) +
        '<label><input type="checkbox" name="referral" value="yes" ' +
        (policy.referral ? 'checked' : '') +
        '>公开委托结单后，在精选展示与标准数据中附带返回本社区的引流链接。</label>',
    ) +
    '</section>'
  );
}
export function showcaseCurationPanel(ops) {
  const rows = ops.showcaseRows(true);
  const ready = rows.filter((r) => r.featured || r.publisher_ok || r.worker_ok);
  const pending = rows.filter((r) => !r.featured && !r.publisher_ok && !r.worker_ok);
  const renderRow = (r) =>
    '<article class="admin-order-row"><div class="admin-order-meta"><h3>' +
    esc(r.title) +
    '</h3><p>发布人' +
    (r.publisher_ok ? '已同意' : '未同意') +
    ' · 对接人' +
    (r.worker_ok ? '已同意' : '未同意') +
    '</p></div><div class="admin-order-actions">' +
    (r.featured
      ? form(
          '/admin/curate',
          '移出精选',
          hidden('id', r.id) + hidden('enabled', 'no'),
          { variant: 'secondary' },
        )
      : r.publisher_ok && r.worker_ok
        ? form(
            '/admin/curate',
            '选为社区精选',
            hidden('id', r.id) + hidden('enabled', 'yes'),
            { variant: 'primary' },
          )
        : '<span class="section-sub">等待双方公开同意</span>') +
    '</div></article>';
  return (
    '<section><h2>社区精选管理</h2><p class="section-sub">仅双方均同意公开的已验收委托可入选社区精选展示。</p>' +
    (ready.map(renderRow).join('') ||
      empty('暂无可供精选的已验收委托。')) +
    (pending.length
      ? '<details class="notice-tech-details"><summary>尚未取得双方公开同意的已验收委托（' +
        pending.length +
        '）</summary>' +
        pending.map(renderRow).join('') +
        '</details>'
      : '') +
    '</section>'
  );
}
export function ordersGovernancePanel(orders, ops, authorFor) {
  const visible = orders.filter((o) => o.state !== 'draft');
  const bucketOf = (state) => {
    if (['cancelled', 'expired'].includes(state)) return 'closed';
    if (['settled', 'closed_unmanaged'].includes(state)) return 'done';
    if (['acceptance', 'reviewing', 'accepted'].includes(state)) return 'review';
    return ['open', 'collecting'].includes(state) ? 'open' : 'working';
  };
  const chips = [
    ['all', '全部 (' + visible.length + ')'],
    ['open', '招募中'],
    ['working', '进行中'],
    ['review', '待验收'],
    ['done', '已完成'],
    ['closed', '已关闭'],
  ];
  return (
    '<section data-admin-orders><h2>本社区委托总览</h2><p class="section-sub">按状态与关键词筛选本社区的公开与进行中委托，查看响应和精选状态。</p>' +
    '<div class="inbox-bar"><div class="inbox-tabs" role="group" aria-label="委托状态筛选">' +
    chips
      .map(
        ([key, label], i) =>
          '<button type="button" class="' +
          (i === 0 ? 'secondary is-active' : 'quiet') +
          '" data-admin-order-filter="' +
          key +
          '" aria-pressed="' +
          (i === 0 ? 'true' : 'false') +
          '">' +
          esc(label) +
          '</button>',
      )
      .join('') +
    '</div><input type="search" class="ed-input" data-admin-order-search aria-label="搜索社区委托" placeholder="搜索标题或发布人"></div>' +
    (visible.length
      ? '<div class="admin-orders-list">' +
        visible
          .map((o) => {
            const author = authorFor ? authorFor(o.publisher) : { name: '社区成员' };
            const bucket = bucketOf(o.state);
            const stateLabel = displayLabels.orderStates[o.state] || o.state;
            const modeLabel = displayLabels.modes[o.mode] || o.mode;
            return (
              '<article class="admin-order-row" data-admin-order-item data-bucket="' +
              bucket +
              '" data-search="' +
              esc((o.title + ' ' + author.name + ' ' + stateLabel).toLowerCase()) +
              '"><div class="admin-order-meta"><div class="order-meta"><span class="state-chip ' +
              (bucket === 'review' ? 'pending' : bucket === 'open' || bucket === 'working' ? 'active' : '') +
              '">' +
              esc(stateLabel) +
              '</span><span>' +
              esc(modeLabel) +
              '</span><span>' +
              esc(author.name) +
              '</span><span>' +
              o.responses.length +
              ' 条响应</span><span>' +
              esc(o.sidecar?.core?.budget?.amount || '') +
              ' ' +
              esc(o.sidecar?.core?.budget?.unit || 'DEMO') +
              '</span></div><h3><a href="/molego/demands/' +
              encodeURIComponent(o.id) +
              '">' +
              esc(o.title) +
              '</a></h3></div><div class="admin-order-actions"><a class="button secondary" href="/molego/demands/' +
              encodeURIComponent(o.id) +
              '">查看详情</a></div></article>'
            );
          })
          .join('') +
        '</div><p class="empty" data-admin-orders-empty hidden>没有符合当前筛选条件的委托。</p>'
      : empty('本社区暂未发布公开委托。')) +
    '</section>' +
    showcaseCurationPanel(ops)
  );
}
export function moderation(ops) {
  return policyPanel(ops) + showcaseCurationPanel(ops);
}
export function relationshipsSection(rows) {
  const labels = { joined: '已加入', pending: '申请中', browsing: '仅浏览' };
  return consoleSection(
    '我与社区的关系',
    '汇总当前账号在各社区的加入与申请状态。',
    rows.length
      ? '<div class="card-grid">' +
          rows
            .map(
              (r) =>
                '<article class="resource"><small>' +
                labels[r.status] +
                '</small><h3>' +
                esc(r.name) +
                '</h3><p>' +
                esc(r.domain) +
                '</p>' +
                (r.alliance_name ? '<p>' + esc(r.alliance_name) + '</p>' : '') +
                navAction('访问社区', r.domain + '/molego/community') +
                '</article>',
            )
            .join('') +
          '</div>'
      : emptyState('暂无关联社区记录', '加入或访问友好社区后将在此显示。', navAction('浏览友好社区', '/molego/friends')),
  );
}
export function relationshipsPage(rows) {
  return (
    '<div class="editorial-console">' +
    pageHeader({ kicker: 'COMMUNITY RELATIONSHIPS', title: '我与社区的关系', actions: navAction('返回我的后台', '/molego/me?tab=access') }) +
    relationshipsSection(rows) +
    '</div>'
  );
}
