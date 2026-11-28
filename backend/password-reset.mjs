import {randomBytes} from 'node:crypto';
import {accountEmail, ApiError, digest, encodePassword, json, readJson} from './accounts.mjs';

const invalidLink = 'Link je istekao ili je iskorišćen. Zatraži novi link.';
const defaultOrigin = 'https://synthune.netlify.app';

export function passwordResetDelivery(env = process.env, send = fetch) {
  const from = env.PASSWORD_RESET_FROM;
  const key = env.RESEND_API_KEY;
  if (!from || !key) return null;
  const origin = new URL(env.SYNTHUNE_PUBLIC_ORIGIN || defaultOrigin).origin;
  return {
    origin,
    async deliver(to, token, language) {
      const link = new URL('/pristup.html?mode=reset',origin);
      link.hash = 'token=' + token;
      const english = String(language).toLowerCase().startsWith('en');
      const subject = english ? 'Reset your Synthune password' : 'Promena lozinke za Synthune';
      const text = english
        ? 'Open this link within 30 minutes to set a new password for Synthune:\n\n'
        : 'Otvori ovaj link u roku od 30 minuta da postaviš novu lozinku za Synthune:\n\n';
      const note = english ? '\n\nIf you did not request this, you can ignore this message.'
        : '\n\nAko nisi zatražio promenu, zanemari ovu poruku.';
      const response = await send('https://api.resend.com/emails',{
        method:'POST', redirect:'error', signal:AbortSignal.timeout(7000),
        headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','Idempotency-Key':'synthune-reset-'+digest(token)},
        body:JSON.stringify({from,to:[to],subject,text:text+link.href+note})
      });
      if (!response.ok) {
        console.error('Synthune password reset delivery failed',{status:response.status});
      }
    }
  };
}

async function requestReset(query, delivery, request, payload) {
  const email = accountEmail(payload.email);
  if (!delivery) throw new ApiError(503,'Slanje linka za oporavak trenutno nije dostupno.');
  const token = randomBytes(32).toString('base64url');
  const hash = digest(token);
  const [issued] = await query(`
    INSERT INTO password_resets(owner,token_hash,requested_at,expires_at)
    SELECT id,decode($2,'hex'),now(),now()+interval '30 minutes' FROM users WHERE email=$1
    ON CONFLICT(owner) DO UPDATE SET token_hash=excluded.token_hash,
      requested_at=excluded.requested_at,expires_at=excluded.expires_at
    WHERE password_resets.requested_at<=now()-interval '60 seconds'
    RETURNING owner
  `, [email,hash]);
  if (issued) {
    try {
      await delivery.deliver(email,token,payload.language || request.headers.get('accept-language'));
    } catch (error) {
      console.error('Synthune password reset delivery interrupted',{code:error.code || error.name || 'internal'});
    }
  }
  return json({accepted:true},202);
}

async function completeReset(db, {token,password}) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new ApiError(400,invalidLink);
  if (typeof password !== 'string' || password.length < 10 || password.length > 128) {
    throw new ApiError(400,'Lozinka mora imati između 10 i 128 znakova.');
  }
  const hash = digest(token);
  const [active] = await db.query("SELECT owner FROM password_resets WHERE token_hash=decode($1,'hex') AND expires_at>now()",[hash]);
  if (!active) throw new ApiError(400,invalidLink);
  const record = await encodePassword(password);
  const [updated] = await db.locked(active.owner,`
    WITH consumed AS (
      DELETE FROM password_resets WHERE owner=$1 AND token_hash=decode($2,'hex') AND expires_at>now() RETURNING owner
    ), changed AS (
      UPDATE users u SET password_hash=$3 FROM consumed c WHERE u.id=c.owner RETURNING u.id
    ), revoked AS (
      DELETE FROM sessions WHERE owner IN (SELECT id FROM changed)
    )
    SELECT id FROM changed
  `, [active.owner,hash,record]);
  if (!updated) throw new ApiError(400,invalidLink);
  return json({reset:true});
}

export function createPasswordResetApi(db, delivery) {
  return async request => {
    try {
      const url = new URL(request.url);
      if (request.method !== 'POST') return json({error:'Zahtev nije ispravan.'},405,{Allow:'POST'});
      if (request.headers.get('origin') !== url.origin || (delivery && url.origin !== delivery.origin)) {
        throw new ApiError(403,'Zahtev mora da potiče sa sajta Synthune.');
      }
      const payload = await readJson(request);
      if (url.pathname.endsWith('/request')) return await requestReset(db.query,delivery,request,payload);
      if (url.pathname.endsWith('/complete')) return await completeReset(db,payload);
      throw new ApiError(404,'Stranica nije pronađena.');
    } catch (error) {
      if (error instanceof ApiError) return json({error:error.message},error.status);
      console.error('Synthune password reset API failed',{code:error.code || error.name || 'internal'});
      return json({error:'Server trenutno nije dostupan.'},503);
    }
  };
}
