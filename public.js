const find = selector => document.querySelector(selector);
const homepageCopy = JSON.parse(find('#cms-home-copy')?.textContent || '{}');
const homeText = (section,key,fallback) => homepageCopy[section]?.[key] ?? t(fallback);
const audio = find('#sample');
watchPlayback(audio);
const publicParams = new URLSearchParams(location.search);
const trackPage = document.documentElement.classList.contains('track-view');
const featuredTrack = JSON.parse(find('#public-track-data')?.textContent || 'null');
const requestedPlaylist = trackPage ? null : publicParams.get('plejlista');
const requestedAuthor = !trackPage && requestedPlaylist === null ? publicParams.get('autor') : null;
const playlistView = requestedPlaylist !== null;
const profileView = requestedAuthor !== null;
const legacyCatalogLink = location.hash === '#slusaj';
const catalogView = !trackPage && !playlistView && !profileView && (publicParams.get('view') === 'catalog' || legacyCatalogLink);
const homeView = !trackPage && !playlistView && !profileView && !catalogView;
const catalogDemos = homeView ? [] : demo;
const chartsMenuLinks = document.querySelectorAll('.topbar a[href="#top-liste"]');
function showChartsMenuLink(visible) {
  chartsMenuLinks.forEach(link => { link.hidden = !visible; });
}
function updateChartsMenuLink(state) {
  const hasPublishedVotes = Object.values(state?.charts || {}).some(entries =>
    entries.some(({track,count}) => count > 0 && !demo.some(item => item.id === track)));
  showChartsMenuLink(hasPublishedVotes);
}
const catalogUrl = filters => i18n.homePath() + '?' + new URLSearchParams({view:'catalog', ...filters});
if (catalogView) {
  document.documentElement.classList.add('public-catalog-view');
  find('#slusaj').hidden = false;
  if (legacyCatalogLink) {
    const url = new URL(location.href);
    url.searchParams.set('view', 'catalog');
    url.hash = '';
    history.replaceState(history.state, '', url);
  }
}
document.querySelectorAll('a[href="#slusaj"], .author-back[href$="#slusaj"]').forEach(link => {
  link.href = catalogUrl();
  if (catalogView && link.closest('.topbar nav,.footer nav')) link.setAttribute('aria-current','page');
});
if (catalogView) {
  document.querySelectorAll('.topbar nav a[href^="#"], #home-menu a[href^="#"], .footer a[href^="#"]').forEach(link => {
    link.href = i18n.homePath() + link.getAttribute('href');
  });
}
const status = find(trackPage ? '#track-page-status' : playlistView ? '#shared-playlist-status' : profileView ? '#author-audio-status' : '#audio-status');
if (trackPage || playlistView || profileView) {
  if (!trackPage) {
    document.documentElement.classList.add(playlistView ? 'shared-playlist-view' : 'author-view');
    find(playlistView ? '#shared-playlist-page' : '#author-page').hidden = false;
  }
  document.querySelectorAll('.topbar nav a[href^="#"], #home-menu a[href^="#"], .footer a[href^="#"]').forEach(link => {
    const home = i18n.homePath();
    link.setAttribute('href', home + link.getAttribute('href'));
  });
}
const sectionLinks = document.querySelectorAll('.topbar nav a[href^="#"], #home-menu a[href^="#"]');
function updateSectionLinks() {
  for (const link of sectionLinks) {
    if (link.hash === location.hash) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
}
updateSectionLinks();
window.addEventListener('hashchange', updateSectionLinks);
const menuToggle = find('.home-menu-toggle');
const homeMenu = find('#home-menu');
if (menuToggle && homeMenu) {
  const header = find('.homepage .header');
  const updateHeaderHeight = () => {
    document.documentElement.style.setProperty('--home-header-height', `${header.offsetHeight}px`);
  };
  new ResizeObserver(updateHeaderHeight).observe(header);
  const closeMenu = () => {
    menuToggle.setAttribute('aria-expanded', 'false');
    updateHeaderHeight();
  };
  menuToggle.addEventListener('click', () => {
    menuToggle.setAttribute('aria-expanded', String(menuToggle.getAttribute('aria-expanded') === 'false'));
  });
  homeMenu.addEventListener('click', event => {
    if (event.target.closest('a[href^="#"]')) closeMenu();
  });
  find('.topbar').addEventListener('keydown', event => {
    if (event.key === 'Escape' && menuToggle.getAttribute('aria-expanded') === 'true') {
      closeMenu();
      menuToggle.focus();
    }
  });
}

const search = find('#catalog-search');
if (catalogView) search.value = (publicParams.get('q') || '').slice(0,120);
let initialGenre = catalogView ? publicParams.get('genre') : null;
const region = find('#catalog-region');
const genre = find('#catalog-genre');
const genreButtons = find('#catalog-genres');
const country = find('#catalog-country');
const language = find('#catalog-language');
const order = find('#catalog-order');
const releases = find('#release-list');
const player = find('#public-player');
const queueDialog = find('#public-queue-dialog');
const publicSeek = find('#public-seek');
const radioToggle = find('#radio-toggle');
const radioTrack = find('#radio-track');
const radioPlaylist = find('#radio-playlist');
const radioAuthor = find('#radio-author');
const radioStatus = find('#radio-status');
mountWaveform(publicSeek);
const dialog = find('#track-dialog');
const initialFeatured = JSON.parse(find('#home-featured-data')?.textContent || '[]');
let catalog = featuredTrack ? [featuredTrack] : catalogDemos.concat(initialFeatured);
let visibleTracks = catalog;
let queue = catalog;
let current;
let radio = null;
let detailTrack;
const requestedPeriod = new URLSearchParams(location.search).get('period');
let period = ['week','month','year'].includes(requestedPeriod) ? requestedPeriod : 'week';
let votingPending = false;
let voteMessageTimer;
let voteState = null;
let followState;
let monthlyAward;
const safe = value => String(value ?? '').replace(/[&<>"']/g, character =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[character]));
const artwork = track => track.cover || (track.demo ? '/cover-' + track.id + '.jpg' : '/synthune-icon-daylight.png');
const coverSource = (track,size) => track.cover_sizes?.[size];
const coverSrcset = (track,size) => {
  const source = coverSource(track,size);
  return source ? ` srcset="${safe(source)}"` : '';
};
function recoverCover(image) {
  if (image instanceof HTMLImageElement && image.getAttribute('srcset')?.includes('/.netlify/images?')) {
    image.removeAttribute('srcset');
  }
}
document.addEventListener('error', event => recoverCover(event.target), true);
document.querySelectorAll('img[srcset]').forEach(image => {
  if (image.complete && !image.naturalWidth) recoverCover(image);
});
const authorLink = track => track.author_id && track.author_id !== requestedAuthor
  ? `<a class="author-link" href="${safe(authorUrl(track.author_id))}">${safe(track.artist)}</a>` : safe(track.artist);
const metrics = track => ({
  released: track.demo ? demoReleaseDates[track.id] : track.released,
  weekly: listenCounts[track.id]?.weekly ?? 0,
  total: listenCounts[track.id]?.total ?? 0
});
const trackListening = watchListening(audio, trackId => {
  const count = dialog.querySelector('[data-listen-count]');
  if (count?.dataset.listenCount === trackId) count.textContent = listenCountLabel(trackId);
  if (homeView) renderDiscovery();
  if (catalogView && order.value !== 'released') renderCatalog();
  else updatePlayer();
});
function ranked(tracks, field) {
  return tracks.slice().sort((a, b) => {
    const first = metrics(a)[field];
    const second = metrics(b)[field];
    return field === 'released' ? second.localeCompare(first) : second - first;
  });
}

function formatAwardMonth() {
  return new Intl.DateTimeFormat(i18n.locale, {month:'long', year:'numeric', timeZone:'UTC'})
    .format(new Date(`${monthlyAward.month}-01T00:00:00Z`));
}

function awardBadge(track) {
  if (!monthlyAward?.winners.some(winner => winner.track === track.id)) return '';
  return `<p class="monthly-award-badge">${safe(homeText('award','badge','Najslušanija pesma meseca'))} · ${safe(formatAwardMonth())}</p>`;
}

function showHomeSection(id, visible) {
  document.getElementById(id).hidden = !visible;
  document.querySelectorAll(`a[href="#${id}"]`).forEach(link => { link.hidden = !visible; });
}

function renderMonthlyAward() {
  const result = find('#monthly-award-result');
  const number = new Intl.NumberFormat(i18n.locale);
  const cards = (monthlyAward?.winners || []).flatMap(winner => {
    const track = catalog.find(item => item.id === winner.track);
    if (!track) return [];
    const caption = homeText('award','listeners','Jedinstveni slušaoci u ovom mesecu: {count}').replaceAll('{count}',number.format(winner.listeners));
    return [trackCard(track, {caption,featured:true,voting:false,showAward:false,pageLink:true})];
  });
  showHomeSection('pesma-meseca',cards.length > 0);
  result.innerHTML = cards.length
    ? `<h3>${safe(formatAwardMonth())}</h3><div class="releases award-tracks">${cards.join('')}</div>`
    : '';
}

async function loadMonthlyAward() {
  try {
    const response = await fetch('/api/listens?award=month', {signal:AbortSignal.timeout(6000)});
    if (!response.ok) return;
    const result = await response.json();
    if (/^\d{4}-(?:0[1-9]|1[0-2])$/.test(result.month) && Array.isArray(result.winners)) monthlyAward = result;
  } catch {}
}

function trackCard(track, {caption = catalogFacet('genre', track.genre).label, featured = false, voting = true, showAward = true, rank = null, pageLink = false} = {}) {
  return `<article class="${featured ? 'release-cover' : 'release-row'}${rank === null ? '' : ' ranked-release'}">
    ${rank === null ? '' : `<span class="chart-rank">${rank}</span>`}
    <img src="${safe(artwork(track))}"${coverSrcset(track,featured || catalogView ? 'card' : 'thumbnail')} width="${featured ? 512 : 52}" height="${featured ? 512 : 52}" alt="" loading="lazy">
    <div>
      <h3>${pageLink ? `<a class="track-link" href="${safe(trackUrl(track.id))}">${safe(track.title)}</a>` : `<button class="track-link" data-track="${track.id}">${safe(track.title)}</button>`}</h3>
      <p>${authorLink(track)}${track.country ? ' · ' + safe(catalogFacet('country', track.country).label) : ''}</p>
      <p class="track-genre">${safe(t(caption))}</p>
      ${showAward ? awardBadge(track) : ''}
      ${voting ? playlistAddButton(track) : ''}
    </div>
    <button class="play" data-sample="${track.id}" aria-label="${safe(homeText('player','play','Pusti'))} ${safe(track.title)}" aria-pressed="false">▶</button>
    ${voting ? voteSlot(track) : ''}
  </article>`;
}

const heroFeatured = find('.hero-featured');
const heroDefaultIntro = find('.hero-default-intro');
const heroTrackIntro = find('.hero-track-intro');
const heroOptions = heroFeatured.querySelector('.hero-feature-list');
const demoPortraits = ['neon','kai','kai','kai','sara','neon'];
const portrait = track => track.demo ? '/puls-avatar-' + demoPortraits[track.id] + '.jpg' : artwork(track);

function startHeroSlideshow() {
  const hero = heroFeatured.closest('.hero');
  const frame = hero.querySelector('.feature');
  const slides = [null, '/hero-ai-studio', '/hero-ai-dance-party', '/hero-ai-group'];
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const controls = document.createElement('div');
  controls.className = 'hero-slide-controls';
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', t('Slajdovi u zaglavlju'));
  controls.innerHTML = `<button type="button" data-slide-step="-1" aria-label="${safe(t('Prethodna slika'))}">‹</button>
    <button type="button" data-slide-toggle></button>
    <button type="button" data-slide-step="1" aria-label="${safe(t('Sledeća slika'))}">›</button>`;
  const toggle = controls.querySelector('[data-slide-toggle]');
  let autoplay = !motion.matches;
  let index = 0;
  let revision = 0;
  let activeImage;
  let timer;

  function schedule() {
    clearTimeout(timer);
    if (autoplay) timer = setTimeout(() => {
      if (!document.hidden && hero.getBoundingClientRect().bottom > 0) showSlide(1);
      else schedule();
    }, 7000);
  }

  function setAutoplay(enabled) {
    autoplay = enabled;
    toggle.setAttribute('aria-label', t(autoplay ? 'Pauziraj smenu slika' : 'Pokreni smenu slika'));
    toggle.textContent = autoplay ? 'Ⅱ' : '▶';
    schedule();
  }

  async function showSlide(step) {
    clearTimeout(timer);
    const request = ++revision;
    index = (index + step + slides.length) % slides.length;
    const path = slides[index];
    let image;
    if (path) {
      image = new Image();
      image.className = 'hero-slide-image';
      image.alt = '';
      image.sizes = '(max-width: 480px) 384px, 100vw';
      image.srcset = `${path}-small.webp 768w, ${path}.webp 1672w`;
      image.src = `${path}.webp`;
      try {
        await image.decode();
      } catch {
        if (request === revision) schedule();
        return;
      }
    }
    if (request !== revision) return;
    const previous = activeImage;
    activeImage = image;
    if (image) frame.append(image);
    const animated = image || previous;
    if (animated && !motion.matches) {
      const animation = animated.animate({opacity:image ? [0,1] : [1,0]}, {duration:500});
      animation.onfinish = () => previous?.remove();
    } else previous?.remove();
    schedule();
  }

  controls.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button === toggle) setAutoplay(!autoplay);
    else {
      setAutoplay(false);
      showSlide(Number(button.dataset.slideStep));
    }
  });
  motion.addEventListener('change', event => setAutoplay(!event.matches));
  hero.append(controls);
  setAutoplay(autoplay);
}

