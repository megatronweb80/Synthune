import {neon} from '@neondatabase/serverless';
import {createTrackStatsApi} from '../../backend/track-stats.mjs';

export const config = {path:'/api/my-tracks/:track/stats'};

export default createTrackStatsApi((statement,values) => {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  return neon(process.env.DATABASE_URL).query(statement,values);
});
