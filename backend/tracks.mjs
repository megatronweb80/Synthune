import {ApiError, currentUser, json, listTracks, readJson, trackRecord} from './accounts.mjs';
import {uploadIdPattern, uploadSpec} from './track-storage.mjs';
import {finishTrackUpload, removeTrack, reserveTrackUpload, startTrackUpload, storageLimitReached, trackLimitReached, trackQuota} from './track-plans.mjs';

const invalid = 'Zahtev nije ispravan.';
const blocked = 'Otpremanje i slanje na pregled su blokirani za ovaj nalog.';
const conflict = 'Status pesme se u međuvremenu promenio.';
const moderatorOnly = 'Pristup je dozvoljen samo moderatorima.';
const regions = new Set(['Evropa','Azija','Afrika','Severna Amerika','Južna Amerika','Okeanija','Antarktik']);
const edits = new Set(['draft','changes','withdrawn']);
const limits = {title:80,country:60,region:30,language:40,genre:40,note:500};
const reviews = new Map([
  ['approve',['pending','published']], ['changes',['pending','changes']], ['reject',['pending','rejected']],
  ['hide',['published','hidden']], ['restore',['hidden','published']], ['dismiss',['published','published']]
]);
const validId = value => typeof value === 'string' && uploadIdPattern.test(value);

function fieldsFrom(data) {
  const fields = {};
  for (const [key, limit] of Object.entries(limits)) {
    const value = typeof data[key] === 'string' ? data[key].trim() : '';
    if (Array.from(value).length > limit || value.includes(String.fromCharCode(0))) {
      throw new ApiError(400, 'Proveri naslov, zemlju, region, jezik i žanr pesme.');
    }
    fields[key] = value;
  }
  if (!fields.title || (fields.region && !regions.has(fields.region))) {
    throw new ApiError(400, 'Unesi naslov i proveri izabrani region.');
  }
  return fields;
}

async function previousTrack(query, owner, id) {
  const [track] = await query(`
    SELECT status,audio_key,cover_key,encode(audio_hash,'hex') AS audio_hash,
           first_published,xmin::text AS revision
    FROM tracks WHERE id=$1 AND owner=$2
  `, [id,owner]);
  return track;
}

async function cleanup(storage, ...objects) {
  await Promise.allSettled(objects.filter(Boolean).map(key=>storage.remove(key)));
}

async function saveTrack(db, storage, user, data) {
  const {operation, action, trackId = '', requestId = '', token = ''} = data;
  if ((trackId && !validId(trackId)) || (!trackId && !validId(requestId))) {
    throw new ApiError(400, invalid);
  }
  const id = trackId || requestId;
  const previous = await previousTrack(db.query, user.id, id);
  if (!trackId && previous) return {track:(await listTracks(db.query, user.id, id))[0]};
  if (trackId && !previous) throw new ApiError(404, 'Pesma nije pronađena.');

  if (operation === 'save' && previous && ['withdraw','cancel-review'].includes(action)) {
    const [before, after] = action === 'withdraw' ? ['published','withdrawn'] : ['pending','draft'];
    const [changed] = await db.query(`
      UPDATE tracks SET status=$3 WHERE id=$1 AND owner=$2 AND status=$4 RETURNING id
    `, [id,user.id,after,before]);
    if (!changed && previous.status !== after) throw new ApiError(409, conflict);
    return {track:(await listTracks(db.query, user.id, id))[0]};
  }
  if (!['prepare','save'].includes(operation) || !(trackId ? ['edit','submit'] : ['draft','submit']).includes(action)) {
    throw new ApiError(400, invalid);
  }
  const files = {audio:uploadSpec('audio',data.audio),cover:uploadSpec('cover',data.cover)};
  if (!previous && !files.audio) throw new ApiError(400, 'Izaberi audio fajl za objavu.');
  if (previous && !edits.has(previous.status)) throw new ApiError(409, conflict);
  if (files.audio && previous?.first_published) throw new ApiError(409, 'Audio možeš zameniti samo pre prve objave.');
  if (user.uploads_blocked && (!previous || files.audio || files.cover || action === 'submit')) throw new ApiError(403, blocked);

  const fields = fieldsFrom(data);
  const submit = action === 'submit';
  if (submit && data.rights !== 'on') throw new ApiError(400, 'Potvrdi da imaš pravo objavljivanja.');
  if (submit && Object.values(fields).some(value=>!value)) throw new ApiError(400, 'Popuni podatke i opiši kako je AI korišćen.');
  const entries = Object.entries(files).filter(([,file])=>file);
  if (entries.length && !storage) throw new ApiError(503, 'Otpremanje pesama trenutno nije dostupno.');
  if (operation === 'prepare') {
    if (!entries.length) throw new ApiError(400, invalid);
    const hold = await reserveTrackUpload(db,storage,user.id,id,files);
    const urls = await Promise.all(entries.map(async ([kind,file])=>[kind,await storage.upload(user.id,hold.token,kind,file,hold.seconds)]));
    return {token:hold.token, uploads:Object.fromEntries(urls)};
  }
  if (!entries.length) return commitTrack(db,storage,user,id,trackId,files,fields,submit,previous,token);
  if (!validId(token)) throw new ApiError(400, invalid);
  await startTrackUpload(db.query,user.id,id,token,files);
  try {
    return await commitTrack(db,storage,user,id,trackId,files,fields,submit,previous,token);
  } finally {
    await finishTrackUpload(db.query,user.id,token).catch(error=>{
      console.error('Synthune upload reservation finalization failed',{code:error.code || error.name || 'internal'});
    });
  }
}