let selectedFeatured = '';

function selectFeatured(id) {
  const track = id && catalog.find(item => item.id === id);
  selectedFeatured = track ? id : '';
  for (const button of heroFeatured.querySelectorAll('[data-featured]')) {
    button.setAttribute('aria-pressed', String(button.dataset.featured === selectedFeatured));
  }
  heroDefaultIntro.hidden = Boolean(track);
  heroTrackIntro.hidden = !track;
  if (!track) return;
  const metadata = [catalogFacet('country',track.country).label, catalogFacet('genre',track.genre).label].filter(Boolean);
  heroTrackIntro.innerHTML = `<h2 class="hero-track-title">${safe(track.title)}</h2>
    <p class="hero-track-artist"><span>${authorLink(track)}${metadata.length ? `<small>${safe(metadata.join(' · '))}</small>` : ''}</span></p>
    <div class="actions"><button class="button hero-track-play" type="button" data-sample="${safe(track.id)}" aria-pressed="false">▶ ${t('Pusti pesmu')}</button>
      <a class="quiet" href="${safe(trackUrl(track.id))}">${t('Javna stranica')}</a></div>`;
  updatePlayer();
}

const featuredTracksKey = tracks => JSON.stringify(tracks.map(track => [track.id,track.title,track.artist,track.cover,coverSource(track,'thumbnail')]));
let featuredKey = featuredTracksKey(initialFeatured);
function renderFeatured(newest) {
  const tracks = newest.slice(0,3);
  heroFeatured.hidden = tracks.length === 0;
  showHomeSection('radio',tracks.length > 0);
  const key = featuredTracksKey(tracks);
  if (featuredKey === key) return;
  featuredKey = key;
  const previous = document.activeElement?.closest('[data-featured]');
  const options = tracks.map(track => `<button type="button" class="hero-feature-option" data-featured="${safe(track.id)}" aria-pressed="false">
    ${track.cover ? `<img src="${safe(track.cover)}"${coverSrcset(track,'thumbnail')} width="96" height="54" alt="" fetchpriority="high">` : '<span class="hero-feature-art" aria-hidden="true"></span>'}<span><strong>${safe(track.artist)}</strong><small>${safe(track.title)}</small></span>
  </button>`).join('');
  heroOptions.querySelectorAll('[data-featured]:not([data-featured=""])').forEach(option => option.remove());
  heroOptions.insertAdjacentHTML('beforeend',options);
  selectFeatured(tracks.some(track => track.id === selectedFeatured) ? selectedFeatured : '');
  if (previous && !previous.isConnected) [...heroOptions.querySelectorAll('[data-featured]')]
    .find(button => button.dataset.featured === previous.dataset.featured)?.focus({preventScroll:true});
}

