import {neon} from '@neondatabase/serverless';
import {createPlaylistsApi} from '../../backend/playlists.mjs';

export const config = {path:['/api/playlists','/api/shared-playlists/:token']};

function driver() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  return neon(process.env.DATABASE_URL);
}

export default createPlaylistsApi({
  query:(statement,values)=>driver().query(statement,values),
  async locked(playlist,statement,values) {
    const sql = driver();
    const [,result] = await sql.transaction([
      sql.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[playlist]),
      sql.query(statement,values)
    ], {isolationLevel:'ReadCommitted'});
    return result;
  }
});
