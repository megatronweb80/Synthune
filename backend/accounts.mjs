import { createHash, pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import {cmsRole} from './cms-roles.mjs';

const hashPassword = promisify(pbkdf2);
const sessionAge = 7 * 24 * 60 * 60;
const badCredentials = 'Adresa ili lozinka nije ispravna.';
const invalidRequest = 'Zahtev nije ispravan.';
const sessionToken = /^[A-Za-z0-9_-]{43}$/;

const routes = {
  '/api/session': 'GET',
  '/api/register': 'POST',
  '/api/login': 'POST',
  '/api/logout': 'POST',
  '/api/tracks': 'GET',
  '/api/my-tracks': 'GET'
};

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function json(body, status = 200, headers = {}) {
  return Response.json(body, {status, headers: {'Cache-Control':'no-store', ...headers}});
}

export function digest(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function sessionHash(request) {
  const header = request.headers.get('cookie') || '';
  const cookie = header.split(';').map(part => part.trim()).find(part => part.startsWith('frek_session='));
  const token = cookie?.slice('frek_session='.length);
  return token && sessionToken.test(token) ? digest(token) : null;
}

function sessionCookie(token, maxAge, sameSite = 'Strict') {
  return `frek_session=${token}; Path=/; HttpOnly; Secure; SameSite=${sameSite}; Max-Age=${maxAge}`;
}

export async function issueGoogleSession(query, owner, previousSession) {
  const token = randomBytes(32).toString('base64url');
  await query(`
    WITH revoked AS (
      DELETE FROM sessions WHERE token_hash=decode($4,'hex')
    )
    INSERT INTO sessions(token_hash,owner,expires_at)
    VALUES (decode($1,'hex'),$2,$3::timestamptz)
  `, [digest(token), owner, new Date(Date.now() + sessionAge * 1000).toISOString(), previousSession]);
  return sessionCookie(token, sessionAge, 'Lax');
}

export async function readJson(request) {
  if (Number(request.headers.get('content-length')) > 4096) throw new ApiError(413, invalidRequest);
  if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw new ApiError(400, invalidRequest);
  }
  const text = await request.text();
  if (Buffer.byteLength(text) > 4096) throw new ApiError(413, invalidRequest);
  try {
    const payload = JSON.parse(text);
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) throw new Error();
    return payload;
  } catch {
    throw new ApiError(400, invalidRequest);
  }
}

async function passwordRecord(password, salt) {
  const result = await hashPassword(password, salt, 600000, 32, 'sha256');
  return result.toString('hex');
}

export async function encodePassword(password) {
  const salt = randomBytes(16);
  return `pbkdf2-sha256$${salt.toString('hex')}$${await passwordRecord(password, salt)}`;
}

export function accountEmail(rawEmail) {
  const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@\u0000]+@[^\s@\u0000]+\.[^\s@\u0000]+$/u.test(email)) {
    throw new ApiError(400, 'Unesi ispravnu adresu e-pošte.');
  }
  return email;
}

async function passwordMatches(password, record) {
  const fields = /^pbkdf2-sha256\$([a-f0-9]{32})\$([a-f0-9]{64})$/.exec(record || '');
  const salt = fields ? Buffer.from(fields[1], 'hex') : Buffer.alloc(16);
  const expected = fields ? Buffer.from(fields[2], 'hex') : Buffer.alloc(32);
  const actual = Buffer.from(await passwordRecord(password, salt), 'hex');
  return timingSafeEqual(actual, expected) && Boolean(fields);
}

export async function currentUser(query, request) {
  const hash = sessionHash(request);
  if (!hash) return null;
  const [user] = await query(`
    SELECT u.id, u.name, u.is_moderator, u.uploads_blocked, p.avatar_key
    FROM sessions AS s JOIN users AS u ON u.id=s.owner
    LEFT JOIN author_profiles AS p ON p.owner=u.id
    WHERE s.token_hash=decode($1,'hex') AND s.expires_at>now()
  `, [hash]);
  if (!user) return null;
  const {avatar_key, ...account} = user;
  return {...account, avatar:avatarUrl(user.id, avatar_key)};
}

export function avatarUrl(owner, key) {
  if (!key) return '';
  return '/media/authors/' + owner + '/avatar?v=' + encodeURIComponent(key.split('/').at(-2) || '1');
}