let discoveryMarkup;
function renderDiscovery() {
  const newest = ranked(catalog, 'released');
  renderFeatured(newest);
  const older = newest.slice(3);
  const weekNumber = Math.floor(Date.now() / (7 * 86400000));
  const offset = weekNumber % Math.max(older.length, 1);
  const rediscovered = older.slice(offset).concat(older.slice(0, offset));
  const shelves = [
    ['latest','Novo na platformi Synthune',newest, track => new Intl.DateTimeFormat(i18n.locale, {dateStyle:'medium', timeZone:'UTC'}).format(new Date(metrics(track).released))],
    ['weekly','Najslušanije ove nedelje',ranked(catalog.filter(track => metrics(track).weekly), 'weekly'), track => listenCountLabel(track.id, 'weekly')],
    ['rediscover','Otkrij ponovo',rediscovered, track => catalogFacet('genre', track.genre).label]
  ];
  const arrows = `<div class="shelf-actions">
    <button type="button" data-shelf-scroll="-1" aria-label="${t('Prethodne pesme')}">‹</button>
    <button type="button" data-shelf-scroll="1" aria-label="${t('Naredne pesme')}">›</button></div>`;
  const shelf = ([key,title,tracks,caption]) => tracks.length ?
    `<section class="discovery-shelf shelf-${key}"${key === 'latest' ? ' id="new-tracks"' : ''}>
      <div class="shelf-heading"><div><h3>${safe(homeText('discovery',key,title))}</h3>
      ${key === 'weekly' ? `<p class="shelf-metric">${safe(homeText('discovery','weeklyMetric','Po broju jedinstvenih slušalaca'))}</p>` : ''}</div>
      <div class="shelf-tools"><a href="${safe(catalogUrl())}">${t('Katalog')}</a>${arrows}</div></div>
      <div class="releases">${tracks.slice(0,12).map(track => trackCard(track, {caption:caption(track),featured:true,voting:false,pageLink:true})).join('')}</div>
    </section>` : '';
  const genres = new Map();
  const artists = new Map();
  for (const track of newest) {
    const {key, label} = catalogFacet('genre',track.genre);
    if (key) genres.set(key,{label,count:(genres.get(key)?.count || 0) + 1});
    const authorKey = track.author_id;
    if (authorKey && !artists.has(authorKey)) artists.set(authorKey,track);
  }
  const genreImages = ['music','gaming','art','talk'];
  const genreCards = [...genres].sort(([,a],[,b]) => b.count - a.count).slice(0,4).map(([key,item],index) =>
    `<a class="puls-genre" href="${safe(catalogUrl({genre:key}))}"><img src="${safe(homeText('discovery','genreImage'+(index+1),'/puls-'+genreImages[index]+'.jpg'))}" alt="" loading="lazy">
      <span><strong>${safe(item.label)}</strong><small>${safe(item.count === 1 ? homeText('catalog','one','1 rezultat') : homeText('catalog','many','{count} rezultata').replaceAll('{count}',item.count))}</small></span><b aria-hidden="true">↗</b></a>`).join('');
  const artistCards = [...artists.values()].slice(0,12).map(track =>
    `<a class="puls-artist" href="${safe(track.author_id ? authorUrl(track.author_id) : catalogUrl({q:track.artist}))}"><img src="${safe(portrait(track))}"${coverSrcset(track,'thumbnail')} width="112" height="112" alt="" loading="lazy">
      <strong>${safe(track.artist)}</strong><small>${safe(catalogFacet('country',track.country).label)}</small></a>`).join('');
  showHomeSection('otkrij',newest.length > 0);
  const markup = shelf(shelves[0])
    + (genres.size >= 2 ? `<section class="discovery-shelf"><div class="shelf-heading"><h3>${safe(homeText('discovery','genres','Istraži žanrove'))}</h3></div><div class="puls-genres">${genreCards}</div></section>` : '')
    + (artists.size >= 2 ? `<section class="discovery-shelf"><div class="shelf-heading"><h3>${safe(homeText('discovery','artists','Autori za otkrivanje'))}</h3>${arrows}</div><div class="releases puls-artists">${artistCards}</div></section>` : '')
    + shelf(shelves[1]) + shelf(shelves[2]);
  if (markup !== discoveryMarkup) {
    discoveryMarkup = markup;
    find('#discovery-shelves').innerHTML = markup;
  }
}

