import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import schema from './demand.schema.json' with { type: 'json' };
import errors from './errors.json' with { type: 'json' };
import transitions from './transitions.json' with { type: 'json' };
import sample from './examples/field-notes.json' with { type: 'json' };

const ajv = new Ajv2020({ allErrors: true, strictRequired: false, strictTypes: false });
addFormats(ajv);
export const validateSidecar = ajv.compile(schema);
export { errors, transitions, sample };

export const displayLabels = Object.freeze({
  roles: Object.freeze({
    guest: '游客',
    publisher: '发布人',
    fulfiller: '对接人',
    operator: '社区运营',
    admin: '社区运营',
    alliance_admin: '联盟运营',
    platform: '平台管理员',
    account: '账号与安全',
  }),
  modes: Object.freeze({
    fcfs: '先到先得',
    proposal_bid: '提案竞标',
    bounty: '赏金竞赛',
  }),
  formats: Object.freeze({
    qa_thread: '图文',
    folder_bundle: '文件夹',
    visual_plugin: '可视化插件',
  }),
  visibilities: Object.freeze({
    public_community: '公开',
    participants_only: '私有',
  }),
  rails: Object.freeze({
    managed: '模拟托管结算',
    unmanaged: '社区自管结算',
  }),
  orderStates: Object.freeze({
    draft: '草稿',
    open: '招募中',
    collecting: '征集中',
    judging: '评审中',
    reviewing: '评审中',
    locked: '已锁单',
    awarded: '已选定',
    in_fulfillment: '履约中',
    acceptance: '待验收',
    accepted: '待结单',
    settled: '已完成',
    closed_unmanaged: '已完成（自管）',
    cancelled: '已关闭',
    expired: '已过期',
  }),
  workspaceStates: Object.freeze({
    active: '履约中',
    proposal: '提案沟通',
    competing: '参赛中',
    judging: '评审中',
    completed: '已完成',
    not_selected: '未选中',
    archived: '已归档',
  }),
  issueStates: Object.freeze({
    open: '待处理',
    in_progress: '处理中',
    needs_input: '等待补充',
    resolved: '待复核',
    closed: '已关闭',
  }),
});
export function failure(name) {
  const code = 'AIGO_E_' + name;
  return Object.assign(new Error(errors[code].message), { code, http: errors[code].http });
}

export function requireSearch({ joined, fulfiller }) {
  if (!joined) throw failure('DOMAIN_NOT_JOINED');
  if (!fulfiller) throw failure('ROLE_NOT_GRANTED');
}

export function requireManaged({ allied, payment }) {
  if (!allied) throw failure('NOT_IN_ALLIANCE');
  if (!payment) throw failure('NO_PAYMENT_PLUGIN');
}

// Plans the next state. A caller must confirm the intent before committing it.
export function planTransition({ state, mode, rail, responses = 0 }, event) {
  const row = transitions.find(
    (r) =>
      r.from === state &&
      r.event === (event === 'cancel_empty' ? 'cancel' : event) &&
      (!r.modes || r.modes.includes(mode)) &&
      (!r.rail || r.rail === rail),
  );
  if (
    !['managed', 'unmanaged'].includes(rail) ||
    !schema.properties.core.properties.deliveryMode.enum.includes(mode) ||
    !row ||
    !Number.isSafeInteger(responses) ||
    responses < 0 ||
    (['cancel','cancel_empty', 'expire_empty'].includes(event) && responses !== 0) ||
    (['rank', 'award'].includes(event) && responses === 0) ||
    (state === 'collecting' && event === 'close_window' && responses === 0)
  )
    throw failure('INVALID_TRANSITION');
  return {
    state: row.to,
    intent:
      rail === 'unmanaged' && (row.intent || event === 'settle')
        ? 'noop_unmanaged'
        : (row.intent ?? null),
  };
}
