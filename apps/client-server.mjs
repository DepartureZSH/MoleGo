import http from 'node:http';
import { gzipSync } from 'node:zlib';
import { layout, esc, form } from './workbench.mjs';

function sendHtml(req, res, body) {
  const buf = Buffer.from(body, 'utf8');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (buf.length >= 1024 && /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''))) {
    const gz = gzipSync(buf, { level: 4 });
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Content-Length', String(gz.length));
    return res.end(gz);
  }
  res.setHeader('Content-Length', String(buf.length));
  res.end(buf);
}

export function serveClient(role, render) {
  const base = process.env.CORE_INTERNAL_URL || 'http://exchange:4010';
  const path = '/molego/' + role;
  const legacyPath = '/ownwe/' + role;
  http
    .createServer(async (req, res) => {
      const url = new URL(req.url, 'http://localhost');
      if (req.method !== 'GET' || (url.pathname !== path && url.pathname !== legacyPath)) {
        res.writeHead(404);
        return res.end();
      }
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'same-origin');
      if(role==='publisher'&&url.searchParams.has('template')){
        res.writeHead(303,{Location:'/molego/board/new?template='+encodeURIComponent(url.searchParams.get('template'))});
        return res.end();
      }
      try {
        const target = new URL('/molego/v1/workbench', base);
        target.searchParams.set('role', role);
        for (const key of ['q', 'template'])
          if (url.searchParams.has(key))
            target.searchParams.set(key, url.searchParams.get(key));
        const response = await fetch(target, {
          headers: { cookie: req.headers.cookie || '' },
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
        });
        const renewed = response.headers.getSetCookie?.() || [];
        if (renewed.length) res.setHeader('Set-Cookie', renewed);
        if ([401, 403].includes(response.status)) {
          res.writeHead(303, { Location: '/molego/login?role=' + encodeURIComponent(role) + '&next=' + encodeURIComponent(role) });
          return res.end();
        }
        const model = await response.json();
        if (!response.ok) {
          res.writeHead(response.status, {
            'Content-Type': 'text/plain; charset=utf-8',
          });
          return res.end(model.message);
        }
        const shellOpts = {
          identity: model,
          community: model.community,
          manage: model.manage,
          platform: model.platform,
          allianceAdmin: model.allianceAdmin,
          availableRoles: model.availableRoles || [],
          todosCount: model.todos?.length || 0,
        };
        if (model.status !== 'granted')
          return sendHtml(
            req,
            res,
            layout(
              '<h1>' +
                esc(model.name) +
                ' · 社区准入（' +
                (role === 'publisher' ? '发布人' : '对接人') +
                '）</h1><p>' +
                (!model.allied
                  ? '等待平台审核本社区'
                  : ({pending:'等待社区批准申请',declined:'申请未通过，可以查看说明后重新申请',revoked:'角色资格已撤销，可以查看说明后重新申请'}[model.status]||'请申请本社区的'+(role === 'publisher' ? '发布人' : '对接人')+'角色')) +
                '</p>'+(model.membership_reason?'<p>'+esc(model.membership_reason)+'</p>':'')+'<p><a href="/molego/todos">查看本人的准入结果与待办</a></p>' +
                form('/membership/join', '申请加入并获权', '<input type="hidden" name="role" value="' + esc(role) + '">'),
              role,
              path,
              shellOpts,
            ),
          );
        sendHtml(
          req,
          res,
          layout(
            render({ ...model, query: url.searchParams.get('q') || '' }) +
              '<p><a href="/molego/relationships">我与社区的关系</a> · <a href="/molego/market/installed">我的授权与安装</a></p>' +
              form('/membership/leave', '退出本社区', '', { variant: 'quiet' }),
            role,
            path,
            shellOpts,
          ),
        );
      } catch {
        res.writeHead(502);
        res.end('Community service unavailable');
      }
    })
    .listen(Number(process.env.PORT || 4000), '0.0.0.0');
}