function renderVotes() {
  const buttons = document.querySelectorAll('[data-period]');
  const rankedEntries = Object.fromEntries([...buttons].map(button => {
    const key = button.dataset.period;
    const entries = (voteState?.charts?.[key] || []).flatMap(({track,count}) => {
      const song = catalog.find(item => item.id === track);
      return song && count > 0 ? [{song,count}] : [];
    });
    return [key,entries];
  }));
  const available = Object.keys(rankedEntries).filter(key => rankedEntries[key].length > 0);
  showHomeSection('top-liste',available.length > 0);
  if (!available.length) {
    find('#vote-list').replaceChildren();
    return;
  }
  if (!available.includes(period)) period = available[0];
  for (const button of buttons) {
    button.hidden = !available.includes(button.dataset.period);
    button.setAttribute('aria-pressed', String(button.dataset.period === period));
  }
  const number = new Intl.NumberFormat(i18n.locale);
  find('#vote-list').innerHTML = rankedEntries[period].map(({song,count},index) => {
    const unit = count === 1 ? homeText('charts','one','glas') : homeText('charts','many','glasova');
    return trackCard(song,{caption:number.format(count) + ' ' + unit,rank:index+1});
  }).join('');
  updatePlayer();
}

function signInForTrack(track) {
  const query = new URLSearchParams({mode:'login', returnTrack:track.id, period});
  return '/pristup.html?' + query.toString();
}

function voteControl(track) {
  if (!voteState) return '<span class="vote-notice">' + safe(homeText('charts','voteUnavailable','Glasanje trenutno nije dostupno.')) + '</span>';
  if (!voteState.signedIn) return `<a class="vote-button" href="${safe(signInForTrack(track))}">${safe(homeText('charts','signIn','Prijavi se za glasanje'))}</a>`;
  if (voteState.owned.includes(track.id)) return '<span class="vote-notice">' + safe(homeText('charts','ownTrack','Sopstvena pesma · glasanje nedostupno')) + '</span>';
  const voted = voteState.voted.includes(track.id);
  const label = homeText('charts',voted?'withdraw':'vote',voted?'Povuci glas':'Glasaj');
  return `<button class="vote-button" data-vote="${safe(track.id)}" aria-pressed="${voted}"
    aria-label="${safe(label + ' · ' + track.title)}">${safe(label)}</button>`;
}
function voteSlot(track) {
  return `<div class="vote-slot" data-vote-slot="${safe(track.id)}">${voteControl(track)}</div>`;
}
function showVoteMessage(message, inDialog) {
  const feedback = inDialog ? dialog.querySelector('#copy-status') : find('#vote-feedback');
  if (!feedback) return;
  feedback.textContent = message;
  if (!inDialog) {
    clearTimeout(voteMessageTimer);
    voteMessageTimer = setTimeout(() => feedback.textContent = '', 3800);
  }
}
async function submitVote(button) {
  if (votingPending || !voteState) return;
  const id = button.dataset.vote;
  const inDialog = dialog.contains(button);
  const fromChart = Boolean(button.closest('#vote-list'));
  const selected = !voteState.voted.includes(id);
  votingPending = true;
  button.disabled = true;
  try {
    const {response, result} = await saveVote(id, selected);
    if (!response.ok) {
      showVoteMessage(i18n.error(result.error), inDialog);
      return;
    }
    const restoreFocus = document.activeElement === button || document.activeElement === document.body;
    voteState = result;
    const slot = button.closest('[data-vote-slot]');
    if (homeView) renderVotes();
    else updateChartsMenuLink(voteState);
    document.querySelectorAll('[data-vote-slot]').forEach(element => {
      const track = catalog.find(item => item.id === id) || detailTrack;
      if (element.dataset.voteSlot === id && track?.id === id) element.innerHTML = voteControl(track);
    });
    if (restoreFocus) {
      const target = fromChart ? find(`#vote-list [data-vote="${id}"]`) || find('[data-period][aria-pressed="true"]')
        : slot?.querySelector('[data-vote]');
      target?.focus({preventScroll:true});
    }
    showVoteMessage(homeText('charts',selected?'voteSaved':'voteRemoved',selected?'Glas je sačuvan.':'Glas je povučen.'), inDialog);
  } catch { showVoteMessage(homeText('charts','voteUnavailable','Glasanje trenutno nije dostupno.'), inDialog); }
  finally { votingPending = false; button.disabled = false; }
}

const reportReasons = {
  rights: 'Tuđi audio ili omot',
  voice: 'Glas upotrebljen bez dozvole',
  misleading: 'Netačni podaci o pesmi',
  other: 'Drugo'
};
function reportControl(track) {
  if (track.demo) return '';
  if (!accountMenu.user) return `<a class="quiet" href="${safe(signInForTrack(track))}">${t('Prijavi se da prijaviš sadržaj.')}</a>`;
  return `<details class="report-panel"><summary>${t('Prijavi sadržaj')}</summary>
    <form id="report-form">
      <label>${t('Razlog')}<select name="reason">${Object.entries(reportReasons).map(([key, message]) => `<option value="${key}">${t(message)}</option>`).join('')}</select></label>
      <label>${t('Dodatno objašnjenje')}<textarea name="note" maxlength="500"></textarea></label>
      <button class="vote-button">${t('Pošalji prijavu')}</button><span class="vote-notice" role="status"></span>
    </form></details>`;
}
async function submitReport(event) {
  event.preventDefault();
  const form = event.target;
  const button = form.querySelector('button');
  const feedback = form.querySelector('[role=status]');
  button.disabled = true;
  try {
    const response = await fetch('/api/reports', {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({track:detailTrack.id,...Object.fromEntries(new FormData(form))})
    });
    const result = await response.json();
    feedback.textContent = response.ok ? t('Prijava je poslata.') : i18n.error(result.error);
    if (response.ok) form.reset();
  } catch { feedback.textContent = t('Server trenutno nije dostupan.'); }
  finally { button.disabled = false; }
}

const catalogControls = [[region, 'region'], [genre, 'genre'], [country, 'country'], [language, 'language']];

function fillFilters() {
  for (const [select, field] of catalogControls) {
    const selection = select.value || (select === genre ? initialGenre : '');
    select.length = 1;
    const values = new Map();
    for (const track of catalog) {
      const {key, label} = catalogFacet(field, track[field]);
      if (key && !values.has(key)) values.set(key, label);
    }
    const sorted = [...values].sort(([, a], [, b]) => a.localeCompare(b, i18n.locale));
    for (const [key, label] of sorted) select.add(new Option(label, key));
    if (values.has(selection)) select.value = selection;
    if (select === genre && select.value) initialGenre = null;
  }
  if (genreButtons) {
    genreButtons.replaceChildren(...Array.from(genre.options, option => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.catalogGenre = option.value;
      button.textContent = option.textContent;
      return button;
    }));
  }
}

