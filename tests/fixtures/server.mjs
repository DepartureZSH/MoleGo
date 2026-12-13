// Minimal HTTP fixture for contract regression tests.
import http from 'node:http';
import { failure, requireSearch } from '@ownwe/schema';
import { createInstance } from './instance.mjs';

export function coreServer({
  token,
  membership = { joined: true, fulfiller: true },
  instance = createInstance(),
} = {}) {
  const { sidecar } = instance;
  return http.createServer((req, res) => {
    function json(status, data, type = 'application/json') {
      res.writeHead(status, {
        'Content-Type': type + '; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(data));
    }
    try {
      const url = new URL(req.url, 'http://localhost');
      const p = url.pathname.startsWith('/ownwe/') ? '/molego' + url.pathname.slice(6) : url.pathname;
      if (req.method !== 'GET') return json(405, { message: 'Read-only prototype' });
      if (p === '/molego/v1/communities/self')
        return json(200, {
          domain: new URL(sidecar.id).hostname,
          identitySource: 'local-fixture',
          payment: instance.managed ? 'payment-mock' : 'unmanaged',
        });
      if (url.pathname === new URL(sidecar.id).pathname)
        return json(200, sidecar, 'application/ld+json');
      if (p === '/molego/v1/demands/search') {
        if (!token || req.headers.authorization !== 'Bearer ' + token)
          throw failure('UNAUTHENTICATED');
        requireSearch(membership);
        const hit =
          instance.order.state === 'open' &&
          sidecar.id.includes(url.searchParams.get('q') || '') &&
          (!url.searchParams.get('mode') ||
            url.searchParams.get('mode') === sidecar.core.deliveryMode);
        return json(200, { items: hit ? [sidecar] : [] });
      }
      json(404, { message: 'Not found' });
    } catch (err) {
      json(err.http || 500, { code: err.code, message: err.http ? err.message : 'Internal error' });
    }
  });
}
