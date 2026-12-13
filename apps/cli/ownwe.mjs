#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { client } from '@ownwe/sdk';
import { validateSidecar } from '@ownwe/schema';
import { credentials, roleCredentials, communityOrigin, login, transport } from './auth.mjs';

const api = '/molego/v1';
async function imageValue(file) {
  const type={'.png':'png','.jpg':'jpeg','.jpeg':'jpeg','.webp':'webp'}[path.extname(file).toLowerCase()];
  if(!type)throw Error('图片格式无效');
  const bytes=await readFile(file);if(bytes.length>250000)throw Error('样稿图片需小于 250 KB');
  return 'data:image/'+type+';base64,'+bytes.toString('base64');
}
function options(args) {
  const values = {},
    words = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('--')) words.push(arg);
    else if (arg === '--confirm') values.confirm = true;
    else if (
      [
        '--community',
        '--text',
        '--image',
        '--key',
        '--folder',
        '--version',
        '--scope',
        '--role', '--data', '--title', '--state', '--assignee', '--revision', '--version-number',
        '--waiting-for', '--winner', '--ranking', '--cursor', '--device', '--reply-to', '--change-note', '--issues',
        '--brief', '--mode', '--rail', '--format', '--amount', '--runtime',
      ].includes(arg) &&
      i + 1 < args.length
    )
      values[arg.slice(2)] = args[++i];
    else throw Error('参数无效 ' + arg);
  }
  return { values, words };
}
export async function run(
  args,
  {
    origin = 'https://aigo.localhost:9443',
    token,
    role: defaultRole = 'fulfiller',
    announce = (url) => console.error('请在浏览器打开 ' + url),
  } = {},
) {
  origin = communityOrigin(origin);
  const { words, values } = options(args);
  const namespace = ['publisher','fulfiller'].includes(words[0]) ? words.shift() : null;
  const [command, action = '', id] = words;
  const role = values.role || namespace || defaultRole;
  if (!['publisher','fulfiller'].includes(role)) throw Error('请选择 publisher 或 fulfiller 角色');
  if (command === 'auth' && action === 'login')
    return login(communityOrigin(values.community || origin), announce, undefined, role);
  const state = await credentials();
  const selected = communityOrigin(values.community || origin);
  const sessions = token ? { [origin]: { token, role } } : Object.fromEntries(
    Object.keys(state.origins).map(domain => [domain, roleCredentials(state, domain, role)]).filter(([,session])=>session),
  );
  const request = (domain, path, body) =>
    client(domain, sessions[domain]?.token, transport)(api + path, body);
  const write = (route, fields={}) => {
    if (!values.confirm) throw Error('请核对具体内容，并使用 --confirm 确认');
    return request(selected, route, { ...fields, key: values.key || fields.key || randomUUID() });
  };
  const data = async () => {
    const result=values.data ? JSON.parse(await readFile(path.resolve(values.data),'utf8')) : {};
    if(!result||typeof result!=='object'||Array.isArray(result))throw Error('--data 需要 JSON 对象文件');
    return result;
  };
  if(command==='command'&&action==='result')return request(selected,'/commands/'+encodeURIComponent(id||''));
  if (command === 'sync' || command === 'inbox') {
    if (action === 'snapshot') return request(selected,'/sync/snapshot');
    if (action === 'ack') return write('/sync/ack',{device:values.device,cursor:values.cursor});
    return request(selected,'/sync/events'+(values.cursor?'?cursor='+encodeURIComponent(values.cursor):''));
  }
  if (command === 'todos') return request(selected,'/todos');
  if (command === 'todo' && action === 'complete') return write('/todos/'+encodeURIComponent(id)+'/complete',{expected_version:Number(values.version)});
  if (command === 'workspace') {
    if (action === 'list') return { items:(await request(selected,'/sync/snapshot')).workspaces };
    if (!id || !/^[-\w]+$/.test(id)) throw Error('请指定协作空间');
    const route='/workspaces/'+id;
    if (action === 'show') return request(selected,route);
    const fields = { ...await data() };
    if (values.text) fields.text=values.text;
    if (values.title) fields.title=values.title;
    if (values.assignee) fields.assignee=values.assignee;
    if (values.revision) fields.revision_id=values.revision;
    if (values.version) fields.expected_version=Number(values.version);
    if (values['change-note']) fields.change_note=values['change-note'];
    if (values.issues) fields.issue_ids=values.issues.split(',');
    if (values['reply-to']) fields.reply_to=values['reply-to'];
    if (values.folder) fields.folder=values.folder;
    if (values.image) fields.image=await imageValue(values.image);
    if (action === 'issue') return write(route+'/issues',fields);
    if (action === 'comment') return write(route+'/comments',fields);
    if (action === 'revision') return write(route+'/revisions',fields);
    if (action === 'entry') return write(route+'/entry',fields);
    throw Error('支持 workspace list、show、issue、comment、revision、entry');
  }
  if (command === 'issue' && action === 'update') {
    const fields={...await data()};
    if(values.version)fields.expected_version=Number(values.version);
    if(values.state)fields.state=values.state;
    if (values.assignee) fields.assignee=values.assignee;
    if (values['waiting-for']) fields.waiting_for=values['waiting-for'];
    if (values.revision) fields.resolved_revision_id=values.revision;
    return write('/issues/'+encodeURIComponent(id),fields);
  }
  if (command === 'demand' && action === 'create') {
    if (role !== 'publisher') throw Error('请使用 ownwe publisher demand create');
    const fields={...await data()};
    for(const name of ['title','brief','mode','rail','format','amount','runtime'])if(values[name])fields[name]=values[name];
    return write('/demands',fields);
  }
  if (['publish','award','rank','accept','reject','settle','cancel'].includes(command)) {
    if (role !== 'publisher') throw Error('发布侧操作需要 publisher 角色');
    const task = await request(selected,'/demands/'+encodeURIComponent(action));
    const fields = { ...await data(), expected_version: Number(values.version || task.version) };
    if (values.text) fields.text=values.text;
    if (values.winner) fields.winner=values.winner;
    if (values.ranking) fields.ranking=values.ranking.split(',');
    if (command==='accept'||command==='reject') fields.decision=command==='accept'?'approve':'reject';
    return write('/demands/'+encodeURIComponent(action)+'/'+(['accept','reject'].includes(command)?'acceptance':command),fields);
  }
  if (command === 'plugin') {
    if (action === 'list') return request(selected, '/market');
    if (action === 'installed') return request(selected, '/market/installed');
    if (!id || !/^[a-z][a-z0-9-]{1,47}$/.test(id))
      throw Error('请指定商品标识');
    if (action === 'info') return request(selected, '/market/' + id);
    if (action === 'install') {
      if (!values.confirm || !values.version)
        throw Error('请先查看权限和版本，使用 --version 与 --confirm 确认安装');
      return request(selected, '/market/install', {
        slug: id,
        version: values.version,
        scope: values.scope || 'client',
        confirm: true,
      });
    }
    throw Error('支持 plugin list、info、installed、install');
  }
  if (command === 'community') return request(selected, '/communities/self');
  if (command === 'communities' || command === 'search') {
    const domains = values.community ? [selected] : Object.keys(sessions);
    if (command === 'communities') {
      const items = [];
      for (const domain of domains) {
        try {
          const r = await request(domain, '/communities');
          if (r.items.includes(domain)) items.push(domain);
        } catch (e) {
          if (e.status !== 401) throw e;
        }
      }
      return { items };
    }
    if (!domains.length) throw Error('AIGO_E_UNAUTHENTICATED 请先登录社区');
    const items = [],
      summaries = [];
    for (const domain of domains) {
      if (!sessions[domain])
        throw Error('AIGO_E_DOMAIN_NOT_JOINED 尚无此社区的授权');
      if (!token) {
        const membership = await request(domain, '/communities');
        if (!membership.items.includes(domain)) {
          if (values.community)
            throw Error('AIGO_E_DOMAIN_NOT_JOINED 尚无此社区的接单资格');
          continue;
        }
      }
      const result = await request(
        domain,
        '/demands/search?q=' + encodeURIComponent(action),
      );
      if (!Array.isArray(result.items) || !result.items.every(validateSidecar))
        throw Error('C1 sidecar 与契约不兼容');
      items.push(...result.items);
      summaries.push(...(result.summaries || []));
    }
    return { items, summaries };
  }
  if (!sessions[selected]) throw Error('AIGO_E_UNAUTHENTICATED 请先登录此社区');
  if (command === 'reputation') return request(selected, '/reputation/self');
  if (command === 'status') return request(selected, '/membership');
  if (command === 'join' || command === 'leave') {
    if (!values.confirm) throw Error('请核对社区后使用 --confirm 确认');
    return request(selected, '/membership/' + command, {});
  }
  const demandId = command === 'demand' && action === 'show' ? id : action;
  if (!demandId || !/^[-\w]+$/.test(demandId))
    throw Error(
      '用法：auth login | communities | search | demand show | apply | bid | submit | status',
    );
  const route = '/demands/' + demandId;
  const order = await request(selected, route);
  if (command === 'demand' && action === 'show') return order;
  if(command==='submit'&&values.revision&&order.state==='in_fulfillment')
    return write(route+'/deliveries',{revision_id:values.revision,expected_version:Number(values.version||order.version)});
  if (
    !['apply', 'bid', 'submit'].includes(command) ||
    !values.confirm ||
    !values.text
  )
    throw Error('响应和提交需要 --text 内容 和 --confirm');
  const key = values.key || randomUUID();
  if (command === 'submit' && order.state === 'in_fulfillment') {
    const data = { key, text: values.text, expected_version:Number(values.version||order.version) };
    if (values.folder) data.folder = values.folder;
    if (values.image) {
      data.image = await imageValue(values.image);
    }
    return request(selected, route + '/deliveries', data);
  }
  if (
    { apply: 'fcfs', bid: 'proposal_bid', submit: 'bounty' }[command] !==
    order.mode
  )
    throw Error('命令与交付模式不符');
  return request(selected, route + '/responses', {
    key,
    text: values.text,
    expected_version:Number(values.version||order.version),
    ...(values.folder ? { folder: values.folder } : {}),
  });
}
export async function main(args = process.argv.slice(2)) {
  try {
    if (args[0] === 'mcp' && args[1] === 'serve') {
      const { serve } = await import('./mcp.mjs');
      await serve(run);
    } else
      console.log(
        JSON.stringify(
          await run(args, {
            origin: process.env.AIGO_CORE_URL,
          }),
          null,
          2,
        ),
      );
  } catch (e) {
    console.error([e.code, e.message].filter(Boolean).join(' '));
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
