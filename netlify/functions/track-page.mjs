import {neon} from '@neondatabase/serverless';
import {createTrackPage} from '../../backend/track-page.mjs';
import templates from '../../.build/track-templates.json' with {type:'json'};

export const config = {path:'/pesma/:id'};

export default createTrackPage({
  query(statement, values) {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
    return neon(process.env.DATABASE_URL).query(statement, values);
  },
  template:locale => templates[locale],
  origin:process.env.URL
});