async function authenticate(query, request, register) {
  const {email: rawEmail, name: rawName, password} = await readJson(request);
  const email = accountEmail(rawEmail);
  if (typeof password !== 'string' || !password.length || password.length > 128) {
    throw new ApiError(400, 'Unesi lozinku do 128 znakova.');
  }
  const token = randomBytes(32).toString('base64url');
  const newHash = digest(token);
  const priorHash = sessionHash(request);
  const expires = new Date(Date.now() + sessionAge * 1000).toISOString();
  let user;
  if (register) {
    const name = typeof rawName === 'string' ? rawName.trim() : '';
    if (name.length < 2 || name.length > 60 || name.includes(String.fromCharCode(0)) || password.length < 10) {
      throw new ApiError(400, 'Unesi autorsko ime i lozinku od najmanje 10 znakova.');
    }
    const record = await encodePassword(password);
    [user] = await query(`
      WITH account AS (
        INSERT INTO users (email,name,password_hash) VALUES ($1,$2,$3)
        ON CONFLICT(email) DO NOTHING
        RETURNING id,name
      ), issued AS (
        INSERT INTO sessions(token_hash,owner,expires_at)
        SELECT decode($4,'hex'),id,$5::timestamptz FROM account
      ), revoked AS (
        DELETE FROM sessions WHERE token_hash=decode($6,'hex') AND EXISTS (SELECT 1 FROM account)
      )
      SELECT id,name FROM account
    `, [email, name, record, newHash, expires, priorHash]);
    if (!user) throw new ApiError(409, 'Nalog sa ovom adresom već postoji.');
  } else {
    const [account] = await query('SELECT id,password_hash FROM users WHERE email=$1', [email]);
    if (!await passwordMatches(password, account?.password_hash)) throw new ApiError(401, badCredentials);
    [user] = await query(`
      WITH account AS (
        SELECT id,name FROM users WHERE id=$1 AND password_hash=$2 FOR UPDATE
      ), issued AS (
        INSERT INTO sessions(token_hash,owner,expires_at)
        SELECT decode($3,'hex'),id,$4::timestamptz FROM account
      ), revoked AS (
        DELETE FROM sessions WHERE token_hash=decode($5,'hex') AND EXISTS (SELECT 1 FROM account)
      )
      SELECT id,name FROM account
    `, [account.id, account.password_hash, newHash, expires, priorHash]);
    if (!user) throw new ApiError(401, badCredentials);
  }
  return json({user}, 200, {'Set-Cookie': sessionCookie(token, sessionAge)});
}

export function trackRecord({has_cover, cover_revision, review_note, first_published, released, ...track}, privateFields = false) {
  const coverSource = has_cover && cover_revision && track.status === 'published'
    ? encodeURIComponent(`/media/${track.id}/public-cover?v=${cover_revision}`) : '';
  const imageUrl = width => `/.netlify/images?url=${coverSource}&w=${width}&fm=webp`;
  return {
    ...track, released: new Date(released).toISOString(),
    src: '/media/' + track.id + '/audio',
    cover: has_cover ? '/media/' + track.id + '/cover' : '',
    ...(coverSource ? {cover_sizes:{thumbnail:imageUrl(256),card:imageUrl(768),large:imageUrl(1280)}} : {}),
    a: '8088d8', b: 'dd95df',
    ...(privateFields ? {review_note, first_published: first_published && new Date(first_published).toISOString()} : {})
  };
}

export async function listTracks(query, owner, trackId = null, publicAuthor = null, playlist = null, limit = null) {
  const rows = await query(`
    SELECT t.id, t.owner AS author_id, u.name AS artist, t.title, t.country, t.region, t.language,
           t.genre, t.note, t.status, COALESCE(t.first_published,t.created_at) AS released,
           t.cover_key IS NOT NULL AS has_cover, md5(t.cover_key) AS cover_revision, t.review_note, t.first_published
    FROM tracks AS t JOIN users AS u ON u.id=t.owner
    WHERE (CASE WHEN $1::text IS NULL THEN t.status='published' ELSE t.owner=$1 END)
      AND ($2::text IS NULL OR t.id=$2)
      AND ($3::text IS NULL OR t.owner=$3)
      AND ($4::text IS NULL OR EXISTS(SELECT 1 FROM playlist_items WHERE playlist=$4 AND track=t.id))
    ORDER BY released DESC,t.id
    LIMIT $5::integer
  `, [owner, trackId, publicAuthor, playlist, limit]);
  return rows.map(track => trackRecord(track, Boolean(owner)));
}

export function createApi(query) {
  return async request => {
    const url = new URL(request.url);
    const method = routes[url.pathname];
    if (!method) return json({error:'Stranica nije pronađena.'}, 404);
    if (request.method !== method) return json({error:invalidRequest}, 405, {Allow:method});
    if (method === 'POST' && request.headers.get('origin') !== url.origin) {
      return json({error:'Zahtev mora da potiče sa sajta Synthune.'}, 403);
    }
    try {
      switch (url.pathname) {
        case '/api/register': return await authenticate(query, request, true);
        case '/api/login': return await authenticate(query, request, false);
        case '/api/logout': {
          const hash = sessionHash(request);
          if (hash) await query("DELETE FROM sessions WHERE token_hash=decode($1,'hex')", [hash]);
          return json({user:null}, 200, {'Set-Cookie':sessionCookie('', 0)});
        }
        case '/api/session': {
          const user = await currentUser(query,request);
          return json({user:user && {...user,cms_role:cmsRole(user.id)}});
        }
        case '/api/tracks': return json({tracks:await listTracks(query, null)});
        case '/api/my-tracks': {
          const user = await currentUser(query, request);
          if (!user) throw new ApiError(401, 'Prijavi se da vidiš svoje pesme.');
          return json({tracks:await listTracks(query, user.id)});
        }
      }
    } catch (error) {
      if (error instanceof ApiError) return json({error:error.message}, error.status);
      console.error('Synthune API failed', {route:url.pathname, code:error.code || 'internal'});
      return json({error:'Server trenutno nije dostupan.'}, 503);
    }
  };
}