function renderCatalog() {
  genreButtons?.querySelectorAll('button').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.catalogGenre === genre.value));
  });
  const terms = catalogSearchTerms(search.value);
  const activeFilters = catalogControls.filter(([select]) => select.value);
  const chips = activeFilters.map(([select]) => [select.id, select.selectedOptions[0].textContent]);
  if (terms.length) chips.unshift([search.id, search.value.trim()]);
  const bar = find('#active-filters');
  bar.hidden = !chips.length;
  bar.innerHTML = chips.length ? chips.map(([id,label]) =>
    `<button type="button" data-clear-filter="${id}" aria-label="${safe(t('Ukloni filter') + ' ' + label)}">${safe(label)} <span aria-hidden="true">×</span></button>`
  ).join('') + `<button type="button" data-clear-filter="all">${t('Obriši sve')}</button>` : '';
  const matches = catalog.filter(track => trackMatchesCatalogSearch(track, terms) &&
    activeFilters.every(([select, field]) => catalogFacet(field, track[field]).key === select.value));
  visibleTracks = ranked(matches, order.value);
  const count = new Intl.NumberFormat(i18n.locale).format(visibleTracks.length);
  find('#catalog-count').textContent = visibleTracks.length === 1 ? homeText('catalog','one','1 rezultat')
    : visibleTracks.length ? homeText('catalog','many','{count} ' + t('rezultata')).replaceAll('{count}',count)
      : homeText('catalog','empty','Nema pesama za izabrane filtere.');
  find('#mix').disabled = !visibleTracks.length;
  releases.innerHTML = visibleTracks.map(track => trackCard(track)).join('');
  updatePlayer();
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return '0:00';
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

function updatePlayer() {
  document.querySelectorAll('[data-sample]').forEach(button => {
    const track = catalog.find(item => item.id === button.dataset.sample) ||
      (current?.id === button.dataset.sample ? current : null);
    if (!track) return;
    const playing = track.id === current?.id && !audio.paused && !audio.ended;
    button.textContent = (playing ? 'Ⅱ' : '▶') + (button.matches('.track-page-play,.hero-track-play') ?
      ' ' + t(playing ? 'Pauziraj' : 'Pusti pesmu') : '');
    button.setAttribute('aria-label', homeText('player',playing?'pause':'play',playing?'Pauziraj':'Pusti') + ' ' + track.title);
    button.setAttribute('aria-pressed', String(playing));
  });
  const toggle = find('#public-toggle');
  const isPlaying = !audio.paused && !audio.ended;
  toggle.toggleAttribute('data-playing', isPlaying);
  toggle.setAttribute('aria-label', homeText('player',isPlaying?'pause':'play',isPlaying?'Pauziraj':'Pusti'));
  updateTimeline();
  updateRadioControls();
}

function updateTimeline() {
  find('#public-elapsed').textContent = formatTime(audio.currentTime);
  find('#public-total').textContent = formatTime(audio.duration);
  setWaveformProgress(publicSeek, audio.duration ? 100 * audio.currentTime / audio.duration : 0);
}

async function play(track, autoplay = true) {
  if (!track) return;
  if (current !== track) {
    current = track;
    trackListening(track.id);
    audio.src = track.src;
    const cover = find('#now-cover');
    const source = coverSource(track,'thumbnail');
    if (source) cover.srcset = source;
    else cover.removeAttribute('srcset');
    cover.src = artwork(track);
    const title = find('#now-title');
    title.textContent = track.title;
    title.setAttribute('aria-label', homeText('player','open','Otvori pesmu') + ' ' + track.title);
    find('#now-artist').innerHTML = authorLink(track);
  }
  player.hidden = false;
  document.body.classList.add('has-player');
  status.textContent = '';
  updateRadioControls();
  if (queueDialog.open) renderQueue();
  if (!autoplay) return;
  try { await audio.play(); }
  catch (error) {
    if (error.name === 'AbortError' || track !== current) return;
    if (!radio) status.textContent = homeText('catalog','audioError','Zvuk nije dostupan. Pokušaj ponovo.');
    else if (error.name === 'NotAllowedError') {
      radioStatus.textContent = homeText('radio','blocked','Klikni da nastaviš radio.');
      updateRadioControls();
    } else skipRadioError(track);
  }
}

function step(direction) {
  const index = queue.indexOf(current);
  play(queue[playlistView ? index + direction : (index + direction + queue.length) % queue.length]);
}

// Each round contains each playable track once. Lower adjacent overlap wins ties after shuffling.
function makeRadioRound(tracks, previous, failed) {
  const keys = track => [normalizeCatalogText(track.artist), catalogFacet('country', track.country).key,
    catalogFacet('genre', track.genre).key];
  const pool = tracks.filter(track => !failed.has(track.id)).map(track => ({track, tags:keys(track)}));
  let previousId = previous?.id;
  let previousTags = previous ? keys(previous) : null;
  for (let index = pool.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [pool[index], pool[other]] = [pool[other], pool[index]];
  }
  const result = [];
  while (pool.length) {
    let choice = 0;
    let best = Infinity;
    for (let index = 0; index < pool.length; index++) {
      const {track, tags} = pool[index];
      const overlap = previousTags ? (
        8 * (track.id === previousId) + 4 * (tags[0] === previousTags[0]) +
        2 * (tags[1] === previousTags[1]) + (tags[2] === previousTags[2])
      ) : 0;
      if (overlap < best) {
        choice = index;
        best = overlap;
      }
      if (best === 0) break;
    }
    const {track, tags} = pool.splice(choice, 1)[0];
    previousId = track.id;
    previousTags = tags;
    result.push(track);
  }
  return result;
}

function updateRadioControls() {
  const playing = Boolean(radio && !audio.paused && !audio.ended);
  document.body.classList.toggle('is-radio', Boolean(radio));
  find('#player-radio').hidden = !radio;
  radioToggle.setAttribute('aria-pressed', String(playing));
  radioToggle.disabled = Boolean(radio?.loading);
  const index = playlistView ? queue.indexOf(current) : -1;
  find('#public-prev').disabled = Boolean(radio?.loading) || (playlistView && index <= 0);
  find('#public-next').disabled = Boolean(radio?.loading) || (playlistView && index >= queue.length - 1);
  find('#public-toggle').disabled = Boolean(radio?.loading && audio.paused);
  radioToggle.textContent = homeText('radio',radio?.loading?'loading':playing?'pause':radio?'resume':'play',
    radio?.loading?'Pripremamo sledeće pesme…':playing?'Pauziraj radio':radio?'Nastavi radio':'Pusti radio');
  radioTrack.hidden = !(radio && current);
  radioPlaylist.hidden = radioTrack.hidden;
  if (!radioPlaylist.hidden) radioPlaylist.dataset.playlistTrack = current.id;
  const author = radio && current?.author_id ? current : null;
  if (radioAuthor.dataset.author !== author?.author_id) {
    radioAuthor.dataset.author = author?.author_id || '';
    radioAuthor.innerHTML = author ? authorLink(author) : '';
  }
  radioAuthor.hidden = !author;
  if (!radioTrack.hidden) {
    radioTrack.textContent = current.title;
    radioTrack.setAttribute('aria-label', homeText('radio','openTrack','Otvori pesmu') + ' ' + current.title);
  }
}

function stopRadio() {
  radio = null;
  radioStatus.textContent = '';
  updateRadioControls();
}

