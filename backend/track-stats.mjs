import {ApiError, currentUser, json} from './accounts.mjs';

export function createTrackStatsApi(query) {
  return async request => {
    try {
      if (request.method !== 'GET') return json({error:'Zahtev nije ispravan.'},405,{Allow:'GET'});
      const url = new URL(request.url);
      const track = /^\/api\/my-tracks\/([a-f0-9]{32})\/stats$/.exec(url.pathname)?.[1];
      if (!track) throw new ApiError(404,'Pesma nije pronađena.');
      const days = url.searchParams.getAll('days');
      if (days.length > 1 || (days.length && !['7','30'].includes(days[0]))) {
        throw new ApiError(400,'Izaberi period od 7 ili 30 dana.');
      }
      const user = await currentUser(query,request);
      if (!user) throw new ApiError(401,'Prijavi se da vidiš statistiku.');
      const [result] = await query(`
        WITH calendar AS (
          SELECT (now() AT TIME ZONE 'Europe/Belgrade')::date AS today
        ), bounds AS (
          SELECT today,today-($3::integer-1) AS first_day FROM calendar
        ), owned AS (
          SELECT id FROM tracks WHERE id=$1 AND owner=$2 AND status='published'
        ), daily AS (
          SELECT l.day,count(DISTINCT l.listener)::int AS listeners
          FROM listens l JOIN owned o ON o.id=l.track CROSS JOIN bounds b
          WHERE l.day BETWEEN b.first_day AND b.today GROUP BY l.day
        )
        SELECT
          (SELECT count(DISTINCT l.listener) FROM listens l WHERE l.track=o.id AND l.day BETWEEN b.first_day AND b.today) AS listeners,
          (SELECT count(*) FROM votes v WHERE v.track=o.id AND v.active
            AND v.created_at BETWEEN (b.first_day::timestamp AT TIME ZONE 'Europe/Belgrade') AND now()) AS votes,
          (SELECT json_agg(json_build_object('day',to_char(b.first_day+n,'YYYY-MM-DD'),
              'listeners',COALESCE(d.listeners,0)) ORDER BY n)
           FROM generate_series(0,$3::integer-1) AS days(n)
           LEFT JOIN daily d ON d.day=b.first_day+n) AS daily
        FROM owned o CROSS JOIN bounds b
      `, [track,user.id,Number(days[0] || 7)]);
      if (!result) throw new ApiError(404,'Pesma nije pronađena.');
      return json({...result,listeners:Number(result.listeners),votes:Number(result.votes)});
    } catch (error) {
      if (error instanceof ApiError) return json({error:error.message},error.status);
      console.error('Synthune track stats API failed',{code:error.code || error.name || 'internal'});
      return json({error:'Statistika trenutno nije dostupna.'},503);
    }
  };
}
