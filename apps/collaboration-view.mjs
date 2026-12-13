import { displayLabels } from '@ownwe/schema';
import { randomUUID } from 'node:crypto';
import { pageHeader, tabs, navAction } from './ui/editorial.mjs';
import { avatar } from './ui/community-components.mjs';
import { icon } from './ui/icons.mjs';
import { esc, form, input } from './workbench.mjs';

const states = {
  ...displayLabels.issueStates,
  ...displayLabels.workspaceStates,
};
const writable = (w) => ['active', 'proposal', 'competing'].includes(w.status);
const hidden = (name, value) =>
  '<input type="hidden" name="' + esc(name) + '" value="' + esc(value) + '">';
const choices = (name, label, values, selected = '', optional = false) =>
  '<label>' +
  esc(label) +
  '<select aria-label="' +
  esc(label) +
  '" name="' +
  esc(name) +
  '">' +
  (optional ? '<option value="">不关联</option>' : '') +
  values
    .map(
      ([value, title]) =>
        '<option value="' +
        esc(value) +
        '"' +
        (value === selected ? ' selected' : '') +
        '>' +
        esc(title) +
        '</option>',
    )
    .join('') +
  '</select></label>';
const area = (name, label, max = 4000) =>
  '<label>' +
  esc(label) +
  '<textarea name="' +
  esc(name) +
  '" maxlength="' +
  max +
  '" required></textarea></label>';
const workspaceUrl = (id) => '/molego/workspaces/' + encodeURIComponent(id);
const date = (value) => {
  if (!value || !Number.isFinite(Date.parse(value))) return '';
  return esc(
    new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(value)),
  );
};
const paragraph = (text) =>
  '<p style="white-space:pre-wrap">' + esc(text) + '</p>';

export function collaborationSummary(model) {
  return (
    '<section><h2>持续协作</h2><p><a href="/molego/workspaces">' +
    (model.workspaces?.length || 0) +
    ' 个协作空间</a> · <a href="/molego/todos">' +
    (model.todos?.length || 0) +
    ' 项待办</a></p></section>'
  );
}