async function commitTrack(db,storage,user,id,trackId,files,fields,submit,previous,token) {
  const entries = Object.entries(files).filter(([,file])=>file);
  const results = await Promise.allSettled(entries.map(async ([kind,file])=>[kind,await storage.commit(user.id,token,kind,file)]));
  const media = Object.fromEntries(results.filter(item=>item.status === 'fulfilled').map(item=>item.value));
  const failed = results.find(item=>item.status === 'rejected');
  if (failed) {
    await cleanup(storage, media.audio?.key, media.cover?.key);
    throw failed.reason;
  }

  const hash = media.audio?.hash || previous?.audio_hash;
  const status = submit ? 'pending' : previous?.status || 'draft';
  const values = [id,user.id,...Object.values(fields),status,media.audio?.key,media.audio?.type,hash,
    media.cover?.key,media.cover?.type,previous?.revision || null,files.audio?.size,files.cover?.size];
  const [result] = await db.locked(`
    WITH quota AS (SELECT * FROM synthune_track_quota($2)), previous AS (
      SELECT audio_bytes,cover_bytes,audio_key,cover_key FROM tracks WHERE id=$1 AND owner=$2
    ), checks AS (
      SELECT
        ($15::text IS NOT NULL OR quota.tracks < quota.track_limit) AS places,
        (($16::bigint IS NULL AND $17::bigint IS NULL) OR (quota.unknown=0 AND
          quota.bytes + COALESCE($16-(SELECT COALESCE(audio_bytes,0) FROM previous),$16,0)
                      + COALESCE($17-(SELECT COALESCE(cover_bytes,0) FROM previous),$17,0) <= quota.byte_limit)) AS space,
        EXISTS(SELECT 1 FROM users WHERE id=$2
               AND (NOT uploads_blocked OR ($15::text IS NOT NULL AND $9 <> 'pending' AND $10::text IS NULL AND $13::text IS NULL))) AS permitted,
        ($9 <> 'pending' OR
          (SELECT count(*) FROM tracks WHERE owner=$2 AND status='pending' AND id<>$1)<3) AS within_limit,
        ($9 <> 'pending' OR NOT EXISTS (
          SELECT 1 FROM tracks WHERE audio_hash=decode($12,'hex') AND id<>$1 AND status<>'draft'
        )) AS unique_audio
      FROM quota
    ), created AS (
      INSERT INTO tracks(id,owner,title,country,region,language,genre,note,status,audio_key,audio_type,audio_hash,cover_key,cover_type,submitted_at,audio_bytes,cover_bytes)
      SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,decode($12,'hex'),$13,$14,
             CASE WHEN $9='pending' THEN now() END,$16,$17
      FROM checks WHERE $15::text IS NULL AND places AND space AND permitted AND within_limit AND unique_audio
      ON CONFLICT(id) DO NOTHING RETURNING id
    ), changed AS (
      UPDATE tracks SET title=$3,country=$4,region=$5,language=$6,genre=$7,note=$8,status=$9,
            audio_key=COALESCE($10,audio_key),audio_type=COALESCE($11,audio_type),
            audio_hash=COALESCE(decode($12,'hex'),audio_hash),
            cover_key=COALESCE($13,cover_key),cover_type=COALESCE($14,cover_type),
            audio_bytes=COALESCE($16,tracks.audio_bytes),cover_bytes=COALESCE($17,tracks.cover_bytes),
            submitted_at=CASE WHEN $9='pending' THEN now() ELSE submitted_at END
      FROM checks
      WHERE id=$1 AND owner=$2 AND xmin::text=$15 AND space AND permitted AND within_limit AND unique_audio
      RETURNING id
    ), queued AS (
      INSERT INTO media_deletions(key)
      SELECT p.audio_key FROM previous p CROSS JOIN changed WHERE $10::text IS NOT NULL
      UNION SELECT p.cover_key FROM previous p CROSS JOIN changed WHERE $13::text IS NOT NULL AND p.cover_key IS NOT NULL
      ON CONFLICT DO NOTHING
    )
    SELECT checks.*, EXISTS(SELECT 1 FROM created UNION ALL SELECT 1 FROM changed) AS saved FROM checks
  `, values.map(value=>value ?? null));
  if (!result.saved) {
    if (storage) await cleanup(storage, media.audio?.key, media.cover?.key);
    if (!result.permitted) throw new ApiError(403, blocked);
    if (!result.places) throw new ApiError(409,trackLimitReached);
    if (!result.space) throw new ApiError(409,storageLimitReached);
    if (!result.within_limit) throw new ApiError(409, 'Možeš imati najviše tri pesme na čekanju.');
    if (!result.unique_audio) throw new ApiError(409, 'Isti audio fajl je već poslat ili objavljen.');
    if (trackId) throw new ApiError(409, conflict);
  }
  const [track] = await listTracks(db.query, user.id, id);
  if (!track) throw new ApiError(409, conflict);
  return {track};
}

