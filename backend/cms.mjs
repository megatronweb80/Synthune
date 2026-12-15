import {createHash,randomUUID} from 'node:crypto';
import {ApiError,currentUser,json,readJson,sessionHash} from './accounts.mjs';
import {cmsRole} from './cms-roles.mjs';
import {guardCmsMfa} from './cms-mfa.mjs';
import {builtInImages,imagePattern,normalizeHome,usedImages} from '../cms/content.mjs';
import baseline from '../site-content/home.json' with {type:'json'};

const imageLimit = 768 * 1024;
const invalid = 'Zahtev za CMS nije ispravan.';
const conflict = 'Nacrt je u međuvremenu izmenjen ili je objava u toku. Učitaj najnoviju verziju.';
const releaseFields = 'release,revision,commit_sha,created_at,verified_at';

function validatedDocument(input, ready = false) {
  try { return normalizeHome(input,ready); }
  catch (error) { throw new ApiError(400,error.message); }
}

async function readDraft(request) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') throw new ApiError(400,invalid);
  if (Number(request.headers.get('content-length')) > 262144) throw new ApiError(413,'Nacrt je prevelik.');
  const value = await request.text();
  if (Buffer.byteLength(value) > 262144) throw new ApiError(413,'Nacrt je prevelik.');
  try { return JSON.parse(value); }
  catch { throw new ApiError(400,invalid); }
}

async function getDraft(query) {
  const [draft] = await query('SELECT revision,document FROM site_cms_draft WHERE singleton',[]);
  return draft || {revision:0,document:baseline.document};
}

async function getReleases(query) {
  return query(`SELECT ${releaseFields} FROM site_cms_releases
    WHERE commit_sha IS NOT NULL OR release='initial' ORDER BY revision DESC LIMIT 15`,[]);
}

async function getImages(query, document) {
  const names = usedImages(document);
  if (!names.length) return [];
  const images = await query(`SELECT name,encode(body,'base64') AS base64
    FROM site_cms_images WHERE name=ANY($1::text[]) ORDER BY name`,[names]);
  if (images.length !== names.length) throw new ApiError(400,'Jedna od slika nedostaje u CMS biblioteci.');
  return images;
}

async function saveDraft(query, actor, revision, document) {
  if (!Number.isSafeInteger(revision) || revision < 0) throw new ApiError(400,invalid);
  const normalized = validatedDocument(document);
  await getImages(query,normalized);
  const [draft] = await query(`
    INSERT INTO site_cms_draft(singleton,revision,document,updated_by)
    SELECT true,1,$1::jsonb,$3
    WHERE $2=0 OR EXISTS(SELECT 1 FROM site_cms_draft WHERE singleton)
    ON CONFLICT (singleton) DO UPDATE SET revision=site_cms_draft.revision+1,
      document=excluded.document,updated_by=excluded.updated_by,updated_at=now()
    WHERE site_cms_draft.revision=$2
    RETURNING revision,document
  `,[JSON.stringify(normalized),revision,actor]);
  if (!draft) throw new ApiError(409,conflict);
  return draft;
}

async function uploadImage(query, request) {
  if (request.headers.get('content-type') !== 'image/webp') throw new ApiError(400,'Izaberi sliku za otpremanje.');
  const statedSize = Number(request.headers.get('content-length'));
  if (statedSize > imageLimit) throw new ApiError(413,'Optimizovana slika može imati najviše 768 KB.');
  const image = Buffer.from(await request.arrayBuffer());
  if (image.length > imageLimit) throw new ApiError(413,'Optimizovana slika može imati najviše 768 KB.');
  if (image.length < 20 || image.toString('ascii',0,4) !== 'RIFF' || image.readUInt32LE(4) !== image.length-8 ||
    image.toString('ascii',8,12) !== 'WEBP' || !['VP8 ','VP8L','VP8X'].includes(image.toString('ascii',12,16))) {
    throw new ApiError(400,'Datoteka nije ispravna WebP slika.');
  }
  const name = createHash('sha256').update(image).digest('hex') + '.webp';
  let label;
  try { label = decodeURIComponent(request.headers.get('x-image-name') || 'Slika'); } catch {}
  label = label?.slice(0,100).replace(/[\u0000-\u001f\u007f]/g,'') || 'Slika';
  await query(`INSERT INTO site_cms_images(name,original_name,body)
    VALUES ($1,$2,decode($3,'base64')) ON CONFLICT(name) DO NOTHING`,[name,label,image.toString('base64')]);
  return {name,original_name:label};
}

async function readImage(query, name) {
  if (!imagePattern.test(name)) throw new ApiError(404,'Slika nije pronađena.');
  const [image] = await query(`SELECT encode(body,'base64') AS base64 FROM site_cms_images WHERE name=$1`,[name]);
  if (!image) throw new ApiError(404,'Slika nije pronađena.');
  return new Response(Buffer.from(image.base64,'base64'),{headers:{
    'Content-Type':'image/webp','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'
  }});
}

async function refreshRelease(query, origin, fetcher) {
  const [latest] = await getReleases(query);
  if (!latest || latest.verified_at || latest.release === 'initial') return latest || null;
  try {
    const url = new URL('/cms-release.json',origin);
    url.searchParams.set('release',latest.release);
    const response = await fetcher(url,{cache:'no-store',signal:AbortSignal.timeout(4500)});
    const live = response.ok && await response.json();
    if (live?.release === latest.release) {
      const [verified] = await query(`UPDATE site_cms_releases SET verified_at=COALESCE(verified_at,now())
        WHERE release=$1 RETURNING ${releaseFields}`,[latest.release]);
      return verified;
    }
  } catch {}
  return latest;
}