export function workspaceList(snapshot, opts = {}) {
  const list = snapshot?.workspaces || [];
  const active = list.filter((w) => writable(w));
  const archived = list.filter((w) => !writable(w));
  const filter = ['all', 'active', 'archived'].includes(opts.filter) ? opts.filter : 'all';
  const visible = filter === 'active' ? active : filter === 'archived' ? archived : list;
  const joined = opts.joined !== false;
  const pubGranted = Boolean(opts.pubGranted);
  const userSub = opts.userSub || '';
  const communityName = opts.communityName || '当前社区';

  const renderCard = (w) => {
    const openIssues = (w.issues || []).filter((i) => i.state !== 'closed').length;
    const revCount = (w.revisions || []).length;
    const isActive = writable(w);
    const myRole = userSub
      ? w.publisher === userSub
        ? '我发布的'
        : w.fulfiller === userSub
          ? '我承接的'
          : ''
      : '';
    return `<div class="ws-hub-card${isActive ? ' is-active' : ''}">
      <div class="ws-hub-top">
        <div class="ws-hub-badges">
          <span class="me-badge${isActive ? ' is-granted' : ''}">${esc(states[w.status] || w.status)}</span>
          ${myRole ? `<span class="me-badge">${esc(myRole)}</span>` : ''}
        </div>
        ${w.updated ? `<span class="ws-hub-time">${date(w.updated)}</span>` : ''}
      </div>
      <h3 class="ws-hub-title"><a href="${workspaceUrl(w.id)}">${esc(w.task?.title || '协作空间')}</a></h3>
      <p class="ws-hub-people">${icon('people')}<span>${esc(w.publisher_name || w.publisher)} ↔ ${esc(w.fulfiller_name || w.fulfiller)}</span></p>
      <div class="ws-hub-foot">
        <div class="ws-hub-metrics">
          <span>${icon('message')}${openIssues} 个未结问题</span>
          <span>${icon('layers')}${revCount} 个工作稿</span>
        </div>
        <a class="me-head-link" href="${workspaceUrl(w.id)}"><span>进入空间</span>${icon('arrow')}</a>
      </div>
    </div>`;
  };

  const headBar = `<div class="me-tasks-head">
    <div class="me-underline-tabs" role="tablist" aria-label="协作空间筛选">
      <a class="me-underline-tab${filter === 'all' ? ' is-active' : ''}" role="tab" aria-selected="${filter === 'all' ? 'true' : 'false'}" href="/molego/workspaces?state=all"><span>全部空间</span><em>${list.length}</em></a>
      <a class="me-underline-tab${filter === 'active' ? ' is-active' : ''}" role="tab" aria-selected="${filter === 'active' ? 'true' : 'false'}" href="/molego/workspaces?state=active"><span>进行中</span><em>${active.length}</em></a>
      <a class="me-underline-tab${filter === 'archived' ? ' is-active' : ''}" role="tab" aria-selected="${filter === 'archived' ? 'true' : 'false'}" href="/molego/workspaces?state=archived"><span>已归档</span><em>${archived.length}</em></a>
    </div>
    <div class="me-tasks-head-actions">
      <a class="me-head-link" href="/molego/board"><span>前往委托广场</span>${icon('arrow')}</a>
    </div>
  </div>`;

  let bodyContent = '';
  if (!joined && !list.length) {
    bodyContent = `<div class="me-admission-callout">
      <div class="me-admission-main">
        <span class="me-admission-icon">${icon('message')}</span>
        <div class="me-admission-copy">
          <div class="me-admission-title"><strong>尚未加入 ${esc(communityName)}</strong><span class="me-badge">未获权</span></div>
          <p>申请并获批发布或接单资格后，每次发起或承接委托都会自动创建专属协作空间，支持问题单、工作稿版本与验收留痕。</p>
        </div>
      </div>
      <div class="me-admission-cta"><a class="button primary" href="/molego/me?tab=access"><span>前往申请资格</span>${icon('arrow')}</a></div>
    </div>
    <div class="collab-guide-grid" aria-label="协作空间流程说明">
      <div class="collab-guide-step"><span class="collab-step-num">01</span><strong>发起或响应委托</strong><p>在委托广场发布需求或响应公开委托，双方确认后自动开通私密协作空间。</p></div>
      <div class="collab-guide-step"><span class="collab-step-num">02</span><strong>问题追踪与工作稿迭代</strong><p>围绕交付细节建问题单、上传样稿版本，所有修订记录按时间线清晰留存。</p></div>
      <div class="collab-guide-step"><span class="collab-step-num">03</span><strong>正式交付与验收归档</strong><p>一键将确稿提交正式交付，验收完成后自动归档为可追溯的历史记录。</p></div>
    </div>`;
  } else if (!visible.length) {
    const emptyTitle =
      filter === 'active'
        ? '当前没有进行中的协作空间'
        : filter === 'archived'
          ? '还没有已归档的协作记录'
          : '尚无协作空间';
    const emptyDesc =
      filter === 'all'
        ? '发布新委托或响应社区公开委托后，这里会为你自动创建专属协作空间。'
        : '可以切换上方筛选项查看其他状态的协作空间，或前往委托广场浏览新需求。';
    bodyContent = `<div class="collab-empty">
      <span class="collab-empty-icon">${icon('message')}</span>
      <h3>${esc(emptyTitle)}</h3>
      <p>${esc(emptyDesc)}</p>
      <div class="collab-empty-actions">
        ${pubGranted ? `<a class="button primary" href="/molego/board/new">${icon('plus')}<span>发布委托</span></a>` : ''}
        <a class="button secondary" href="/molego/board"><span>浏览委托广场</span>${icon('arrow')}</a>
      </div>
    </div>`;
  } else {
    bodyContent = `<div class="ws-hub-grid">${visible.map(renderCard).join('')}</div>`;
  }

  return `<div class="editorial-console">${pageHeader({
    kicker: 'COLLABORATION',
    title: '协作空间',
    description: '按委托与协作者独立跟进讨论、问题追踪、工作稿迭代与正式交付。',
    actions: pubGranted
      ? `<a class="button primary" href="/molego/board/new">${icon('plus')}<span>发布委托</span></a>`
      : '',
  })}<div class="me-tasks-shell collab-shell">${headBar}<div class="me-tasks-body">${bodyContent}</div></div></div>`;
}

