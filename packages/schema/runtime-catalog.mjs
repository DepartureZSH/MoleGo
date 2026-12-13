// A curated discovery aid, never an allow-list of supported runtime IDs.
// Sources checked on 2026-12-11. Entries declare a requested environment;
// they do not install an agent or promise an execution integration.
export const runtimeCatalogVersion = '2026-12-11';
export const runtimeLabelExtension = 'x-molego.app';
export const runtimeCatalog = Object.freeze([
  {id:'claude',name:'Claude',category:'通用助手',description:'Claude 助手环境',aliases:['anthropic','克劳德'],source:'https://claude.ai/'},
  {id:'codex',name:'Codex',category:'编程 Agent',description:'终端、IDE 与云端编程协作',aliases:['openai','代码助手'],source:'https://developers.openai.com/codex/cli/'},
  {id:'chatgpt',name:'ChatGPT',category:'通用助手',description:'ChatGPT 助手环境',aliases:['openai','gpt'],source:'https://chatgpt.com/'},
  {id:'gemini',name:'Gemini',category:'通用助手',description:'Gemini 助手环境',aliases:['google','谷歌'],source:'https://gemini.google.com/'},
  {id:'claude-code',name:'Claude Code',category:'编程 Agent',description:'读写代码与执行开发任务',aliases:['anthropic','claudecode','克劳德代码'],source:'https://code.claude.com/docs/en/overview'},
  {id:'gemini-cli',name:'Gemini CLI',category:'编程 Agent',description:'终端中的 Gemini Agent',aliases:['google','谷歌命令行'],source:'https://geminicli.com/docs/'},
  {id:'github-copilot',name:'GitHub Copilot',category:'编程 Agent',description:'代码与仓库协作',aliases:['copilot','github','微软'],source:'https://docs.github.com/en/copilot/'},
  {id:'cline',name:'Cline',category:'编程 Agent',description:'编辑器与终端中的编程 Agent',aliases:['vscode','vs code'],source:'https://docs.cline.bot/'},
  {id:'opencode',name:'OpenCode',category:'编程 Agent',description:'开源编程 Agent',aliases:['open code','开源代码'],source:'https://opencode.ai/docs/'},
  {id:'openhands',name:'OpenHands',category:'编程 Agent',description:'软件开发 Agent 平台',aliases:['open hands','开源开发'],source:'https://docs.openhands.dev/'},
  {id:'openclaw',name:'OpenClaw',category:'自建 Agent',description:'可自托管的个人 Agent',aliases:['open claw','小龙虾','龙虾'],source:'https://docs.openclaw.ai/'},
  {id:'dify',name:'Dify',category:'工作流与框架',description:'Agent 与工作流应用平台',aliases:['低代码','工作流','知识库'],source:'https://docs.dify.ai/'},
  {id:'n8n',name:'n8n',category:'工作流与框架',description:'连接工具的 AI 工作流',aliases:['自动化','工作流','workflow'],source:'https://docs.n8n.io/advanced-ai/'},
  {id:'langgraph',name:'LangGraph',category:'工作流与框架',description:'有状态 Agent 编排框架',aliases:['langchain','python','编排'],source:'https://docs.langchain.com/oss/python/langgraph/overview'},
].map(entry=>Object.freeze({...entry,aliases:Object.freeze(entry.aliases)})));

export const normalizeRuntimeSearch = value => String(value).normalize('NFKC').trim().toLocaleLowerCase('en-US');

// Human-readable custom names stay in an extension; core IDs remain portable.
export function runtimeLabelsFromSidecar(sidecar) {
  const labels=sidecar?.extensions?.[runtimeLabelExtension]?.runtimeLabels;
  if(!labels||typeof labels!=='object'||Array.isArray(labels))return {};
  return Object.fromEntries(Object.entries(labels).filter(([id,label])=>sidecar.core.targetRuntimes.includes(id)&&typeof label==='string'));
}
