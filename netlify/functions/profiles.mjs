import {neon} from '@neondatabase/serverless';
import {createProfilesApi} from '../../backend/profiles.mjs';
import {createTrackStorage} from '../../backend/track-storage.mjs';

export const config = {path:['/api/my-profile','/api/following','/api/authors/:author','/media/authors/:author/avatar']};

export default createProfilesApi((statement, values) => {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  return neon(process.env.DATABASE_URL).query(statement, values);
}, createTrackStorage());
