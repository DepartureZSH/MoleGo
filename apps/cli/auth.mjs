import { createServer } from 'node:http';
import https from 'node:https';
import { randomBytes, createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Readable } from 'node:stream';
import { client } from '@ownwe/sdk';

export const credentialsPath = () =>
  process.env.AIGO_CREDENTIALS || path.join(os.homedir(), '.aigo', 'cli.json');
export function communityOrigin(input) {
  const url = new URL(input);
  if (
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' &&
        ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname))
    )
  )
    throw Error('请提供社区 HTTPS 源地址');
  return url.origin;
}
// RFC 6761 localhost names always designate loopback, including on systems without wildcard localhost DNS.
export async function transport(url, options) {
  const streaming=options.headers?.Accept==='text/event-stream';
  const timeout=AbortSignal.timeout(streaming?300000:20000);
  const signal=options.signal?AbortSignal.any([options.signal,timeout]):timeout;
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.localhost'))
    return fetch(url, { ...options, signal });
  return new Promise((resolve, reject) => {
    const req = https.request(
      url,
      {
        method: options.method,
        headers: options.headers,
        lookup: (_name, opts, cb) =>
          opts.all
            ? cb(null, [{ address: '127.0.0.1', family: 4 }])
            : cb(null, '127.0.0.1', 4),
        signal,
      },
      (res) => {
        if(streaming){resolve(new Response(Readable.toWeb(res),{status:res.statusCode,headers:res.headers}));return}
        const parts = [];
        res.on('error', reject);
        res.on('data', (c) => parts.push(c));
        res.on('end', () =>
          resolve(
            new Response(Buffer.concat(parts), {
              status: res.statusCode,
              headers: res.headers,
            }),
          ),
        );
      },
    );
    req.on('error', reject);
    req.end(options.body);
  });
}
export async function credentials(file = credentialsPath()) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return { origins: {} };
    throw e;
  }
}
export function roleCredentials(state, origin, role='fulfiller') {
  const entry = state.origins[origin];
  return entry?.roles?.[role] || (entry && (entry.role || 'fulfiller') === role ? entry : undefined);
}
export async function login(origin, announce, file = credentialsPath(), role='fulfiller', {signal}={}) {
  if (!['publisher','fulfiller'].includes(role)) throw Error('角色必须是 publisher 或 fulfiller');
  const verifier = randomBytes(32).toString('base64url'),
    challenge = createHash('sha256').update(verifier).digest('base64url');
  let done, fail;
  const completion = new Promise((resolve, reject) => {
    done = resolve;
    fail = reject;
  });
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (
      req.method !== 'GET' ||
      url.pathname !== '/callback' ||
      !url.searchParams.get('ticket')
    ) {
      res.writeHead(404);
      res.end();
      return;
    }
    try {
      const result = await client(
        origin,
        null,
        transport,
      )('/molego/auth/exchange', {
        ticket: url.searchParams.get('ticket'),
        verifier,
      });
      if (result.origin !== origin || !result.token)
        throw Error('社区签发的凭据无效');
      const state = await credentials(file);
      const previous = state.origins[origin] || {};
      const roles = { ...previous.roles };
      if (previous.token && !roles[previous.role || 'fulfiller']) roles[previous.role || 'fulfiller'] = {
        token: previous.token, expires: previous.expires, role: previous.role || 'fulfiller',
      };
      const record = {
        token: result.token,
        role,
        expires: Date.now() + result.expires_in * 1000,
      };
      state.origins[origin] = { ...record, roles: { ...roles, [role]: record } };
      const parent = path.dirname(file);
      await fs.mkdir(parent, { recursive: true, mode: 0o700 });
      const temp = file + '.' + randomBytes(8).toString('hex');
      await fs.writeFile(temp, JSON.stringify(state), {
        mode: 0o600,
        flag: 'wx',
      });
      await fs.rename(temp, file);
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('登录成功，可以返回 MoleGo CLI。');
      done({ origin, authenticated: true });
    } catch (e) {
      res.writeHead(400);
      res.end('Login failed');
      fail(e);
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = new URL('/molego/auth/login/cli', origin);
  url.search = new URLSearchParams({
    port: String(server.address().port),
    challenge,
    role,
  }).toString();
  const timer = setTimeout(() => fail(Error('登录等待超时')), 300000);
  const abort=()=>fail(Error('登录已取消'));
  signal?.addEventListener('abort',abort,{once:true});
  try {
    if(signal?.aborted)abort();
    const [, result] = await Promise.all([
      Promise.resolve().then(() => announce(url.href)),
      completion,
    ]);
    return result;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort',abort);
    server.close();
  }
}
