import {escapeHtml as escape,publicImage,renderLinks,renderRichText} from './content.mjs';
import {homePath, languageTag, localeNames, locales} from './locales.mjs';
import {homeSections} from './home-fields.mjs';

const colors = value => `style="--cms-bg:${value.background};--cms-fg:${value.foreground}"`;
const cue = '<i></i><i></i><i></i><i></i><i></i>';

const navigation = {sr:'Glavna navigacija',en:'Main navigation',es:'Navegación principal',de:'Hauptnavigation',pt:'Navegação principal',fr:'Navigation principale'};
const menuLabel = {sr:'Meni',en:'Menu',es:'Menú',de:'Menü',pt:'Menu',fr:'Menu'};
const pickerLabel = {sr:'Jezik',en:'Language',es:'Idioma',de:'Sprache',pt:'Idioma',fr:'Langue'};
const playLabel = {sr:'Pusti',en:'Play',es:'Reproducir',de:'Abspielen',pt:'Reproduzir',fr:'Lire'};
const planTerms = {
  sr: {month:'mesečno', tracks:'Pesme ukupno', storage:'Prostor za audio i omote'},
  en: {month:'per month', tracks:'Total tracks', storage:'Storage for audio and artwork'},
  es: {month:'al mes', tracks:'Canciones en total', storage:'Espacio para audio y portadas'},
  de: {month:'pro Monat', tracks:'Titel insgesamt', storage:'Speicher für Audio und Cover'},
  pt: {month:'por mês', tracks:'Faixas no total', storage:'Espaço para áudio e capas'},
  fr: {month:'par mois', tracks:'Titres au total', storage:'Espace pour l’audio et les pochettes'},
};

export function renderHeader(header,locale,preview = false) {
  const t = key => escape(header[key][locale]);
  const artistLinks = header.links.filter(link => link.href === '#autori');
  const listenLinks = header.links.filter(link => link.href !== '#autori');
  return `<header class="header" data-cms-rendered>
    <div class="shell topbar">
      <a class="brand" href="${homePath(locale)}"><span class="brand-icon" aria-hidden="true"><i></i><i></i><i></i></span>${t('brand')}</a>
      <nav aria-label="${navigation[locale]}">${renderLinks(listenLinks,locale,{hiddenHref:preview ? undefined : '#top-liste'})}</nav>
      <button class="home-menu-toggle" type="button" aria-controls="home-menu" aria-expanded="false">${menuLabel[locale]}</button>
      <div class="entry" id="home-menu">
        ${renderLinks(artistLinks,locale)}
        <select class="language-picker" data-language-picker aria-label="${pickerLabel[locale]}">${locales.map(code => `<option value="${code}" lang="${languageTag(code)}"${code === locale ? ' selected' : ''}>${localeNames[code]}</option>`).join('')}</select>
        <div class="guest-account" data-guest-account hidden>
          <a href="pristup.html?mode=login">${t('login')}</a>
          <a class="button compact cms-colored" ${colors(header.registerColors)} href="pristup.html?mode=register">${t('register')}</a>
        </div>
        <div data-account-menu hidden></div>
      </div>
    </div>
  </header>`;
}

const option = (value,label) => `<option value="${value}">${label}</option>`;
const demoCard = (play,caption='',vote='',featured=false,rank=null) => `<article class="${featured?'release-cover':'release-row'}${rank === null ? '' : ' ranked-release'}">
  ${rank === null ? '' : `<span class="chart-rank">${rank}</span>`}
  <img src="/cover-0.jpg" width="52" height="52" alt=""><div><h3>Neon posle kiše</h3><p>Luma Circuit</p>${caption ? `<p>${caption}</p>` : ''}</div>
  <button class="play" type="button" aria-label="${play}">▶</button>${vote ? `<div class="vote-slot"><button class="vote-button cms-colored" type="button">${vote}</button></div>` : ''}
</article>`;

