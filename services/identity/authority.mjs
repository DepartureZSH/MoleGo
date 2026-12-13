import { createHash, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { failure } from '@ownwe/schema';
import {reject} from '../../packages/sdk/lifecycle.mjs';
import {accountNotices} from './notices.mjs';
import {migrateSchema} from '../migrations.mjs';

export const opaque = () => randomBytes(32).toString('base64url');
export const digest = (value) =>
  createHash('sha256').update(value).digest('base64url');
export const cookie = (req, key) =>
  (req.headers.cookie || '')
    .split(/;\s*/)
    .find((v) => v.startsWith(key + '='))
    ?.slice(key.length + 1);
export function redirect(res, url, cookies) {
  if (cookies) {
    const previous=res.getHeader('Set-Cookie');
    res.setHeader('Set-Cookie',[...(previous?(Array.isArray(previous)?previous:[previous]):[]),...(Array.isArray(cookies)?cookies:[cookies])]);
  }
  res.writeHead(303, { Location: url });
  res.end();
}
export const roles = ['publisher', 'fulfiller', 'cli', 'admin', 'account'];
const scopeFor = {
  publisher: 'publisher',
  fulfiller: 'fulfiller',
  cli: 'fulfiller',
  admin: 'admin',
  account: 'account',
};
export function authority(db, config,local=db) {
  const { origin, issuer, secret, operator } = config;
  migrateSchema(db,'identity',[`CREATE TABLE IF NOT EXISTS accounts(sub TEXT PRIMARY KEY,email TEXT NOT NULL,name TEXT NOT NULL,admin INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS alliance(domain TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS members(sub TEXT,domain TEXT,role TEXT,status TEXT,PRIMARY KEY(sub,domain,role));
    CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,sub TEXT,domain TEXT,client TEXT,expires INTEGER);
    CREATE TABLE IF NOT EXISTS session_scopes(hash TEXT PRIMARY KEY,scope TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS session_versions(hash TEXT PRIMARY KEY,version INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS session_info(hash TEXT PRIMARY KEY,id TEXT NOT NULL UNIQUE,created INTEGER);
    CREATE TABLE IF NOT EXISTS account_security(email TEXT PRIMARY KEY,version INTEGER NOT NULL,blocked INTEGER NOT NULL,auth_after INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS account_profiles(email TEXT PRIMARY KEY,name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS platform_admins(sub TEXT PRIMARY KEY,status TEXT NOT NULL,granted_by TEXT NOT NULL,updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS community_admins(sub TEXT NOT NULL,domain TEXT NOT NULL,status TEXT NOT NULL,granted_by TEXT NOT NULL,updated INTEGER NOT NULL,PRIMARY KEY(sub,domain));
    CREATE TABLE IF NOT EXISTS membership_versions(sub TEXT NOT NULL,domain TEXT NOT NULL,role TEXT NOT NULL,version INTEGER NOT NULL,updated INTEGER NOT NULL,reason TEXT NOT NULL,actor TEXT,auth_after INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(sub,domain,role));
  `]);
  const notices=accountNotices(db);
  migrateSchema(db,'sso-handoffs',[`CREATE TABLE IF NOT EXISTS sso_handoffs(hash TEXT PRIMARY KEY,sub TEXT NOT NULL,source_origin TEXT NOT NULL,target_origin TEXT NOT NULL,target_client TEXT NOT NULL,auth_version INTEGER NOT NULL,created INTEGER NOT NULL,expires INTEGER NOT NULL);`]);
  const transaction=fn=>{db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}};
  migrateSchema(local,'reputation-local',[`CREATE TABLE IF NOT EXISTS reputation(sub TEXT,domain TEXT,completed INTEGER DEFAULT 0,window INTEGER DEFAULT 0,hits INTEGER DEFAULT 0,cooldown INTEGER DEFAULT 0,PRIMARY KEY(sub,domain));`]);
  let discovery, keys;
  const flows = new Map(),
    tickets = new Map();
  function pending(map, key, value) {
    for (const [k, v] of map) if (v.until < Date.now()) map.delete(k);
    map.set(key, { ...value, startedAt:Date.now(), until: Date.now() + 300000 });
  }
  function consume(map, key) {
    const f = map.get(key);
    map.delete(key);
    if (!f || f.until < Date.now()) throw failure('UNAUTHENTICATED');
    return f;
  }
  async function metadata() {
    if (!discovery) {
      const r = await fetch(issuer + '/.well-known/openid-configuration', {
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) throw Error('OIDC discovery failed');
      const d = await r.json();
      if (d.issuer !== issuer) throw Error('OIDC issuer mismatch');
      discovery = d;
      keys = createRemoteJWKSet(new URL(d.jwks_uri));
    }
    return discovery;
  }
  const clientId = (k) => (config.clientPrefix||'aigo-') + k;
  const callback = (k) => origin + (k==='account'?'/ownwe/account/auth/callback':'/ownwe/auth/callback/' + k);
  const prefix=process.env.MOLEGO_COOKIE_PREFIX||'';
  const flowCookie=prefix+(config.flowCookieName||'ownwe_flow'),sessionCookie=prefix+(config.sessionCookieName||'ownwe_session');
  const rawBrowserTtl=Number(config.sessionTtlSeconds??process.env.OWNWE_SESSION_TTL_SECONDS??2592000);
  const browserTtlSec=Number.isFinite(rawBrowserTtl)&&rawBrowserTtl>=300?Math.floor(rawBrowserTtl):2592000;
  const browserTtlMs=browserTtlSec*1000;
  const browserCookie = (name, value, max) =>
    name +
    '=' +
    value +
    (origin.startsWith('https:') ? '; Secure' : '') + '; HttpOnly; SameSite=Lax; Path='+(config.cookiePath||'/')+'; Max-Age=' +
    max;
  function newSession(sub, client, ttl = browserTtlMs, selectedScope) {
    const token = opaque(),hash=digest(token);
    const email=db.prepare('SELECT lower(email) AS email FROM accounts WHERE sub=?').get(sub)?.email;
    const security=db.prepare('SELECT * FROM account_security WHERE email=?').get(email);
    if(security?.blocked)throw failure('UNAUTHENTICATED');
    db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(
      hash,
      sub,
      origin,
      client,
      Date.now() + ttl,
    );
    if (selectedScope) db.prepare('INSERT INTO session_scopes VALUES(?,?)').run(hash, selectedScope);
    db.prepare('INSERT INTO session_versions VALUES(?,?)').run(hash,security?.version||0);
    db.prepare('INSERT INTO session_info VALUES(?,?,?)').run(hash,opaque(),Date.now());
    return token;
  }
  async function login(req, res, url, client) {
    if (!roles.includes(client)) throw failure('UNAUTHENTICATED');
    if (!['admin','account'].includes(client) && !localAccess()) throw failure('NOT_IN_ALLIANCE');
    const d = await metadata(),
      state = opaque(),
      verifier = opaque(),
      nonce = opaque();
    const port = Number(url.searchParams.get('port')),
      challenge = url.searchParams.get('challenge');
    const selectedScope = client === 'cli' ? (url.searchParams.get('role') || 'fulfiller') : scopeFor[client];
    if (client === 'cli' && !['publisher','fulfiller'].includes(selectedScope)) throw failure('ROLE_NOT_GRANTED');
    if (
      client === 'cli' &&
      (!Number.isInteger(port) ||
        port < 1024 ||
        port > 65535 ||
        !/^[-\w]{43}$/.test(challenge || ''))
    )
      throw failure('UNAUTHENTICATED');
    const requested = url.searchParams.get('next') || '';
    const next = resolveNext(client, requested);
    pending(flows, state, { client, verifier, nonce, port, challenge, next, scope: selectedScope });
    const auth = new URL(d.authorization_endpoint);
    auth.search = new URLSearchParams({
      client_id: clientId(client),
      redirect_uri: callback(client),
      response_type: 'code',
      scope: 'openid profile email',
      nonce,
      state,
      code_challenge: digest(verifier),
      code_challenge_method: 'S256',
    }).toString();
    redirect(res, auth.href, browserCookie(flowCookie, state, 300));
  }
  async function finish(req, res, url, client) {
    const state = url.searchParams.get('state');
    if (!state || cookie(req, flowCookie) !== state)
      throw failure('UNAUTHENTICATED');
    const f = consume(flows, state);
    if (f.client !== client) throw failure('UNAUTHENTICATED');
    const d = await metadata(),
      r = await fetch(d.token_endpoint, {
        method: 'POST',
        headers: {
          Authorization:
            'Basic ' +
            Buffer.from(clientId(client) + ':' + secret).toString('base64'),
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: url.searchParams.get('code') || '',
          redirect_uri: callback(client),
          code_verifier: f.verifier,
        }),
      });
    if (!r.ok) throw failure('UNAUTHENTICATED');
    const { id_token } = await r.json();
    const { payload: p } = await jwtVerify(id_token, keys, {
      issuer,
      audience: clientId(client),
      algorithms: ['RS256'],
    });
    if (p.nonce !== f.nonce || p.email_verified !== true || !p.sub || typeof p.email!=='string' || !p.email)
      throw failure('UNAUTHENTICATED');
    const email=p.email.trim().toLowerCase(),security=db.prepare('SELECT * FROM account_security WHERE email=?').get(email);
    if(security&&(security.blocked||f.startedAt<=security.auth_after))throw failure('UNAUTHENTICATED');
    if(['publisher','fulfiller','admin'].includes(f.scope)&&f.startedAt<=(membershipState(p.sub,f.scope).auth_after||0))throw failure('UNAUTHENTICATED');
    const profile=db.prepare('SELECT name FROM account_profiles WHERE email=?').get(email);
    db.prepare(
      'INSERT INTO accounts VALUES(?,?,?,?) ON CONFLICT(sub) DO UPDATE SET email=excluded.email,name=excluded.name,admin=excluded.admin',
    ).run(
      p.sub,
      email,
      profile?.name||p.preferred_username || p.name || email,
      Number(email === operator?.toLowerCase()),
    );
    const principal={sub:p.sub,email,admin:Number(email===operator?.toLowerCase())};
    if (client === 'admin' && !isPlatform(principal) && !isCommunityAdmin(principal) && !isAnyAllianceAdmin(principal))
      throw failure('ROLE_NOT_GRANTED');
    if (client === 'cli') {
      const ticket = opaque();
      pending(tickets, ticket, { sub: p.sub, challenge: f.challenge, scope: f.scope,authVersion:security?.version||0,authenticatedAt:f.startedAt });
      return redirect(
        res,
        'http://127.0.0.1:' + f.port + '/callback?ticket=' + ticket,
        browserCookie(flowCookie, '', 0),
      );
    }
    const destination = client === 'admin' ? adminDestination(principal, f.next) : f.next;
    redirect(res, '/molego/' + destination, [
      browserCookie(flowCookie, '', 0),
      browserCookie(sessionCookie, newSession(p.sub, client, browserTtlMs), browserTtlSec),
    ]);
  }
  function adminDestination(principal, next) {
    if (isPlatform(principal)) return next;
    if (next.startsWith('alliance') && isAnyAllianceAdmin(principal)) return next;
    if (next.startsWith('admin') && isCommunityAdmin(principal)) return next;
    return isCommunityAdmin(principal) ? 'admin' : 'alliance';
  }
  function resolveNext(client, requested = '') {
    const knownDestination = ['community', 'board', 'showcase', 'friends', 'members', 'communities', 'join', 'relationships', 'market', 'market/seller', 'market/installed', 'admin/market', 'alliance', 'platform', 'me'].includes(requested);
    const personalDestination =
      ['publisher', 'fulfiller'].includes(client) &&
      /^(?:market\/[a-z][a-z0-9-]{1,47}|workspaces(?:\/[\w-]+|\?state=[a-z]+)?|todos(?:\?tab=[a-z]+)?|notifications|board\/new(?:\?(?:template|draft)=[a-zA-Z0-9@._%-]+)?|demands\/[\w-]+|me(?:\?[a-zA-Z0-9_=&%-]+)?)$/.test(requested);
    const communityDestination =
      client === 'admin' && /^(?:admin(?:\?tab=[a-z]+(?:&cat=[a-z_]+)?|\/market(?:\/[a-z][a-z0-9-]{1,47})?)?|alliance(?:\?tab=[a-z]+(?:&cat=[a-z_]+)?)?|platform(?:\?tab=[a-z]+)?)$/.test(requested);
    const accountDestination = client === 'account' && ['account/', 'account/communities', 'account/inbox'].includes(requested);
    const fallback = ['publisher', 'fulfiller'].includes(client) ? 'me' : client;
    return knownDestination || personalDestination || communityDestination || accountDestination ? requested : fallback;
  }
  async function beginDirectLogin(client, requested = client) {
    if (!roles.includes(client) || client === 'cli') throw failure('ROLE_NOT_GRANTED');
    if (!['admin', 'account'].includes(client) && !localAccess()) throw failure('NOT_IN_ALLIANCE');
    const next = resolveNext(client, requested);
    const d = await metadata(),
      state = opaque(),
      verifier = opaque(),
      nonce = opaque();
    pending(flows, state, { client, verifier, nonce, next, scope: scopeFor[client] });
    const authUrl = new URL(d.authorization_endpoint);
    authUrl.search = new URLSearchParams({
      client_id: clientId(client),
      redirect_uri: callback(client),
      response_type: 'code',
      scope: 'openid profile email',
      nonce,
      state,
      code_challenge: digest(verifier),
      code_challenge_method: 'S256',
    }).toString();
    return { state, authorizeUrl: authUrl.href };
  }
  async function completeDirectLogin(callbackUrl, expectedState, client) {
    const parsed = new URL(callbackUrl);
    const state = parsed.searchParams.get('state');
    if (!state || state !== expectedState) throw failure('UNAUTHENTICATED');
    const f = consume(flows, state);
    if (f.client !== client) throw failure('UNAUTHENTICATED');
    const d = await metadata(),
      r = await fetch(d.token_endpoint, {
        method: 'POST',
        headers: {
          Authorization:
            'Basic ' +
            Buffer.from(clientId(client) + ':' + secret).toString('base64'),
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: parsed.searchParams.get('code') || '',
          redirect_uri: callback(client),
          code_verifier: f.verifier,
        }),
      });
    if (!r.ok) throw failure('UNAUTHENTICATED');
    const t = await r.json();
    const { payload: p } = await jwtVerify(t.id_token, keys, {
      issuer,
      audience: clientId(client),
    });
    if (p.nonce !== f.nonce || !p.email) throw failure('UNAUTHENTICATED');
    const email = p.email.toLowerCase();
    const security = db.prepare('SELECT * FROM account_security WHERE email=?').get(email);
    if (security && (security.blocked || f.startedAt <= security.auth_after)) throw failure('UNAUTHENTICATED');
    const profile = db.prepare('SELECT name FROM account_profiles WHERE email=?').get(email);
    const principal = {
      sub: p.sub,
      email,
      admin: Number(email === operator?.toLowerCase()),
    };
    if (
      client === 'admin' &&
      !(isPlatform(principal) || isCommunityAdmin(principal) || isAnyAllianceAdmin(principal))
    )
      throw failure('ROLE_NOT_GRANTED');
    db.prepare(
      'INSERT INTO accounts VALUES(?,?,?,?) ON CONFLICT(sub) DO UPDATE SET email=excluded.email,name=excluded.name,admin=excluded.admin',
    ).run(
      p.sub,
      email,
      profile?.name || p.preferred_username || p.name || email,
      principal.admin,
    );
    let sessionRole = client;
    if (client !== 'account' && client !== 'admin') {
      const granted = availableRoles(principal);
      if (granted.length && !granted.includes(client)) sessionRole = granted[0];
    }
    const destination = sessionRole === 'admin' ? adminDestination(principal, f.next) : f.next;
    return {
      cookie: browserCookie(sessionCookie, newSession(p.sub, sessionRole, browserTtlMs), browserTtlSec),
      destination: '/molego/' + destination,
    };
  }
  function issueVerifiedSession({ sub, email: rawEmail, name }, client, requested = client) {
    if (!roles.includes(client) || client === 'cli') throw failure('ROLE_NOT_GRANTED');
    if (!['admin', 'account'].includes(client) && !localAccess()) throw failure('NOT_IN_ALLIANCE');
    const email = String(rawEmail || '').trim().toLowerCase();
    if (!sub || !email) throw failure('UNAUTHENTICATED');
    const security = db.prepare('SELECT * FROM account_security WHERE email=?').get(email);
    if (security?.blocked) throw failure('UNAUTHENTICATED');
    const profile = db.prepare('SELECT name FROM account_profiles WHERE email=?').get(email);
    const principal = {
      sub,
      email,
      admin: Number(email === operator?.toLowerCase()),
    };
    if (
      client === 'admin' &&
      !(isPlatform(principal) || isCommunityAdmin(principal) || isAnyAllianceAdmin(principal))
    )
      throw failure('ROLE_NOT_GRANTED');
    db.prepare(
      'INSERT INTO accounts VALUES(?,?,?,?) ON CONFLICT(sub) DO UPDATE SET email=excluded.email,name=excluded.name,admin=excluded.admin',
    ).run(
      sub,
      email,
      profile?.name || name || email,
      principal.admin,
    );
    let sessionRole = client;
    if (client !== 'account' && client !== 'admin') {
      const granted = availableRoles(principal);
      if (granted.length && !granted.includes(client)) sessionRole = granted[0];
    }
    const next = resolveNext(client, requested);
    const destination = sessionRole === 'admin' ? adminDestination(principal, next) : next;
    return {
      cookie: browserCookie(sessionCookie, newSession(sub, sessionRole, browserTtlMs), browserTtlSec),
      destination: '/molego/' + destination,
    };
  }
  function createHandoff(u, targetOrigin, targetClient = 'publisher') {
    freshSession(u);
    if (!['publisher', 'fulfiller', 'account'].includes(targetClient))
      throw failure('ROLE_NOT_GRANTED');
    const normalizedTarget = new URL(targetOrigin).origin;
    if (targetClient !== 'account' && !isAllied(normalizedTarget))
      throw failure('NOT_IN_ALLIANCE');
    const now = Date.now();
    const email = String(u.email || '').trim().toLowerCase();
    const sec = db.prepare('SELECT version,blocked FROM account_security WHERE email=?').get(email);
    if (sec?.blocked) throw failure('UNAUTHENTICATED');
    const ticket = opaque();
    db.prepare('DELETE FROM sso_handoffs WHERE expires<=?').run(now);
    db.prepare('INSERT INTO sso_handoffs VALUES(?,?,?,?,?,?,?,?)').run(
      digest(ticket),
      u.sub,
      origin,
      normalizedTarget,
      targetClient,
      sec?.version || 0,
      now,
      now + 60000,
    );
    return ticket;
  }
  function redeemHandoff(ticket, requestedNext = '') {
    if (typeof ticket !== 'string' || !ticket || ticket.length > 128)
      throw failure('UNAUTHENTICATED');
    const hash = digest(ticket);
    const now = Date.now();
    const row = transaction(() => {
      db.prepare('DELETE FROM sso_handoffs WHERE expires<=?').run(now);
      const found = db.prepare('SELECT * FROM sso_handoffs WHERE hash=?').get(hash);
      if (found) db.prepare('DELETE FROM sso_handoffs WHERE hash=?').run(hash);
      return found;
    });
    if (!row || row.expires <= now || row.target_origin !== origin)
      throw failure('UNAUTHENTICATED');
    const account = db.prepare('SELECT * FROM accounts WHERE sub=?').get(row.sub);
    if (!account) throw failure('UNAUTHENTICATED');
    const email = String(account.email || '').trim().toLowerCase();
    const sec = db.prepare('SELECT * FROM account_security WHERE email=?').get(email);
    if (sec && (sec.blocked || row.auth_version !== sec.version || row.created <= sec.auth_after))
      throw failure('UNAUTHENTICATED');
    return issueVerifiedSession(
      { sub: account.sub, email, name: account.name },
      row.target_client,
      requestedNext || (row.target_client === 'account' ? 'account/' : 'community'),
    );
  }
  function applyRenewedCookie(res, u) {
    if (!res || res.headersSent || !u?._renewedCookie) return;
    const previous = res.getHeader('Set-Cookie');
    const list = previous ? (Array.isArray(previous) ? previous : [previous]) : [];
    if (!list.includes(u._renewedCookie))
      res.setHeader('Set-Cookie', [...list, u._renewedCookie]);
  }
  function exchange({ ticket, verifier }) {
    const f = consume(tickets, ticket);
    if (typeof verifier !== 'string' || digest(verifier) !== f.challenge)
      throw failure('UNAUTHENTICATED');
    const email=db.prepare('SELECT lower(email) AS email FROM accounts WHERE sub=?').get(f.sub)?.email;
    const security=db.prepare('SELECT * FROM account_security WHERE email=?').get(email);
    if(security&&(security.blocked||f.authVersion!==security.version||f.authenticatedAt<=security.auth_after))throw failure('UNAUTHENTICATED');
    if(f.authenticatedAt<=(membershipState(f.sub,f.scope).auth_after||0))throw failure('UNAUTHENTICATED');
    return { token: newSession(f.sub, 'cli', 3600000, f.scope), role: f.scope, origin, expires_in: 3600 };
  }
  function identity(req) {
    const bearer = req.headers.authorization?.match(/^Bearer ([\w-]+)$/)?.[1];
    const t = bearer || cookie(req, sessionCookie);
    if (!t) throw failure('UNAUTHENTICATED');
    const hash = digest(t);
    const now = Date.now();
    const user = db
      .prepare(
        'SELECT a.*,s.client,s.expires AS _expires,ss.scope FROM sessions s JOIN accounts a ON a.sub=s.sub LEFT JOIN session_scopes ss ON ss.hash=s.hash LEFT JOIN session_versions sv ON sv.hash=s.hash LEFT JOIN account_security sec ON sec.email=lower(a.email) WHERE s.hash=? AND s.domain=? AND s.expires>? AND COALESCE(sec.blocked,0)=0 AND COALESCE(sv.version,0)=COALESCE(sec.version,0)',
      )
      .get(hash, origin, now);
    if (!user) throw failure('UNAUTHENTICATED');
    const expires = user._expires;
    delete user._expires;
    user.admin=Number(isPlatform(user));
    Object.defineProperty(user,'_session',{value:hash});
    if (!bearer && user.client !== 'cli' && expires < now + browserTtlMs - 3600000) {
      const nextExpires = now + browserTtlMs;
      try {
        db.prepare('UPDATE sessions SET expires=? WHERE hash=?').run(nextExpires, hash);
        Object.defineProperty(user, '_renewedCookie', {
          value: browserCookie(sessionCookie, t, browserTtlSec),
        });
      } catch {}
    }
    return user;
  }
  const localAccess = () => config.autonomous === true || isAllied();
  function isAllied(domain = origin) {
    if (domain === origin && config.membership) return config.membership.active();
    return !!db.prepare('SELECT 1 FROM alliance WHERE domain=?').get(domain);
  }
  const activeRole = u => u.scope || scopeFor[u.client];
  function member(u, role = activeRole(u)) {
    return db
      .prepare('SELECT status FROM members WHERE sub=? AND domain=? AND role=?')
      .get(u.sub, origin, role)?.status;
  }
  function freshSession(u){
    if(u?._session&&!db.prepare(`SELECT 1 FROM sessions s JOIN accounts a ON a.sub=s.sub LEFT JOIN session_versions v ON v.hash=s.hash LEFT JOIN account_security q ON q.email=lower(a.email)
      WHERE s.hash=? AND s.sub=? AND s.domain=? AND s.expires>? AND coalesce(q.blocked,0)=0 AND coalesce(v.version,0)=coalesce(q.version,0)`).get(u._session,u.sub,origin,Date.now()))throw failure('UNAUTHENTICATED');
  }
  function isPlatform(u) {
    if(!u)return false;
    const account=db.prepare('SELECT email,admin FROM accounts WHERE sub=?').get(u.sub);
    if(!account)return false;
    return !!(operator?account.email.toLowerCase()===operator.toLowerCase():account.admin)||
      !!db.prepare("SELECT 1 FROM platform_admins WHERE sub=? AND status='active'").get(u.sub);
  }
  function isCommunityAdmin(u) {return !!u&&!!db.prepare("SELECT 1 FROM community_admins WHERE sub=? AND domain=? AND status='active'").get(u.sub,origin)}
  function isAllianceAdmin(u, domain = origin) {
    if (!u) return false;
    try {
      return !!db
        .prepare(
          "SELECT 1 FROM alliance_admins aa JOIN alliance_communities ac ON ac.alliance_id=aa.alliance_id JOIN alliances al ON al.id=aa.alliance_id WHERE aa.sub=? AND aa.status='active' AND ac.domain=? AND ac.status='active' AND al.status='active'",
        )
        .get(u.sub, domain);
    } catch {
      return false;
    }
  }
  function isAnyAllianceAdmin(u) {
    if (!u) return false;
    try {
      return !!db
        .prepare(
          "SELECT 1 FROM alliance_admins aa JOIN alliances al ON al.id=aa.alliance_id WHERE aa.sub=? AND aa.status='active' AND al.status='active'",
        )
        .get(u.sub);
    } catch {
      return false;
    }
  }
  function platform(u) {freshSession(u);if(activeRole(u)!=='admin'||!isPlatform(u))throw failure('ROLE_NOT_GRANTED')}
  function admin(u) {freshSession(u);if(activeRole(u)!=='admin'||(!isPlatform(u)&&!isCommunityAdmin(u)&&!isAllianceAdmin(u)))throw failure('ROLE_NOT_GRANTED')}
  function canSwitchRole(u, targetRole) {
    if (!u?._session || u.client === 'cli' || u.client === 'account') return false;
    if (!['publisher', 'fulfiller', 'admin'].includes(targetRole)) return false;
    try { freshSession(u); } catch { return false; }
    const info = db.prepare('SELECT created FROM session_info WHERE hash=?').get(u._session);
    const fence = membershipState(u.sub, targetRole).auth_after || 0;
    if (info && fence && info.created <= fence) return false;
    if (targetRole === 'admin') return isPlatform(u) || isCommunityAdmin(u) || isAllianceAdmin(u) || isAnyAllianceAdmin(u);
    return localAccess() && member(u, targetRole) === 'granted';
  }
  function availableRoles(u) {
    if (!u?._session || u.client === 'cli' || u.client === 'account') return [];
    const cur = activeRole(u);
    const list = [];
    for (const r of ['publisher', 'fulfiller', 'admin']) {
      if (canSwitchRole(u, r)) list.push(r);
      else if (r === cur && ['publisher', 'fulfiller'].includes(r)) list.push(r);
    }
    return list;
  }
  function switchRole(u, targetRole) {
    freshSession(u);
    if (!canSwitchRole(u, targetRole)) throw failure('ROLE_NOT_GRANTED');
    db.prepare('INSERT INTO session_scopes(hash,scope) VALUES(?,?) ON CONFLICT(hash) DO UPDATE SET scope=excluded.scope').run(u._session, targetRole);
    const updated = Object.defineProperty({ ...u, scope: targetRole }, '_session', { value: u._session });
    return { role: targetRole, available: availableRoles(updated) };
  }
  function access(u, role) {
    freshSession(u);
    if (!localAccess()) throw failure('NOT_IN_ALLIANCE');
    if (!member(u, role)) throw failure('DOMAIN_NOT_JOINED');
    if (activeRole(u) !== role || member(u, role) !== 'granted')
      throw failure('ROLE_NOT_GRANTED');
  }
  function join(u, requestedRole) {
    if (!localAccess()) throw failure('NOT_IN_ALLIANCE');
    const role = requestedRole && ['publisher', 'fulfiller'].includes(requestedRole) && u.client !== 'cli' && u.client !== 'account'
      ? requestedRole
      : activeRole(u);
    if (!['publisher', 'fulfiller'].includes(role))
      throw failure('ROLE_NOT_GRANTED');
    freshSession(u);return transaction(()=>{
      const state=membershipState(u.sub,role);if(['pending','granted'].includes(state.status))return state;
      db.prepare("INSERT INTO members VALUES(?,?,?,'pending') ON CONFLICT(sub,domain,role) DO UPDATE SET status='pending'").run(u.sub,origin,role);
      notices.supersede(u.sub,'membership:'+origin+':'+u.sub+':'+role);
      bump(u.sub,role,'',u.sub,false);return membershipState(u.sub,role);
    });
  }
  function membershipState(sub,role){const meta=db.prepare('SELECT * FROM membership_versions WHERE sub=? AND domain=? AND role=?').get(sub,origin,role);return {actor:sub,domain:origin,role,status:db.prepare('SELECT status FROM members WHERE sub=? AND domain=? AND role=?').get(sub,origin,role)?.status||'outside',version:meta?.version||1,reason:meta?.reason||'',auth_after:meta?.auth_after||0}}
  function bump(sub,role,reason,actor,fence,base=0){
    const meta=db.prepare('SELECT * FROM membership_versions WHERE sub=? AND domain=? AND role=?').get(sub,origin,role),version=(meta?.version??base)+1;
    db.prepare('INSERT INTO membership_versions VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(sub,domain,role) DO UPDATE SET version=excluded.version,updated=excluded.updated,reason=excluded.reason,actor=excluded.actor,auth_after=excluded.auth_after').run(sub,origin,role,version,Date.now(),reason,actor,fence?Date.now():meta?.auth_after||0);return version;
  }
  function revokeRoleSessions(sub,role){
    const hashes=db.prepare("SELECT s.hash FROM sessions s LEFT JOIN session_scopes p ON p.hash=s.hash WHERE s.sub=? AND s.domain=? AND (s.client=? OR s.client='cli' AND coalesce(p.scope,'fulfiller')=?)").all(sub,origin,role,role);
    for(const {hash}of hashes){for(const table of ['session_scopes','session_versions','session_info'])db.prepare('DELETE FROM '+table+' WHERE hash=?').run(hash);db.prepare('DELETE FROM sessions WHERE hash=?').run(hash)}
    const switched=db.prepare("SELECT s.hash FROM sessions s JOIN session_scopes p ON p.hash=s.hash WHERE s.sub=? AND s.domain=? AND s.client!='cli' AND s.client!=? AND p.scope=?").all(sub,origin,role,role);
    for(const {hash}of switched)db.prepare('DELETE FROM session_scopes WHERE hash=?').run(hash);
  }
  function leave(u) {
    freshSession(u);
    db.exec('BEGIN IMMEDIATE');
    try {
      for(const role of ['publisher','fulfiller']){bump(u.sub,role,'本人退出社区',u.sub,true,member(u,role)?1:0);notices.supersede(u.sub,'membership:'+origin+':'+u.sub+':'+role)}
      db.prepare('DELETE FROM members WHERE sub=? AND domain=?').run(
        u.sub,
        origin,
      );
      for(const table of ['session_scopes','session_versions','session_info'])db.prepare(
        "DELETE FROM "+table+" WHERE hash IN (SELECT hash FROM sessions WHERE sub=? AND domain=? AND client NOT IN ('admin','account'))",
      ).run(u.sub,origin);
      db.prepare(
        "DELETE FROM sessions WHERE sub=? AND domain=? AND client NOT IN ('admin','account')",
      ).run(u.sub, origin);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  function decide(u,sub,role,decision,expected,reason=''){
    admin(u);if(!['publisher','fulfiller'].includes(role))throw failure('ROLE_NOT_GRANTED');
    if(!['grant','decline','revoke'].includes(decision))reject('准入决定无效');
    if(decision==='grant')reason='';
    if(!Number.isSafeInteger(Number(expected))||Number(expected)<1)reject('需要本次申请的记录版本');
    if(decision!=='grant'&&(typeof reason!=='string'||!reason.trim()||reason.trim().length>600))reject('请填写不超过 600 字的说明');
    const state=membershipState(sub,role),from=decision==='revoke'?'granted':'pending';
    if(state.status!==from||state.version!==Number(expected))throw failure('CONFLICT');
    const status={grant:'granted',decline:'declined',revoke:'revoked'}[decision];
    db.prepare('UPDATE members SET status=? WHERE sub=? AND domain=? AND role=?').run(status,sub,origin,role);
    const version=bump(sub,role,reason.trim(),u.sub,decision==='revoke',state.version);if(decision==='revoke')revokeRoleSessions(sub,role);
    const label=role==='publisher'?'发布':'接单',title={grant:'社区'+label+'资格已批准',decline:'社区'+label+'申请未通过',revoke:'社区'+label+'资格已撤销'}[decision];
    notices.push({owner:sub,community:origin,role,kind:'membership',object:'membership:'+origin+':'+sub+':'+role,version,title,message:decision==='grant'?'您可进入对应工作台继续操作。':reason.trim()});
    return membershipState(sub,role);
  }
  function approve(u,sub,role,expected){return decide(u,sub,role,'grant',expected)}
  function registry(u, domain, approved) {
    platform(u);
    if (approved)
      db.prepare('INSERT OR IGNORE INTO alliance VALUES(?)').run(domain);
    else db.prepare('DELETE FROM alliance WHERE domain=?').run(domain);
  }
  function rate(u,limit=60) {
    const now = Date.now();
    local.prepare('INSERT OR IGNORE INTO reputation(sub,domain) VALUES(?,?)').run(
      u.sub,
      origin,
    );
    const row = local
      .prepare('SELECT * FROM reputation WHERE sub=? AND domain=?')
      .get(u.sub, origin);
    if (row.cooldown > now)
      throw Object.assign(failure('REPUTATION_COOLDOWN'), {
        retry_after: Math.ceil((row.cooldown - now) / 1000),
      });
    const hits = row.window + 60000 > now ? row.hits + 1 : 1,
      window = hits === 1 ? now : row.window;
    local.prepare(
      'UPDATE reputation SET hits=?,window=?,cooldown=? WHERE sub=? AND domain=?',
    ).run(hits, window, hits > limit ? now + 60000 : 0, u.sub, origin);
    if (hits > limit)
      throw Object.assign(failure('RATE_LIMITED'), { retry_after: 60 });
  }
  return {
    db,login,
    sessionHash(req){const token=req.headers.authorization?.match(/^Bearer ([\w-]+)$/)?.[1]||cookie(req,sessionCookie);return token?digest(token):null},
    logout(req){
      const u=identity(req),token=req.headers.authorization?.match(/^Bearer ([\w-]+)$/)?.[1]||cookie(req,sessionCookie),hash=digest(token);
      for(const table of ['session_scopes','session_versions','session_info'])db.prepare('DELETE FROM '+table+' WHERE hash=?').run(hash);
      db.prepare('DELETE FROM sessions WHERE hash=? AND sub=?').run(hash,u.sub);
      return browserCookie(sessionCookie,'',0);
    },
    role: activeRole,
    finish,
    beginDirectLogin,
    completeDirectLogin,
    issueVerifiedSession,
    createHandoff,
    redeemHandoff,
    applyRenewedCookie,
    exchange,
    identity,
    access,
    member,
    membershipState,decide,notices,
    join,
    leave,
    approve,
    registry,
    admin,
    platform,isPlatform,isCommunityAdmin,isAllianceAdmin,isAnyAllianceAdmin,
    availableRoles,canSwitchRole,switchRole,
    isAllied, localAccess,
    affiliation(domain) {
      const allied = isAllied(domain);
      let entityName = domain === origin && config.membership?.name() || null;
      if (allied) {
        try {
          const row = db
            .prepare(
              "SELECT al.name FROM alliance_communities ac JOIN alliances al ON al.id=ac.alliance_id WHERE ac.domain=? AND ac.status='active' AND al.status='active'",
            )
            .get(domain);
          if (row?.name) entityName = row.name;
        } catch {}
      }
      return {
        in_alliance: allied,
        alliance_name: allied ? entityName || config.allianceName?.trim() || null : null,
      };
    },
    rate,
  };
}
