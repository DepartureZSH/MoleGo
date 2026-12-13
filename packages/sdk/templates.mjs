export const templates = [
  {
    slug: 'proof-v1',
    name: '刊物校样',
    title: '刊物校样与修改清单',
    brief: '请校对样稿并按页码列出修改建议。',
    mode: 'fcfs',
    format: 'qa_thread',
  },
  {
    slug: 'assets-v1',
    name: '设计源文件',
    title: '设计源文件整理与交接',
    brief:
      '请在交付文件夹内按源文件、导出稿和使用说明整理，并提供接收方可访问的链接。',
    mode: 'proposal_bid',
    format: 'folder_bundle',
  },
  {
    slug: 'portfolio-v1',
    name: '主题作品征集',
    title: '主题作品征集',
    brief: '提交作品文件夹和创作说明，由发布人评选并排名。',
    mode: 'bounty',
    format: 'folder_bundle',
  },
];
export const formatNames = { qa_thread: '图文', folder_bundle: '文件夹' };
export function folderReference(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048)
    return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}