export function renderPublicSection(key,value,locale,preview = null,image = publicImage) {
  const t = field => escape(value[field][locale]);
  const rich = field => renderRichText(value[field][locale]);
  const block = (field,className = '') => `<div class="cms-rich${className ? ' '+className : ''}">${rich(field)}</div>`;
  const heading = id => `<h2${id ? ` id="${id}"` : ''}>${t('heading')}</h2>`;
  const play = playLabel[locale];
  switch (key) {
    case 'radio': {
      const playing = preview==='playing', paused=preview==='paused', loading=preview==='loading';
      const state = loading?'loading':playing?'pause':paused?'resume':'play';
      const station = value.disc || value.orbit || value.equalizer;
      return `<section class="shell radio-section" id="radio" aria-labelledby="radio-heading" data-cms-rendered ${preview ? '' : 'hidden'}>
        <div class="radio-card">
          ${station?`<div class="radio-art" data-home-cue aria-hidden="true">
            ${value.orbit?'<div class="radio-orbit"></div>':''}${value.disc?'<div class="radio-disc"></div>':''}
            ${value.equalizer?`<div class="radio-meter">${cue}</div>`:''}</div>`:''}
          <div class="radio-copy">
            <p class="station-name">${t('station')}</p>${heading('radio-heading')}${block('description')}
            <div class="radio-current">
              <button class="radio-track" id="radio-track" type="button" ${playing||paused?'':'hidden'}>${preview?'Neon posle kiše':''}</button>
              <span id="radio-author" hidden></span>
            </div><p id="radio-status" role="status">${['empty','blocked'].includes(preview)?t(preview):''}</p>
          </div>
          <div class="radio-actions">
            <button class="button cms-colored" ${colors(value.colors)} id="radio-toggle" type="button" aria-pressed="${playing}" ${loading?'disabled':''}>${t(state)}</button>
            <button type="button" id="radio-playlist" class="playlist-add" ${playing||paused?'':'hidden'}>${t('playlist')}</button>
          </div>
        </div></section>`;
    }
    case 'discovery': {
      const shelves = preview ? ['latest','genres','artists','weekly','rediscover'].map(field => {
        const items = field === 'genres' ? `<div class="puls-genres">${['Synthwave','Ambient','Rap','Pop'].map((genre,index) =>
          `<div class="puls-genre"><img src="${escape(image(value['genreImage'+(index+1)]))}" alt=""><span><strong>${genre}</strong></span></div>`).join('')}</div>`
          : field === 'artists' ? '<div class="releases puls-artists"><div class="puls-artist"><img src="/puls-avatar-neon.jpg" alt=""><strong>Luma Circuit</strong></div></div>'
          : `<div class="releases">${preview === 'empty' ? `<p>${t(field+'Empty')}</p>` : demoCard(play,'','',true)}</div>`;
        return `<section class="discovery-shelf shelf-${field}"><div class="shelf-heading"><div><h3>${t(field)}</h3>
          ${field === 'weekly' ? `<p class="shelf-metric">${t('weeklyMetric')}</p>` : ''}</div></div>${items}</section>`;
      }).join('') : '';
      return `<section class="shell discovery" id="otkrij" aria-labelledby="discovery-title" data-cms-rendered ${preview ? '' : 'hidden'}>
        <div class="section-head discovery-a11y-heading">${heading('discovery-title')}</div>
        ${value.record?'<div class="discovery-record" data-home-cue aria-hidden="true"></div>':''}
        <div class="discovery-shelves" id="discovery-shelves">${shelves}</div></section>`;
    }
    case 'award': {
      const winner = preview==='ready' ? `<h3>${new Intl.DateTimeFormat(languageTag(locale),{month:'long',timeZone:'UTC'}).format(Date.UTC(2026,10,1))}</h3><div class="releases award-tracks">${demoCard(play,t('listeners').replaceAll('{count}','42'),'',true)}</div>` : '';
      return `<section class="shell monthly-award" id="pesma-meseca" aria-labelledby="monthly-award-title" data-cms-rendered ${preview ? '' : 'hidden'}>
        <div class="award-panel"><div class="award-intro">${heading('monthly-award-title')}${block('description')}
          <details><summary>${t('rulesTitle')}</summary>${block('rules')}</details>
        </div><div class="award-result" id="monthly-award-result" aria-live="polite">${winner || `<div class="award-status"><p>${t(preview || 'loading')}</p></div>`}</div>
        </div></section>`;
    }
    case 'catalog': {
      const filter = (field,initial) => `<label>${t(field)}<select id="catalog-${field}">${option('',t(initial))}</select></label>`;
      const list = preview==='ready' ? demoCard(play) : '';
      const count = preview==='empty'?t('empty'):list?t('one'):'';
      return `<section class="listen" id="slusaj" aria-labelledby="catalog-title" ${preview ? '' : 'hidden'} data-cms-rendered>
        <div class="shell"><div class="catalog-heading">
          <div>${heading('catalog-title')}${block('description')}</div>
          <label class="catalog-search"><span class="visually-hidden">${t('search')}</span><input id="catalog-search" type="search" placeholder="${t('placeholder')}"></label>
        </div>
        <div class="catalog-browser">
          <div class="catalog-toolbar">
            <div class="catalog-genres" id="catalog-genres" role="group" aria-label="${t('genre')}">
              <button type="button" data-catalog-genre="" aria-pressed="true">${t('allGenres')}</button>
            </div>
            <div class="catalog-quick-actions">
              <label class="catalog-order"><span class="visually-hidden">${t('order')}</span><select id="catalog-order">${option('released',t('newest'))}${option('weekly',t('weekly'))}${option('total',t('total'))}</select></label>
              <button class="button cms-colored" ${colors(value.colors)} type="button" id="mix" ${preview==='empty'?'disabled':''}>▶ &nbsp; ${t('mix')}</button>
            </div>
          </div>
          <div class="catalog-controls">
            ${filter('region','allRegions')}${filter('country','allCountries')}${filter('language','allLanguages')}
            <select id="catalog-genre" hidden>${option('',t('allGenres'))}</select>
          </div>
          <div class="catalog-results"><div id="active-filters" hidden></div><p class="result-count" id="catalog-count" role="status">${count}</p>
          <div class="releases" id="release-list">${list}</div></div></div>
          <p id="audio-status" role="status">${preview==='unavailable'?t('unavailable'):''}</p><audio id="sample" preload="none"></audio>
        </div></section>`;
    }
    case 'authors': {
      const action = (field,attribute) => `<a class="button cms-colored" ${colors(value[field])} href="${escape(value[field].href)}" ${attribute}>${escape(value[field].label[locale])}</a>`;
      return `<section class="shell authors" id="autori" data-cms-rendered>
        <div class="author-cta"><img src="${escape(image(value.bannerImage))}" loading="lazy" alt="">
          <div class="author-cta-copy"><h2 class="author-cta-title">${t('bannerTitle')}</h2>${block('description')}</div><div class="author-cta-actions">${action('guest',preview==='ready'?'':'data-guest-account hidden')}
          ${action('member',preview==='member'?'':'data-signed-in-account hidden')}</div></div>
        <div class="author-process">${heading()}<ol class="steps" data-home-cue>${[1,2,3].map(index=>
          `<li><span class="step-number" aria-hidden="true">0${index}</span><h3>${t('step'+index)}</h3>${block('stepCopy'+index)}</li>`).join('')}</ol></div>
      </section>`;
    }
    case 'plans': {
      const terms = planTerms[locale];
      const limits = (tracks,storage) => `<dl class="plan-limits">
        <div><dt>${terms.tracks}</dt><dd>${tracks}</dd></div>
        <div><dt>${terms.storage}</dt><dd>${storage}</dd></div></dl>`;
      return `<section class="shell plans" id="paketi" aria-labelledby="plans-title" data-cms-rendered>
        <div class="section-head">${heading('plans-title')}</div>
        <div class="plan-lineup">
          <article class="plan-offer">
            <h3>${t('free')}</h3><p class="plan-rate"><strong>${locale === 'en' ? '€0' : '0 €'}</strong></p>
            ${limits(3,'150 MB')}
          </article>
          <article class="plan-offer plan-offer-pro">
            <img class="plan-artwork" src="${escape(image(value.proImage))}" loading="lazy" alt="">
            <h3>${t('pro')}</h3><p class="plan-rate"><strong>${locale === 'en' ? '€7' : '7 €'}</strong><span>${terms.month}</span></p>
            ${limits(20,locale === 'fr' ? '1 Go' : '1 GB')}
            ${block('proStatus','plan-status')}
          </article>
        </div>${block('rules','plan-rules')}</section>`;
    }
    case 'charts': {
      const paragraph = preview === 'empty' || preview === 'unavailable' ? `<div class="chart-empty"><p>${t(preview)}</p>
        ${preview==='empty'?`<a class="vote-button cms-colored" href="${homePath(locale)}?view=catalog">${t('find')}</a>`:''}</div>` : '';
      return `<section class="charts-info" id="top-liste" ${colors(value.colors)} data-cms-rendered ${preview ? '' : 'hidden'}>
        <div class="shell charts-layout">
          <div class="charts-intro"><div class="section-head">${heading()}<p>${t('subtitle')}</p></div>
          ${block('description','chart-method')}
          ${value.equalizer?'<div class="home-signal chart-signal" data-home-signal="chart" data-home-cue aria-hidden="true"></div>':''}</div>
          <div class="chart-board"><div class="vote-periods" aria-label="${t('period')}">
            ${['week','month','year'].map(field=>`<button type="button" data-period="${field}" aria-pressed="${field==='week'}">${t(field)}</button>`).join('')}
          </div><div class="releases" id="vote-list">${paragraph || (preview ? demoCard(play,'42 '+t('many'),t('vote'),false,1) : '')}</div></div>
        </div></section>`;
    }
    case 'player':
      return `<aside class="public-player" id="public-player" aria-label="${t('label')}" ${preview ? '' : 'hidden'} data-cms-rendered>
        <div class="now">
          <img id="now-cover" src="cover-0.jpg" loading="lazy" alt="" width="48" height="48">
          <div class="now-copy"><button id="now-title" type="button">${preview?'Neon posle kiše':''}</button>
            <div class="now-meta"><span id="now-artist">${preview?'Luma Circuit':''}</span><span id="player-radio" class="player-radio" ${preview?'':'hidden'}>${t('radio')}</span></div>
          </div>
        </div>
        <div class="transport">
          <div class="transport-buttons"><button type="button" id="public-prev" aria-label="${t('prev')}"></button><button type="button" id="public-toggle" aria-label="${t('play')}"></button><button type="button" id="public-next" aria-label="${t('next')}"></button></div>
          <div class="timeline"><span id="public-elapsed">0:00</span><input id="public-seek" type="range" min="0" max="1000" value="0" aria-label="${t('seek')}"><span id="public-total">0:00</span></div>
        </div>
        <div class="player-actions"><button id="public-queue" type="button" aria-label="${t('queue')}" aria-haspopup="dialog" aria-controls="public-queue-dialog"></button>
          <button type="button" class="player-close" id="public-close" aria-label="${t('close')}"></button></div>
      </aside>`;
  }
  throw new Error('Nepoznata sekcija početne.');
}

export function renderHomeCopy(content,locale) {
  const copy = Object.fromEntries(Object.entries(homeSections).map(([key,section])=>[
    key,Object.fromEntries(section.groups.flatMap(group=>group.fields
      .filter(field=>['text','image'].includes(field.kind)).map(field=>[field.key,field.kind==='image' ? publicImage(content[key][field.key]) : content[key][field.key][locale]])))
  ]));
  const json = JSON.stringify(copy).replaceAll('<','\\u003c');
  return `<script id="cms-home-copy" type="application/json">${json}</script>`;
}