async function publishDraft(query, publisher, actor, revision) {
  if (!publisher) throw new ApiError(503,'Objava čeka podešavanje GitHub App veze na Netlifyju.');
  if (!Number.isSafeInteger(revision) || revision < 1) throw new ApiError(400,'Prvo sačuvaj izmene kao nacrt.');
  const [previous] = await query(`SELECT ${releaseFields} FROM site_cms_releases
    WHERE revision=$1 AND commit_sha IS NOT NULL`,[revision]);
  if (previous) return previous;
  const lease = randomUUID().replaceAll('-','');
  const [job] = await query(`
    WITH claimed AS (
      UPDATE site_cms_draft SET lease=$3,lease_until=now()+interval '1 minute'
      WHERE singleton AND revision=$1 AND (lease_until IS NULL OR lease_until<now())
      RETURNING revision,document
    )
    INSERT INTO site_cms_releases(release,revision,document,created_by)
    SELECT $3,revision,document,$2 FROM claimed
    ON CONFLICT(revision) DO UPDATE SET revision=excluded.revision
    RETURNING release,document,commit_sha
  `,[revision,actor,lease]);
  if (!job) throw new ApiError(409,conflict);
  try {
    if (job.commit_sha) {
      const [saved] = await query(`SELECT ${releaseFields} FROM site_cms_releases WHERE release=$1`,[job.release]);
      return saved;
    }
    const document = validatedDocument(job.document,true);
    if (baseline.release === 'initial') {
      await query(`INSERT INTO site_cms_releases(release,revision,document,verified_at)
        VALUES ('initial',0,$1::jsonb,now()) ON CONFLICT DO NOTHING`,[JSON.stringify(baseline.document)]);
    }
    const commit = await publisher(job.release,document,await getImages(query,document));
    const [result] = await query(`UPDATE site_cms_releases SET commit_sha=$2
      WHERE release=$1 RETURNING ${releaseFields}`,[job.release,commit]);
    return result;
  } finally {
    await query(`UPDATE site_cms_draft SET lease=NULL,lease_until=NULL
      WHERE singleton AND lease=$1`,[lease]);
  }
}

export function createCmsApi(query, {publish, origin, role = cmsRole, fetcher = fetch, mfaKey, requireMfa = true}) {
  return async request => {
    const url = new URL(request.url);
    try {
      if (request.method !== 'GET' && request.method !== 'POST') return json({error:invalid},405,{Allow:'GET, POST'});
      if (request.method === 'POST' && request.headers.get('origin') !== url.origin) throw new ApiError(403,invalid);
      const user = await currentUser(query,request);
      if (!user) throw new ApiError(401,'Prijavi se na Synthune da otvoriš CMS.');
      const access = role(user.id);
      if (!access) throw new ApiError(403,'Ovaj nalog nema pristup CMS-u.');
      const path = url.pathname;
      if (requireMfa || path.startsWith('/api/cms/mfa/')) {
        const challenge = await guardCmsMfa(query,{request,user,session:sessionHash(request),keyValue:mfaKey,path});
        if (challenge) return challenge;
      }
      if (request.method === 'GET') {
        if (path === '/api/cms/status') {
          const latest = await refreshRelease(query,origin,fetcher);
          const [live] = latest?.verified_at
            ? await query('SELECT document FROM site_cms_releases WHERE release=$1',[latest.release]) : [];
          return json({latest,published:live?.document});
        }
        if (path === '/api/cms') {
          const [draft,images,history] = await Promise.all([
            getDraft(query),query('SELECT name,original_name FROM site_cms_images ORDER BY added_at DESC,name',[]),getReleases(query)
          ]);
          return json({draft,published:baseline.document,images:[...Object.entries(builtInImages).map(([name,original_name])=>({name,original_name})),...images],
            history,role:access,publishEnabled:Boolean(publish),mfaEnabled:requireMfa});
        }
        if (path.startsWith('/api/cms/media/')) return await readImage(query,path.split('/').at(-1));
      } else {
        if (path === '/api/cms/media') return json({image:await uploadImage(query,request)},201);
        if (path === '/api/cms/draft') {
          const body = await readDraft(request);
          return json({draft:await saveDraft(query,user.id,body?.revision,body?.document)});
        }
        if (path === '/api/cms/publish') {
          if (access !== 'publisher') throw new ApiError(403,'Ovaj nalog može da sačuva nacrt. Za objavu je potrebna dozvola.');
          const {revision} = await readJson(request);
          return json({latest:await publishDraft(query,publish,user.id,revision)});
        }
        if (path === '/api/cms/restore') {
          const {release,revision} = await readJson(request);
          const [item] = await query(`SELECT document FROM site_cms_releases
            WHERE release=$1 AND (commit_sha IS NOT NULL OR release='initial')`,[release]);
          if (!item) throw new ApiError(404,'Verzija nije pronađena.');
          return json({draft:await saveDraft(query,user.id,revision,item.document)});
        }
      }
      return json({error:'Stranica nije pronađena.'},404);
    } catch (error) {
      if (error instanceof ApiError) return json({error:error.message},error.status);
      console.error('Synthune CMS request failed',{route:url.pathname,code:error.code || error.name || 'internal'});
      return json({error:'CMS trenutno nije dostupan. Proveri podešavanje ili pokušaj ponovo.'},503);
    }
  };
}