async function moderationState(query) {
  const [rows, reports, history] = await Promise.all([
    query(`
      SELECT t.id,t.owner AS author_id,u.name AS artist,t.title,t.country,t.region,t.language,
             t.genre,t.note,t.status,COALESCE(t.first_published,t.created_at) AS released,
             t.cover_key IS NOT NULL AS has_cover,t.submitted_at,
             (SELECT count(*)::int FROM reports r JOIN tracks related ON related.id=r.track
              WHERE related.owner=t.owner AND related.id<>t.id) AS other_reports
      FROM tracks t JOIN users u ON u.id=t.owner
      WHERE t.status IN ('pending','hidden') OR (t.status='published'
              AND EXISTS(SELECT 1 FROM reports WHERE track=t.id AND NOT resolved))
      ORDER BY (t.status<>'pending'),COALESCE(t.submitted_at,t.created_at),t.id
    `, []),
    query('SELECT track,reason,note,resolved FROM reports WHERE NOT resolved ORDER BY created_at DESC', []),
    query(`
      SELECT r.decision,r.note,r.created_at AS created,t.title,u.name AS artist
      FROM track_reviews r JOIN tracks t ON t.id=r.track JOIN users u ON u.id=t.owner
      ORDER BY r.created_at DESC,r.id DESC
    `, [])
  ]);
  const grouped = Map.groupBy(reports, report=>report.track);
  const tracks = rows.map(row=>({
    ...trackRecord(row), submitted_at:row.submitted_at && new Date(row.submitted_at).toISOString(),
    reports:grouped.get(row.id) || []
  }));
  return {tracks,history};
}

async function reviewTrack(db, user, data) {
  const {track, decision, submission} = data;
  const states = reviews.get(decision);
  if (!validId(track) || !states || typeof data.note !== 'string') throw new ApiError(400, invalid);
  const [before, after] = states;
  const note = data.note.trim();
  if (Array.from(note).length > 500 || note.includes(String.fromCharCode(0)) ||
      (!note && !['approve','restore'].includes(decision))) {
    throw new ApiError(400, 'Upiši obrazloženje do 500 znakova.');
  }
  if (before === 'pending' && (typeof submission !== 'string' || !Number.isFinite(Date.parse(submission)))) {
    throw new ApiError(400, invalid);
  }

  const [result] = await db.locked(`
    WITH target AS (
      SELECT t.id,t.owner,t.first_published FROM tracks t
      WHERE t.id=$1 AND t.status=$2 AND ($2<>'pending' OR date_trunc('milliseconds',t.submitted_at)=$7::timestamptz)
        AND ($5<>'dismiss' OR EXISTS(SELECT 1 FROM reports WHERE track=t.id AND NOT resolved))
        AND EXISTS(SELECT 1 FROM users WHERE id=$4 AND is_moderator)
      FOR UPDATE
    ), changed AS (
      UPDATE tracks t SET status=$3,review_note=CASE WHEN $5='dismiss' THEN t.review_note ELSE $6 END,
           first_published=CASE WHEN $3='published' THEN COALESCE(t.first_published,now()) ELSE t.first_published END
      FROM target WHERE t.id=target.id RETURNING t.id,target.owner,target.first_published AS prior_publication
    ), logged AS (
      INSERT INTO track_reviews(track,moderator,decision,note,notification_id)
      SELECT id,$4,$5,$6,CASE WHEN $5 IN ('approve','changes','reject')
             THEN replace(gen_random_uuid()::text,'-','') END FROM changed
    ), notified AS (
      INSERT INTO publication_notifications(recipient,track)
      SELECT f.follower,c.id FROM changed c JOIN author_follows f ON f.author=c.owner
      WHERE $5='approve' AND c.prior_publication IS NULL ON CONFLICT(recipient,track) DO NOTHING
    ), resolved AS (
      UPDATE reports SET resolved=TRUE FROM changed c WHERE track=c.id AND $5 IN ('hide','restore','dismiss')
    )
    SELECT id FROM changed
  `, [track,before,after,user.id,decision,note,before === 'pending' ? new Date(submission).toISOString() : null]);
  if (!result) throw new ApiError(409, conflict);
  return moderationState(db.query);
}

