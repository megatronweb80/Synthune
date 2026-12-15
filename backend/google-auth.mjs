import {createHash, createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import {createRemoteJWKSet, jwtVerify} from 'jose';
import {issueGoogleSession, sessionHash} from './accounts.mjs';

const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const basePath = '/api/auth/google/';
const flowCookie = '__Host-synthune_google';
const flowAge = 600;
const defaultOrigin = 'https://synthune.netlify.app';

function config(env) {
  const {GOOGLE_CLIENT_ID:clientId, GOOGLE_CLIENT_SECRET:secret} = env;
  if (!clientId || !secret) return null;
  const origin = new URL(env.GOOGLE_AUTH_ORIGIN || defaultOrigin).origin;
  return {clientId, secret, origin, redirectUri:origin + basePath + 'callback'};
}

function flowSignature(encoded, secret) {
  return createHmac('sha256', secret).update('synthune-google-flow:' + encoded).digest('base64url');
}

function cookie(value, age) {
  return `${flowCookie}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${age}`;
}

function readFlow(request, secret) {
  const raw = request.headers.get('cookie')?.split(';').map(part => part.trim())
    .find(part => part.startsWith(flowCookie + '='))?.slice(flowCookie.length + 1);
  if (!raw || raw.length > 1500) return null;
  const [encoded, signature, extra] = raw.split('.');
  const expected = Buffer.from(flowSignature(encoded, secret));
  const actual = Buffer.from(signature || '');
  if (extra !== undefined || expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  const flow = JSON.parse(Buffer.from(encoded, 'base64url').toString());
  return flow.expires > Date.now() ? flow : null;
}

function redirect(location, ...cookies) {
  const headers = new Headers({
    Location:location, 'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer'
  });
  for (const value of cookies) headers.append('Set-Cookie', value);
  return new Response(null, {status:303, headers});
}

function accessPage(params) {
  return '/pristup.html?' + new URLSearchParams(params);
}

function returnTarget(params) {
  if (params.get('return') === 'cms') return '/administracija.html';
  const track = params.get('returnTrack');
  const artist = params.get('returnAuthor');
  const period = params.get('period');
  if (/^(?:[0-5]|[a-f0-9]{32})$/.test(track)) {
    const next = new URLSearchParams({pesma:track});
    if (['week', 'month', 'year'].includes(period)) next.set('period', period);
    return '/?' + next + '#top-liste';
  }
  if (/^[a-f0-9]{32}$/.test(artist)) return '/?' + new URLSearchParams({autor:artist});
  return '/studio.html';
}

function randomValue() {
  return randomBytes(32).toString('base64url');
}

async function start(query, request, url, settings) {
  const linking = url.searchParams.get('intent') === 'link';
  const previousSession = sessionHash(request);
  const returnParams = {};
  if (url.searchParams.get('return') === 'cms') returnParams.return = 'cms';
  for (const key of ['returnTrack', 'returnAuthor', 'period']) {
    const value = url.searchParams.get(key);
    if (value && value.length <= 32) returnParams[key] = value;
  }
  if (linking) {
    const [session] = await query(`
      SELECT owner FROM sessions WHERE token_hash=decode($1,'hex') AND expires_at>now()
    `, [previousSession]);
    if (!session) return redirect(accessPage({google:'session'}));
  }
  const flow = {
    state:randomValue(), verifier:randomValue(), nonce:randomValue(), previousSession,
    expires:Date.now() + flowAge * 1000, linking, returnParams,
    mode:url.searchParams.get('mode') === 'register' ? 'register' : 'login'
  };
  const encoded = Buffer.from(JSON.stringify(flow)).toString('base64url');
  const challenge = createHash('sha256').update(flow.verifier).digest('base64url');
  const authorization = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authorization.search = new URLSearchParams({
    client_id:settings.clientId, redirect_uri:settings.redirectUri, response_type:'code',
    scope:'openid email profile', state:flow.state, nonce:flow.nonce,
    code_challenge:challenge, code_challenge_method:'S256', prompt:'select_account'
  });
  return redirect(authorization.href, cookie(encoded + '.' + flowSignature(encoded, settings.secret), flowAge));
}

async function googleIdentity(code, flow, settings) {
  const result = await fetch('https://oauth2.googleapis.com/token', {
    method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded'},
    redirect:'error', signal:AbortSignal.timeout(6000),
    body:new URLSearchParams({
      code, client_id:settings.clientId, client_secret:settings.secret,
      redirect_uri:settings.redirectUri, grant_type:'authorization_code', code_verifier:flow.verifier
    })
  });
  if (!result.ok) return null;
  const {id_token} = await result.json();
  if (typeof id_token !== 'string') return null;
  const {payload} = await jwtVerify(id_token, googleKeys, {
    algorithms:['RS256'], issuer:['https://accounts.google.com', 'accounts.google.com'],
    audience:settings.clientId, requiredClaims:['exp','iat','sub','nonce'], maxTokenAge:'10m',
    clockTolerance:10
  });
  if (payload.nonce !== flow.nonce || (payload.azp && payload.azp !== settings.clientId)) return null;
  return payload;
}

async function accountForGoogle(query, identity, flow) {
  const {sub, email, email_verified, name} = identity;
  if (typeof sub !== 'string' || !/^[\x21-\x7E]{1,255}$/.test(sub)) return {error:'failed'};
  if (!flow.linking) {
    const [known] = await query('SELECT id FROM users WHERE google_subject=$1', [sub]);
    if (known) return known;
  }

  const address = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (email_verified !== true || address.length > 254 || !/^[^\s@\u0000]+@[^\s@\u0000]+\.[^\s@\u0000]+$/u.test(address)) {
    return {error:'email'};
  }
  if (flow.linking) {
    const [linked] = await query(`
      UPDATE users AS u SET google_subject=$3
      FROM sessions AS s
      WHERE s.owner=u.id AND s.token_hash=decode($1,'hex') AND s.expires_at>now()
        AND u.email=$2 AND (u.google_subject IS NULL OR u.google_subject=$3)
      RETURNING u.id
    `, [flow.previousSession, address, sub]);
    return linked || {error:'link'};
  }

  const normalized = typeof name === 'string' ? name.replaceAll(String.fromCharCode(0), '').trim() : '';
  const displayName = Array.from(normalized).slice(0,60).join('');
  const [created] = await query(`
    INSERT INTO users (name,email,google_subject) VALUES ($1,$2,$3)
    ON CONFLICT DO NOTHING RETURNING id
  `, [Array.from(displayName).length >= 2 ? displayName : 'Synthune', address, sub]);
  if (created) return created;
  const [concurrent] = await query('SELECT id FROM users WHERE google_subject=$1', [sub]);
  return concurrent || {error:'existing'};
}

export function createGoogleApi(query, env = process.env, verify = googleIdentity) {
  return async request => {
    const url = new URL(request.url);
    const route = url.pathname.slice(basePath.length);
    const settings = config(env);
    const enabled = settings?.origin === url.origin;
    if (route === 'status' && request.method === 'GET') {
      const status = {enabled};
      if (enabled && url.searchParams.has('link')) {
        try {
          const [user] = await query(`
            SELECT u.google_subject IS NOT NULL AS linked
            FROM users AS u JOIN sessions AS s ON u.id=s.owner
            WHERE s.token_hash=decode($1,'hex') AND s.expires_at>now()
          `, [sessionHash(request)]);
          if (user) status.linked = user.linked;
        } catch (error) {
          console.error('Synthune Google status failed', {code:error.code || 'internal'});
        }
      }
      return Response.json(status, {headers:{'Cache-Control':'no-store'}});
    }
    if (!enabled) return redirect(accessPage({google:'unavailable'}));
    if (route === 'start' && request.method === 'POST' && request.headers.get('origin') === url.origin) {
      try {
        return await start(query, request, url, settings);
      } catch {
        return redirect(accessPage({google:'failed'}));
      }
    }
    if (route !== 'callback' || request.method !== 'GET') return new Response(null, {status:405});

    const flow = readFlow(request, settings.secret);
    if (!flow || flow.state !== url.searchParams.get('state')) return redirect(accessPage({google:'session'}));
    const failure = kind => redirect(
      flow.linking ? '/studio.html?' + new URLSearchParams({google:kind})
        : accessPage({...flow.returnParams, mode:flow.mode, google:kind}),
      cookie('', 0)
    );
    const code = url.searchParams.get('code');
    if (url.searchParams.has('error') || !code) return failure('cancelled');
    try {
      const identity = await verify(code, flow, settings);
      if (!identity) return failure('failed');
      const account = await accountForGoogle(query, identity, flow);
      if (account.error) return failure(account.error);
      const session = await issueGoogleSession(query, account.id, flow.previousSession);
      const target = flow.linking ? '/studio.html?google=linked' : returnTarget(new URLSearchParams(flow.returnParams));
      return redirect(target, cookie('', 0), session);
    } catch (error) {
      console.error('Synthune Google sign-in failed', {code:error.code || 'internal'});
      return failure(error.code === '23505' && flow.linking ? 'link' : 'failed');
    }
  };
}
