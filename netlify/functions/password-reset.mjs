import {neon} from '@neondatabase/serverless';
import {createPasswordResetApi, passwordResetDelivery} from '../../backend/password-reset.mjs';

export const config = {path:['/api/password-reset/request','/api/password-reset/complete']};

function driver() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  return neon(process.env.DATABASE_URL);
}

export default createPasswordResetApi({
  query:(statement,values)=>driver().query(statement,values),
  async locked(owner,statement,values) {
    const sql = driver();
    const [,result] = await sql.transaction([
      sql.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]),
      sql.query(statement,values)
    ], {isolationLevel:'ReadCommitted'});
    return result;
  }
},passwordResetDelivery());
