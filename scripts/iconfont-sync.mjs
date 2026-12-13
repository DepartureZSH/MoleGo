#!/usr/bin/env node
/**
 * OWNWE <-> https://www.iconfont.cn/ Symbol Sync Utility
 *
 * Usage:
 *   1) Export all 42 OWNWE icons as standalone SVGs ready to batch-upload to iconfont.cn:
 *      node scripts/iconfont-sync.mjs export [out-dir]
 *
 *   2) Import an iconfont.js (Symbol format) downloaded from https://www.iconfont.cn/
 *      to replace apps/ui/iconfont-custom.svg (auto-picked up by apps/ui/assets.mjs & icons.mjs):
 *      node scripts/iconfont-sync.mjs import <path-to-iconfont.js>
 *
 *   3) Inspect catalog coverage:
 *      node scripts/iconfont-sync.mjs list
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ICONFONT_CATALOG } from '../apps/ui/icons.mjs';

const [, , cmd = 'list', arg] = process.argv;

if (cmd === 'list') {
  const entries = Object.entries(ICONFONT_CATALOG);
  console.log(`OWNWE Iconfont 统一图标库共 ${entries.length} 个 Symbol：\n`);
  for (const [key, item] of entries) {
    console.log(`  ${item.id.padEnd(20)} (${key.padEnd(12)})  ${item.label}`);
  }
  process.exit(0);
}

if (cmd === 'export') {
  const outDir = path.resolve(arg || 'docs/iconfont-svgs');
  mkdirSync(outDir, { recursive: true });
  for (const item of Object.values(ICONFONT_CATALOG)) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="#1c1a17" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${item.d}"/></svg>\n`;
    writeFileSync(path.join(outDir, `${item.id}.svg`), svg, 'utf8');
  }
  console.log(`已导出 ${Object.keys(ICONFONT_CATALOG).length} 个标准 SVG 至 ${outDir}`);
  console.log('下一步：在 https://www.iconfont.cn/ 创建项目「OWNWE」并批量上传该目录，确保 FontClass/Symbol 前缀为 icon-。');
  process.exit(0);
}

if (cmd === 'import') {
  if (!arg) {
    console.error('请提供从 iconfont.cn 下载的 iconfont.js 路径，例如：node scripts/iconfont-sync.mjs import ./iconfont.js');
    process.exit(1);
  }
  const source = readFileSync(path.resolve(arg), 'utf8');
  const svgMatch = source.match(/<svg[\s\S]*?<\/svg>/i);
  if (!svgMatch) {
    console.error('未在指定文件中解析到 iconfont Symbol <svg> 内容，请确认下载的是 Symbol 模式代码。');
    process.exit(1);
  }
  const found = new Set([...svgMatch[0].matchAll(/<symbol[^>]+id="([^"]+)"/g)].map((m) => m[1]));
  const missing = Object.values(ICONFONT_CATALOG)
    .map((x) => x.id)
    .filter((id) => !found.has(id));
  const target = path.resolve('apps/ui/iconfont-custom.svg');
  const normalized = svgMatch[0].replace(
    /^<svg[^>]*>/i,
    '<svg id="ownwe-iconfont-sprite" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false" style="position:absolute;width:0;height:0;overflow:hidden;pointer-events:none">',
  );
  writeFileSync(target, normalized, 'utf8');
  console.log(`已导入 ${found.size} 个 iconfont.cn Symbol 到 ${target}`);
  if (missing.length) {
    console.warn(`注意：以下 ${missing.length} 个默认 Symbol 尚未在导入包中定义（将回退使用内置补齐）：${missing.join(', ')}`);
  } else {
    console.log('全部 42 个 OWNWE Symbol 已 100% 覆盖！');
  }
  process.exit(0);
}

console.error(`未知子命令：${cmd}（支持 list | export | import）`);
process.exit(1);
