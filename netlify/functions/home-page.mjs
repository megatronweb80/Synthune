import {neon} from '@neondatabase/serverless';
import {createHomePage} from '../../backend/home-page.mjs';
import templates from '../../.build/home-templates.json' with {type:'json'};

export const config = {
  path: ['/', '/index.html', '/index-en.html', '/index-es.html', '/index-de.html', '/index-pt.html', '/index-fr.html'],
  method: ['GET','HEAD']
};

export default createHomePage({
  templates,
  query(statement, values) {
    const sql = neon(process.env.DATABASE_URL);
    return sql.query(statement, values, {fetchOptions:{signal:AbortSignal.timeout(4000)}});
  }
});
