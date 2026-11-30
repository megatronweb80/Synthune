import {neon} from '@neondatabase/serverless';
import {createTrackStorage} from '../../backend/track-storage.mjs';

export const config = {schedule:'*/15 * * * *'};

export default async () => {
  const storage = createTrackStorage();
  if (!storage || !process.env.DATABASE_URL) return new Response(null,{status:204});
  const sql = neon(process.env.DATABASE_URL);
  const [deletions,uploads] = await Promise.all([
    sql.query('SELECT key FROM media_deletions ORDER BY created_at LIMIT 40'),
    sql.query(`SELECT token,owner,audio_bytes,cover_bytes FROM track_uploads
      WHERE expires_at<now()-interval '30 minutes' ORDER BY expires_at LIMIT 40`)
  ]);
  const results = await Promise.allSettled([
    ...deletions.map(async ({key}) => {
      await storage.remove(key);
      await sql.query('DELETE FROM media_deletions WHERE key=$1',[key]);
    }),
    ...uploads.map(async ({token,owner,audio_bytes,cover_bytes}) => {
      const kinds = [audio_bytes == null ? null : 'audio',cover_bytes == null ? null : 'cover'].filter(Boolean);
      await Promise.all(kinds.map(kind=>storage.removeStaged(owner,token,kind)));
      await sql.query('DELETE FROM track_uploads WHERE token=$1',[token]);
    })
  ]);
  const failures = results.filter(result=>result.status==='rejected').length;
  if (failures) console.error('Synthune storage cleanup will retry',{failures});
  return new Response(null,{status:204});
};
