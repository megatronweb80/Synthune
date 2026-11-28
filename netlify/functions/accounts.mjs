import { neon } from '@neondatabase/serverless';
import { createApi } from '../../backend/accounts.mjs';

export const config = {
  path: ['/api/session', '/api/register', '/api/login', '/api/logout', '/api/tracks', '/api/my-tracks']
};

export default createApi((statement, values) => {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  return neon(process.env.DATABASE_URL).query(statement, values);
});