async function nextRadioTrack() {
  const station = radio;
  if (!station || station.loading) return;
  if (!station.upcoming.length) {
    station.loading = true;
    station.pauseRequested = false;
    updateRadioControls();
    try {
      const response = await fetch('/api/tracks', {signal:AbortSignal.timeout?.(5000)});
      if (response.ok) station.pool = catalogDemos.concat((await response.json()).tracks);
    } catch { /* Keep the last available catalog if the refresh fails. */ }
    if (radio !== station) return;
    station.upcoming = makeRadioRound(station.pool, station.last, station.failed);
    station.loading = false;
  }
  const next = station.upcoming.shift();
  if (!next) {
    stopRadio();
    audio.pause();
    radioStatus.textContent = homeText('radio','empty','Radio trenutno nema dostupnih pesama.');
    return;
  }
  if (station.last && station.last.id !== next.id && !station.failed.has(station.last.id)) {
    station.history.push(station.last);
    if (station.history.length > 30) station.history.shift();
  }
  station.last = next;
  radioStatus.textContent = '';
  play(next, !station.pauseRequested);
  station.pauseRequested = false;
}

function previousRadioTrack() {
  if (!radio || radio.loading) return;
  const previous = radio.history.pop();
  if (!previous) {
    if (Number.isFinite(audio.duration)) audio.currentTime = 0;
    return;
  }
  if (radio.last && !radio.failed.has(radio.last.id)) radio.upcoming.unshift(radio.last);
  radio.last = previous;
  play(previous);
}

function skipRadioError(track) {
  if (!radio || !track || track.id !== radio.last?.id || radio.failed.has(track.id)) return;
  radio.failed.add(track.id);
  radio.upcoming = radio.upcoming.filter(item => item.id !== track.id);
  radio.history = radio.history.filter(item => item.id !== track.id);
  nextRadioTrack();
}

function startRadio(toggle = false) {
  if (radio) {
    if (radio.loading) return;
    if (audio.paused || audio.ended) {
      radioStatus.textContent = '';
      play(current);
    } else if (toggle) audio.pause();
    return;
  }
  radio = {pool:catalog, upcoming:[], failed:new Set(), history:[], last:null, loading:false};
  radio.upcoming = makeRadioRound(radio.pool, current, radio.failed);
  nextRadioTrack();
}
radioToggle.addEventListener('click', () => startRadio(true));
find('[data-start-radio]')?.addEventListener('click', event => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  startRadio();
});
for (const button of [radioTrack, find('#now-title')]) {
  button.addEventListener('click', () => { if (current) showTrack(current); });
}

function showTrack(track, writeHistory = true) {
  detailTrack = track;
  dialog.innerHTML = `
    <div class="track-dialog-head"><h2 id="track-title">${safe(track.title)}</h2><button class="dialog-close" data-close-track aria-label="${t('Zatvori')}">✕</button></div>
    ${awardBadge(track)}
    <img class="detail-art" src="${safe(artwork(track))}"${coverSrcset(track,'card')} width="512" height="512" alt="">
    <p>${authorLink(track)}${track.country ? ' · ' + safe(catalogFacet('country', track.country).label) : ''}</p>
    <p>${safe(catalogFacet('genre', track.genre).label)} · ${safe(catalogFacet('language', track.language).label)}${track.demo ? ' · ' + t('Demo instrumental') : ''}</p>${track.note ? '<p>'+safe(track.note)+'</p>' : ''}
    <div class="actions"><button class="play" data-sample="${track.id}" aria-label="${t('Pusti')} ${safe(track.title)}" aria-pressed="false">▶</button>${voteSlot(track)}${playlistAddButton(track)}<a class="quiet" href="${safe(trackUrl(track.id))}">${t('Javna stranica')}</a><button class="button" data-copy-track="${safe(track.id)}">${t('Kopiraj link')}</button><span id="copy-status" data-track-copy-feedback role="status"></span></div>
    <p data-listen-count="${track.id}" role="status">${listenCountLabel(track.id)}</p>
    ${reportControl(track)}`;
  dialog.querySelector('#report-form')?.addEventListener('submit', submitReport);
  if (writeHistory && !trackPage) {
    const url = new URL(location.href);
    url.searchParams.set('pesma', track.id);
    history.replaceState(null, '', url);
  }
  if (!dialog.open) dialog.showModal();
  updatePlayer();
}

document.addEventListener('click', async event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.hasAttribute('data-featured')) {
    selectFeatured(button.dataset.featured);
    return;
  }
  if (button.dataset.shelfScroll) {
    const releases = button.closest('.discovery-shelf').querySelector('.releases');
    const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    releases.scrollBy({left: Number(button.dataset.shelfScroll) * releases.clientWidth, behavior});
    return;
  }
  if (button.dataset.playlistTrack) {
    openPlaylistPicker(catalog.find(track => track.id === button.dataset.playlistTrack));
    return;
  }
  if (button.hasAttribute('data-play-shared')) {
    if (!queue.length) return;
    if (current === queue[0]) audio.currentTime = 0;
    play(queue[0]);
    return;
  }
  if (button.hasAttribute('data-track')) showTrack(catalog.find(track => track.id === button.dataset.track));
  if (button.hasAttribute('data-sample')) {
    const track = catalog.find(item => item.id === button.dataset.sample) ||
      (current?.id === button.dataset.sample ? current : null);
    if (current?.id === track?.id && track) {
      if (audio.paused || audio.ended) play(current);
      else audio.pause();
    } else if (track) {
      stopRadio();
      queue = catalogView && visibleTracks.includes(track) ? visibleTracks : catalog;
      play(track);
    }
  }
  if (button.dataset.period) {
    period = button.dataset.period;
    renderVotes();
  }
  if (button.dataset.vote) await submitVote(button);
  if (button.hasAttribute('data-close-track')) dialog.close();
  if (button.id === 'follow-author') await toggleAuthorFollow(button);
  if (button.id === 'copy-author') {
    const feedback = find('#author-copy-status');
    try {
      await navigator.clipboard.writeText(new URL(authorUrl(requestedAuthor), location.href).href);
      feedback.textContent = t('Link je kopiran.');
    } catch {
      feedback.textContent = t('Link možeš da kopiraš iz adresne trake.');
    }
  }
  if (button.dataset.copyTrack) {
    const feedback = button.parentElement.querySelector('[data-track-copy-feedback]');
    const link = new URL(trackUrl(button.dataset.copyTrack), location.href);
    try {
      await navigator.clipboard.writeText(link.href);
      feedback.textContent = t('Link je kopiran.');
    } catch {
      const field = document.createElement('input');
      field.readOnly = true;
      field.value = link.href;
      field.setAttribute('aria-label', t('Javna stranica'));
      field.addEventListener('focus', () => field.select());
      feedback.replaceChildren(field);
      field.focus();
    }
  }
});

