import {pageHeader,emptyState,navAction} from '../ui/editorial.mjs';
import {
  esc,
  form,
  input,
  showcaseConsent,
  glyph,
  orderHeading,
} from '../workbench.mjs';
export function fulfillerView(orders, u, reputation, collab = {}) {
  const wsCount = collab.workspaces?.length || 0;
  const todoCount = collab.todos?.length || 0;
  return (
    pageHeader({
      kicker: 'FULFILLER WORKSPACE',
      title: '对接人工作台',
      description: '在已加入且获准接单的本社区搜索和交付。',
      actions:
        '<a class="button secondary" href="/molego/workspaces">协作空间 (' +
        wsCount +
        ')</a><a class="button secondary" href="/molego/todos">我的待办 (' +
        todoCount +
        ')</a>',
    }) +
    (reputation
      ? '<section class="reputation"><div><h2>我的社区信誉</h2><p>' +
        esc(reputation.tier) +
        ' · ' +
        reputation.score +
        ' 分 · 已验收 ' +
        reputation.completed +
        ' 次</p></div>' +
        form(
          '/preferences',
          '保存搜索频率',
          '<label>每分钟搜域次数<input type="number" name="limit" min="' +
            reputation.min +
            '" max="' +
            reputation.ceiling +
            '" value="' +
            reputation.limit +
            '" required></label>',
          { variant: 'secondary' },
        ) +
        '</section>'
      : '') +
    '<form id="search-orders" class="work-search"><label>搜索需求<input type="search" name="q" placeholder="按委托名称查找" value="' +
    esc(u.query) +
    '"></label><button>搜索</button></form>' +
    (!orders.length?emptyState('当前没有匹配的委托','试试其他关键词，或查看社区公开委托。',navAction('查看委托广场','/molego/board')):'') +
    orders
      .map((o) => {
        const p = '/demands/' + o.id;
        const versionField='<input type="hidden" name="expected_version" value="'+esc(o.version||1)+'">';
        let html = orderHeading(o);
        const folder = o.sidecar.core.deliveryFormats.includes('folder_bundle')
          ? '<label>交付文件夹链接<input type="url" name="folder" placeholder="https://" required></label>'
          : '';
        if (
          ['open', 'collecting'].includes(o.state) &&
          !o.responses.some((r) => r.actor === u.sub)
        )
          html += form(
            p + '/responses',
            '确认响应',
            versionField+input('text', o.mode === 'bounty' ? '参赛作品' : '响应说明') +
              (o.mode === 'bounty' ? folder : ''),
          );
        if (o.owner === u.sub && o.state === 'in_fulfillment') {
          const lastReview = o.reviews?.at(-1);
          if (lastReview?.note)
            html +=
              '<section class="review-note"><h3>发布人要求修改</h3><p style="white-space:pre-wrap">' +
              esc(lastReview.note) +
              '</p></section>';
          html += form(
            p + '/deliveries',
            '提交图文交付',
            versionField+input('text', '交付说明') +
              folder +
              '<div class="upload-field"><label><span>样稿图片</span><input type="file" aria-label="样稿图片" accept="image/png,image/jpeg,image/webp" name="image"><span class="file-surface" aria-hidden="true">' +
              glyph('image', 'blue') +
              '<span><strong data-file-name>选择样稿图片</strong><small data-file-info>PNG、JPEG 或 WebP</small></span></span></label><button data-quiet data-file-clear type="button" hidden>移除图片</button></div>',
            true,
          );
        }
        for (const d of [...(o.deliveries || []), ...(o.responses || [])])
          if (d.folder)
            html +=
              '<p><a rel="noreferrer" href="' +
              esc(d.folder) +
              '">打开已提交的文件夹</a></p>';
        return html + showcaseConsent(o, 'fulfiller') + '</article>';
      })
      .join('')
  );
}
