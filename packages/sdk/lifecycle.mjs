import { randomUUID } from 'node:crypto';
import {
  sample,
  validateSidecar,
  requireManaged,
  planTransition,
  failure,
} from '@ownwe/schema';
import { templates, formatNames, folderReference } from './templates.mjs';
import { runtimeCatalog, runtimeLabelExtension } from '@ownwe/schema/runtime-catalog';
export const modes = {
  fcfs: '先到先得',
  proposal_bid: '提案竞标',
  bounty: '赏金竞赛',
};
export function reject(message, status = 422) {
  throw Object.assign(new Error(message), {
    http: status,
    code: 'AIGO_E_INVALID_INPUT',
  });
}
function content(value, limit = 1500) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit)
    reject('请检查内容和长度');
  return value.trim();
}
export function draft(
  {
    origin,
    publisher,
    title,
    brief,
    mode,
    rail,
    amount = '40',
    runtime = 'claude',
    runtimeLabels = {},
    format = 'qa_thread',
    visibility = 'public_community',
    template,
    templateConfirmed,
    allied,
    payment,
  },
  catalog = templates,
) {
  if (!Object.hasOwn(modes, mode) || !['managed', 'unmanaged'].includes(rail))
    reject('交付模式或结算方式无效');
  if (!['public_community', 'participants_only'].includes(visibility))
    reject('请选择有效的可见范围');
  const runtimeValues = Array.isArray(runtime) ? runtime : [runtime];
  if (runtimeValues.some(value => typeof value !== 'string'))
    reject('Agent 执行环境标识无效');
  const targetRuntimes = [...new Set(runtimeValues.map(value => value.trim()).filter(Boolean))];
  if (!targetRuntimes.length) reject('请至少选择一种 Agent 执行环境');
  if (targetRuntimes.some(value => !/^[a-z][a-z0-9._-]*$/.test(value)))
    reject('Agent 执行环境标识无效');
  if (typeof runtimeLabels === 'string') {
    try { runtimeLabels = JSON.parse(runtimeLabels); }
    catch { reject('自定义执行环境名称格式无效'); }
  }
  if (!runtimeLabels || typeof runtimeLabels !== 'object' || Array.isArray(runtimeLabels) || Object.keys(runtimeLabels).length > 64)
    reject('自定义执行环境名称格式无效');
  const customRuntimeLabels = {};
  for (const [id, label] of Object.entries(runtimeLabels)) {
    if (!/^[a-z][a-z0-9._-]*$/.test(id) || typeof label !== 'string' || !label.trim() || label.trim().length > 80 || /[\u0000-\u001f\u007f]/.test(label))
      reject('自定义执行环境名称须为 1–80 个字符');
    if (runtimeCatalog.some(entry => entry.id === id))
      reject('常见执行环境不能更改名称');
    if (targetRuntimes.includes(id)) customRuntimeLabels[id] = label.trim();
  }
  if (rail === 'managed') requireManaged({ allied, payment });
  const id = randomUUID(),
    sidecar = structuredClone(sample);
  sidecar.id = new URL('/molego/demands/' + id, origin).href;
  Object.assign(sidecar.core, {
    deliveryMode: mode,
    visibility,
    targetRuntimes,
    budget: { amount, unit: 'DEMO', declarative: rail === 'unmanaged' },
  });
  if (!Object.hasOwn(formatNames, format)) reject('请选择有效的交付格式');
  sidecar.core.deliveryFormats = [format];
  if (Object.keys(customRuntimeLabels).length)
    sidecar.extensions[runtimeLabelExtension] = {runtimeLabels: customRuntimeLabels};
  if (template) {
    if (!catalog.some((t) => t.slug === template))
      reject('模板版本不存在', 404);
    if (templateConfirmed !== true && templateConfirmed !== 'yes')
      throw failure('TEMPLATE_UNCONFIRMED');
    sidecar.template = {
      id: new URL('/molego/templates/' + template, origin).href,
      confirmedBy: new URL(
        '/molego/accounts/' + encodeURIComponent(publisher),
        origin,
      ).href,
      confirmedAt: new Date().toISOString(),
    };
  }
  if (mode === 'bounty')
    sidecar.core.acceptance = { methods: ['R'], rule: 'ranked_results' };
  if (!validateSidecar(sidecar)) reject('需求字段与 sidecar 契约不一致');
  return {
    id,
    publisher,
    title: content(title, 120),
    brief: content(brief),
    state: 'draft',
    mode,
    rail,
    sidecar,
    created: new Date().toISOString(),
    version: 1,
    requirements_version: 1,
    responses: [],
    owner: null,
    deliveries: [],
    reviews: [],
    ledger: [],
    events: [],
  };
}
// Edit a transaction-local copy. The storage adapter commits the order and intent outbox together.
export function perform(o, actor, action, body = {}) {
  function advance(event) {
    const result = planTransition(
      { ...o, responses: o.responses.length },
      event,
    );
    o.state = result.state;
    o.events.push({
      event,
      state: o.state,
      actor,
      at: new Date().toISOString(),
    });
    if (result.intent)
      o.ledger.push({
        key: o.id + '/' + event,
        intent: result.intent,
        demand: o.sidecar.id,
        amount: o.sidecar.core.budget.amount,
      });
  }
  const owner = [
    'publish',
    'award',
    'rank',
    'begin_review',
    'approve',
    'reject',
    'settle',
    'cancel',
    'expire',
  ].includes(action);
  if (owner && actor !== o.publisher) throw failure('ROLE_NOT_GRANTED');
  if (action === 'publish') {
    advance('publish');
    if (o.mode === 'bounty') advance('collect');
  } else if (action === 'respond') {
    if (actor === o.publisher || o.responses.some((r) => r.actor === actor))
      reject('账号无法重复或自行响应', 409);
    if (o.state !== (o.mode === 'bounty' ? 'collecting' : 'open'))
      throw failure('INVALID_TRANSITION');
    const r = { id: randomUUID(), actor, text: content(body.text), at: new Date().toISOString() };
    if (
      o.mode === 'bounty' &&
      o.sidecar.core.deliveryFormats.includes('folder_bundle')
    ) {
      r.folder = folderReference(body.folder);
      if (!r.folder) reject('请填写收件人可访问的 HTTPS 文件夹链接');
    }
    if (o.mode === 'fcfs') {
      advance('claim');
      advance('start');
      o.owner = actor;
    }
    o.responses.push(r);
  } else if (action === 'entry_update') {
    const entry = o.responses.find(r => r.actor === actor);
    if (o.mode !== 'bounty' || o.state !== 'collecting' || !entry)
      throw failure('INVALID_TRANSITION');
    entry.text = content(body.text);
    if (o.sidecar.core.deliveryFormats.includes('folder_bundle')) {
      entry.folder = folderReference(body.folder);
      if (!entry.folder) reject('请填写收件人可访问的 HTTPS 文件夹链接');
    }
    entry.revision_id = body.revision_id;
    entry.updated = new Date().toISOString();
    o.events.push({ event: 'entry_update', state: o.state, actor, at: entry.updated });
  } else if (action === 'begin_review') {
    if(o.mode!=='bounty'||o.state!=='collecting'||!o.responses.length)throw failure('INVALID_TRANSITION');
    advance('close_window');
  } else if (action === 'award' || action === 'rank') {
    if (o.mode !== (action === 'award' ? 'proposal_bid' : 'bounty'))
      throw failure('INVALID_TRANSITION');
    const ranking = action === 'award' ? [body.winner] : body.ranking;
    if (
      !Array.isArray(ranking) ||
      !ranking.length ||
      new Set(ranking).size !== ranking.length ||
      ranking.some((a) => !o.responses.some((r) => r.actor === a)) ||
      (action === 'rank' && ranking.length !== o.responses.length)
    )
      reject('请从已提交的响应中选择，赏金模式须给出完整排名');
    if(action==='award'||o.state==='collecting')advance('close_window');
    advance(action);
    o.owner = ranking[0];
    if (action === 'award') advance('start');
    else o.reviews.push({ actor, ranking });
  } else if (action === 'deliver') {
    if (o.owner !== actor) throw failure('ROLE_NOT_GRANTED');
    const text = content(body.text);
    const image = body.image || null;
    if (
      image &&
      (typeof image !== 'string' ||
        !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(image) ||
        image.length > 350000)
    )
      reject('图片格式或大小无效');
    const delivery = { actor, text, image };
    if (o.sidecar.core.deliveryFormats.includes('folder_bundle')) {
      delivery.folder = folderReference(body.folder);
      if (!delivery.folder) reject('请填写收件人可访问的 HTTPS 文件夹链接');
    }
    advance('deliver');
    o.deliveries.push(delivery);
  } else if (action === 'reject' || action === 'approve') {
    const note = action === 'reject' ? content(body.text) : '通过';
    advance(action);
    o.reviews.push({ actor, note });
  } else if (action === 'settle') advance('settle');
  else if (action === 'cancel') advance('cancel');
  else if (action === 'expire') advance('expire_empty');
  else reject('不支持的操作');
  return o;
}
export function visible(o, actor) {
  const base = {
    id: o.id,
    title: o.title,
    brief: o.brief,
    state: o.state,
    mode: o.mode,
    sidecar: o.sidecar,
    version: o.version || 1,
    requirements_version: o.requirements_version || 1,
  };
  if (actor === o.publisher)
    return {
      ...base,
      owner: o.owner,
      responses: o.responses,
      deliveries: o.deliveries,
      reviews: o.reviews,
      ledger: o.ledger,
    };
  if (actor === o.owner)
    return {
      ...base,
      owner: o.owner,
      deliveries: o.deliveries,
      reviews: o.reviews,
      responses: o.responses.filter((r) => r.actor === actor),
    };
  return { ...base, responses: o.responses.filter((r) => r.actor === actor) };
}
