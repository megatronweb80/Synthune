import {createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import QRCode from 'qrcode';
import {ApiError,digest,json,readJson} from './accounts.mjs';

const issuer = 'Synthune CMS';
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const totpPattern = /^\d{6}$/;
const recoveryPattern = /^[0-9a-f]{32}$/;
const invalidCode = 'Kod je neispravan, istekao ili je već iskorišćen.';
const freshLogin = 'Prijavi se ponovo da bi podesio zaštitu CMS-a.';

function encryptionKey(value) {
  if (!/^[a-f0-9]{64}$/i.test(value || '')) {
    throw new ApiError(503,'Dvofaktorska zaštita CMS-a čeka podešavanje na serveru.');
  }
  return Buffer.from(value,'hex');
}

function base32(bytes) {
  let result = '', bits = 0, value = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      result += alphabet[(value >>> bits) & 31];
    }
  }
  if (bits) result += alphabet[(value << (5-bits)) & 31];
  return result;
}

function encrypt(secret, key, owner) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm',key,nonce);
  cipher.setAAD(Buffer.from('synthune-cms-mfa:' + owner));
  return Buffer.concat([nonce,cipher.update(secret),cipher.final(),cipher.getAuthTag()]).toString('base64url');
}

function decrypt(value, key, owner) {
  const blob = Buffer.from(value,'base64url');
  const decipher = createDecipheriv('aes-256-gcm',key,blob.subarray(0,12));
  decipher.setAAD(Buffer.from('synthune-cms-mfa:' + owner));
  decipher.setAuthTag(blob.subarray(-16));
  return Buffer.concat([decipher.update(blob.subarray(12,-16)),decipher.final()]);
}

function matchingStep(secret, code, now = Date.now()) {
  const step = Math.floor(now / 30000);
  const actual = Buffer.from(code);
  for (const offset of [0,-1,1]) {
    const candidate = step + offset;
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(candidate));
    const mac = createHmac('sha1',secret).update(counter).digest();
    const index = mac[mac.length-1] & 15;
    const number = (mac.readUInt32BE(index) & 0x7fffffff) % 1000000;
    if (timingSafeEqual(actual,Buffer.from(String(number).padStart(6,'0')))) return candidate;
  }
  return null;
}

function backupHash(owner, code) {
  return digest('synthune-cms-recovery:' + owner + ':' + code);
}

function newRecoveryCodes(owner) {
  const codes = Array.from({length:8},() => randomBytes(16).toString('hex'));
  return {
    hashes:codes.map(code => backupHash(owner,code)),
    display:codes.map(code => code.match(/.{8}/g).join('-').toUpperCase())
  };
}

async function state(query, owner, session) {
  const [item] = await query(
    `
      SELECT m.factor,m.secret,
      s.issued_at > now()-interval '10 minutes' AS fresh,
      m.factor=s.cms_mfa_factor AND s.cms_mfa_until > now() AS verified,
      m.factor=s.cms_mfa_factor AND s.cms_recovery_until > now() AS recovering
      FROM sessions s LEFT JOIN site_cms_mfa m ON m.owner=s.owner
      WHERE s.token_hash=decode($1,'hex') AND s.owner=$2 AND s.expires_at>now()
    `, [session,owner]);
  if (!item) throw new ApiError(401,'Prijavi se ponovo na Synthune.');
  return item;
}

async function reserveAttempt(query, owner) {
  const [attempt] = await query(
    `
      INSERT INTO site_cms_mfa_attempts(owner,window_started,attempts) VALUES ($1,now(),1)
      ON CONFLICT(owner) DO UPDATE SET
      window_started=CASE WHEN site_cms_mfa_attempts.window_started<=now()-interval '5 minutes'
      THEN now() ELSE site_cms_mfa_attempts.window_started END,
      attempts=CASE WHEN site_cms_mfa_attempts.window_started<=now()-interval '5 minutes'
      THEN 1 ELSE site_cms_mfa_attempts.attempts+1 END
      WHERE site_cms_mfa_attempts.attempts<6 OR site_cms_mfa_attempts.window_started<=now()-interval '5 minutes'
      RETURNING attempts
    `, [owner]);
  if (!attempt) throw new ApiError(429,'Previše pokušaja. Pokušaj ponovo za nekoliko minuta.');
}