dialog.addEventListener('close', () => {
  const url = new URL(location.href);
  url.searchParams.delete('pesma');
  history.replaceState(null, '', url);
});
find('#active-filters').addEventListener('click', event => {
  const button = event.target.closest('[data-clear-filter]');
  if (!button) return;
  const id = button.dataset.clearFilter;
  for (const control of [search, ...catalogControls.map(([select]) => select)]) {
    if (id === 'all' || control.id === id) control.value = '';
  }
  renderCatalog();
  const focusTarget = id === genre.id ? genreButtons?.querySelector('[aria-pressed="true"]') : document.getElementById(id);
  (find('#active-filters button') || focusTarget || search).focus();
});
genreButtons?.addEventListener('click', event => {
  const button = event.target.closest('[data-catalog-genre]');
  if (!button) return;
  genre.value = button.dataset.catalogGenre;
  renderCatalog();
});
search.addEventListener('input', renderCatalog);
for (const control of [region, genre, country, language, order]) control.addEventListener('change', renderCatalog);
find('#mix').addEventListener('click', () => {
  stopRadio();
  const byCountry = new Map();
  for (const track of visibleTracks) {
    const {key} = catalogFacet('country', track.country);
    if (!byCountry.has(key)) byCountry.set(key, []);
    byCountry.get(key).push(track);
  }
  queue = [];
  const groups = [...byCountry.values()];
  const longest = Math.max(...groups.map(group => group.length));
  for (let row = 0; row < longest; row++) {
    for (const group of groups) if (group[row]) queue.push(group[row]);
  }
  play(queue[0]);
});
find('#public-prev').onclick = () => radio ? previousRadioTrack() : step(-1);
find('#public-next').onclick = () => radio ? nextRadioTrack() : step(1);
function upcomingTracks() {
  return radio ? radio.upcoming : queue.slice(queue.indexOf(current) + 1);
}

function renderQueue() {
  const tracks = upcomingTracks();
  const title = homeText('player','queue','Red za slušanje');
  queueDialog.innerHTML = `<div class="track-dialog-head"><h2 id="public-queue-title">${safe(title)}</h2>
    <form method="dialog"><button class="dialog-close" aria-label="${safe(t('Zatvori'))}">✕</button></form></div>
    <p class="queue-current"><span>${safe(homeText('player','nowPlaying','Trenutna pesma'))}</span> <strong>${safe(current.title)}</strong></p>
    ${tracks.length ? `<ol>${tracks.slice(0, 12).map((track,index) => `<li>
      <button type="button" data-queue-index="${index}"><strong>${safe(track.title)}</strong><span>${safe(track.artist)}</span><span aria-hidden="true">▶</span></button>
    </li>`).join('')}</ol>` : `<p>${safe(homeText('player','queueEmpty','Nema sledećih pesama u redu.'))}</p>`}`;
}

find('#public-queue').onclick = () => {
  if (!current) return;
  renderQueue();
  queueDialog.showModal();
};
queueDialog.addEventListener('click', event => {
  const button = event.target.closest('[data-queue-index]');
  if (!button) return;
  const index = Number(button.dataset.queueIndex);
  const track = upcomingTracks()[index];
  if (!track) return;
  queueDialog.close();
  if (radio) {
    radio.upcoming.splice(index, 1);
    radio.upcoming.unshift(track);
    nextRadioTrack();
  } else play(track);
});
find('#public-toggle').onclick = () => {
  if (radio?.loading) {
    radio.pauseRequested = true;
    audio.pause();
  } else if (audio.paused || audio.ended) play(current);
  else audio.pause();
};
find('#public-close').onclick = () => {
  stopRadio();
  audio.pause();
  player.hidden = true;
  document.body.classList.remove('has-player');
};
publicSeek.oninput = event => {
  if (!Number.isFinite(audio.duration)) return;
  const progress = Number(event.target.value) / 10;
  audio.currentTime = audio.duration * progress / 100;
  setWaveformProgress(publicSeek, progress);
};
for (const event of ['play', 'pause', 'loadedmetadata', 'ended']) audio.addEventListener(event, updatePlayer);
audio.addEventListener('timeupdate', updateTimeline);
audio.addEventListener('error', () => skipRadioError(current));
audio.addEventListener('ended', () => {
  if (radio) nextRadioTrack();
  else if (queue.indexOf(current) < queue.length - 1) step(1);
});
async function initializeCatalog() {
  const path = playlistView ? '/api/shared-playlists/' + encodeURIComponent(requestedPlaylist)
    : profileView ? '/api/authors/' + encodeURIComponent(requestedAuthor) : '/api/tracks';
  const voting = fetch('/api/votes', {signal:AbortSignal.timeout?.(6000)})
    .then(response => response.ok ? response.json() : null).catch(() => null);
  if (!homeView) voting.then(updateChartsMenuLink);
  const listeningStats = loadListenCounts();
  const discoveryStats = homeView ? Promise.all([listeningStats, loadMonthlyAward()]) : null;
  listeningStats.then(() => {
    const count = dialog.querySelector('[data-listen-count]');
    if (count) count.textContent = listenCountLabel(count.dataset.listenCount);
  });
  if (trackPage) {
    if (!featuredTrack) return;
    queue = catalog;
    const artist = find('.track-page-artist');
    artist.innerHTML = authorLink(featuredTrack);
    find('#track-page-meta').textContent = ['genre','country','language']
      .map(field => catalogFacet(field, featuredTrack[field]).label).filter(Boolean).join(' · ');
    const controls = find('#track-page-controls');
    controls.innerHTML = `${playlistAddButton(featuredTrack)}<button class="playlist-add" data-copy-track="${safe(featuredTrack.id)}" type="button">${t('Kopiraj link')}</button>
      <span data-track-copy-feedback role="status"></span>`;
    voting.then(state => {
      voteState = state;
      controls.insertAdjacentHTML('beforeend', voteSlot(featuredTrack));
    });
    try {
      const response = await fetch(path, {signal:AbortSignal.timeout?.(6000)});
      if (response.ok) {
        const {tracks} = await response.json();
        renderRelatedTracks(featuredTrack, demo.concat(tracks));
      }
    } catch {}
    return;
  }
  if (homeView) {
    showHomeSection('top-liste',false);
    showHomeSection('pesma-meseca',false);
    renderDiscovery();
    startHeroSlideshow();
  }
  try {
    const tracks = await fetch(path, {signal:AbortSignal.timeout?.(6000)});
    if (playlistView) {
      if (tracks.status === 404) {
        find('#shared-playlist').textContent = t('Ovaj link za plejlistu više nije dostupan.');
        return;
      }
      if (!tracks.ok) throw new Error();
      const data = await tracks.json();
      const byId = new Map(demo.concat(data.tracks).map(track => [track.id, track]));
      catalog = visibleTracks = queue = data.order.map(id => byId.get(id)).filter(Boolean);
      renderSharedPlaylist(data.name);
    } else if (profileView) {
      if (tracks.status === 404) {
        find('#author-profile').textContent = t('Profil autora nije pronađen.');
        return;
      }
      if (!tracks.ok) throw new Error();
      const data = await tracks.json();
      catalog = visibleTracks = queue = data.tracks;
      followState = data.follow;
      renderAuthorProfile(data.profile);
    } else if (tracks.ok) {
      catalog = catalogDemos.concat((await tracks.json()).tracks);
      if (radio) {
        const known = new Set(radio.pool.map(track => track.id));
        radio.upcoming.push(...catalog.filter(track => !known.has(track.id)));
        radio.pool = catalog;
      }
    }
  } catch {
    if (playlistView) {
      find('#shared-playlist').textContent = t('Deljena plejlista trenutno nije dostupna.');
      return;
    }
    if (profileView) {
      find('#author-profile').textContent = t('Profil autora trenutno nije dostupan.');
      return;
    }
    status.textContent = homeText('catalog','unavailable','Javni katalog trenutno nije dostupan.');
  }
  if (!playlistView && !profileView) {
    if (catalogView) {
      fillFilters();
      renderCatalog();
    }
    if (homeView) {
      renderDiscovery();
      discoveryStats.then(() => {
        renderDiscovery();
        renderMonthlyAward();
        updatePlayer();
      });
    } else if (catalogView) {
      listeningStats.then(renderCatalog);
    }
  }
  voting.then(state => {
    voteState = state;
    if (homeView) renderVotes();
    document.querySelectorAll('[data-vote-slot]').forEach(slot => {
      const track = catalog.find(item => item.id === slot.dataset.voteSlot);
      if (track) slot.innerHTML = voteControl(track);
    });
  });
  const linkedId = new URLSearchParams(location.search).get('pesma');
  const linkedTrack = catalog.find(track => track.id === linkedId);
  if (linkedTrack) accountMenu.ready.then(() => showTrack(linkedTrack, false));
  else if (linkedId) status.textContent = t('Pesma nije pronađena.');
}

