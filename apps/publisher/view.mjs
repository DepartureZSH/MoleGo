import {pageHeader,navAction} from '../ui/editorial.mjs';
import {
  esc,
  form,
  input,
  showcaseConsent,
  glyph,
  orderHeading,
} from '../workbench.mjs';
export function publisherView(
  orders,
  templates = [],
  selectedTemplate,
  collab = {},
) {
  const wsCount = collab.workspaces?.length || 0;
  const todoCount = collab.todos?.length || 0;
  let html = pageHeader({
    kicker: 'PUBLISHER WORKSPACE',
    title: '发布人工作台',
    description: orders.length + ' 张委托 · 起草、评审与验收',
    actions:
      '<a class="button primary" href="/molego/board/new">发布委托</a>' +
      '<a class="button secondary" href="/molego/workspaces">协作空间 (' +
      wsCount +
      ')</a>' +
      '<a class="button secondary" href="/molego/todos">我的待办 (' +
      todoCount +
      ')</a>',
  });
  const selected = templates.find((t) => t.slug === selectedTemplate);
  html +=
    '<section class="template-shelf"><h2>模板库</h2><div class="card-grid">' +
    templates
      .map(
        (t) =>
          '<a class="resource" ' +
          (t.slug === selected?.slug ? 'aria-current="true" ' : '') +
          'href="/molego/board/new?template=' +
          encodeURIComponent(t.slug) +
          '#draft">' +
          (t.mode === 'bounty'
            ? glyph('layers', 'blue')
            : t.format === 'folder_bundle'
              ? glyph('folder', 'ochre')
              : glyph('paper')) +
          '<strong>' +
          esc(t.name) +
          '</strong><small>' +
          esc(t.brief) +
          '</small></a>',
      )
      .join('') +
    '</div></section>';
  if (orders.length) html += '<h2>我的委托</h2>';
  for (const o of orders) {
    const p = '/demands/' + o.id;
    const versionField =
      '<input type="hidden" name="expected_version" value="' +
      esc(o.version || 1) +
      '">';
    html += orderHeading(o);
    if (o.state === 'draft')
      html += '<div class="issue-actions-row">' + form(p + '/publish', '确认发布到社区', versionField, { variant: 'primary' }) + '</div>';
    if (o.state !== 'draft')
      html += '<div class="issue-actions-row"><a class="button secondary" href="/molego/demands/' + encodeURIComponent(o.id) + '">查看委托详情</a>' + (o.state === 'accepted' ? form(p + '/settle', '确认结算', versionField, { variant: 'primary' }) : '') + '</div>';
    if (o.state === 'open' && o.mode === 'proposal_bid')
      for (const r of o.responses)
        html += form(
          p + '/award',
          '选定此提案',
          versionField +
            '<p><strong>' +
            esc(r.actor_name || r.actor) +
            '</strong>：' +
            esc(r.text) +
            '</p><input type="hidden" name="winner" value="' +
            esc(r.actor) +
            '">',
          { variant: 'primary' },
        );
    if (o.state === 'collecting' && o.responses.length) {
      const rankSelects = o.responses
        .map(
          (r, idx) =>
            '<label>第 ' +
            (idx + 1) +
            ' 名<select name="ranking[]" aria-label="第 ' +
            (idx + 1) +
            ' 名">' +
            o.responses
              .map(
                (cand) =>
                  '<option value="' +
                  esc(cand.actor) +
                  '"' +
                  (cand.actor === r.actor ? ' selected' : '') +
                  '>' +
                  esc(cand.actor_name || cand.actor) +
                  '</option>',
              )
              .join('') +
            '</select></label>',
        )
        .join('');
      html += form(
        p + '/rank',
        '确认完整排名',
        versionField +
          o.responses
            .map(
              (r) =>
                '<p><strong>' +
                esc(r.actor_name || r.actor) +
                '</strong> · ' +
                esc(r.text) +
                '</p>',
            )
            .join('') +
          '<div class="rank-builder-list">' +
          rankSelects +
          '</div>',
        { variant: 'primary' },
      );
    }
    for (const d of o.state === 'acceptance' ? o.deliveries.slice(-1) : [])
      html +=
        '<p>' +
        esc(d.text) +
        '</p>' +
        (d.image ? '<img alt="交付样稿" src="' + esc(d.image) + '">' : '');
    for (const d of [
      ...o.deliveries,
      ...(o.mode === 'bounty' ? o.responses : []),
    ])
      if (d.folder)
        html +=
          '<p><a rel="noreferrer" href="' +
          esc(d.folder) +
          '">查收交付文件夹</a></p>';
    if (o.state === 'acceptance')
      html +=
        '<div class="issue-actions-row">' +
        form(
          p + '/acceptance',
          '验收通过',
          versionField + '<input type="hidden" name="decision" value="approve">',
          { variant: 'primary' },
        ) +
        form(
          p + '/acceptance',
          '要求修改',
          versionField +
            '<input type="hidden" name="decision" value="reject">' +
            input('text', '修改意见'),
          { variant: 'secondary' },
        ) +
        '</div>';
    if (
      !o.responses.length &&
      ['open', 'collecting', 'reviewing'].includes(o.state)
    )
      html +=
        '<details><summary>关闭这张委托</summary><p>关闭后停止招募，可在上方重新发单。</p>' +
        form(p + '/cancel', '确认关闭委托', versionField, { variant: 'danger' }) +
        '</details>';
    html += showcaseConsent(o, 'publisher');
    if (o.ledger?.length) {
      html +=
        '<details class="notice-tech-details"><summary>状态记录（' +
        o.ledger.length +
        '）</summary><p>' +
        esc(o.ledger.map((i) => i.intent).join(' → ')) +
        '</p></details>';
    }
    html += '</article>';
  }
  return html;
}