function todoRow(t) {
  const url = t.workspace ? workspaceUrl(t.workspace) : '/molego/me?tab=tasks';
  const finishable = [
    'reply',
    'response_review',
    'revision_review',
    'information',
  ].includes(t.kind);
  const kindMeta = {
    reply: { label: '待回复', glyph: 'message' },
    issue: { label: '问题跟进', glyph: 'message' },
    response_review: { label: '提案评审', glyph: 'board' },
    revision_review: { label: '工作稿审阅', glyph: 'layers' },
    delivery: { label: '待交付', glyph: 'spark' },
    acceptance: { label: '待验收', glyph: 'shield' },
    information: { label: '提醒', glyph: 'bell' },
  }[t.kind] || { label: '待处理', glyph: 'bell' };
  return `<div class="inbox-row">
    <div class="inbox-row-main">
      <span class="inbox-row-icon is-unread">${icon(kindMeta.glyph)}</span>
      <div class="inbox-row-copy">
        <div class="inbox-row-head">
          <a class="inbox-row-title" href="${url}">${esc(t.title)}</a>
          <span class="me-badge is-pending">${esc(kindMeta.label)}</span>
        </div>
        <p class="inbox-row-sub">${date(t.updated)} · 查看后仍会保留直到确认完成</p>
      </div>
    </div>
    <div class="inbox-row-actions">
      <a class="me-head-link" href="${url}"><span>前往处理</span>${icon('arrow')}</a>
      ${finishable ? `<form method="post" action="/molego/v1/todos/${encodeURIComponent(t.id)}/complete" class="me-session-revoke">${hidden('key',randomUUID())}${hidden('expected_version', t.version)}<button type="submit" class="me-row-btn">标记已处理</button></form>` : ''}
    </div>
  </div>`;
}

