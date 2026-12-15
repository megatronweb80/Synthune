import {listTracks} from './accounts.mjs';
import {escapeHtml as escape} from '../cms/content.mjs';
import {homePath, locales} from '../cms/locales.mjs';
import demos from '../demo-tracks.js';

const copy = {
  sr: ['Pusti pesmu','Pesma nije dostupna','Istraži katalog','Pesma trenutno nije dostupna. Pokušaj ponovo.'],
  en: ['Play track','Track unavailable','Browse the catalog','The track is temporarily unavailable. Try again.'],
  es: ['Reproducir canción','Canción no disponible','Explorar el catálogo','La canción no está disponible temporalmente. Inténtalo de nuevo.'],
  de: ['Titel abspielen','Titel nicht verfügbar','Katalog durchsuchen','Der Titel ist vorübergehend nicht verfügbar. Versuche es erneut.'],
  pt: ['Reproduzir faixa','Faixa indisponível','Explorar o catálogo','A faixa está temporariamente indisponível. Tenta novamente.'],
  fr: ['Écouter le titre','Titre indisponible','Explorer le catalogue','Ce titre est temporairement indisponible. Réessaie.']
};

function pageLocale(url, accept) {
  const explicit = url.searchParams.get('lang');
  if (locales.includes(explicit)) return explicit;
  return (accept || '').split(',').map(item => {
    const [tag, weight] = item.trim().toLowerCase().split(';');
    return {code:tag.split('-')[0], weight:weight ? Number(weight.trim().slice(2)) : 1};
  }).sort((a,b) => b.weight-a.weight)
    .find(({code,weight}) => weight > 0 && locales.includes(code))?.code || 'en';
}

function renderTrack(template, track, url, locale, status) {
  const [play, unavailable, catalog, retry] = copy[locale].map(escape);
  const catalogLink = `${homePath(locale)}?view=catalog`;
  const back = `<a class="author-back" href="${catalogLink}">← ${catalog}</a>`;
  if (!track) return template
    .replace('<!-- track:head -->', `<title>${unavailable} — Synthune</title><meta name="robots" content="noindex, follow">`)
    .replace('<!-- track:body -->', () => `${back}<div class="track-page-empty"><h1>${unavailable}</h1>${status === 503 ? `<p>${retry}</p>` : ''}</div>`);

  const {id,title,artist,genre,language,country,note,src,cover,demo} = track;
  const art = cover || (demo ? `/cover-${id}.jpg` : '/synthune-icon-daylight.png');
  const optimizedCover = track.cover_sizes?.large;
  const canonical = new URL(`/pesma/${id}`, url.origin).href;
  const image = new URL(art, url.origin).href;
  const description = [artist,genre,country,note].filter(Boolean).join(' · ').slice(0, 200);
  const label = `${title} — ${artist}`;
  const head = `<title>${escape(label)} — Synthune</title>
    <meta name="description" content="${escape(description)}">
    <link rel="canonical" href="${escape(canonical)}">
    <meta property="og:type" content="music.song">
    <meta property="og:site_name" content="Synthune">
    <meta property="og:url" content="${escape(canonical)}">
    <meta property="og:title" content="${escape(label)}">
    <meta property="og:description" content="${escape(description)}">
    <meta property="og:image" content="${escape(image)}">
    <meta name="twitter:card" content="summary_large_image">`;
  const seed = JSON.stringify(track).replaceAll('<', '\\u003c');
  const playButton = `<button type="button" class="button track-page-play" data-sample="${escape(id)}" aria-label="${play}" aria-pressed="false">▶ ${play}</button>`;
  const body = `${back}<div class="puls-track-layout"><div class="track-page-hero">
    <div class="track-stage">
      <img class="track-page-art${cover || demo ? '' : ' track-page-placeholder'}" src="${escape(art)}"${optimizedCover ? ` srcset="${escape(optimizedCover)}"` : ''} alt="" width="960" height="540" fetchpriority="high">
      ${cover ? '' : playButton}
    </div>
    <div class="track-page-copy"><h1>${escape(title)}</h1><p class="track-page-artist">${escape(artist)}</p>
      <p class="track-page-meta" id="track-page-meta">${escape([genre,country,language].filter(Boolean).join(' · '))}</p>
      <div class="track-page-actions">
        ${cover ? playButton : ''}<div id="track-page-controls"></div>
      </div>
      <p id="track-page-status" role="status"></p>
      ${note ? `<p class="track-page-note">${escape(note)}</p>` : ''}
      <noscript><audio controls preload="none" src="${escape(src)}"></audio></noscript>
    </div></div>
    <aside id="track-page-related"></aside></div>
    <script id="public-track-data" type="application/json">${seed}</script>`;
  return template.replace('<!-- track:head -->', () => head).replace('<!-- track:body -->', () => body);
}

export function createTrackPage({query, template, origin}) {
  return async request => {
    if (!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405,headers:{Allow:'GET, HEAD'}});
    const url = new URL(request.url);
    const id = /^\/pesma\/([0-5]|[a-f0-9]{32})\/?$/.exec(url.pathname)?.[1];
    const locale = pageLocale(url, request.headers.get('accept-language'));
    let track, errorStatus;
    try {
      track = id?.length === 1 ? demos[Number(id)] : id ? (await listTracks(query,null,id))[0] : null;
    } catch (error) {
      console.error('Synthune track page failed', {code:error.code || 'internal'});
      errorStatus = 503;
    }
    const status = errorStatus || (track ? 200 : 404);
    const body = await template(locale);
    const html = renderTrack(body, track, origin ? new URL(origin) : url, locale, status);
    return new Response(request.method === 'HEAD' ? null : html, {status, headers:{
      'Content-Type':'text/html; charset=utf-8',
      'Cache-Control':'no-store',
      'Vary':'Accept-Language'
    }});
  };
}
