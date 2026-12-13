#!/usr/bin/env node
// Compatibility entry point for existing CLI and MCP configurations.
import { pathToFileURL } from 'node:url';
import { main } from './ownwe.mjs';
export { run, main } from './ownwe.mjs';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
