import {ApiError} from './accounts.mjs';
import {uploadId} from './track-storage.mjs';

export const trackLimitReached = 'Dostigao si limit broja pesama za svoj paket.';
export const storageLimitReached = 'Nema dovoljno slobodnog prostora u tvom paketu.';
export const uploadExpired = 'Odobrenje za otpremanje je isteklo. Pokušaj ponovo.';

async function measureExistingSizes(query, storage, owner) {
  const rows = await query(`
    SELECT id,audio_key,cover_key,audio_bytes,cover_bytes FROM tracks
    WHERE owner=$1 AND (audio_bytes IS NULL OR (cover_key IS NOT NULL AND cover_bytes IS NULL))
  `, [owner]);
  if (!rows.length) return;
  if (!storage) throw new ApiError(503,'Prostor za pesme trenutno nije dostupan.');
  for (const row of rows) {
    const [audio,cover] = await Promise.all([
      row.audio_bytes ?? storage.size(row.audio_key),
      row.cover_key && (row.cover_bytes ?? storage.size(row.cover_key))
    ]);
    await query(`
      UPDATE tracks SET audio_bytes=$4,cover_bytes=$5
      WHERE owner=$1 AND id=$2 AND audio_key=$3 AND cover_key IS NOT DISTINCT FROM $6
        AND (audio_bytes IS NULL OR (cover_key IS NOT NULL AND cover_bytes IS NULL))
    `, [owner,row.id,row.audio_key,audio,cover,row.cover_key]);
  }
}

export async function trackQuota(query,storage,owner) {
  await measureExistingSizes(query,storage,owner);
  const [quota] = await query('SELECT * FROM synthune_track_quota($1)',[owner]);
  if (quota.unknown) throw new ApiError(503,'Prostor za pesme trenutno nije dostupan.');
  return {plan:quota.plan,tracks:quota.tracks,bytes:Number(quota.bytes),
    trackLimit:quota.track_limit,byteLimit:Number(quota.byte_limit)};
}

export async function reserveTrackUpload(db,storage,owner,track,files) {
  await trackQuota(db.query,storage,owner);
  const [result] = await db.locked(`
    WITH q AS (SELECT * FROM synthune_track_quota($1)), previous AS (
      SELECT audio_bytes,cover_bytes FROM tracks WHERE owner=$1 AND id=$2
    ), checks AS (
      SELECT q.tracks + CASE WHEN EXISTS(SELECT 1 FROM previous) THEN 0 ELSE 1 END <= q.track_limit AS places,
        q.unknown=0 AND q.bytes + COALESCE($4::bigint-(SELECT COALESCE(audio_bytes,0) FROM previous),$4,0)
          + COALESCE($6::bigint-(SELECT COALESCE(cover_bytes,0) FROM previous),$6,0) <= q.byte_limit AS space
      FROM q
    ), active AS (
      SELECT * FROM track_uploads WHERE owner=$1 AND NOT finished AND expires_at>now() ORDER BY expires_at LIMIT 1
    ), resumable AS (
      SELECT token,expires_at FROM active WHERE track=$2 AND NOT started AND expires_at>now()+interval '30 seconds'
        AND audio_bytes IS NOT DISTINCT FROM $4 AND audio_type IS NOT DISTINCT FROM $5
        AND cover_bytes IS NOT DISTINCT FROM $6 AND cover_type IS NOT DISTINCT FROM $7
    ), issued AS (
      INSERT INTO track_uploads(owner,track,token,audio_bytes,audio_type,cover_bytes,cover_type)
      SELECT $1,$2,$3,$4,$5,$6,$7 FROM checks WHERE places AND space AND NOT EXISTS(SELECT 1 FROM active)
      RETURNING token,expires_at
    )
    SELECT checks.*, (SELECT token FROM issued UNION ALL SELECT token FROM resumable) AS token,
      (SELECT floor(extract(epoch FROM expires_at-now()))::int FROM issued
       UNION ALL SELECT floor(extract(epoch FROM expires_at-now()))::int FROM resumable) AS seconds
    FROM checks
  `, [owner,track,uploadId(),files.audio?.size ?? null,files.audio?.type ?? null,files.cover?.size ?? null,files.cover?.type ?? null]);
  if (!result.places) throw new ApiError(409,trackLimitReached);
  if (!result.space) throw new ApiError(409,storageLimitReached);
  if (!result.token) throw new ApiError(409,'Jedno otpremanje je već u toku. Završi ga ili pokušaj ponovo kada istekne.');
  return {token:result.token,seconds:Math.max(1,result.seconds-5)};
}

export async function startTrackUpload(query,owner,track,token,files) {
  const [upload] = await query(`
    UPDATE track_uploads SET started=true
    WHERE owner=$1 AND track=$2 AND token=$3 AND NOT started AND NOT finished AND expires_at>now()
      AND audio_bytes IS NOT DISTINCT FROM $4 AND audio_type IS NOT DISTINCT FROM $5
      AND cover_bytes IS NOT DISTINCT FROM $6 AND cover_type IS NOT DISTINCT FROM $7
    RETURNING token
  `, [owner,track,token,files.audio?.size ?? null,files.audio?.type ?? null,files.cover?.size ?? null,files.cover?.type ?? null]);
  if (!upload) throw new ApiError(409,uploadExpired);
}

export function finishTrackUpload(query,owner,token) {
  return query('UPDATE track_uploads SET finished=true WHERE owner=$1 AND token=$2',[owner,token]);
}

export async function removeTrack(db,user,id) {
  const [deleted] = await db.locked(`
    WITH removed AS (DELETE FROM tracks WHERE owner=$1 AND id=$2 RETURNING id,audio_key,cover_key),
    queued AS (
      INSERT INTO media_deletions(key)
      SELECT audio_key FROM removed UNION SELECT cover_key FROM removed WHERE cover_key IS NOT NULL
      ON CONFLICT DO NOTHING
    ), ballots AS (DELETE FROM votes WHERE track IN (SELECT id FROM removed)),
    plays AS (DELETE FROM listens WHERE track IN (SELECT id FROM removed)),
    playlists AS (DELETE FROM playlist_items WHERE track IN (SELECT id FROM removed))
    SELECT id FROM removed
  `, [user.id,id]);
  if (!deleted) throw new ApiError(404,'Pesma nije pronađena.');
  return {deleted:id};
}