export function todosPage(todos, notices = [], opts = {}) {
  const activeTab = opts.tab === 'notices' ? 'notices' : 'tasks';
  const unreadNotices = notices.filter((n) => !n.read_at);
  const communityLabel = opts.communityName || '当前社区';
  const joined = opts.joined !== false;
  const adminPendingCount = Number(opts.adminPendingCount || 0);

  const headRight =
    activeTab === 'notices' && unreadNotices.length
      ? `<form method="post" action="/molego/v1/notices/read-all" class="me-session-revoke"><button type="submit" class="me-row-btn">全部标为已读</button></form>`
      : activeTab === 'tasks' && unreadNotices.length
        ? `<a class="me-head-link" href="/molego/todos?tab=notices"><span>${unreadNotices.length} 条未读动态</span>${icon('arrow')}</a>`
        : `<a class="me-head-link" href="/molego/me?tab=settings"><span>通知偏好</span>${icon('arrow')}</a>`;

  const headBar = `<div class="me-tasks-head">
    <div class="me-underline-tabs" role="tablist" aria-label="待办收件箱栏目">
      <a class="me-underline-tab${activeTab === 'tasks' ? ' is-active' : ''}" role="tab" aria-selected="${activeTab === 'tasks' ? 'true' : 'false'}" href="/molego/todos?tab=tasks"><span>需要我处理</span><em>${todos.length}</em></a>
      <a class="me-underline-tab${activeTab === 'notices' ? ' is-active' : ''}" role="tab" aria-selected="${activeTab === 'notices' ? 'true' : 'false'}" href="/molego/todos?tab=notices"><span>准入与系统动态</span><em>${unreadNotices.length || notices.length}</em></a>
    </div>
    <div class="me-tasks-head-actions">${headRight}</div>
  </div>`;

  let bodyContent = '';
  if (activeTab === 'tasks') {
    if (!joined && !todos.length) {
      bodyContent = `<div class="me-admission-callout">
        <div class="me-admission-main">
          <span class="me-admission-icon">${icon('bell')}</span>
          <div class="me-admission-copy">
            <div class="me-admission-title"><strong>尚未加入 ${esc(communityLabel)}</strong><span class="me-badge">未获权</span></div>
            <p>申请并获批社区资格后，需要你回复、评审或验收的协作事项会自动汇总在这里。</p>
          </div>
        </div>
        <div class="me-admission-cta"><a class="button primary" href="/molego/me?tab=access"><span>申请社区资格</span>${icon('arrow')}</a></div>
      </div>`;
    } else if (todos.length) {
      bodyContent = `<div class="inbox-list">${todos.map(todoRow).join('')}</div>`;
    } else {
      bodyContent = `<div class="collab-empty">
        <span class="collab-empty-icon is-calm">${icon('bell')}</span>
        <h3>当前没有待处理事项</h3>
        <p>所有需要你回复、评审或验收的协作事项都已清空。</p>
        <div class="collab-empty-actions">
          <a class="me-head-link" href="/molego/board"><span>浏览委托广场</span>${icon('arrow')}</a>
        </div>
      </div>`;
    }
  } else {
    if (notices.length) {
      bodyContent = `<div class="inbox-list">${notices
        .map(
          (n) => `<div class="inbox-row${n.read_at ? ' is-read' : ''}">
            <div class="inbox-row-main">
              <span class="inbox-row-icon${n.read_at ? '' : ' is-unread'}">${icon('shield')}</span>
              <div class="inbox-row-copy">
                <div class="inbox-row-head">
                  <strong class="inbox-row-title">${esc(n.title)}</strong>
                  <span class="me-badge${n.read_at ? '' : ' is-granted'}">${n.read_at ? '已读' : '未读'}</span>
                </div>
                <p class="inbox-row-msg">${esc(n.message)}</p>
                <p class="inbox-row-sub">${esc(communityLabel)} · ${date(new Date(n.created).toISOString())} · ${n.mail_queued ? '已同步邮件' : '站内动态'}</p>
              </div>
            </div>
            <div class="inbox-row-actions">
              <a class="me-head-link" href="/molego/me?tab=access"><span>查看社区资格</span>${icon('arrow')}</a>
              ${!n.read_at ? `<form method="post" action="/molego/v1/notices/${encodeURIComponent(n.id)}/read" class="me-session-revoke"><button type="submit" class="me-row-btn">标为已读</button></form>` : ''}
            </div>
          </div>`,
        )
        .join('')}</div>`;
    } else {
      bodyContent = `<div class="collab-empty">
        <span class="collab-empty-icon is-calm">${icon('shield')}</span>
        <h3>暂无准入或系统动态</h3>
        <p>提交社区资格申请或收到审核结果后，相关动态会显示在这里。</p>
      </div>`;
    }
  }

  const adminBanner =
    adminPendingCount > 0
      ? `<div class="me-admission-callout inbox-admin-callout">
          <div class="me-admission-main">
            <span class="me-admission-icon">${icon('settings')}</span>
            <div class="me-admission-copy">
              <div class="me-admission-title"><strong>社区管理待办</strong><span class="me-badge is-pending">${adminPendingCount} 项待审核</span></div>
              <p>当前社区有 ${adminPendingCount} 项成员准入申请等待你审批。</p>
            </div>
          </div>
        </div>`
      : '';

  return `<div class="editorial-console">${pageHeader({
    kicker: 'MY INBOX',
    title: '我的待办',
    description: '集中处理需要你回复、评审或验收的协作事项，以及社区准入动态。',
    actions: `<a class="me-head-link" href="/molego/me?tab=settings">${icon('settings')}<span>通知设置</span></a>`,
  })}<div class="me-tasks-shell inbox-shell">${headBar}<div class="me-tasks-body">${bodyContent}</div></div>${adminBanner}</div>`;
}

