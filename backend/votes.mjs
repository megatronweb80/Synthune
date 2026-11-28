import {ApiError, currentUser, json, readJson} from './accounts.mjs';

const demoIds = ['0','1','2','3','4','5'];
const trackId = /^(?:[0-5]|[a-f0-9]{32})$/;
const invalid = 'Zahtev nije ispravan.';

async function voteState(query, user) {
  const [counts, preferences] = await Promise.all([
    query(`
      WITH periods AS (
        SELECT date_trunc('week', now() AT TIME ZONE 'Europe/Belgrade') AT TIME ZONE 'Europe/Belgrade' AS week,
               date_trunc('month',now() AT TIME ZONE 'Europe/Belgrade') AT TIME ZONE 'Europe/Belgrade' AS month,
               date_trunc('year', now() AT TIME ZONE 'Europe/Belgrade') AT TIME ZONE 'Europe/Belgrade' AS year
      )
      SELECT v.track, count(*) FILTER (WHERE v.created_at >= p.week) AS week,
        count(*) FILTER (WHERE v.created_at >= p.month) AS month,
        count(*) FILTER (WHERE v.created_at >= p.year) AS year
      FROM votes v CROSS JOIN periods p
      WHERE v.active AND v.created_at BETWEEN least(p.week,p.month,p.year) AND now()
        AND (v.track=ANY($1::text[]) OR EXISTS(
          SELECT 1 FROM tracks t WHERE t.id=v.track AND t.status='published'
        ))
      GROUP BY v.track ORDER BY v.track
    `, [demoIds]),
    user ? query(`
      SELECT ARRAY(SELECT track FROM votes WHERE voter=$1 AND active ORDER BY track) AS voted,
             ARRAY(SELECT id FROM tracks WHERE owner=$1 ORDER BY id) AS owned
    `, [user.id]) : []
  ]);
  const charts = Object.fromEntries(['week','month','year'].map(period => [period, counts
    .map(row=>({track:row.track,count:Number(row[period])}))
    .filter(entry=>entry.count > 0).sort((a,b)=>b.count - a.count)
  ]));
  return {signedIn:Boolean(user), voted:preferences[0]?.voted || [], owned:preferences[0]?.owned || [], charts};
}

async function saveVote(query, user, {track,selected}) {
  if (typeof track !== 'string' || !trackId.test(track) || typeof selected !== 'boolean') {
    throw new ApiError(400,invalid);
  }
  const [result] = await query(`
    WITH published AS (
      SELECT id,owner FROM tracks WHERE id=$1 AND status='published' FOR SHARE
    ), eligible AS (
      SELECT $1::text AS id, NULL::text AS owner WHERE $1=ANY($4::text[])
      UNION ALL SELECT id,owner FROM published
    ), recorded AS (
      INSERT INTO votes(voter,track,active)
      SELECT $2,id,true FROM eligible WHERE $3 AND owner IS DISTINCT FROM $2
      ON CONFLICT(voter,track) DO UPDATE SET active=true WHERE NOT votes.active
    ), withdrawn AS (
      UPDATE votes v SET active=false FROM eligible e
      WHERE NOT $3 AND v.voter=$2 AND v.track=e.id AND v.active AND e.owner IS DISTINCT FROM $2
    )
    SELECT EXISTS(SELECT 1 FROM eligible) AS available,
           EXISTS(SELECT 1 FROM eligible WHERE owner=$2) AS own
  `, [track,user.id,selected,demoIds]);
  if (!result.available) throw new ApiError(404,'Pesma nije pronađena.');
  if (result.own) throw new ApiError(403,'Ne možeš da glasaš za svoju pesmu.');
}

export function createVotesApi(query) {
  return async request => {
    try {
      const {method} = request;
      if (method !== 'GET' && method !== 'POST') return json({error:invalid},405,{Allow:'GET, POST'});
      if (method === 'POST' && request.headers.get('origin') !== new URL(request.url).origin) {
        throw new ApiError(403,'Zahtev mora da potiče sa sajta Synthune.');
      }
      const user = await currentUser(query,request);
      if (method === 'POST') {
        if (!user) throw new ApiError(401,'Prijavi se da bi glasao.');
        await saveVote(query,user,await readJson(request));
      }
      return json(await voteState(query,user));
    } catch (error) {
      if (error instanceof ApiError) return json({error:error.message},error.status);
      console.error('Synthune votes API failed',{code:error.code || error.name || 'internal'});
      return json({error:'Glasanje trenutno nije dostupno.'},503);
    }
  };
}
