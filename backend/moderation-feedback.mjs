import {ApiError, currentUser, json, listTracks, readJson} from './accounts.mjs';

const reasons = new Set(['rights','voice','misleading','other']);
const validId = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const invalid = 'Zahtev nije ispravan.';

async function listNotifications(query, owner) {
  const notifications = await query(`
    SELECT r.notification_id AS id,t.title,r.decision,r.note,r.created_at AS created,
      r.author_read_at IS NOT NULL AS read,'' AS artist,t.id AS track
    FROM track_reviews r JOIN tracks t ON t.id=r.track
    WHERE t.owner=$1 AND r.notification_id IS NOT NULL
    UNION ALL
    SELECT p.id,t.title,'publication','',p.created_at,
      p.read_at IS NOT NULL,u.name,t.id
    FROM publication_notifications p JOIN tracks t ON t.id=p.track JOIN users u ON u.id=t.owner
    WHERE p.recipient=$1 AND t.status='published'
    ORDER BY created DESC,id DESC
  `, [owner]);
  return {notifications:notifications.map(item => ({...item,created:new Date(item.created).toISOString()}))};
}

async function readNotification(query, owner, {id}) {
  if (!validId(id)) throw new ApiError(400,invalid);
  const [review] = await query(`
    UPDATE track_reviews r SET author_read_at=COALESCE(r.author_read_at,now())
    FROM tracks t WHERE r.notification_id=$1 AND t.id=r.track AND t.owner=$2
    RETURNING r.track
  `, [id,owner]);
  if (review) {
    const [track] = await listTracks(query,owner,review.track);
    if (!track) throw new ApiError(404,'Pesma nije pronađena.');
    return {track};
  }

  const [publication] = await query(`
    WITH target AS (
      SELECT p.id,p.track,t.status FROM publication_notifications p JOIN tracks t ON t.id=p.track
      WHERE p.id=$1 AND p.recipient=$2 FOR SHARE OF t
    ), marked AS (
      UPDATE publication_notifications p SET read_at=COALESCE(p.read_at,now())
      FROM target WHERE p.id=target.id AND target.status='published'
    )
    SELECT track,status FROM target
  `, [id,owner]);
  if (!publication) throw new ApiError(404,'Obaveštenje nije pronađeno.');
  if (publication.status !== 'published') throw new ApiError(410,'Pesma više nije javno dostupna.');
  return {publicTrack:publication.track};
}

async function reportTrack(query, reporter, {track,reason,note}) {
  if (!validId(track) || !reasons.has(reason) || typeof note !== 'string'
      || Array.from(note.trim()).length > 500 || note.includes(String.fromCharCode(0))) {
    throw new ApiError(400,invalid);
  }
  const [reported] = await query(`
    WITH target AS (
      SELECT id FROM tracks WHERE id=$1 AND status='published' FOR SHARE
    )
    INSERT INTO reports(track,reporter,reason,note)
    SELECT id,$2,$3,$4 FROM target
    ON CONFLICT(track,reporter) DO UPDATE SET
      reason=excluded.reason,note=excluded.note,created_at=now(),resolved=false
    RETURNING track
  `, [track,reporter,reason,note.trim()]);
  if (!reported) throw new ApiError(404,'Pesma nije pronađena.');
  return {ok:true};
}

export function createModerationFeedbackApi(query) {
  return async request => {
    const url = new URL(request.url);
    const reports = url.pathname === '/api/reports';
    const read = url.pathname === '/api/notifications/read';
    const method = reports || read ? 'POST' : 'GET';
    try {
      if (!reports && !read && url.pathname !== '/api/notifications') throw new ApiError(404,'Stranica nije pronađena.');
      if (request.method !== method) return json({error:invalid},405,{Allow:method});
      if (method === 'POST' && request.headers.get('origin') !== url.origin) {
        throw new ApiError(403,'Zahtev mora da potiče sa sajta Synthune.');
      }
      const user = await currentUser(query,request);
      if (!user) throw new ApiError(401, reports ? 'Prijavi se da prijaviš sadržaj.' : 'Prijavi se da vidiš obaveštenja.');
      if (reports) return json(await reportTrack(query,user.id,await readJson(request)),201);
      if (read) return json(await readNotification(query,user.id,await readJson(request)));
      return json(await listNotifications(query,user.id));
    } catch (error) {
      if (error instanceof ApiError) return json({error:error.message},error.status);
      console.error('Synthune moderation feedback API failed',{code:error.code || error.name || 'internal'});
      return json({error:'Server trenutno nije dostupan.'},503);
    }
  };
}