async function setup(query, user, session, key, status) {
  if (status.factor && !status.recovering) throw new ApiError(403,'Zaštita je već podešena.');
  if (!status.factor && !status.fresh) throw new ApiError(403,freshLogin);
  const secret = randomBytes(20);
  const manualKey = base32(secret);
  const url = 'otpauth://totp/' + encodeURIComponent(issuer) + ':' + encodeURIComponent(user.name) +
    '?' + new URLSearchParams({secret:manualKey,issuer,algorithm:'SHA1',digits:'6',period:'30'});
  const qr = await QRCode.toDataURL(url,{width:280,margin:4,errorCorrectionLevel:'M'});
  await query(
    `
      INSERT INTO site_cms_mfa_pending(session_hash,secret,replaces,expires_at)
      VALUES (decode($1,'hex'),$2,$3,now()+interval '10 minutes') ON CONFLICT(session_hash) DO UPDATE SET
      secret=excluded.secret,replaces=excluded.replaces,expires_at=excluded.expires_at
    `,
    [session,encrypt(secret,key,user.id),status.factor || null]);
  return json({qr,manualKey});
}

async function confirm(query, owner, session, key, code) {
  if (!totpPattern.test(code)) throw new ApiError(400,'Unesi šestocifreni kod iz aplikacije.');
  await reserveAttempt(query,owner);
  const [pending] = await query(
    'SELECT secret FROM site_cms_mfa_pending WHERE session_hash=decode($1,\'hex\') AND expires_at>now()',
    [session]);
  if (!pending) throw new ApiError(409,'QR kod je istekao. Ponovo pokreni podešavanje.');
  const step = matchingStep(decrypt(pending.secret,key,owner),code);
  if (step === null) throw new ApiError(400,invalidCode);

  const codes = newRecoveryCodes(owner);
  const [enrolled] = await query(
    `
      WITH active AS (
        SELECT s.token_hash,p.secret,p.replaces FROM sessions s JOIN site_cms_mfa_pending p ON p.session_hash=s.token_hash
        WHERE s.token_hash=decode($1,'hex') AND s.owner=$2 AND s.expires_at>now() AND p.expires_at>now() AND p.secret=$3
          AND ((p.replaces IS NULL AND s.issued_at>now()-interval '10 minutes')
            OR (p.replaces=s.cms_mfa_factor AND s.cms_recovery_until>now()
              AND EXISTS(SELECT 1 FROM site_cms_mfa m WHERE m.owner=$2 AND m.factor=p.replaces)))
        FOR UPDATE OF s,p
      ), enrolled AS (
        INSERT INTO site_cms_mfa(owner,factor,secret,last_step,recovery_hashes)
        SELECT $2,$4,secret,$5,$6::text[] FROM active
        ON CONFLICT(owner) DO UPDATE SET factor=excluded.factor,secret=excluded.secret,
          last_step=excluded.last_step,recovery_hashes=excluded.recovery_hashes
        WHERE site_cms_mfa.factor=(SELECT replaces FROM active) RETURNING factor
      ), cleared AS (
        DELETE FROM site_cms_mfa_pending WHERE session_hash IN (SELECT token_hash FROM active) AND EXISTS(SELECT 1 FROM enrolled)
      ) UPDATE sessions s SET cms_mfa_factor=enrolled.factor,
        cms_mfa_until=LEAST(s.expires_at,now()+interval '8 hours'),cms_recovery_until=NULL
      FROM active,enrolled WHERE s.token_hash=active.token_hash RETURNING true AS verified
    `,
    [session,owner,pending.secret,randomBytes(16).toString('hex'),step,codes.hashes]);
  if (!enrolled) throw new ApiError(409,'Podešavanje je isteklo ili je završeno u drugoj kartici. Učitaj CMS ponovo.');
  return json({recoveryCodes:codes.display});
}

