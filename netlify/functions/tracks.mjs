import {neon} from '@neondatabase/serverless';
import {createTrackApi} from '../../backend/tracks.mjs';
import {createTrackStorage} from '../../backend/track-storage.mjs';

export const config = {
  path:['/api/track-upload','/api/moderation','/media/:track/:kind']
};

function db() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  return neon(process.env.DATABASE_URL);
}

const storage = createTrackStorage();
export default createTrackApi({
  query:(statement,values)=>db().query(statement,values),
  async locked(statement,values) {
    const sql = db();
    const [,rows] = await sql.transaction([
      sql.query('SELECT pg_advisory_xact_lock(768032945)',[]),
      sql.query(statement,values)
    ], {isolationLevel:'ReadCommitted'});
    return rows;
  }
},storage);
