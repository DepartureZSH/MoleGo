import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { communityOrigin } from './auth.mjs';

const id = z
  .string()
  .regex(/^[-\w]+$/)
  .max(120);
const community = z.string().max(300).optional();
const role = z.enum(['publisher','fulfiller']).optional();
const key = z.string().min(1).max(100).optional();
const query = z.string().max(300).optional();
const textResult = (data) => ({
  content: [{ type: 'text', text: JSON.stringify(data) }],
});

export async function serve(run) {
  const server = new McpServer({ name: 'ownwe', version: '1.1.0' });
  const origin = communityOrigin(
    process.env.AIGO_CORE_URL || 'https://aigo.localhost:9443',
  );
  function register(name, description, schema, build, write = false) {
    server.registerTool(
      name,
      {
        description,
        inputSchema: schema,
        annotations: { readOnlyHint: !write },
      },
      async (args) => {
        const cli = build(args);
        if (args.community)
          cli.push('--community', communityOrigin(args.community));
        if (args.role) cli.push('--role',args.role);
        if (args.key && !cli.includes('--key')) cli.push('--key',args.key);
        if (write) {
          const target = communityOrigin(args.community || origin);
          const elicitation =
            server.server.getClientCapabilities()?.elicitation;
          if (!elicitation)
            throw Error(
              '当前 MCP 客户端未启用人工确认，请在 CLI 确认这次操作。',
            );
          const answer = await server.server.elicitInput({
            mode: 'form',
            message:
              '确认向 ' +
              target +
              ' 执行 ' +
              name +
              '？\n' +
              JSON.stringify(args),
            requestedSchema: {
              type: 'object',
              properties: {
                approved: {
                  type: 'boolean',
                  title: '确认提交',
                  default: false,
                },
              },
              required: ['approved'],
            },
          });
          if (answer.action !== 'accept' || answer.content?.approved !== true)
            return textResult({ submitted: false });
          cli.push('--confirm');
        }
        return textResult(await run(cli, { origin }));
      },
    );
  }
  server.registerTool(
    'auth_login',
    {
      description: '通过本机浏览器登录社区，凭据仅保存在 CLI 本地',
      inputSchema: { community, role },
    },
    async (args) => {
      if (!server.server.getClientCapabilities()?.elicitation?.url)
        throw Error(
          '本客户端不支持打开登录链接，请在本机运行 ownwe auth login。',
        );
      const target = communityOrigin(args.community || origin);
      const result = await run(['auth', 'login', '--community', target,'--role',args.role||'fulfiller'], {
        origin: target,
        announce: async (url) => {
          const answer = await server.server.elicitInput({
            mode: 'url',
            url,
            elicitationId: randomUUID(),
            message: '在浏览器登录 ' + target + ' 并授权 MoleGo CLI 的 '+(args.role||'fulfiller')+' 角色。',
          });
          if (answer.action !== 'accept') throw Error('登录已取消');
        },
      });
      return textResult(result);
    },
  );
  register('communities', '查看当前角色已加入并获权的社区', { community, role }, () => [
    'communities',
  ]);
  register('search', '检索有接单权限的社区', { community, query }, (a) => [
    'search',
    a.query || '',
  ]);
  register('demand_show', '查看一张委托', { community, role, id }, (a) => [
    'demand',
    'show',
    a.id,
  ]);
  register('status', '查看当前社区身份与准入状态', { community }, () => [
    'status',
  ]);
  register('reputation', '查看本社区信誉与可用搜域频率', { community }, () => [
    'reputation',
  ]);
  for (const [cmd, description] of [
    ['apply', '确认接单'],
    ['bid', '提交提案'],
    ['submit', '提交参赛作品或交付'],
  ]) {
    register(
      cmd,
      description,
      {
        community,
        id,
        text: z.string().min(1).max(1500),
        key: z.string().max(100).optional(),
        ...(cmd === 'submit' ? { folder: z.string().url().optional() } : {}),
      },
      (a) => [
        cmd,
        a.id,
        '--text',
        a.text,
        ...(a.key ? ['--key', a.key] : []),
        ...(a.folder ? ['--folder', a.folder] : []),
      ],
      true,
    );
  }
  register('plugin_list', '浏览已审核商品', { community }, () => [
    'plugin',
    'list',
  ]);
  register(
    'plugin_info',
    '查看商品价格、版本与权限',
    { community, id },
    (a) => ['plugin', 'info', a.id],
  );
  register('plugin_installed', '查看已安装的版本', { community }, () => [
    'plugin',
    'installed',
  ]);
  register(
    'plugin_install',
    '经确认安装指定版本到个人工作台',
    { community, id, version: z.string().regex(/^\d+\.\d+\.\d+$/) },
    (a) => ['plugin', 'install', a.id, '--version', a.version],
    true,
  );
  register('workspace_list','查看本角色参与的协作空间',{community,role},()=>['workspace','list']);
  register('workspace_show','查看空间、问题、版本及处理历史',{community,role,id},a=>['workspace','show',a.id]);
  register('todos','读取本人的未结待办，已读不等于处理完成',{community,role},()=>['todos']);
  register('inbox','按游标主动读取事件；本工具不在后台运行',{community,role,cursor:z.string().max(1000).optional()},a=>[
    'inbox',...(a.cursor?['--cursor',a.cursor]:[]),
  ]);
  register('sync_snapshot','首次接续任务或游标失效时读取当前任务、空间和未结待办',{community,role},()=>['sync','snapshot']);
  register('command_result','查询本角色原操作的保存结果；尚无记录不代表操作已经失败',{community,role,operation_key:z.string().min(1).max(100)},a=>['command','result',a.operation_key]);
  register('issue_create','在具体空间创建有负责人的问题',{community,role,key,id,title:z.string().min(1).max(160),
    text:z.string().min(1).max(4000),assignee:z.string().min(1).max(255).optional(),revision:id.optional()},a=>[
      'workspace','issue',a.id,'--title',a.title,'--text',a.text,
      ...(a.assignee?['--assignee',a.assignee]:[]),...(a.revision?['--revision',a.revision]:[]),
    ],true);
  register('issue_update','按明确记录版本更新问题；正式验收需另行操作',{community,role,key,id,
    version:z.number().int().positive(),state:z.enum(['open','in_progress','needs_input','resolved','closed']),
    waiting_for:z.string().max(200).optional(),revision:id.optional()},a=>[
      'issue','update',a.id,'--version',String(a.version),'--state',a.state,
      ...(a.waiting_for?['--waiting-for',a.waiting_for]:[]),...(a.revision?['--revision',a.revision]:[]),
    ],true);
  register('comment_create','在授权空间回复；留言不会直接改变正式业务状态',{community,role,key,id,
    text:z.string().min(1).max(4000),reply_to:id.optional()},a=>[
      'workspace','comment',a.id,'--text',a.text,...(a.reply_to?['--reply-to',a.reply_to]:[]),
    ],true);
  register('revision_create','保存追加的工作版本，正式交付需另行确认',{community,key,id,
    version:z.number().int().positive(),text:z.string().min(1).max(1500),change_note:z.string().min(1).max(1500),
    issues:z.array(id).max(50).optional(),folder:z.string().url().optional()},a=>[
      'fulfiller','workspace','revision',a.id,'--version',String(a.version),'--text',a.text,'--change-note',a.change_note,
      ...(a.issues?.length?['--issues',a.issues.join(',')]:[]),...(a.folder?['--folder',a.folder]:[]),
    ],true);
  register('delivery_submit_version','确认将已保存的明确版本正式交付',{community,key,id,revision:id,version:z.number().int().positive()},a=>[
    'fulfiller','submit',a.id,'--revision',a.revision,'--version',String(a.version),
  ],true);
  register('entry_update_version','在比赛窗口内确认更新本方参赛作品',{community,key,id,revision:id,version:z.number().int().positive()},a=>[
    'fulfiller','workspace','entry',a.id,'--revision',a.revision,'--version',String(a.version),
  ],true);
  register('todo_complete','确认已查看或回复的事项；问题和验收仍在对应入口处理',{community,role,key,
    id:z.string().min(1).max(300),version:z.number().int().positive()},a=>[
      'todo','complete',a.id,'--version',String(a.version),
    ],true);
  register('publisher_draft','为发布角色创建任务草稿；不自动发布',{community,key,title:z.string().min(1).max(120),
    brief:z.string().min(1).max(1500),mode:z.enum(['fcfs','proposal_bid','bounty']),rail:z.enum(['managed','unmanaged']),
    format:z.enum(['qa_thread','folder_bundle']),runtime:z.string().max(100).optional()},a=>[
      'publisher','demand','create','--title',a.title,'--brief',a.brief,'--mode',a.mode,'--rail',a.rail,'--format',a.format,
      ...(a.runtime?['--runtime',a.runtime]:[]),
    ],true);
  for(const [name,cmd,description]of [
    ['publisher_publish','publish','确认将指定草稿发布到社区'],
    ['publisher_accept','accept','确认验收指定任务的正式交付'],
    ['publisher_settle','settle','确认按任务现有规则结单'],
    ['publisher_cancel','cancel','按任务规则确认取消招募'],
  ])register(name,description,{community,key,id,version:z.number().int().positive()},a=>[
    'publisher',cmd,a.id,'--version',String(a.version),
  ],true);
  register('publisher_award','确认选定提案履约者',{community,key,id,winner:z.string().min(1).max(200),version:z.number().int().positive()},a=>[
    'publisher','award',a.id,'--winner',a.winner,'--version',String(a.version),
  ],true);
  register('publisher_rank','确认赏金竞赛的完整排名',{community,key,id,ranking:z.array(z.string().min(1).max(200)).min(1),version:z.number().int().positive()},a=>[
    'publisher','rank',a.id,'--ranking',a.ranking.join(','),'--version',String(a.version),
  ],true);
  register('publisher_return','确认退回修改并提供明确意见',{community,key,id,text:z.string().min(1).max(1500),version:z.number().int().positive()},a=>[
    'publisher','reject',a.id,'--text',a.text,'--version',String(a.version),
  ],true);
  await server.connect(new StdioServerTransport());
}