async function verify(query, owner, session, key, code, status) {
  const normalized = code.replace(/[-\s]/g,'').toLowerCase();
  const recovery = recoveryPattern.test(normalized);
  if (!recovery && !totpPattern.test(normalized)) throw new ApiError(400,'Unesi kod iz aplikacije ili rezervni kod.');
  if (!status.factor) throw new ApiError(409,'Prvo podesi dvofaktorsku zaštitu.');
  await reserveAttempt(query,owner);
  const step = recovery ? null : matchingStep(decrypt(status.secret,key,owner),normalized);
  if (!recovery && step === null) throw new ApiError(400,invalidCode);
  const hash = recovery ? backupHash(owner,normalized) : null;
  const [verified] = await query(
    `
      WITH active AS (
        SELECT token_hash FROM sessions WHERE token_hash=decode($1,'hex') AND owner=$2 AND expires_at>now() FOR UPDATE
      ), accepted AS (
        UPDATE site_cms_mfa SET last_step=COALESCE($4::bigint,last_step),
          recovery_hashes=CASE WHEN $5::text IS NULL THEN recovery_hashes ELSE array_remove(recovery_hashes,$5) END
        WHERE owner=$2 AND factor=$3 AND EXISTS(SELECT 1 FROM active)
          AND (last_step<$4::bigint OR $5::text=ANY(recovery_hashes)) RETURNING factor
      ) UPDATE sessions s SET cms_mfa_factor=accepted.factor,cms_mfa_until=LEAST(s.expires_at,now()+interval '8 hours'),
        cms_recovery_until=CASE WHEN $5::text IS NOT NULL THEN now()+interval '10 minutes' ELSE NULL END
      FROM active,accepted WHERE s.token_hash=active.token_hash RETURNING true AS verified
    `,
    [session,owner,status.factor,step,hash]);
  if (!verified) throw new ApiError(400,invalidCode);
  return json({recovery});
}

async function replaceRecoveryCodes(query, owner, session, key, code, status) {
  if (!status.verified) throw new ApiError(403,'Potvrdi pristup CMS-u pre obnove rezervnih kodova.');
  if (!totpPattern.test(code)) throw new ApiError(400,'Unesi šestocifreni kod iz aplikacije.');
  await reserveAttempt(query,owner);
  const step = matchingStep(decrypt(status.secret,key,owner),code);
  if (step === null) throw new ApiError(400,invalidCode);
  const codes = newRecoveryCodes(owner);
  const [changed] = await query(`
    WITH active AS (
      SELECT token_hash FROM sessions
      WHERE token_hash=decode($1,'hex') AND owner=$2 AND cms_mfa_factor=$3
        AND expires_at>now() AND cms_mfa_until>now() FOR UPDATE
    )
    UPDATE site_cms_mfa SET last_step=$4,recovery_hashes=$5::text[]
    WHERE owner=$2 AND factor=$3 AND last_step<$4 AND EXISTS(SELECT 1 FROM active)
    RETURNING factor
  `,[session,owner,status.factor,step,codes.hashes]);
  if (!changed) throw new ApiError(400,invalidCode);
  return json({recoveryCodes:codes.display});
}

export async function guardCmsMfa(query, {request,user,session,keyValue,path}) {
  const key = encryptionKey(keyValue);
  const status = await state(query,user.id,session);
  if (path.startsWith('/api/cms/mfa/')) {
    if (request.method !== 'POST') return json({error:'Metoda nije dostupna.'},405,{Allow:'POST'});
    if (path === '/api/cms/mfa/setup') return setup(query,user,session,key,status);
    const {code} = await readJson(request);
    if (typeof code !== 'string' || code.length>64) throw new ApiError(400,invalidCode);
    if (path === '/api/cms/mfa/confirm') return confirm(query,user.id,session,key,code.trim());
    if (path === '/api/cms/mfa/verify') return verify(query,user.id,session,key,code,status);
    if (path === '/api/cms/mfa/recovery-codes') return replaceRecoveryCodes(query,user.id,session,key,code.trim(),status);
    return json({error:'Stranica nije pronađena.'},404);
  }
  if (!status.verified) {
    return json({error:'Potvrdi dvofaktorsku zaštitu za pristup CMS-u.',
      mfa:status.factor ? 'verify' : status.fresh ? 'setup' : 'sign-in'},403);
  }
}
