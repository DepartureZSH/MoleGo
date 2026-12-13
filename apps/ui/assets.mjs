import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { brotliCompressSync, gzipSync, constants as zlibConstants } from 'node:zlib';
import { iconfontBundleJs } from './icons.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url));
const hashOf = (buf) => createHash('sha256').update(buf).digest('base64url').slice(0, 10);

const tokens = read('./tokens.css');
const baseComponents = read('./base-components.css');
const workbenchRaw = read('./workbench.css');
const controlsCss = read('./controls.css');
const liveCss = read('./live-community.css');
const art = ['tide','grid','lunar'].map(key => [key+'.svg', 'image/svg+xml', read('./'+key+'.svg')]);
const editionStyles = Buffer.from(art.reduce(
  (css,[name,,file]) => css.replaceAll("url('./"+name+"')", "url('/molego/ui/"+name+"?v="+hashOf(file)+"')"),
  read('./editions.css').toString('utf8')
));
const liveJs = read('./live-community.js');
const themeJs = read('./theme.js');
const controlsJsRaw = read('./controls.js');
const iconfontJs = Buffer.from(iconfontBundleJs(), 'utf8');

const atelierCover = read('../web/atelier-cover.webp');
const workTypography = read('../web/media/work-typography.jpg');
const workAtelier = read('../web/media/work-atelier.jpg');
const workCeramics = read('../web/media/work-ceramics.jpg');
const workArchitecture = read('../web/media/work-architecture.jpg');
const faviconSvg = read('./molego-favicon.svg');

const atelierCoverHash = hashOf(atelierCover);
const communityCssRaw = Buffer.from(
  readFileSync(new URL('../web/community.css', import.meta.url), 'utf8').replaceAll(
    "url('/atelier-cover.webp')",
    `url('/molego/ui/atelier-cover.webp?v=${atelierCoverHash}')`,
  ),
  'utf8',
);

// Single deduplicated CSS bundle preserving exact cascade order (zero duplicate tokens.css or base-components.css)
const appCss = Buffer.concat([
  tokens,
  Buffer.from('\n'),
  communityCssRaw,
  Buffer.from('\n'),
  workbenchRaw,
  Buffer.from('\n'),
  baseComponents,
  Buffer.from('\n'),
  controlsCss,
  Buffer.from('\n'),
  liveCss,
  editionStyles,
]);

// Single deferred JS bundle for live pages (iconfont sprite is already SSR-inlined)
const appJs = Buffer.concat([
  themeJs,
  Buffer.from('\n'),
  controlsJsRaw,
  Buffer.from('\n'),
  liveJs,
]);

const legacyCommunityCss = Buffer.concat([
  tokens,
  Buffer.from('\n'),
  baseComponents,
  Buffer.from('\n'),
  communityCssRaw,
  editionStyles,
]);

const legacyWorkbenchCss = Buffer.concat([
  tokens,
  Buffer.from('\n'),
  workbenchRaw,
  Buffer.from('\n'),
  baseComponents,
  editionStyles,
]);

const legacyControlsJs = Buffer.concat([themeJs, Buffer.from('\n'), controlsJsRaw]);

const compressibleTypes = new Set(['text/css', 'application/javascript', 'image/svg+xml']);

function buildAsset(name, type, body) {
  const hash = hashOf(body);
  const etag = `"${hash}"`;
  const compressible = compressibleTypes.has(type) && body.length >= 256;
  const gzip = compressible ? gzipSync(body, { level: 9 }) : null;
  const br = compressible
    ? brotliCompressSync(body, {
        params: {
          [zlibConstants.BROTLI_PARAM_QUALITY]: 6,
          [zlibConstants.BROTLI_PARAM_SIZE_HINT]: body.length,
        },
      })
    : null;
  return [name, { type, body, hash, etag, gzip, br }];
}

const assets = new Map(
  [
    ...art,
    ['app.css', 'text/css', appCss],
    ['app.js', 'application/javascript', appJs],
    ['tokens.css', 'text/css', tokens],
    ['base-components.css', 'text/css', baseComponents],
    ['community.css', 'text/css', legacyCommunityCss],
    ['workbench.css', 'text/css', legacyWorkbenchCss],
    ['controls.css', 'text/css', controlsCss],
    ['live-community.css', 'text/css', liveCss],
    ['live-community.js', 'application/javascript', liveJs],
    ['controls.js', 'application/javascript', legacyControlsJs],
    ['theme.js', 'application/javascript', themeJs],
    ['iconfont.js', 'application/javascript', iconfontJs],
    ['atelier-cover.webp', 'image/webp', atelierCover],
    ['work-typography.jpg', 'image/jpeg', workTypography],
    ['work-atelier.jpg', 'image/jpeg', workAtelier],
    ['work-ceramics.jpg', 'image/jpeg', workCeramics],
    ['work-architecture.jpg', 'image/jpeg', workArchitecture],
    ['favicon.svg', 'image/svg+xml', faviconSvg],
  ].map(([name, type, body]) => buildAsset(name, type, body)),
);

export function assetUrl(name) {
  const asset = assets.get(name);
  return asset ? `/molego/ui/${name}?v=${asset.hash}` : `/molego/ui/${name}`;
}

export function sendUiAsset(req, res, name) {
  const asset = assets.get(name);
  if (!asset || !['GET', 'HEAD'].includes(req.method)) return false;
  const url = new URL(req.url, 'http://localhost');
  const immutable = url.searchParams.get('v') === asset.hash;
  const cacheControl = immutable
    ? 'public, max-age=31536000, immutable'
    : 'public, max-age=3600, stale-while-revalidate=86400';
  const contentType =
    asset.type.startsWith('image/') && asset.type !== 'image/svg+xml'
      ? asset.type
      : asset.type + '; charset=utf-8';

  const ifNoneMatch = req.headers['if-none-match'];
  if (ifNoneMatch && (ifNoneMatch === asset.etag || ifNoneMatch === `W/${asset.etag}` || ifNoneMatch.includes(asset.etag))) {
    res.writeHead(304, {
      ETag: asset.etag,
      'Cache-Control': cacheControl,
      Vary: 'Accept-Encoding',
    });
    res.end();
    return true;
  }

  const acceptEnc = String(req.headers['accept-encoding'] || '');
  let payload = asset.body;
  let encoding = null;
  if (asset.br && /\bbr\b/i.test(acceptEnc)) {
    payload = asset.br;
    encoding = 'br';
  } else if (asset.gzip && /\bgzip\b/i.test(acceptEnc)) {
    payload = asset.gzip;
    encoding = 'gzip';
  }

  const headers = {
    'Content-Type': contentType,
    'Content-Length': String(payload.length),
    ETag: asset.etag,
    'Cache-Control': cacheControl,
    Vary: 'Accept-Encoding',
  };
  if (encoding) headers['Content-Encoding'] = encoding;
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : payload);
  return true;
}
