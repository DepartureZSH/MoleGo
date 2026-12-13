import { esc, form, input } from '../../apps/workbench.mjs';
import { icon } from '../../apps/ui/icons.mjs';
import { pageHeader, tabs, consoleSection, navAction, emptyState } from '../../apps/ui/editorial.mjs';

const hidden = (name, value) =>
  '<input type="hidden" name="' + esc(name) + '" value="' + esc(value) + '">';

const editionNames = {
  community: '社区开源版',
  domestic_hosted: '国内托管联盟版',
  enterprise: '企业专享版',
};

export function allianceConsolePage(model, currentOrigin, options = {}) {
  const { isPlatform, alliances, audit } = model;
  const validTabs = isPlatform
    ? ['overview', 'communities', 'admins', 'market', 'audit', 'create']
    : ['overview', 'communities', 'admins', 'market', 'audit'];
  const activeTab = validTabs.includes(options.tab) ? options.tab : 'overview';
  const activeCommunities = alliances.reduce(
    (n, a) => n + a.communities.filter((c) => c.status === 'active').length,
    0,
  );
  const totalAdmins = alliances.reduce(
    (n, a) => n + a.admins.filter((m) => m.status === 'active').length,
    0,
  );

  if (activeTab === 'market') {
    return `<div class="editorial-console">${pageHeader({
      kicker: 'ALLIANCE CONSOLE',
      title: '插件市场',
      description: '浏览与配置社区插件、Agent、UI 主题与委托模板。',
    })}<div class="console-body alliance-comm-body" data-console-tab="market">${options.marketHtml || ''}</div></div>`;
  }

  if (activeTab === 'create' && isPlatform) {
    return `<div class="editorial-console">${pageHeader({
      kicker: 'PLATFORM · ALLIANCE CONSOLE',
      title: '创建独立联盟',
      description: '创建独立联盟实体，随后可在「所属社区」与「运营成员」页面分别绑定社区与指派运营。',
      actions: navAction('返回联盟列表', '/molego/alliance?tab=overview', true),
    })}<div class="console-body" data-console-tab="create">${consoleSection(
      '填写联盟资料',
      '联盟运营账号仅限管理其所属联盟名下的社区，越权访问外部社区将被自动拦截。',
      form(
        '/alliance/create',
        '创建联盟实体',
        input('slug', '联盟标识（小写字母/数字/连字符）') +
          input('name', '联盟名称') +
          '<label>版本形态<select name="edition"><option value="community">社区开源版</option><option value="domestic_hosted">国内托管联盟版</option><option value="enterprise">企业专享版</option></select></label>' +
          '<label>联盟简介<textarea name="description" maxlength="400"></textarea></label>' +
          '<label>主体名称（可选）<input name="org_name" maxlength="120"></label>' +
          '<label>备案编号（可选）<input name="icp_number" maxlength="80"></label>',
        { variant: 'primary' },
      ),
    )}</div></div>`;
  }

  if (activeTab === 'communities') {
    const flatRows = [];
    for (const al of alliances) {
      for (const c of al.communities) {
        if (c.status !== 'active') continue;
        const commTitle = options.nameFor ? options.nameFor(c.domain) : new URL(c.domain).host;
        const host = (() => { try { return new URL(c.domain).host; } catch { return c.domain; } })();
        const sp = c.split;
        const total = (sp.aigoPct || 0) + (sp.alliancePct || 0) + (sp.communityPct || 0);
        flatRows.push({
          alId: al.id,
          alName: al.name,
          domain: c.domain,
          host,
          commTitle,
          inspectHref: c.domain === currentOrigin ? '/molego/admin' : c.domain + '/molego/admin',
          sp,
          totalPct: total,
          creatorPct: 100 - total,
        });
      }
    }

    const addPanel = alliances.length
      ? `<div class="alliance-add-drawer" id="alliance-add-community" hidden>
          <div class="alliance-add-head">
            <div><h3>将社区纳入联盟</h3><p>绑定后按下方协议比例配置展示（平台 + 联盟 + 社区 ≤ 25%，仅作协议配置，不经手资金）。</p></div>
            <button type="button" class="me-row-btn" data-toggle-add-comm>收起</button>
          </div>
          ${form(
            '/alliance/communities',
            '纳入联盟并启用规则',
            (alliances.length === 1
              ? hidden('alliance_id', alliances[0].id)
              : `<label>所属联盟<select name="alliance_id">${alliances.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></label>`) +
              hidden('return_to', '/molego/alliance?tab=communities') +
              `<div class="alliance-add-grid">
                <label class="alliance-add-url">社区 HTTPS 地址<input type="url" name="domain" placeholder="https://community.example" required></label>
                <label>平台 %<input type="number" name="aigoPct" min="0" max="25" value="2" required></label>
                <label>联盟 %<input type="number" name="alliancePct" min="0" max="25" value="5" required></label>
                <label>社区 %<input type="number" name="communityPct" min="0" max="25" value="8" required></label>
              </div>`,
            { variant: 'primary' },
          )}
        </div>`
      : '';

    const allianceFilter =
      alliances.length > 1
        ? `<select class="alliance-filter-select" aria-label="按联盟筛选" data-alliance-comm-filter>
            <option value="all">全部联盟</option>
            ${alliances.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}
          </select>`
        : '';

    const groupedBodies = alliances
      .map((al) => {
        const rows = flatRows.filter((r) => r.alId === al.id);
        if (!rows.length) return '';
        const itemsHtml = rows
          .map((r) => {
            const searchHay = (r.commTitle + ' ' + r.domain + ' ' + r.host + ' ' + r.alName).toLowerCase();
            return `<tr class="alliance-tr" data-comm-row data-alliance-id="${esc(r.alId)}" data-search="${esc(searchHay)}">
                <td class="alliance-td-name" title="${esc(r.commTitle)}"><strong>${esc(r.commTitle)}</strong></td>
                <td class="alliance-td-mono" title="${esc(r.domain)}"><span>${esc(r.host)}</span></td>
                <td class="alliance-td-split" title="平台 ${r.sp.aigoPct}% · 联盟 ${r.sp.alliancePct}% · 社区 ${r.sp.communityPct}% · 创作者 ${r.creatorPct}%"><span>总 ${r.totalPct}% · 创作者 ${r.creatorPct}%</span></td>
                <td class="alliance-td-status"><span class="me-badge is-granted">已托管</span></td>
                <td class="alliance-td-actions">
                  <button type="button" class="alliance-op-btn" data-open-comm-detail
                    data-comm-name="${esc(r.commTitle)}"
                    data-comm-domain="${esc(r.domain)}"
                    data-comm-host="${esc(r.host)}"
                    data-comm-alliance-id="${esc(r.alId)}"
                    data-comm-alliance-name="${esc(r.alName)}"
                    data-comm-inspect="${esc(r.inspectHref)}"
                    data-comm-aigo="${r.sp.aigoPct || 0}"
                    data-comm-alliance="${r.sp.alliancePct || 0}"
                    data-comm-community="${r.sp.communityPct || 0}"
                    data-comm-creator="${r.creatorPct}">详情</button>
                </td>
              </tr>`;
          })
          .join('');
        return `<tbody data-alliance-group data-alliance-id="${esc(al.id)}">
            <tr class="alliance-group-row" data-group-header>
              <td colspan="5">
                <div class="alliance-group-head">
                  <span class="alliance-group-title">${icon('network')}<strong>${esc(al.name)}</strong></span>
                  <span class="alliance-group-meta">${esc(al.slug)} · ${esc(editionNames[al.edition] || al.edition)}</span>
                  <span class="alliance-group-count" data-group-count>${rows.length} 个社区</span>
                </div>
              </td>
            </tr>
            ${itemsHtml}
          </tbody>`;
      })
      .join('');

    const detailModal = `<dialog class="alliance-detail-modal" id="alliance-comm-modal" aria-labelledby="alliance-comm-modal-title">
      <div class="alliance-modal-sheet">
        <div class="alliance-modal-head">
          <div class="alliance-modal-title-group">
            <div class="alliance-modal-title-row"><h2 id="alliance-comm-modal-title" data-modal-name>社区详情</h2><span class="me-badge is-granted">已托管</span></div>
            <div class="alliance-modal-meta">
              <span class="alliance-modal-sub" data-modal-domain></span>
              <span class="alliance-modal-dot" aria-hidden="true">·</span>
              <span class="alliance-modal-al" data-modal-alliance></span>
            </div>
          </div>
          <button type="button" class="alliance-modal-close" data-close-comm-modal aria-label="关闭弹窗">${icon('close')}</button>
        </div>
        <div class="alliance-modal-section">
          <div class="alliance-modal-sec-head">
            <div>
              <h3>调整协议分成比例</h3>
              <span>仅作协议配置，不经手资金</span>
            </div>
            <span class="alliance-split-cap" data-modal-cap-badge>协议合计 15% / 25%</span>
          </div>
          <div class="alliance-split-visual" aria-live="polite">
            <div class="alliance-split-bar" aria-hidden="true">
              <i class="seg-aigo" data-seg-aigo style="flex:2"></i>
              <i class="seg-alliance" data-seg-alliance style="flex:5"></i>
              <i class="seg-community" data-seg-community style="flex:8"></i>
              <i class="seg-creator" data-seg-creator style="flex:85"></i>
            </div>
            <div class="alliance-split-legend">
              <div class="alliance-legend-items">
                <span><b class="dot-aigo"></b>平台 <em data-leg-aigo>2%</em></span>
                <span><b class="dot-alliance"></b>联盟 <em data-leg-alliance>5%</em></span>
                <span><b class="dot-community"></b>社区 <em data-leg-community>8%</em></span>
              </div>
              <div class="alliance-legend-creator"><b class="dot-creator"></b>创作者归属 <strong data-modal-creator>85%</strong></div>
            </div>
          </div>
          ${form(
            '/alliance/split',
            '保存分成规则',
            hidden('alliance_id', '') +
              hidden('domain', '') +
              hidden('return_to', '/molego/alliance?tab=communities') +
              `<div class="alliance-modal-split-grid">
                <label><span>平台分成</span><div class="alliance-pct-field"><input type="number" name="aigoPct" min="0" max="25" value="2" required><i>%</i></div></label>
                <label><span>联盟分成</span><div class="alliance-pct-field"><input type="number" name="alliancePct" min="0" max="25" value="5" required><i>%</i></div></label>
                <label><span>社区分成</span><div class="alliance-pct-field"><input type="number" name="communityPct" min="0" max="25" value="8" required><i>%</i></div></label>
              </div>`,
            { variant: 'primary' },
          )}
        </div>
        <div class="alliance-remove-confirm" data-remove-confirm-box hidden>
          <div class="alliance-remove-confirm-head">
            <strong>确认将此社区移出联盟？</strong>
            <p>移出后 <code data-remove-confirm-target></code> 将脱离当前联盟的协议规则与巡检视图（可随时重新纳入）。请输入上方社区名称以确认操作：</p>
          </div>
          <div class="alliance-remove-confirm-controls">
            <input type="text" class="alliance-confirm-input" placeholder="输入社区名称以确认移出" aria-label="输入社区名称确认移出" autocomplete="off" data-remove-confirm-input>
            <div class="alliance-remove-confirm-actions">
              <button type="button" class="alliance-confirm-cancel" data-cancel-remove-confirm>取消</button>
              <div class="alliance-modal-danger" data-modal-remove-wrap>${form('/alliance/communities/remove', '确认移出', hidden('alliance_id', '') + hidden('domain', '') + hidden('return_to', '/molego/alliance?tab=communities'), { variant: 'quiet', disabled: true })}</div>
            </div>
          </div>
        </div>
        <div class="alliance-modal-foot">
          <a class="alliance-foot-link" href="/molego/admin" data-modal-inspect><span>巡检社区后台</span>${icon('arrow')}</a>
          <button type="button" class="alliance-danger-trigger" data-open-remove-confirm>移出联盟</button>
        </div>
      </div>
    </dialog>`;

    const body = alliances.length
      ? `${addPanel}<div class="alliance-table-card" data-alliance-comm-table>
          <div class="alliance-table-toolbar">
            <label class="alliance-search-box">${icon('search')}<input type="search" placeholder="搜索社区名称、域名或联盟..." aria-label="搜索联盟社区" data-alliance-comm-search></label>
            <div class="alliance-toolbar-right">
              ${allianceFilter}
              <span class="alliance-table-count" data-alliance-comm-count>共 ${flatRows.length} 个社区</span>
            </div>
          </div>
          ${
            flatRows.length
              ? `<div class="alliance-table-wrap"><table class="alliance-table is-single-line">
                  <thead><tr><th>社区名称</th><th>节点域名</th><th>协议分成</th><th>状态</th><th class="is-right">操作</th></tr></thead>
                  ${groupedBodies}
                  <tbody><tr class="alliance-empty-row" data-alliance-comm-empty hidden><td colspan="5">没有找到匹配的社区，试试其他名称或域名。</td></tr></tbody>
                </table></div>`
              : `<div class="alliance-table-empty"><p>当前联盟尚未纳入任何社区。</p><button type="button" class="button primary" data-toggle-add-comm>纳入首个社区</button></div>`
          }
        </div>${detailModal}`
      : emptyState('暂无可管理的联盟', isPlatform ? '请先创建联盟实体，再将社区纳入联盟。' : '请联系平台管理员为你分配所管辖的联盟实体。', isPlatform ? '<a class="button primary" href="/molego/alliance?tab=create">创建联盟</a>' : '');

    return `<div class="editorial-console">${pageHeader({
      kicker: 'ALLIANCE CONSOLE',
      title: '联盟社区',
      description: '以单行表格集中检索联盟名下社区，点击「详情」查看分成规则、巡检后台或移出联盟。',
      actions: alliances.length ? `<button type="button" class="button primary me-head-cta" data-toggle-add-comm>${icon('plus')}<span>纳入社区</span></button>` : '',
    })}<div class="console-body alliance-comm-body" data-console-tab="communities">${body}</div></div>`;
  }

  if (activeTab === 'admins') {
    const flatAdmins = [];
    for (const al of alliances) {
      for (const adm of al.admins) {
        flatAdmins.push({
          alId: al.id,
          alName: al.name,
          sub: adm.sub,
          name: adm.name,
          email: adm.email,
          status: adm.status,
        });
      }
    }

    const addAdminPanel =
      isPlatform && alliances.length
        ? `<div class="alliance-add-drawer" id="alliance-add-admin" hidden>
            <div class="alliance-add-head">
              <div><h3>分配联盟运营账号</h3><p>仅限为已注册的 MoleGo 账号授予对应联盟的运营权限。</p></div>
              <button type="button" class="me-row-btn" data-toggle-add-admin>收起</button>
            </div>
            ${form(
              '/alliance/admins',
              '授予联盟运营权',
              (alliances.length === 1
                ? hidden('alliance_id', alliances[0].id)
                : `<label>所属联盟<select name="alliance_id">${alliances.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></label>`) +
                hidden('enabled', 'yes') +
                hidden('return_to', '/molego/alliance?tab=admins') +
                `<div class="alliance-add-admin-row"><label>已注册账号邮箱<input type="email" name="email" placeholder="operator@example.com" required></label></div>`,
              { variant: 'primary' },
            )}
          </div>`
        : '';

    const adminAllianceFilter =
      alliances.length > 1
        ? `<select class="alliance-filter-select" aria-label="按联盟筛选" data-alliance-admin-filter>
            <option value="all">全部联盟</option>
            ${alliances.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}
          </select>`
        : '';

    const colSpan = isPlatform ? 4 : 3;
    const adminGroupedBodies = alliances
      .map((al) => {
        const rows = flatAdmins.filter((adm) => adm.alId === al.id);
        if (!rows.length) return '';
        const itemsHtml = rows
          .map((adm) => {
            const searchHay = (adm.name + ' ' + adm.email + ' ' + adm.alName).toLowerCase();
            const isActive = adm.status === 'active';
            const opCell =
              isPlatform && isActive
                ? `<div class="alliance-op-confirm-wrap" data-revoke-wrap><button type="button" class="alliance-op-btn is-subtle-danger" data-arm-revoke>撤销运营权</button><span class="alliance-op-armed" data-revoke-armed hidden><button type="button" class="alliance-op-btn" data-cancel-revoke>取消</button><span class="alliance-op-form is-danger-submit">${form('/alliance/admins', '确认撤销', hidden('alliance_id', adm.alId) + hidden('sub', adm.sub) + hidden('enabled', 'no') + hidden('return_to', '/molego/alliance?tab=admins'), { variant: 'quiet' })}</span></span></div>`
                : '<span class="alliance-td-muted">—</span>';
            return `<tr class="alliance-tr" data-admin-row data-alliance-id="${esc(adm.alId)}" data-search="${esc(searchHay)}">
                <td class="alliance-td-name" title="${esc(adm.name)}"><strong>${esc(adm.name)}</strong></td>
                <td class="alliance-td-mono" title="${esc(adm.email)}"><span>${esc(adm.email)}</span></td>
                <td class="alliance-td-status"><span class="me-badge${isActive ? ' is-granted' : ''}">${isActive ? '生效中' : '已撤销'}</span></td>
                ${isPlatform ? `<td class="alliance-td-actions">${opCell}</td>` : ''}
              </tr>`;
          })
          .join('');
        return `<tbody data-alliance-group data-alliance-id="${esc(al.id)}">
            <tr class="alliance-group-row" data-group-header>
              <td colspan="${colSpan}">
                <div class="alliance-group-head">
                  <span class="alliance-group-title">${icon('network')}<strong>${esc(al.name)}</strong></span>
                  <span class="alliance-group-meta">${esc(al.slug)} · ${esc(editionNames[al.edition] || al.edition)}</span>
                  <span class="alliance-group-count" data-group-count>${rows.length} 位成员</span>
                </div>
              </td>
            </tr>
            ${itemsHtml}
          </tbody>`;
      })
      .join('');

    const body = alliances.length
      ? `${addAdminPanel}<div class="alliance-table-card" data-alliance-admin-table>
          <div class="alliance-table-toolbar">
            <label class="alliance-search-box">${icon('search')}<input type="search" placeholder="搜索昵称、邮箱或所属联盟..." aria-label="搜索联盟运营成员" data-alliance-admin-search></label>
            <div class="alliance-toolbar-right">
              ${adminAllianceFilter}
              <span class="alliance-table-count" data-alliance-admin-count>共 ${flatAdmins.length} 位成员</span>
            </div>
          </div>
          ${
            flatAdmins.length
              ? `<div class="alliance-table-wrap"><table class="alliance-table is-single-line">
                  <thead><tr><th>成员昵称</th><th>账号邮箱</th><th>状态</th>${isPlatform ? '<th class="is-right">操作</th>' : ''}</tr></thead>
                  ${adminGroupedBodies}
                  <tbody><tr class="alliance-empty-row" data-alliance-admin-empty hidden><td colspan="${colSpan}">没有找到匹配的联盟运营成员。</td></tr></tbody>
                </table></div>`
              : `<div class="alliance-table-empty"><p>尚未指定联盟运营成员。</p>${isPlatform ? '<button type="button" class="button primary" data-toggle-add-admin>分配首位运营</button>' : ''}</div>`
          }
        </div>`
      : emptyState('暂无联盟实体', '尚未分配或创建联盟实体。');

    return `<div class="editorial-console">${pageHeader({
      kicker: 'ALLIANCE CONSOLE',
      title: '联盟运营',
      description: isPlatform ? '管理各联盟的联盟运营成员，支持按昵称、邮箱或联盟实时检索与授权撤销。' : '查看当前联盟的联盟运营成员分工。',
      actions: isPlatform && alliances.length ? `<button type="button" class="button primary me-head-cta" data-toggle-add-admin>${icon('plus')}<span>分配运营</span></button>` : '',
    })}<div class="console-body alliance-comm-body" data-console-tab="admins">${body}</div></div>`;
  }

  if (activeTab === 'audit') {
    const auditRows = audit.length
      ? `<div class="alliance-audit-list">${audit
          .map(
            (a) =>
              `<div class="alliance-audit-row"><div class="alliance-audit-meta"><strong>${esc(a.action)}</strong><span>${esc(new Date(a.created).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }))}</span></div><p>${esc(a.target || '—')}${a.detail ? ' · ' + esc(a.detail) : ''}</p></div>`,
          )
          .join('')}</div>`
      : emptyState('暂无治理审计记录', '创建联盟、增删社区、调整分成或委派运营后，将在此保留不可篡改的审计日志。');
    return `<div class="editorial-console">${pageHeader({
      kicker: 'ALLIANCE CONSOLE',
      title: '治理审计',
      description: `最近 ${audit.length} 条联盟级治理操作记录。`,
    })}<div class="console-body" data-console-tab="audit">${consoleSection('操作审计日志', '记录联盟实体、所属社区与运营权限的变更历史。', auditRows)}</div></div>`;
  }

  const kpiBar = `<div class="alliance-overview-kpis">
    <div class="alliance-kpi-cell"><span class="alliance-kpi-label">管辖联盟实体</span><strong>${alliances.length}</strong></div>
    <a class="alliance-kpi-cell is-link" href="/molego/alliance?tab=communities"><span class="alliance-kpi-label">活跃所属社区</span><strong>${activeCommunities}</strong></a>
    <a class="alliance-kpi-cell is-link" href="/molego/alliance?tab=admins"><span class="alliance-kpi-label">生效运营成员</span><strong>${totalAdmins}</strong></a>
    <div class="alliance-kpi-cell"><span class="alliance-kpi-label">协议分成上限</span><strong>≤ 25%</strong></div>
  </div>`;

  const entityList = alliances.length
    ? `<div class="alliance-list-shell">
        <div class="alliance-list-head"><h2>联盟清单</h2><span>${alliances.length} 个实体</span></div>
        <div class="alliance-entity-list">${alliances
          .map((al) => {
            const commCount = al.communities.filter((c) => c.status === 'active').length;
            const admCount = al.admins.filter((m) => m.status === 'active').length;
            const metaLine = [al.slug, editionNames[al.edition] || al.edition, al.org_name, al.icp_number]
              .filter(Boolean)
              .join(' · ');
            return `<div class="alliance-entity-row">
              <div class="alliance-entity-main">
                <span class="alliance-entity-icon">${icon('network')}</span>
                <div class="alliance-entity-copy">
                  <div class="alliance-entity-title"><h3>${esc(al.name)}</h3><span class="me-badge is-granted">运行中</span></div>
                  <p class="alliance-entity-meta">${esc(metaLine)}</p>
                  ${al.description ? `<p class="alliance-entity-desc">${esc(al.description)}</p>` : ''}
                </div>
              </div>
              <div class="alliance-entity-metrics">
                <div class="alliance-metric-pair"><strong>${commCount}</strong><span>所属社区</span></div>
                <div class="alliance-metric-pair"><strong>${admCount}</strong><span>运营成员</span></div>
              </div>
            </div>`;
          })
          .join('')}</div>
      </div>`
    : emptyState(
        '尚未创建联盟实体',
        isPlatform ? '点击右上角「创建联盟」，建立首个独立联盟实体。' : '请联系平台管理员为你分配所管辖的联盟实体。',
        isPlatform ? '<a class="button primary" href="/molego/alliance?tab=create">创建联盟</a>' : '',
      );

  return `<div class="editorial-console">${pageHeader({
    kicker: isPlatform ? 'PLATFORM · ALLIANCE CONSOLE' : 'ALLIANCE CONSOLE',
    title: '联盟概览',
    description: isPlatform
      ? '查看平台下辖的独立联盟实体与核心治理指标。'
      : '查看你所管辖的联盟实体与核心治理指标。',
    actions: isPlatform ? `<a class="button primary me-head-cta" href="/molego/alliance?tab=create">${icon('plus')}<span>创建联盟</span></a>` : '',
  })}<div class="console-body alliance-overview-body" data-console-tab="overview">${kpiBar}${entityList}</div></div>`;
}

export function platformAllianceBridge(model) {
  return `<section class="console-section"><h2>独立联盟实体（${model.alliances.length}）</h2><p class="section-sub">管理独立联盟实体、委派联盟运营账号、配置所属社区协议分成上限（≤ 25%）。</p><div class="console-action-strip">${navAction('进入联盟控制台', '/molego/alliance')}</div></section>`;
}
