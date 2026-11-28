import {neon} from '@neondatabase/serverless';
import {createVotesApi} from '../../backend/votes.mjs';

export const config = {path:'/api/votes'};

export default createVotesApi((statement,values) => {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  return neon(process.env.DATABASE_URL).query(statement,values);
});
