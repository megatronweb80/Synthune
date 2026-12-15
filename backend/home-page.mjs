import {listTracks} from './accounts.mjs';
import {featuredLimit} from './featured-covers.mjs';
import {escapeHtml as escape} from '../cms/content.mjs';
import {homePath} from '../cms/locales.mjs';

export function createHomePage({query, templates, readFeaturedCover = async () => ''}) {
  return async request => {
    const url = new URL(request.url);
    const legacy = /^\/index(?:-(en|es|de|pt|fr))?\.html$/.exec(url.pathname);
    const locale = legacy?.[1] || /^\/(sr|en|es|de|pt|fr)\/?$/.exec(url.pathname)?.[1] || 'en';
    const path = homePath(locale);
    if (path !== url.pathname) {
      return new Response(null,{status:301,headers:{Location:path + url.search}});
    }
    let html = templates[locale];
    const headers = {'Content-Type':'text/html; charset=utf-8','Content-Language':locale,
      'Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store'};
    if (request.method === 'HEAD') return new Response(null,{headers});
    if (url.searchParams.get('view') === 'catalog' || url.searchParams.has('autor') || url.searchParams.has('plejlista')) {
      return new Response(html,{headers});
    }

    try {
      const tracks = await listTracks(query,null,null,null,null,featuredLimit);
      const thumbnails = await Promise.all(tracks.map(track => readFeaturedCover(track.cover_sizes?.thumbnail)));
      const preloads = tracks.map((track,index) => !thumbnails[index] && track.cover_sizes?.thumbnail).filter(Boolean)
        .map(src => `<link rel="preload" as="image" href="${escape(src)}" fetchpriority="high">`).join('');
      if (preloads) html = html.replace('</head>',() => preloads + '</head>');
      if (tracks.length) html = html.replace('<aside class="hero-featured" hidden>', '<aside class="hero-featured">');
      const options = tracks.map((track,index) => `<button type="button" class="hero-feature-option" data-featured="${escape(track.id)}" aria-pressed="false">
        ${track.cover ? `<img src="${escape(thumbnails[index] || track.cover)}"${!thumbnails[index] && track.cover_sizes ? ` srcset="${escape(track.cover_sizes.thumbnail)}"` : ''} width="96" height="54" alt="" fetchpriority="high">` : '<span class="hero-feature-art" aria-hidden="true"></span>'}
        <span><strong>${escape(track.artist)}</strong><small>${escape(track.title)}</small></span>
      </button>`).join('');
      const data = JSON.stringify(tracks).replaceAll('<','\\u003c');
      html = html.replace('<!-- hero:featured-tracks -->',() => options)
        .replace('<!-- hero:featured-data -->',() => `<script type="application/json" id="home-featured-data">${data}</script>`);
    } catch (error) {
      console.error('Synthune featured tracks unavailable', {code:error.code || 'internal'});
    }
    return new Response(html,{headers});
  };
}
