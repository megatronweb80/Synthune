import {neon} from '@neondatabase/serverless';
import {createModerationFeedbackApi} from '../../backend/moderation-feedback.mjs';

export const config = {path:['/api/notifications','/api/notifications/read','/api/reports']};

export default createModerationFeedbackApi((statement,values) => {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  return neon(process.env.DATABASE_URL).query(statement,values);
});