function renderRelatedTracks(track, tracks) {
  const others = tracks.filter(item => item.id !== track.id);
  const byAuthor = track.author_id ? others.filter(item => item.author_id === track.author_id).slice(0, 3) : [];
  const genre = catalogFacet('genre', track.genre).key;
  const similar = genre ? others.filter(item => item.author_id !== track.author_id || !track.author_id)
    .filter(item => catalogFacet('genre', item.genre).key === genre).slice(0, 3) : [];
  catalog = [track, ...byAuthor, ...similar];
  visibleTracks = queue = catalog;
  find('#track-page-related').innerHTML = [
    [t('Još pesama ovog autora'),byAuthor],
    [t('Još iz ovog žanra'),similar]
  ].filter(([,items]) => items.length).map(([heading,items]) => `<section class="track-page-collection"><h2>${heading}</h2>
    <div class="releases">${items.map(item => trackCard(item, {pageLink:true, voting:false})).join('')}</div></section>`).join('');
}

function renderSharedPlaylist(name) {
  document.title = name + ' — Synthune';
  find('#shared-playlist').innerHTML = `
    <header class="shared-playlist-header">
      <h1>${safe(name)}</h1>
      ${catalog.length ? `<button class="button" type="button" data-play-shared>${t('Pusti plejlistu')}</button>` : ''}
    </header>
    ${catalog.length ? `<ol class="releases shared-playlist-tracks">${catalog.map(track => `<li>${trackCard(track)}</li>`).join('')}</ol>`
      : `<p>${t('Na ovoj plejlisti trenutno nema dostupnih pesama.')}</p>`}`;
  updatePlayer();
}

function followControl() {
  if (followState === 'guest') {
    const params = new URLSearchParams({mode:'login', returnAuthor:requestedAuthor});
    return `<a class="button" href="pristup.html?${safe(params.toString())}">${t('Prijavi se da pratiš autora')}</a>`;
  }
  if (!followState || followState === 'own') return '';
  return `<button class="button" id="follow-author" type="button" aria-pressed="${followState === 'following'}">${t(followState === 'following' ? 'Prestani da pratiš' : 'Prati autora')}</button>`;
}

async function toggleAuthorFollow(button) {
  if (button.disabled) return;
  const feedback = find('#author-follow-status');
  const selected = followState !== 'following';
  button.disabled = true;
  feedback.textContent = '';
  try {
    const {response, result} = await saveFollowing(requestedAuthor, selected);
    if (!response.ok) {
      feedback.textContent = i18n.error(result.error);
      return;
    }
    followState = result.following ? 'following' : 'available';
    button.setAttribute('aria-pressed', String(result.following));
    button.textContent = t(result.following ? 'Prestani da pratiš' : 'Prati autora');
    feedback.textContent = t(result.following ? 'Pratiš ovog autora.' : 'Više ne pratiš ovog autora.');
  } catch {
    feedback.textContent = t('Praćenje trenutno nije dostupno.');
  } finally {
    button.disabled = false;
  }
}

function renderAuthorProfile(profile) {
  document.title = profile.name + ' — Synthune';
  const initials = profile.name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('').toLocaleUpperCase();
  find('#author-profile').innerHTML = `
    <div class="author-header">
      <div class="author-avatar">${profile.avatar ? `<img src="${safe(profile.avatar)}" alt="" width="176" height="176">`
        : `<span aria-hidden="true">${safe(initials)}</span>`}</div>
      <div class="author-info">
        <h1>${safe(profile.name)}</h1>
        ${profile.country ? `<p class="author-country">${safe(catalogFacet('country', profile.country).label)}</p>` : ''}
        ${profile.bio ? `<p class="author-bio">${safe(profile.bio)}</p>` : ''}
        <div class="author-share">${followControl()}<button class="button" id="copy-author" type="button">${t('Kopiraj link profila')}</button></div>
        <p class="author-action-status" id="author-follow-status" role="status"></p>
        <p class="author-action-status" id="author-copy-status" role="status"></p>
      </div>
    </div>
    <div class="author-releases"><h2>${t('Objavljene pesme')}</h2>
      ${catalog.length ? `<div class="releases">${catalog.map(track => trackCard(track)).join('')}</div>`
        : `<p>${t('Autor još nema objavljenih pesama.')}</p>`}
    </div>`;
  updatePlayer();
}
initializeCatalog();

function startHomepageCues() {
  const profiles = {
    hero: [10, 20, 40, 22, 62, 88, 46, 72, 96, 63, 39, 79, 50, 30, 16, 24, 12],
    chart: [14, 24, 32, 44, 39, 58, 48, 72, 66, 89, 77, 98]
  };
  document.querySelectorAll('[data-home-signal]').forEach(signal => {
    profiles[signal.dataset.homeSignal].forEach((height, index) => {
      const bar = document.createElement('i');
      bar.style.setProperty('--bar-height', height + '%');
      bar.style.setProperty('--bar-delay', (signal.dataset.homeSignal === 'chart' ? index * 36 : Math.abs(index - 6) * 62) + 'ms');
      signal.append(bar);
    });
  });

  if (!('IntersectionObserver' in window)) return;
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      entry.target.classList.toggle('cue-outside', !entry.isIntersecting);
    }
  });
  document.querySelectorAll('[data-home-cue]').forEach(cue => observer.observe(cue));
}

startHomepageCues();