async function trackMedia(db, storage, request, id, kind) {
  const user = await currentUser(db.query, request);
  const [row] = await db.query(`
    SELECT CASE WHEN $2='audio' THEN t.audio_key ELSE t.cover_key END AS key
    FROM tracks t WHERE t.id=$1 AND (t.status='published' OR t.owner=$3 OR
         ($4 AND (t.status IN ('pending','hidden') OR
          EXISTS(SELECT 1 FROM reports WHERE track=t.id AND NOT resolved))))
  `, [id,kind,user?.id || null,Boolean(user?.is_moderator)]);
  if (!row?.key) throw new ApiError(404, 'Pesma nije pronađena.');
  if (!storage) throw new ApiError(503, 'Server trenutno nije dostupan.');
  const location = await storage.read(row.key, request.method);
  return new Response(null,{status:307,headers:{Location:location,'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
}

async function publicCover(db, storage, request, id, revision) {
  const [row] = await db.query(`
    SELECT cover_key AS key FROM tracks WHERE id=$1 AND status='published' AND md5(cover_key)=$2
  `, [id,revision]);
  if (!row?.key) throw new ApiError(404, 'Pesma nije pronađena.');
  if (!storage) throw new ApiError(503, 'Server trenutno nije dostupan.');
  const location = await storage.read(row.key, request.method, 'public, max-age=60, must-revalidate');
  return new Response(null,{status:307,headers:{Location:location,'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
}

export function createTrackApi(db, storage) {
  return async request => {
    const url = new URL(request.url);
    const {method} = request;
    try {
      if (method === 'POST' && request.headers.get('origin') !== url.origin) {
        throw new ApiError(403, 'Zahtev mora da potiče sa sajta Synthune.');
      }
      const media = /^\/media\/([a-f0-9]{32})\/(audio|cover)$/.exec(url.pathname);
      if (media && ['GET','HEAD'].includes(method)) return await trackMedia(db,storage,request,media[1],media[2]);
      const preview = /^\/media\/([a-f0-9]{32})\/public-cover$/.exec(url.pathname);
      if (preview && ['GET','HEAD'].includes(method)) {
        const revision = url.searchParams.get('v');
        if (!revision || !/^[a-f0-9]{32}$/.test(revision)) throw new ApiError(404, 'Pesma nije pronađena.');
        return await publicCover(db,storage,request,preview[1],revision);
      }
      if (url.pathname === '/api/track-upload') {
        if (method === 'GET' && !url.searchParams.has('quota')) return json({enabled:Boolean(storage)});
        if (method === 'GET' && url.searchParams.has('quota')) {
          const user = await currentUser(db.query,request);
          if (!user) throw new ApiError(401,'Prijavi se da bi objavio pesmu.');
          return json({quota:await trackQuota(db.query,storage,user.id)});
        }
        if (method === 'POST') {
          const user = await currentUser(db.query,request);
          if (!user) throw new ApiError(401,'Prijavi se da bi objavio pesmu.');
          const data = await readJson(request);
          if (data.operation === 'delete' && data.confirmed === true && validId(data.trackId)) {
            if (!storage) throw new ApiError(503,'Prostor za pesme trenutno nije dostupan.');
            return json(await removeTrack(db,user,data.trackId));
          }
          return json(await saveTrack(db,storage,user,data));
        }
      }
      if (url.pathname === '/api/moderation' && ['GET','POST'].includes(method)) {
        const user = await currentUser(db.query,request);
        if (!user?.is_moderator) throw new ApiError(403,moderatorOnly);
        return json(method === 'GET' ? await moderationState(db.query) : await reviewTrack(db,user,await readJson(request)));
      }
      throw new ApiError(404,'Stranica nije pronađena.');
    } catch (error) {
      if (error instanceof ApiError) return json({error:error.message},error.status);
      console.error('Synthune tracks API failed', {path:url.pathname,code:error.code || error.name || 'internal'});
      return json({error:'Server trenutno nije dostupan.'},503);
    }
  };
}
