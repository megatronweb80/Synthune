import {ApiError, currentUser, json, listTracks, readJson} from './accounts.mjs';

const idPattern = /^[a-f0-9]{32}$/;
const trackPattern = /^(?:[0-5]|[a-f0-9]{32})$/;
const demos = ['0','1','2','3','4','5'];
const invalid = 'Zahtev nije ispravan.';
const missingTrack = 'Pesma više nije javno dostupna.';

async function ownPlaylists(query, owner) {
  return query(`
    SELECT p.id,p.name,p.share_token AS share,
           ARRAY(SELECT track FROM playlist_items WHERE playlist=p.id ORDER BY position) AS tracks
    FROM playlists p WHERE p.owner=$1 ORDER BY p.created_at DESC,p.id
  `, [owner]);
}

async function sharedPlaylist(query, token) {
  const [list] = await query(`
    SELECT p.id,p.name,ARRAY(
      SELECT i.track FROM playlist_items i WHERE i.playlist=p.id ORDER BY i.position
    ) AS tracks
    FROM playlists p WHERE p.share_token=$1
  `, [token]);
  if (!list) throw new ApiError(404,'Ovaj link za plejlistu više nije dostupan.');
  const tracks = await listTracks(query,null,null,null,list.id);
  const visible = new Set([...demos,...tracks.map(track=>track.id)]);
  return {name:list.name,order:list.tracks.filter(track=>visible.has(track)),tracks};
}

async function addOrCreate(db, owner, playlist, track, name) {
  const [result] = await db.locked(playlist, `
    WITH published AS (
      SELECT id FROM tracks WHERE id=$3 AND status='published' FOR SHARE
    ), eligible AS (
      SELECT $3::text AS id WHERE $3=ANY($5::text[])
      UNION ALL SELECT id FROM published
    ), existing AS (
      SELECT id FROM playlists WHERE id=$1 AND owner=$2
    ), created AS (
      INSERT INTO playlists(id,owner,name)
      SELECT $1,$2,$4 WHERE $4::text IS NOT NULL
        AND ($3::text IS NULL OR EXISTS(SELECT 1 FROM eligible))
      ON CONFLICT(id) DO NOTHING RETURNING id
    ), owned AS (
      SELECT id FROM existing UNION ALL SELECT id FROM created
    ), added AS (
      INSERT INTO playlist_items(playlist,track,position)
      SELECT owned.id,eligible.id,COALESCE((SELECT max(position) FROM playlist_items WHERE playlist=$1),-1)+1
      FROM owned CROSS JOIN eligible
      ON CONFLICT(playlist,track) DO NOTHING
    )
    SELECT EXISTS(SELECT 1 FROM owned) AS owned,
           ($3::text IS NULL OR EXISTS(SELECT 1 FROM eligible)
            OR EXISTS(SELECT 1 FROM playlist_items i JOIN existing e ON e.id=i.playlist WHERE i.track=$3)) AS playable
  `, [playlist,owner,track,name,demos]);
  if (!result.playable && (result.owned || name !== null)) throw new ApiError(404,missingTrack);
  if (!result.owned) throw new ApiError(404,'Plejlista nije pronađena.');
}

async function changePlaylist(db, owner, {action,playlist,track,name,direction,enabled}) {
  if (typeof playlist !== 'string' || !idPattern.test(playlist) ||
      !['create','add','remove','move','share'].includes(action) ||
      (track != null && (typeof track !== 'string' || !trackPattern.test(track))) ||
      (['add','remove','move'].includes(action) && !track)) throw new ApiError(400,invalid);
  if (action === 'create' || action === 'add') {
    const label = action === 'create' && typeof name === 'string' ? name.trim() : null;
    if (action === 'create' && (!label || Array.from(label).length > 80 || label.includes(String.fromCharCode(0)))) {
      throw new ApiError(400,'Unesi naziv plejliste do 80 znakova.');
    }
    await addOrCreate(db,owner,playlist,track ?? null,label);
    return {playlists:await ownPlaylists(db.query,owner),playlist};
  }

  const owned = 'SELECT id FROM playlists WHERE id=$1 AND owner=$2';
  let statement;
  let extra;
  if (action === 'remove') {
    statement = `DELETE FROM playlist_items WHERE playlist IN (SELECT id FROM owned) AND track=$3`;
    extra = track;
  } else if (action === 'move') {
    if (direction !== -1 && direction !== 1) throw new ApiError(400,invalid);
    const [result] = await db.locked(playlist, `
      WITH owned AS (${owned}), numbered AS (
        SELECT i.track,i.position,row_number() OVER (ORDER BY i.position) AS position_order
        FROM playlist_items i JOIN owned o ON o.id=i.playlist
      ), pair AS (
        SELECT source.track AS source,target.track AS target,source.position AS current_pos,target.position AS target_pos
        FROM numbered source JOIN numbered target ON target.position_order=source.position_order+$4::integer
        WHERE source.track=$3
      ), changed AS (
        UPDATE playlist_items i SET position=CASE WHEN i.track=p.source THEN p.target_pos ELSE p.current_pos END
        FROM pair p WHERE i.playlist=$1 AND i.track IN (p.source,p.target)
      )
      SELECT EXISTS(SELECT 1 FROM owned) AS owned
    `, [playlist,owner,track,direction]);
    if (!result.owned) throw new ApiError(404,'Plejlista nije pronađena.');
    return {playlists:await ownPlaylists(db.query,owner),playlist};
  } else {
    if (typeof enabled !== 'boolean') throw new ApiError(400,invalid);
    statement = `UPDATE playlists SET share_token=CASE WHEN $3::boolean
      THEN COALESCE(share_token,replace(gen_random_uuid()::text,'-','')) ELSE NULL END
      WHERE id IN (SELECT id FROM owned)`;
    extra = enabled;
  }
  const [result] = await db.locked(playlist, `
    WITH owned AS (${owned}), changed AS (${statement})
    SELECT EXISTS(SELECT 1 FROM owned) AS owned
  `, [playlist,owner,extra]);
  if (!result.owned) throw new ApiError(404,'Plejlista nije pronađena.');
  return {playlists:await ownPlaylists(db.query,owner),playlist};
}

export function createPlaylistsApi(db) {
  return async request => {
    try {
      const url = new URL(request.url);
      const shared = /^\/api\/shared-playlists\/([a-f0-9]{32})$/.exec(url.pathname);
      if (shared && request.method === 'GET') return json(await sharedPlaylist(db.query,shared[1]));
      if (url.pathname !== '/api/playlists') throw new ApiError(404,'Ovaj link za plejlistu više nije dostupan.');
      if (!['GET','POST'].includes(request.method)) return json({error:invalid},405,{Allow:'GET, POST'});
      if (request.method === 'POST' && request.headers.get('origin') !== url.origin) {
        throw new ApiError(403,'Zahtev mora da potiče sa sajta Synthune.');
      }
      const user = await currentUser(db.query,request);
      if (!user) throw new ApiError(401,'Prijavi se da koristiš plejliste.');
      if (request.method === 'GET') return json({playlists:await ownPlaylists(db.query,user.id)});
      return json(await changePlaylist(db,user.id,await readJson(request)));
    } catch (error) {
      if (error instanceof ApiError) return json({error:error.message},error.status);
      console.error('Synthune playlists API failed',{code:error.code || error.name || 'internal'});
      return json({error:'Plejliste trenutno nisu dostupne.'},503);
    }
  };
}
