import {neon} from '@neondatabase/serverless';
import {createCmsApi} from '../../backend/cms.mjs';
import {githubPublisher} from '../../backend/cms-github.mjs';

export const config = {path:[
  '/api/cms','/api/cms/status','/api/cms/draft','/api/cms/publish',
  '/api/cms/restore','/api/cms/media','/api/cms/media/:name'
]};

export default createCmsApi((statement,values) => {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  return neon(process.env.DATABASE_URL).query(statement,values);
}, {
  publish:githubPublisher(),
  origin:process.env.SYNTHUNE_CMS_LIVE_URL || 'https://synthune.netlify.app'
});
