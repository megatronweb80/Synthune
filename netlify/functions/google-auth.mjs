import {neon} from '@neondatabase/serverless';
import {createGoogleApi} from '../../backend/google-auth.mjs';

export const config = {
  path: ['/api/auth/google/status', '/api/auth/google/start', '/api/auth/google/callback']
};

export default createGoogleApi((statement, values) => {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  return neon(process.env.DATABASE_URL).query(statement, values);
});
