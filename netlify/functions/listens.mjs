import {neon} from '@neondatabase/serverless';
import {createListensApi} from '../../backend/listens.mjs';

export const config = {path:'/api/listens'};

export default createListensApi((statement, values) => {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  return neon(process.env.DATABASE_URL).query(statement, values);
});
