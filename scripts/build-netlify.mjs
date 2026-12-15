import {createHash} from 'node:crypto';
import {cp, mkdir, readFile, readdir, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {locales, normalizeHome, renderFaq, renderFooter, renderHero, renderSeo, usedImages} from '../cms/content.mjs';
import {renderPolicies} from '../site-content/legal.mjs';
import {languageTag} from '../cms/locales.mjs';
import {prebuildFeaturedCovers} from '../backend/featured-covers.mjs';
import {renderHeader,renderHomeCopy,renderPublicSection} from '../cms/home-sections.mjs';

const root = new URL('../', import.meta.url);
const output = new URL('dist/', root);
const sourceFiles = /^(?:[a-z][a-z0-9-]*\.(?:html|css|js)|cover-[0-5]\.jpg|puls-[a-z-]+\.jpg|hero-ai-(?:studio|dance-party|group)(?:-small)?\.webp|demo-[0-5]\.wav|hero-listeners(?:-ember|-mono|-daylight(?:-640|-1024)?)?\.jpg|(?:synthune-icon(?:-signal|-daylight|-cherry)?|google-signin)\.png)$/;
const entry = JSON.parse(await readFile(new URL('site-content/home.json',root),'utf8'));
const content = normalizeHome(entry.document,true);
const origin = process.env.URL || 'https://synthune.netlify.app';

await mkdir(output,{recursive:true});
const files = (await readdir(root,{withFileTypes:true})).filter(file => file.isFile() && sourceFiles.test(file.name));
await Promise.all(files.filter(file => !file.name.endsWith('.html'))
  .map(file => cp(new URL(file.name,root),new URL(file.name,output))));
await cp(new URL('fonts/',root),new URL('fonts/',output),{recursive:true});
await build({
  entryPoints:[fileURLToPath(new URL('cms/editor.mjs',root))],
  outfile:fileURLToPath(new URL('cms-editor.js',output)),
  bundle:true, format:'esm', minify:true, legalComments:'eof'
});

const cssAndScripts = [
  ...files.map(file => file.name).filter(name => /\.(?:css|js)$/.test(name)),
  'fonts/typography.css','cms-editor.js'
];
const versions = new Map(await Promise.all(cssAndScripts.map(async name => [
  name, createHash('sha256').update(await readFile(new URL(name,output))).digest('hex').slice(0,16)
])));
const versionAssets = html => html.replace(/\b(src|href)="(\/?[a-z0-9/.-]+\.(?:css|js))"/g, (match, attr, path) => {
  const hash = versions.get(path.replace(/^\//,''));
  return hash ? `${attr}="${path}?v=${hash}"` : match;
});

function section(markup,key,body) {
  const tag = new RegExp(`<!-- cms:${key} -->[\\s\\S]*?<!-- /cms:${key} -->`);
  if (!tag.test(markup)) throw new Error(`Missing CMS slot: ${key}`);
  return markup.replace(tag,() => body);
}

await mkdir(new URL('cms-media/',output),{recursive:true});
await Promise.all(usedImages(content).map(file =>
  cp(new URL('site-content/media/' + file,root),new URL('cms-media/' + file,output))));

const home = await readFile(new URL('index.html',root),'utf8');
const trackTemplates = {};
const homeTemplates = {};
for (const locale of locales) {
  let html = home.replace('<html lang="sr-Latn">',`<html lang="${languageTag(locale)}" data-cms-locale="${locale}">`);
  html = section(html,'header',renderHeader(content.header,locale));
  html = section(html,'hero',renderHero(content.hero,locale,undefined,{heading:content.discovery.featured[locale],radio:content.radio.heading[locale],station:content.radio.station[locale]}));
  for (const key of ['radio','discovery','award','catalog','authors','plans','charts','player']) {
    html = section(html,key,renderPublicSection(key,content[key],locale));
  }
  html = section(html,'faq',renderFaq(content.faq,locale));
  html = section(html,'footer',renderFooter(content.footer,locale));
  html = section(html,'home-copy',renderHomeCopy(content,locale));
  const homePage = section(html,'seo',renderSeo(content.seo,locale,origin));
  homeTemplates[locale] = versionAssets(homePage);
  await writeFile(new URL(locale === 'sr' ? 'index.html' : `index-${locale}.html`,output),homeTemplates[locale]);
  const trackPage = section(html,'seo','<!-- track:head -->')
    .replace('<html ', '<html class="track-view" ')
    .replace('id="public-track-page" hidden', 'id="public-track-page"')
    .replace(/<figure class="feature">[\s\S]*?<\/figure>/, '')
    .replace(/\b(src|href)="(?=(?:[a-z0-9-]+\/)*[a-z][a-z0-9-]*\.[a-z])/g, '$1="/');
  trackTemplates[locale] = versionAssets(trackPage);
}
const generated = new URL('.build/', root);
await mkdir(generated, {recursive:true});
const featuredCovers = process.env.NETLIFY === 'true'
  ? await prebuildFeaturedCovers(process.env.SYNTHUNE_PUBLIC_ORIGIN || origin).catch(error => {
    console.warn('Featured covers will be fetched on demand:',error.message);
    return {};
  }) : {};
await Promise.all([
  writeFile(new URL('track-templates.json', generated), JSON.stringify(trackTemplates)),
  writeFile(new URL('home-templates.json', generated), JSON.stringify(homeTemplates)),
  writeFile(new URL('featured-covers.json', generated), JSON.stringify(featuredCovers))
]);
for (const file of files.filter(file => file.name.endsWith('.html') && file.name !== 'index.html')) {
  const html = versionAssets(await readFile(new URL(file.name,root),'utf8'));
  await writeFile(new URL(file.name,output),html);
  if (file.name === 'cms.html') await writeFile(new URL('administracija.html',output),html);
}
for (const [filename,html] of Object.entries(renderPolicies())) {
  await writeFile(new URL(filename,output),versionAssets(html));
}
await writeFile(new URL('cms-release.json',output),JSON.stringify({release:entry.release,commit:process.env.COMMIT_REF || null}));
