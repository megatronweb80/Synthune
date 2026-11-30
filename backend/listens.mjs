import {ApiError, currentUser, json, readJson} from './accounts.mjs';

const trackId = /^(?:[0-5]|[a-f0-9]{32})$/;
const guestId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const demoIds = ['0','1','2','3','4','5'];
const today = "(now() AT TIME ZONE 'Europe/Belgrade')::date";

async function listenCounts(query, track = null) {
  const rows = await query(`
    SELECT l.track, count(DISTINCT l.listener) AS total,
           count(DISTINCT l.listener) FILTER (
             WHERE l.day BETWEEN date_trunc('week', ${today}::timestamp)::date AND ${today}
           ) AS weekly
    FROM listens l
    WHERE ($1::text IS NULL OR l.track=$1)
      AND (l.track=ANY($2::text[]) OR EXISTS(
        SELECT 1 FROM tracks t WHERE t.id=l.track AND t.status='published'
      ))
    GROUP BY l.track
  `, [track, demoIds]);
  return Object.fromEntries(rows.map(({track, total, weekly}) => [track, {
    total:Number(total), weekly:Number(weekly)
  }]));
}

async function monthlyAward(query) {
  const rows = await query(`
    WITH period AS (
      SELECT date_trunc('month', ${today}::timestamp)::date AS end_date
    ), results AS (
      SELECT t.id AS track, count(DISTINCT l.listener) AS listeners
      FROM period p
      JOIN listens l ON l.day >= (p.end_date - interval '1 month')::date AND l.day < p.end_date
      JOIN tracks t ON t.id=l.track AND t.status='published'
      WHERE l.listener <> 'user:' || t.owner
      GROUP BY t.id
    )
    SELECT to_char(p.end_date - interval '1 month', 'YYYY-MM') AS month, r.track, r.listeners
    FROM period p LEFT JOIN results r ON r.listeners=(SELECT max(listeners) FROM results)
    ORDER BY r.track
  `, []);
  return {month:rows[0].month, winners:rows.filter(row => row.track).map(row => ({
    track:row.track, listeners:Number(row.listeners)
  }))};
}

export function createListensApi(query) {
  return async request => {
    try {
      const url = new URL(request.url);
      if (request.method === 'GET') {
        return json(url.searchParams.get('award') === 'month'
          ? await monthlyAward(query) : await listenCounts(query));
      }
      if (request.method !== 'POST') return json({error:'Zahtev nije ispravan.'}, 405, {Allow:'GET, POST'});
      if (request.headers.get('origin') !== url.origin) {
        throw new ApiError(403, 'Zahtev mora da potiče sa sajta Synthune.');
      }
      const {track, browser, elapsed, duration} = await readJson(request);
      if (typeof track !== 'string' || !trackId.test(track) || typeof browser !== 'string' || !guestId.test(browser)
        || !Number.isFinite(duration) || duration <= 0 || !Number.isFinite(elapsed)
        || elapsed < Math.min(30, duration / 2)) {
        throw new ApiError(400, 'Zahtev nije ispravan.');
      }
      const user = await currentUser(query, request);
      const listener = user ? 'user:' + user.id : 'guest:' + browser;
      const [result] = await query(`
        WITH published AS (
          SELECT id FROM tracks WHERE id=$1 AND status='published' FOR SHARE
        ), eligible AS (
          SELECT $1::text AS id WHERE $1=ANY($3::text[])
          UNION ALL SELECT id FROM published
        ), recorded AS (
          INSERT INTO listens(track,listener,day)
          SELECT id,$2,${today} FROM eligible
          ON CONFLICT(track,listener,day) DO NOTHING
        )
        SELECT EXISTS(SELECT 1 FROM eligible) AS allowed
      `, [track, listener, demoIds]);
      if (!result.allowed) throw new ApiError(404, 'Pesma nije pronađena.');
      return json(await listenCounts(query, track));
    } catch (error) {
      if (error instanceof ApiError) return json({error:error.message}, error.status);
      console.error('Synthune listens API failed', {code:error.code || error.name || 'internal'});
      return json({error:'Server trenutno nije dostupan.'}, 503);
    }
  };
}
