import {neon} from '@neondatabase/serverless';
import {createHomePage} from '../../backend/home-page.mjs';
import {createFeaturedCoverReader} from '../../backend/featured-covers.mjs';
import templates from '../../.build/home-templates.json' with {type:'json'};
import featuredCovers from '../../.build/featured-covers.json' with {type:'json'};

const origin = process.env.SYNTHUNE_PUBLIC_ORIGIN || process.env.URL || 'https://synthune.netlify.app';

export const config = {
  path: [
    '/', '/sr', '/en', '/es', '/de', '/pt', '/fr',
    '/sr/', '/en/', '/es/', '/de/', '/pt/', '/fr/',
    '/index.html', '/index-en.html', '/index-es.html', '/index-de.html', '/index-pt.html', '/index-fr.html'
  ],
  method: ['GET','HEAD']
};

export default createHomePage({
  templates,
  readFeaturedCover:createFeaturedCoverReader(origin,featuredCovers),
  query(statement, values) {
    const sql = neon(process.env.DATABASE_URL);
    return sql.query(statement, values, {fetchOptions:{signal:AbortSignal.timeout(4000)}});
  }
});