export function workspacePage(w, sub) {
  const canWrite = writable(w),
    base = '/workspaces/' + w.id;
  const people = [
    [w.publisher, w.publisher_name || '发布人'],
    [w.fulfiller, w.fulfiller_name || '对接人'],
  ];
  const revisions = w.revisions.map((r) => [
    r.id,
    '工作稿 v' + r.number + ' · ' + (r.change_note || '交付版本'),
  ]);
  const openIssues = w.issues.filter((i) => i.state !== 'closed');
  const closedIssues = w.issues.filter((i) => i.state === 'closed');
  const latestRev = w.revisions.at(-1);
  const taskUrl =
    '/molego/me?tab=tasks&scope=' +
    (sub === w.publisher ? 'published' : 'claimed') +
    '#task-' +
    esc(w.demand_id);
  const taskStateLabel =
    displayLabels.orderStates[w.task.state] || w.task.state;
  const heading = (title,count,meta='') => '<header class="collab-section-head"><h2>'+esc(title)+'</h2><span>'+esc(meta||count+' 条')+'</span></header>';
  const disclosure = label => '<summary><span>'+esc(label)+'</span></summary>';
  const demandUrl = '/molego/demands/'+encodeURIComponent(w.demand_id);

  // Determine the single primary next-step CTA for the turn bar
  let turnAction =
    navAction(canWrite?'管理委托':'查看委托',canWrite?taskUrl:demandUrl);
  if (
    canWrite &&
    sub === w.fulfiller &&
    w.task.mode !== 'bounty' &&
    w.task.state === 'in_fulfillment' &&
    latestRev
  ) {
    turnAction = form(
      '/demands/' + w.demand_id + '/deliveries',
      '以工作稿 v' + latestRev.number + ' 正式交付',
      hidden('revision_id', latestRev.id) +
        hidden('expected_version', w.task.version) +
        hidden('return_to', '/molego/workspaces/' + w.id),
      { variant: 'primary' },
    );
  } else if (sub === w.publisher && w.task.state === 'acceptance') {
    turnAction =
      '<a class="button primary" href="' + taskUrl + '">前往验收当前交付</a>';
  }

  let page = navAction('返回协作空间','/molego/workspaces',true) +
    pageHeader({kicker:'COLLABORATION · 协作空间',title:w.task.title,
      description:(w.publisher_name||'发布人')+' · '+(w.fulfiller_name||'对接人'),
      actions:navAction('我的待办','/molego/todos')}) +
    '<div class="collab-context"><div class="collab-context-meta"><span class="collab-space-state">'+esc(states[w.status]||w.status)+'</span><span>任务状态：'+esc(taskStateLabel)+'</span>'+
    (latestRev?'<span>最新工作稿 v'+esc(latestRev.number)+'</span>':'<span>尚无工作稿</span>')+
    (canWrite&&openIssues.length?'<span>'+openIssues.length+' 个问题待处理</span>':'')+
    '</div><div class="collab-context-action">'+turnAction+'</div></div>';

  if (!canWrite)
    page +=
      '<div class="collab-readonly" role="status">'+icon('lock')+'<p><strong>' +
      esc(states[w.status] || w.status) +
      '，当前仅供查阅</strong><span>问题、工作稿与讨论记录已保留，新增讨论与版本操作已停止。</span></p></div>';

  page += '<section class="collab-panel collab-requirements">'+heading('当前任务要求',0,'需求版本 R'+w.task.requirements_version)+paragraph(w.task.brief)+'</section>'+
    '<nav class="console-tabs collab-section-nav" aria-label="跳转到空间内容">'+
    [['issues','问题',w.issues.length,'message'],['revisions','工作稿',w.revisions.length,'paper'],['discussion','讨论',w.comments.filter(c=>!c.issue_id).length,'people']].map(([id,label,count,glyph])=>'<a class="console-tab" href="#'+id+'">'+icon(glyph)+'<span>'+label+'</span><small>'+count+'</small></a>').join('')+'</nav>';

  // Issues section
  page += '<section class="collab-panel" id="issues">'+heading('问题与跟进',w.issues.length);
  if (canWrite)
    page +=
      '<details class="collab-compose">'+disclosure('提出问题或请求修改') +
      form(
        base + '/issues',
        '创建问题',
        input('title', '问题标题') +
          area('text', '问题内容') +
          choices(
            'assignee',
            '由谁处理',
            people,
            sub === w.publisher ? w.fulfiller : w.publisher,
          ) +
          choices('revision_id', '关联工作稿', revisions, '', true),
        { variant: 'primary' },
      ) +
      '</details>';

  const renderIssueBody = (i, closed) => {
    let out =
      '<div class="order-meta"><span class="state-chip ' +
      (closed ? '' : i.state === 'resolved' ? 'pending' : 'active') +
      '">' +
      esc(states[i.state] || i.state) +
      '</span><span>负责人：' +
      esc(people.find((p) => p[0] === i.assignee)?.[1] || '未指定') +
      '</span></div>' +
      paragraph(i.text);
    if (i.revision_id)
      out +=
        '<p><a href="#revision-' +
        esc(i.revision_id) +
        '">查看提出问题时的工作稿</a></p>';
    if (i.resolved_revision_id)
      out +=
        '<p><a href="#revision-' +
        esc(i.resolved_revision_id) +
        '">查看解决此问题的工作稿</a></p>';
    if (canWrite) {
      const fields = hidden('expected_version', i.version);
      if (closed) {
        if (sub === i.reporter)
          out +=
            '<div class="issue-actions-row">' +
            form(
              '/issues/' + i.id,
              '重新打开问题',
              fields + hidden('state', 'open'),
              { variant: 'quiet' },
            ) +
            '</div>';
      } else {
        out += '<div class="issue-actions-row">';
        if (i.state === 'open' || i.state === 'needs_input')
          out += form(
            '/issues/' + i.id,
            '开始处理',
            fields + hidden('state', 'in_progress'),
            { variant: 'secondary' },
          );
        if (['open', 'in_progress', 'needs_input'].includes(i.state)) {
          out += form(
            '/issues/' + i.id,
            '提交解决说明并请求复核',
            fields +
              hidden('state', 'resolved') +
              choices('resolved_revision_id', '解决问题的工作稿', revisions, '', true),
            { variant: 'primary' },
          );
          if (i.state !== 'needs_input')
            out += form(
              '/issues/' + i.id,
              '请求补充信息',
              fields +
                hidden('state', 'needs_input') +
                choices(
                  'waiting_for',
                  '需要谁补充',
                  people,
                  sub === w.publisher ? w.fulfiller : w.publisher,
                ),
              { variant: 'quiet' },
            );
        }
        if (sub === i.reporter && i.state === 'resolved')
          out +=
            form(
              '/issues/' + i.id,
              '确认解决并关闭问题',
              fields + hidden('state', 'closed'),
              { variant: 'primary' },
            ) +
            form(
              '/issues/' + i.id,
              '仍未解决，退回处理',
              fields + hidden('state', 'open'),
              { variant: 'secondary' },
            );
        out += '</div>';
        out +=
          '<details class="collab-compose">'+disclosure('回复此问题') +
          form(
            base + '/comments',
            '发送回复',
            hidden('issue_id', i.id) + area('text', '补充说明'),
            { variant: 'secondary' },
          ) +
          '</details>';
      }
    }
    const issueComments = w.comments.filter((c) => c.issue_id === i.id);
    if (issueComments.length) {
      out += issueComments
        .map(
          (c) =>
            '<p><strong>' +
            esc(people.find((p) => p[0] === c.author)?.[1] || c.author) +
            '</strong> · ' +
            date(c.created) +
            '</p>' +
            paragraph(c.text),
        )
        .join('');
    }
    out +=
      '<details class="collab-disclosure"><summary><span>处理历史（' +
      w.issue_history.filter((h) => h.issue === i.id).length +
      '）</span></summary><div class="collab-disclosure-body">' +
      w.issue_history
        .filter((h) => h.issue === i.id)
        .map(
          (h) =>
            '<p>' +
            date(h.created) +
            ' · ' +
            esc(people.find((p) => p[0] === h.actor)?.[1] || h.actor) +
            ' · ' +
            esc(states[h.body.state] || h.body.state) +
            '</p>',
        )
        .join('') +
      '</div></details>';
    return out;
  };

  for (const i of openIssues) {
    page +=
      '<article class="order-card issue-card" id="issue-' +
      esc(i.id) +
      '"><h3>' +
      esc(i.title) +
      '</h3>' +
      renderIssueBody(i, false) +
      '</article>';
  }
  for (const i of closedIssues) {
    page +=
      '<details class="order-card issue-card is-closed" id="issue-' +
      esc(i.id) +
      '"><summary><span class="state-chip">已关闭</span> <strong>' +
      esc(i.title) +
      '</strong></summary>' +
      renderIssueBody(i, true) +
      '</details>';
  }
  if (!w.issues.length) {
    page += '<div class="collab-section-empty">'+icon('message')+'<p>'+(canWrite?'当前没有问题单，需要确认细节时可提出问题。':'没有问题记录。')+'</p></div>';
  }

  // Revisions section
  page += '</section><section class="collab-panel" id="revisions">'+heading('工作稿与版本历史',w.revisions.length);
  if (canWrite && sub === w.fulfiller)
    page +=
      '<details class="collab-compose">'+disclosure('提交新工作稿') +
      form(
        base + '/revisions',
        '保存新工作稿',
        hidden('expected_version', w.version) +
          area('text', '工作稿内容或交付说明', 1500) +
          input('change_note', '本版修改说明') +
          '<label>可选文件夹链接<input type="url" name="folder" placeholder="https://"></label>' +
          '<label>可选样稿<input type="file" name="image" accept="image/png,image/jpeg,image/webp"></label>' +
          (openIssues.length
            ? '<fieldset><legend>本版关联的待办问题</legend>' +
              openIssues
                .map(
                  (i) =>
                    '<label><input type="checkbox" name="issue_ids[]" value="' +
                    esc(i.id) +
                    '">' +
                    esc(i.title) +
                    '</label>',
                )
                .join('') +
              '</fieldset>'
            : ''),
        { upload: true, variant: 'primary' },
      ) +
      '</details>';
  for (const r of w.revisions) {
    page +=
      '<article class="order-card collab-revision" id="revision-' +
      esc(r.id) +
      '"><div class="order-meta"><span class="state-chip active">工作稿 v' +
      r.number +
      '</span><span>' +
      date(r.created) +
      '</span><span>对应需求 R' +
      r.requirements_version +
      '</span></div><h3>' +
      esc(r.change_note || '交付工作稿') +
      '</h3>' +
      paragraph(r.text) +
      (r.image
        ? '<img style="max-width:100%" alt="工作稿 v' +
          r.number +
          ' 样稿" src="' +
          esc(r.image) +
          '">'
        : '') +
      (r.folder
        ? '<div class="collab-resource">'+icon('folder')+'<a class="nav-action" href="' +
          esc(r.folder) +
          '" target="_blank" rel="noopener noreferrer"><span>打开外链文件夹</span>'+icon('external')+'</a><small>文件由外部存储提供</small></div>'
        : '') +
      '<details class="collab-disclosure">'+disclosure('查看当时的任务要求 · R'+r.requirements_version)+'<div class="collab-disclosure-body"><h4>' +
      esc(r.requirements.title) +
      '</h4>' +
      paragraph(r.requirements.brief) +
      '</div></details>';
    if (
      canWrite &&
      sub === w.fulfiller &&
      w.task.mode === 'bounty' &&
      w.task.state === 'collecting'
    )
      page += form(
        base + '/entry',
        '确认使用工作稿 v' + r.number + ' 更新参赛作品',
        hidden('revision_id', r.id) +
          hidden('expected_version', w.task.version),
        { variant: 'secondary' },
      );
    if (
      canWrite &&
      sub === w.fulfiller &&
      w.task.mode !== 'bounty' &&
      w.task.state === 'in_fulfillment'
    )
      page += form(
        '/demands/' + w.demand_id + '/deliveries',
        '确认以工作稿 v' + r.number + ' 正式交付',
        hidden('revision_id', r.id) +
          hidden('expected_version', w.task.version) +
          hidden('return_to', '/molego/workspaces/' + w.id),
        { variant: 'secondary' },
      );
    page += '</article>';
  }
  if (!w.revisions.length) {
    page += '<div class="collab-section-empty">'+icon('paper')+'<p>尚未保存任何工作稿。</p></div>';
  }

  // Discussion section
  page += '</section><section class="collab-panel" id="discussion">'+heading('空间讨论',w.comments.filter(c=>!c.issue_id).length);
  for (const c of w.comments.filter((c) => !c.issue_id)) {
    page +=
      '<article class="order-card collab-comment"><header class="collab-comment-head">'+avatar({id:c.author,name:people.find(p=>p[0]===c.author)?.[1]},'mini-avatar')+'<strong>' +
      esc(people.find((p) => p[0] === c.author)?.[1] || c.author) +
      '</strong><time datetime="'+esc(c.created)+'">' +
      date(c.created) +
      '</time></header>' +
      paragraph(c.text);
    if (canWrite && c.author !== sub)
      page +=
        '<details class="collab-compose">'+disclosure('回复这条留言') +
        form(
          base + '/comments',
          '发送回复',
          hidden('reply_to', c.id) + area('text', '回复内容'),
          { variant: 'secondary' },
        ) +
        '</details>';
    page += '</article>';
  }
  if(!w.comments.some(c=>!c.issue_id))page+='<div class="collab-section-empty">'+icon('message')+'<p>'+(canWrite?'还没有讨论，可以在这里与对方沟通。':'没有讨论记录。')+'</p></div>';
  if (canWrite)
    page += form(
      base + '/comments',
      '发送留言',
      area('text', '留言内容') +
        '<label><input type="checkbox" name="request_reply" value="yes">需要对方回复并形成待办</label>',
      { variant: 'secondary' },
    );
  return '<div class="collaboration-sync collab-sync-note" role="status" aria-live="polite" data-collaboration-status hidden></div><div class="editorial-console collab-page" data-collaboration-live>'+page+'</section></div>';
}
