import {neon} from '@neondatabase/serverless';
import {createCmsApi} from '../../backend/cms.mjs';
import {githubPublisher} from '../../backend/cms-github.mjs';

export const config = {path:[
  '/api/cms','/api/cms/status','/api/cms/draft','/api/cms/publish',
  '/api/cms/restore','/api/cms/media','/api/cms/media/:name',
  '/api/cms/mfa/setup','/api/cms/mfa/confirm','/api/cms/mfa/verify','/api/cms/mfa/recovery-codes'
]};

const mfaKey = process.env.SYNTHUNE_CMS_MFA_KEY;
const requireMfa = Boolean(mfaKey) || process.env.SYNTHUNE_CMS_MFA_ENABLED === 'true';

export default createCmsApi((statement,values) => {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  return neon(process.env.DATABASE_URL).query(statement,values);
}, {
  publish:githubPublisher(),
  mfaKey,
  requireMfa,
  origin:process.env.SYNTHUNE_CMS_LIVE_URL || 'https://synthune.netlify.app'
});
