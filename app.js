const $ = selector => document.querySelector(selector);

const regions = catalogRegions;
const audio = $('#audio');
watchPlayback(audio, syncCardPlayback);
const trackListening = watchListening(audio, trackId => {
  document.querySelectorAll('[data-listen-count]').forEach(count => {
    if (count.dataset.listenCount === trackId) count.textContent = listenCountLabel(trackId);
  });
});
const dialog = $('#dialog');
const studioMenuToggle = $('#studio-menu-toggle');
function setStudioMenu(open) {
  studioMenuToggle.setAttribute('aria-expanded', String(open));
  studioMenuToggle.closest('.side').classList.toggle('studio-menu-open', open);
}
studioMenuToggle.addEventListener('click', () => setStudioMenu(studioMenuToggle.getAttribute('aria-expanded') !== 'true'));
studioMenuToggle.closest('.side').addEventListener('keydown', event => {
  if (event.key !== 'Escape' || studioMenuToggle.getAttribute('aria-expanded') !== 'true') return;
  setStudioMenu(false);
  studioMenuToggle.focus();
});
const studioDateFormat = new Intl.DateTimeFormat(i18n.locale, {dateStyle:'medium', timeStyle:'short', timeZone:'Europe/Belgrade'});
let tracks = demo.slice();
let myTracks = [];
let studioAccount;
let authorQuota = null;
let quotaUnavailable = false;
let quotaRequest;
let moderationTracks = [];
let moderationHistory = [];
let moderationState = 'idle';
let moderationView = 'queue';
let historyQuery = '';
let historyDecision = '';
let previewUrl;
let page = 'discover', region = '', queue = tracks, current, toastTimer;
let authorProfile;
let profileUnavailable = false;
let directAvatarUpload = false;
let googleAccountLinked;
let followedAuthors;
let playlists;
let activePlaylist;
let playlistLoading = false;
let playlistError = false;
let playlistBusy = false;
let playingPlaylist = false;
let followingUnavailable = false;
let loadingFollowing = false;
let notifications = null;
let notificationsUnavailable = false;
let notificationRequest;
let openingNotification = false;
let saved = new Set();
let catalogView = 'grid';
const chartPeriods = {week:'Ove nedelje', month:'Ovog meseca', year:'Ove godine'};
let chartPeriod = 'week';
let studioVotes = null;
let votePending = false;
try {
  if (localStorage.getItem('synthune-catalog-view') === 'list') catalogView = 'list';
} catch {}
const studioSeek = $('#seek');
mountWaveform(studioSeek);
try { saved = new Set(JSON.parse(localStorage.getItem('frekvencija-saved') || '[]')); } catch {}
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const byId = id => tracks.find(track => track.id === id) || myTracks.find(track => track.id === id);
const studioAuthor = track => track.author_id
  ? `<a class="studio-author-link" href="${escape(authorUrl(track.author_id))}">${escape(track.artist)}</a>` : escape(track.artist);
function notify(message) {
  clearTimeout(toastTimer);
  $('#toast').textContent = message;
  toastTimer = setTimeout(() => $('#toast').textContent = '', 3500);
}
function covers(track) {
  return track.cover || track.demo ? '<img alt="" src="'+escape(track.cover || 'cover-'+track.id+'.jpg')+'">' : '<canvas aria-hidden="true" data-art="'+escape(track.id)+'"></canvas>';
}
function paint() {
  document.querySelectorAll('canvas[data-art]').forEach(canvas => {
    const track = byId(canvas.dataset.art) || {a:'b7ed56',b:'617896',id:'7'};
    const w = canvas.width = 320, h = canvas.height = 320;
    const ctx = canvas.getContext('2d');
    const glow = ctx.createRadialGradient(w*.72,h*.42,2,w*.63,h*.5,w*.58);
    glow.addColorStop(0,'#'+track.b); glow.addColorStop(.38,'#'+track.a); glow.addColorStop(1,'#11121b');
    ctx.fillStyle=glow; ctx.fillRect(0,0,w,h);
    const mode = Number(track.id) % 3;
    ctx.globalCompositeOperation = 'screen';
    for(let row=0;row<42;row++){
      ctx.beginPath();
      ctx.strokeStyle = row%5===0 ? '#ffffffa0' : '#'+track.b+'90';
      ctx.lineWidth = row%5===0 ? 1.1 : .6;
      for(let col=0;col<=135;col++){
        const t=col/135;
        const angle=t*Math.PI*(mode===1?2:2.7);
        const radius=25+row*2.9;
        const ripple=Math.sin(angle*3+row*.15)*13+Math.cos(angle*5-row*.08)*9;
        const x= w*.5+Math.cos(angle)*(radius+ripple)+Math.sin(angle*2)*row*.5;
        const y= h*.52+Math.sin(angle)*(radius+ripple)*.85+Math.cos(angle*2.1)*row*.95;
        if(col===0)ctx.moveTo(x,y); else ctx.lineTo(x,y);
      }
      ctx.stroke();
    }
    ctx.globalCompositeOperation='source-over';
    for(let i=0;i<3000;i++){
      let x=(i*179.173)%w, y=(i*i*29.319)%h;
      ctx.fillStyle=i%2?'#ffffff19':'#00000024'; ctx.fillRect(x,y,1.6,1.3);
    }
  });
}
function matching(list) {
  const terms = catalogSearchTerms($('#search').value);
  return list.filter(track => trackMatchesCatalogSearch(track, terms));
}
function voteControl(track) {
  if (!studioVotes?.signedIn) return `<span class="vote-note">${t('Glasanje trenutno nije dostupno.')}</span>`;
  if (studioVotes.owned.includes(track.id)) return `<span class="vote-note">${t('Sopstvena pesma · glasanje nedostupno')}</span>`;
  const voted = studioVotes.voted.includes(track.id);
  const label = t(voted ? 'Povuci glas za' : 'Glasaj za') + ' ' + track.title;
  return `<button type="button" class="studio-vote" data-vote="${escape(track.id)}"
    aria-label="${escape(label)}" aria-pressed="${voted}">${t(voted ? 'Povuci glas' : 'Glasaj')}</button>`;
}

function voteSlot(track) {
  return `<div class="studio-vote-slot" data-vote-slot="${escape(track.id)}">${voteControl(track)}</div>`;
}

function renderCharts() {
  const entries = studioVotes?.charts[chartPeriod] ?? [];
  const rows = entries.map(({track, count}) => {
    const song = tracks.find(item => item.id === track);
    if (!song) return '';
    const id = escape(song.id);
    return `<li class="chart-row"><div>
      <div class="chart-cover">${covers(song)}</div>
      <div><button class="song" data-detail="${id}">${escape(song.title)}</button><p>${studioAuthor(song)}</p>
      <p>${new Intl.NumberFormat(i18n.locale).format(count)} ${t(count === 1 ? 'glas' : 'glasova')}</p></div>
      <button data-play="${id}" data-card-play aria-label="${escape(t('Pusti') + ' ' + song.title)}" aria-pressed="false">▶</button>
      ${voteSlot(song)}
    </div></li>`;
  }).join('');
  return `<section class="studio-charts"><h2>${t('Top-liste publike')}</h2><p>${t('Izbor publike po glasovima')}</p>
    <div class="filters" role="group" aria-label="${t('Period top-liste')}">
      ${Object.entries(chartPeriods).map(([key, label]) => `<button type="button" data-chart-period="${key}" aria-pressed="${key === chartPeriod}">${t(label)}</button>`).join('')}
    </div>
    ${rows ? `<ol class="chart-rows">${rows}</ol>` : `<p class="empty">${t(studioVotes ? 'Još nema glasova za ovaj period.' : 'Top-liste trenutno nisu dostupne.')}</p>
      ${studioVotes ? `<button type="button" class="studio-vote" data-page="discover">${t('Pronađi pesmu za glasanje')}</button>` : ''}`}
  </section>`;
}

async function submitStudioVote(button) {
  const track = byId(button.dataset.vote);
  if (votePending || !track || !studioVotes?.signedIn || studioVotes.owned.includes(track.id)) return;
  const selected = !studioVotes.voted.includes(track.id);
  const slot = button.closest('[data-vote-slot]');
  const feedback = button.closest('dialog')?.querySelector('.detail-vote-feedback');
  const showMessage = message => {
    if (feedback?.isConnected && dialog.open) feedback.textContent = message;
    else notify(message);
  };
  votePending = true;
  button.disabled = true;
  try {
    const {response, result} = await saveVote(track.id, selected);
    if (!response.ok) {
      showMessage(i18n.error(result.error));
      return;
    }
    studioVotes = result;
    const restoreFocus = document.activeElement === button || document.activeElement === document.body;
    if (page === 'charts') render();
    document.querySelectorAll('[data-vote-slot]').forEach(element => {
      if (element.dataset.voteSlot === track.id) element.innerHTML = voteControl(track);
    });
    if (restoreFocus) {
      const updated = slot.isConnected ? slot.querySelector('[data-vote]')
        : $(`#view [data-vote="${CSS.escape(track.id)}"]`) || $('[data-chart-period][aria-pressed="true"]');
      updated?.focus({preventScroll:true});
    }
    showMessage(t(selected ? 'Glas je sačuvan.' : 'Glas je povučen.'));
  } catch { showMessage(t('Glasanje trenutno nije dostupno.')); }
  finally {
    votePending = false;
    button.disabled = false;
  }
}

function card(track) {
  const id = escape(track.id);
  const liked = saved.has(track.id);
  return `<article class="card">
    <div class="art">${covers(track)}<button class="primary" aria-label="${t('Pusti')} ${escape(track.title)}" data-play="${id}" data-card-play aria-pressed="false">▶</button></div>
    <div class="track-info"><button class="song" data-detail="${id}">${escape(track.title)}</button><p>${studioAuthor(track)}</p>${playlistAddButton(track)}</div>
    <div class="meta"><span>${escape(catalogFacet('country', track.country).label)} <b>·</b> ${escape(catalogFacet('genre', track.genre).label)}</span></div>
    <button class="favorite ${liked ? 'liked' : ''}" aria-label="${t('Omiljeno')}" aria-pressed="${liked}" data-like="${id}">${liked ? '♥' : '♡'}</button>
    ${voteSlot(track)}
  </article>`;
}
function viewControls() {
  return `<div class="view-control" role="group" aria-label="${t('Prikaz kataloga')}">
    <button data-view="grid" type="button" aria-label="${t('Prikaz u mreži')}" title="${t('Prikaz u mreži')}" aria-pressed="${catalogView === 'grid'}"><span class="view-icon view-icon-grid" aria-hidden="true"></span></button>
    <button data-view="list" type="button" aria-label="${t('Prikaz u listi')}" title="${t('Prikaz u listi')}" aria-pressed="${catalogView === 'list'}"><span class="view-icon view-icon-list" aria-hidden="true"></span></button>
  </div>`;
}

function render() {
  document.querySelectorAll('[data-page]').forEach(button => button.setAttribute('aria-current',button.dataset.page===page));
  const activeMenuItem = $('#studio-menu [aria-current="true"]');
  $('#studio-menu-current').textContent = activeMenuItem ? t(activeMenuItem.children[1].textContent) : '';
  let list = matching(page==='saved'? tracks.filter(t=>saved.has(t.id)):tracks);
  let html = '';
  if(page==='discover' && !$('#search').value.trim()){
    html += `<section class="studio-banner">
      <div class="mix-image">${covers(demo[1])}</div>
      <div class="mix-copy"><h1>${t('Oko sveta')}</h1><p>${t('Pretraži katalog ili pokreni miks iz različitih zemalja.')}</p>
      <button class="primary" data-tour>${t('▶ Pokreni miks')}</button></div>
    </section>`;
  }
  if(page==='moderation'){
    html += renderModeration();
  } else if (page === 'notifications') {
    html += renderNotifications();
  } else if (page === 'profile') {
    html += renderProfileEditor();
  } else if (page === 'following') {
    html += renderFollowing();
  } else if (page === 'playlists') {
    html += renderPlaylists();
  } else if(page==='mine'){
    html += renderMyTracks();
  } else if (page === 'plans') {
    html += renderPlans();
  } else if(page==='charts'){
    html += renderCharts();
  } else {
    const title = page==='saved'?t('Omiljene pesme'):page==='world'?t('Oko sveta'):$('#search').value.trim()?t('Rezultati pretrage'):t('Otkrij pesme');
    html += '<div class="heading catalog-heading"><h2>'+title+'</h2><div class="catalog-actions">'
      +(page==='world'?'<button class="primary" data-tour>' + t('▶ Pokreni miks') + '</button>':'')+viewControls()+'</div></div>';
    if(page!=='saved'){
      html += '<div class="filters" aria-label="Region">'+['',...regions.filter(r=>tracks.some(t=>t.region===r))].map(r=>'<button aria-pressed="'+(region===r)+'" class="'+(region===r?'primary':'')+'" data-region="'+r+'">'+(r?t(r):t('Svi regioni'))+'</button>').join('')+'</div>';
      if(region) list=list.filter(t=>t.region===region);
    }
    html += list.length?'<div class="grid studio-grid" data-layout="'+catalogView+'">'+list.map(card).join('')+'</div>':'<p class="empty">'+(page==='saved'?t('Sačuvaj pesmu pritiskom na srce.'):t('Nema pesama za izabranu pretragu.'))+'</p>';
  }
  $('#view').innerHTML=html;
  syncCardPlayback();
  paint();
}
function syncCardPlayback() {
  document.querySelectorAll('[data-card-play]').forEach(button => {
    const track = byId(button.dataset.play);
    const selected = track === current && !audio.paused && !audio.ended;
    button.textContent = selected ? 'Ⅱ' : '▶';
    button.ariaLabel = t(selected ? 'Pauziraj' : 'Pusti') + ' ' + track.title;
    button.setAttribute('aria-pressed', String(selected));
  });
}
function setTrack(track, play=false) {
  if(!track) return;
  if(current?.id!==track.id){
    current=track;
    trackListening(track.id);
    audio.src=track.src;
    $('#playing').innerHTML=covers(track)+'<div><strong>'+escape(track.title)+'</strong><span>'+escape(track.artist)+'</span></div>';
  }
  renderSession();
  if (play) $('#track-preview')?.pause();
  if(play) audio.play().catch(()=>notify(t('Zvuk trenutno nije dostupan.')));
}
function renderSession() {
  if (!current) return;
  const panel = $('#session-panel');
  panel.hidden = false;
  $('#session-track').innerHTML = `<div class="session-art">${covers(current)}</div>
    <button class="song" data-detail="${escape(current.id)}">${escape(current.title)}</button>
    <p>${studioAuthor(current)}</p>${playlistAddButton(current)}`;
  const index = queue.findIndex(track => track.id === current.id);
  const upcoming = index < 0 ? queue : playingPlaylist ? queue.slice(index + 1) : queue.slice(index + 1).concat(queue.slice(0, index));
  $('#queue-list').innerHTML = upcoming.slice(0, 4).map(track => `<li>
    <button data-queue-play="${escape(track.id)}">
      ${covers(track)} <span><strong>${escape(track.title)}</strong><small>${escape(track.artist)}</small></span><span class="queue-play" aria-hidden="true">▶</span>
    </button></li>`).join('');
  $('.queue-section').hidden = upcoming.length === 0;
  paint();
}
function step(direction) {
  if(!queue.length) return;
  const index=queue.findIndex(t=>t.id===current?.id);
  if (playingPlaylist) {
    const next = queue[index + direction];
    if (next) setTrack(next, true);
    return;
  }
  setTrack(queue[(index+direction+queue.length)%queue.length],true);
}
function clock(seconds) {
  return Number.isFinite(seconds)?Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0'):'0:00';
}
function updatePlayer(){
  $('#elapsed').textContent=clock(audio.currentTime);
  $('#total').textContent=clock(audio.duration);
  const progress = audio.duration ? 100*audio.currentTime/audio.duration : 0;
  setWaveformProgress(studioSeek, progress);
  $('#toggle').textContent=audio.paused?'▶':'❚❚';
  $('#toggle').ariaLabel=audio.paused?t('Pusti'):t('Pauziraj');
}
['timeupdate','loadedmetadata','play','pause','emptied'].forEach(event=>audio.addEventListener(event,updatePlayer));
audio.addEventListener('ended',()=>step(1));
$('#toggle').onclick=()=>audio.paused?setTrack(current||tracks[0],true):audio.pause();
$('#prev').onclick=()=>step(-1);
$('#next').onclick=()=>step(1);
studioSeek.oninput = ({target}) => {
  if (!Number.isFinite(audio.duration)) return;
  const progress = Number(target.value);
  audio.currentTime = audio.duration * progress / 100;
  setWaveformProgress(studioSeek, progress);
};
$('#volume').oninput=({target})=>audio.volume=Number(target.value);
audio.volume=.7;
$('#search').oninput=()=>{page='discover';region='';render();};
function clearPreview() {
  $('#track-preview')?.pause();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = undefined;
}
dialog.addEventListener('close', clearPreview);
function openDialog(html){
  clearPreview();
  dialog.innerHTML=html;
  if(!dialog.open)dialog.showModal();
}
function closeButton(){return '<button type="button" data-close aria-label="' + t('Zatvori') + '">✕</button>';}
function detail(track) {
  const metadata = ['country', 'language', 'genre'].map(field => catalogFacet(field, track[field]).label)
    .filter(Boolean).map(escape).join(' · ');
  const fallback = track.demo ? t('Demonstracioni instrumental za pregled plejera.') : t('Autor nije dodao belešku o nastanku pesme.');
  openDialog(`<div class="heading"><h2>${escape(track.title)}</h2>${closeButton()}</div>
    <p>${studioAuthor(track)}${metadata ? ' · ' + metadata : ''}</p><p>${escape(track.note || fallback)}</p>
    <p data-listen-count="${escape(track.id)}" role="status">${listenCountLabel(track.id)}</p>
    <div class="detail-actions"><button class="primary" data-play="${escape(track.id)}">${t('▶ Pusti pesmu')}</button>${playlistAddButton(track)}
    ${voteSlot(track)}</div><p class="detail-vote-feedback" role="status"></p>`);
}
const trackStatuses = {
  draft:'Nacrt', pending:'Čeka pregled', changes:'Potrebne izmene', rejected:'Odbijeno',
  published:'Objavljeno', withdrawn:'Povučeno', hidden:'Sakriveno moderacijom'
};
const editableStatuses = new Set(['draft','changes','withdrawn']);
const guidelines = [
  'Objavljuj muziku koja je nastala uz pomoć AI. U opisu navedi alat ako ga znaš i šta si sam uradio.',
  'Otpremi čujan i ispravan audio. Koristi tačan naslov, podatke i odgovarajući omot.',
  'Objavljuj samo audio, omot i glasove za koje imaš dozvolu. Zabranjeni su spam, lažno predstavljanje i uznemiravanje.',
  'Pesma ostaje privatna do odobrenja. Možeš imati najviše tri pesme na čekanju.'
];

function quotaLabel() {
  if (!authorQuota) return '';
  const quota = authorQuota;
  const number = new Intl.NumberFormat(i18n.locale,{maximumFractionDigits:1});
  const space = quota.byteLimit === 1000000000 ? '1 GB' : number.format(quota.byteLimit / 1000000) + ' MB';
  return t('{plan} · {count} od {limit} mesta · {used} od {space}')
    .replace('{plan}',quota.plan === 'pro' ? 'Synthune Pro' : t('Besplatni'))
    .replace('{count}',number.format(quota.tracks)).replace('{limit}',number.format(quota.trackLimit))
    .replace('{used}',number.format(quota.bytes / 1000000) + ' MB').replace('{space}',space);
}

async function refreshTrackQuota() {
  quotaRequest?.abort();
  const request = quotaRequest = new AbortController();
  quotaUnavailable = false;
  updateQuotaDisplay();
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15000)]);
    const response = await fetch('/api/track-upload?quota=1', {cache:'no-store', signal});
    if (!response.ok) throw new Error();
    const {quota} = await response.json();
    if (!quota) throw new Error();
    if (quotaRequest === request) authorQuota = quota;
  } catch {
    if (quotaRequest === request) {
      authorQuota = null;
      quotaUnavailable = true;
    }
  } finally {
    if (quotaRequest === request) {
      quotaRequest = undefined;
      updateQuotaDisplay();
    }
  }
}

function updateQuotaDisplay() {
  const usage = $('[data-plan-usage]');
  if (usage) usage.innerHTML = renderPlanUsage();
  for (const element of document.querySelectorAll('[data-track-quota]')) {
    element.textContent = quotaLabel();
    element.hidden = !authorQuota;
  }
  const newForm = $('#uploadForm[data-new]');
  if (newForm) {
    const full = authorQuota && authorQuota.tracks >= authorQuota.trackLimit;
    newForm.hidden = Boolean(full);
    $('#track-limit-message').hidden = !full;
  }
  const remove = $('#uploadForm [value="delete"]');
  if (remove && authorQuota) remove.hidden = false;
}

function renderPlanUsage() {
  if (quotaUnavailable) {
    return `<p role="status">${t('Potrošnja paketa trenutno nije dostupna.')}</p>
      <button type="button" data-retry-quota>${t('Pokušaj ponovo')}</button>`;
  }
  if (!authorQuota) return `<p role="status">${t('Učitavanje potrošnje…')}</p>`;

  const {plan,tracks,trackLimit,bytes,byteLimit} = authorQuota;
  const number = new Intl.NumberFormat(i18n.locale,{maximumFractionDigits:1});
  const size = amount => amount === 1000000000 ? '1 GB' : `${number.format(amount / 1000000)} MB`;
  const metric = (label, value, max, used, limit) => `<div class="plan-metric">
    <label><span>${t(label)}</span><strong>${used} / ${limit}</strong>
      <meter min="0" max="${max}" value="${Math.min(value,max)}"></meter>
    </label></div>`;
  return `<p class="plan-name">${plan === 'pro' ? 'Synthune Pro' : t('Besplatni')}</p>
    <div class="plan-metrics">
      ${metric('Pesme',tracks,trackLimit,number.format(tracks),number.format(trackLimit))}
      ${metric('Prostor za audio i omote',bytes,byteLimit,size(bytes),size(byteLimit))}
    </div>`;
}

function planUsagePanel(showLink = false) {
  return `<section class="plan-panel" aria-labelledby="current-plan-title">
    <div class="plan-panel-header"><h2 id="current-plan-title">${t('Tvoj paket')}</h2>
      ${showLink ? `<button type="button" data-page="plans">${t('Paketi i naplata')}</button>` : ''}</div>
    <div class="plan-usage" data-plan-usage>${renderPlanUsage()}</div></section>`;
}

function renderPlans() {
  return `<section class="author-dashboard artist-plans">
    <div class="heading"><h1 tabindex="-1">${t('Paketi i naplata')}</h1></div>
    ${planUsagePanel()}
    <section aria-labelledby="studio-plans-title">
      <h2 id="studio-plans-title">${t('Paketi za autore')}</h2>
      <div class="studio-plan-grid">
        <article class="plan-panel"><h3>${t('Besplatni')}</h3><p class="plan-price">0 €</p>
          <p>${t('Do 3 pesme ukupno i 150 MB za audio i omote.')}</p></article>
        <article class="plan-panel studio-plan-pro"><h3>Synthune Pro</h3><p class="plan-price">${t('7 € mesečno')}</p>
          <p>${t('Do 20 pesama ukupno i 1 GB za audio i omote.')}</p></article>
      </div>
      <p>${t('Nacrti, pesme na pregledu i objavljene pesme zauzimaju prostor dok se fajlovi čuvaju. Glasanje i moderacija imaju ista pravila za oba paketa.')}</p>
    </section>
    <section class="plan-panel" aria-labelledby="studio-billing-title">
      <h2 id="studio-billing-title">${t('Naplata')}</h2><p>${t('Pro pretplata i plaćanje još nisu dostupni.')}</p>
    </section>
  </section>`;
}

function renderMyTracks() {
  const monthlyVotes = new Map(studioVotes?.charts?.month.map(entry => [entry.track, entry.count]));
  const number = new Intl.NumberFormat(i18n.locale);
  const items = myTracks.map(track => `<article class="my-track">
    <div class="my-cover">${covers(track)}</div>
    <div><strong>${escape(track.title)}</strong><p class="track-status" data-status="${escape(track.status)}">${t(trackStatuses[track.status])}</p>
      ${track.status === 'published' ? `<div class="track-metrics"><p data-listen-count="${escape(track.id)}">${listenCountLabel(track.id)}</p>
        ${studioVotes ? `<p>${escape(t('Glasovi ovog meseca: {count}').replace('{count}',number.format(monthlyVotes.get(track.id) ?? 0)))}</p>` : ''}</div>` : ''}
      ${track.status === 'pending' ? `<p class="track-next-step">${t('Pesma će biti vidljiva u katalogu kada je moderator odobri.')}</p>` : ''}
      ${track.review_note ? `<div class="track-review"><strong>${t('Obrazloženje moderatora')}</strong><p>${escape(track.review_note)}</p></div>` : ''}</div>
    <div class="my-track-actions">
      ${track.status === 'published' ? `<button class="primary" type="button" data-share-track="${escape(track.id)}">${t('Podeli pesmu')}</button>` : ''}
      ${track.status === 'published' ? `<button type="button" data-track-stats="${escape(track.id)}"
        aria-label="${escape(t('Statistika') + ' · ' + track.title)}">${t('Statistika')}</button>` : ''}
      <button type="button" ${track.status === 'changes' || track.status === 'draft' ? 'class="primary"' : ''} data-edit-track="${escape(track.id)}">${t(track.status === 'changes' ? 'Uredi i pošalji ponovo' : track.status === 'draft' ? 'Nastavi nacrt' : editableStatuses.has(track.status) ? 'Uredi' : 'Otvori pesmu')}</button>
      ${track.status === 'published' ? `<a href="${escape(trackUrl(track.id))}">${t('Javna stranica')}</a>` : ''}
    </div></article>`).join('');
  const name = studioAccount?.name || '';
  const avatarUrl = studioAccount?.avatar;
  const avatar = typeof avatarUrl === 'string' && /^\/media\/authors\/[a-f0-9]{32}\/avatar(?:\?v=[a-zA-Z0-9_-]+)?$/.test(avatarUrl)
    ? `<img src="${escape(avatarUrl)}" alt="">` : `<span aria-hidden="true">${escape(Array.from(name.trim())[0] || 'S')}</span>`;
  const summary = [['Sve pesme',myTracks.length],['Objavljene pesme',myTracks.filter(track => track.status === 'published').length],
    ['Na pregledu',myTracks.filter(track => track.status === 'pending').length],['Nacrti',myTracks.filter(track => track.status === 'draft').length]];
  return `<section class="author-dashboard puls-dashboard">
    <div class="puls-dashboard-heading"><div class="puls-studio-avatar">${avatar}</div>
      <div><p>${escape(name)}</p><h1>${t('Moje pesme')}</h1></div>
      <button type="button" data-page="profile">${t('Moj profil')} ↗</button>
    </div>
    <div class="puls-studio-publish"><figure><img src="/puls-music.jpg" alt=""><div class="puls-studio-avatar">${avatar}</div></figure>
      <div><h2>${t('Nova pesma')}</h2><p>${t('Pesma će biti vidljiva u katalogu kada je moderator odobri.')}</p>
        <button class="primary" data-new-track>＋ ${t('Nova pesma')}</button></div>
    </div>
    <div class="puls-studio-metrics">${summary.map(([label,count])=>`<div><p>${t(label)}</p><strong>${number.format(count)}</strong></div>`).join('')}</div>
    <div class="puls-studio-recent">${planUsagePanel(true)}<div><h2>${t('Moje pesme')}</h2>
      ${items || `<p class="empty">${t('Tvoje pesme i nacrti će se pojaviti ovde.')}</p>`}</div></div></section>`;
}

function sharePublishedTrack(track) {
  const url = new URL(trackUrl(track.id), location.href);
  openDialog(`<div class="heading"><h2>${t('Podeli pesmu')}</h2>${closeButton()}</div>
    <p>${escape(track.title)}</p>
    <label>${t('Javna stranica')}<input id="track-share-url" readonly value="${escape(url.href)}"></label>
    <button class="primary" id="copy-track-share" type="button">${t('Kopiraj link')}</button>
    <p id="track-share-status" role="status"></p>`);
  const field = $('#track-share-url');
  $('#copy-track-share').onclick = async () => {
    const status = $('#track-share-status');
    try {
      await navigator.clipboard.writeText(field.value);
      status.textContent = t('Link je kopiran.');
    } catch {
      field.focus();
      field.select();
      status.textContent = t('Kopiraj označeni link.');
    }
  };
}

function renderTrackStats(stats) {
  const number = new Intl.NumberFormat(i18n.locale);
  const shortDate = new Intl.DateTimeFormat(i18n.locale, {day:'numeric', month:'numeric', timeZone:'UTC'});
  const longDate = new Intl.DateTimeFormat(i18n.locale, {dateStyle:'medium', timeZone:'UTC'});
  const points = stats.daily.map(day => ({...day, date:new Date(day.day + 'T00:00:00Z')}));
  const peak = Math.max(1, ...points.map(day => day.listeners));
  const bars = points.map((day, index) => `
    <div class="stats-day" title="${escape(longDate.format(day.date) + ' · ' + number.format(day.listeners))}">
      <div class="stats-bar" data-zero="${day.listeners === 0}" style="height:${100 * day.listeners / peak}%"></div>
      ${points.length === 7 || index === points.length - 1 || index % 6 === 0
        ? `<span class="stats-tick">${escape(shortDate.format(day.date))}</span>` : ''}
    </div>`).join('');
  const table = points.map(day => `<tr><td>${escape(longDate.format(day.date))}</td><td>${number.format(day.listeners)}</td></tr>`).join('');
  return `<dl class="stats-metrics">
      <div><dt>${t('Jedinstveni slušaoci')}</dt><dd>${number.format(stats.listeners)}</dd></div>
      <div><dt>${t('Aktivni glasovi')}</dt><dd>${number.format(stats.votes)}</dd></div>
    </dl>
    <h3 id="stats-chart-title">${t('Jedinstveni slušaoci po danu')}</h3>
    <div class="stats-chart" aria-hidden="true">
      <div class="stats-scale"><span>${number.format(peak)}</span><span>0</span></div>
      <div class="stats-bars" style="--days:${points.length}">${bars}</div>
    </div>
    <details class="stats-daily"><summary>${t('Dnevni podaci')}</summary>
      <table aria-labelledby="stats-chart-title"><thead><tr><th scope="col">${t('Datum')}</th><th scope="col">${t('Jedinstveni slušaoci')}</th></tr></thead>
        <tbody>${table}</tbody></table>
    </details>
    <p class="stats-note">${t('Isti slušalac se računa jednom u zbiru za period i jednom za svaki dan kada je slušao. Glasovi su dati u izabranom periodu i još važe.')}</p>`;
}

function openTrackStats(track) {
  openDialog(`<section class="track-stats" aria-labelledby="stats-title">
    <div class="heading"><h2 id="stats-title">${t('Statistika')}</h2>${closeButton()}</div>
    <p class="stats-track-name">${escape(track.title)}</p>
    <div class="filters stats-period" role="group" aria-label="${t('Period statistike')}">
      <button type="button" data-stats-days="7" aria-pressed="true">${t('7 dana')}</button>
      <button type="button" data-stats-days="30" aria-pressed="false">${t('30 dana')}</button>
    </div>
    <p class="stats-status" role="status"></p>
    <div class="stats-content"></div>
  </section>`);
  const panel = dialog.querySelector('.track-stats');
  const status = panel.querySelector('.stats-status');
  const content = panel.querySelector('.stats-content');
  const periods = [...panel.querySelectorAll('[data-stats-days]')];
  let pending;
  async function load(days) {
    pending?.abort();
    pending = new AbortController();
    const {signal} = pending;
    periods.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.statsDays === days)));
    status.textContent = t('Učitavanje…');
    content.innerHTML = '';
    content.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch('/api/my-tracks/' + encodeURIComponent(track.id) + '/stats?days=' + days, {signal});
      const payload = await response.json();
      if (signal.aborted || !panel.isConnected || !dialog.open) return;
      if (!response.ok) {
        status.textContent = i18n.error(payload.error);
        return;
      }
      content.innerHTML = renderTrackStats(payload);
      status.textContent = '';
    } catch {
      if (!signal.aborted) status.textContent = t('Statistika trenutno nije dostupna.');
    } finally {
      if (!signal.aborted) content.removeAttribute('aria-busy');
    }
  }
  periods.forEach(button => { button.onclick = () => load(button.dataset.statsDays); });
  dialog.addEventListener('close', () => pending?.abort(), {once:true});
  load('7');
}

function renderProfileEditor() {
  const profile = authorProfile;
  const content = !profile ? `<p class="empty" role="status">${t(profileUnavailable ? 'Profil autora trenutno nije dostupan.' : 'Učitavanje…')}</p>`
    : `<div class="profile-studio-card">
      <header class="profile-studio-header">
        ${profile.avatar ? `<img src="${escape(profile.avatar)}" width="76" height="76" alt="">`
          : `<span class="profile-initial" aria-hidden="true">${escape(Array.from(profile.name.trim())[0]?.toLocaleUpperCase())}</span>`}
        <div><h2>${escape(profile.name)}</h2>
        ${profile.public ? `<div class="profile-links"><a href="${escape(authorUrl(profile.id))}" target="_blank" rel="noopener">${t('Otvori javni profil')}</a>
          <button type="button" data-copy-profile>${t('Kopiraj link profila')}</button></div>` : ''}</div>
      </header>
      <form id="profile-form">
        <div class="field-row">
          <label>${t('Zemlja autora')}<input name="country" value="${escape(profile.country)}" maxlength="60" autocomplete="country-name"></label>
          <label>${t('Profilna slika')}<input name="avatar" type="file" accept="image/png,image/jpeg,image/webp"></label>
        </div>
        <label>${t('Opis profila')}<textarea name="bio" maxlength="400" rows="4">${escape(profile.bio)}</textarea></label>
        ${profile.avatar ? `<label class="check"><input name="remove_avatar" type="checkbox">${t('Ukloni profilnu sliku')}</label>` : ''}
        <p>${t('JPG, PNG ili WebP, do 5 MB. Podaci koje sačuvaš na profilu biće javni.')}</p>
        <button class="primary" type="submit">${t('Sačuvaj profil')}</button>
        <p id="profile-status" role="status"></p>
      </form>
    </div>`;
  const googleAccount = googleAccountLinked === undefined ? '' : `
    <div class="profile-studio-card google-account">
      ${googleAccountLinked ? `<p>${t('Google nalog je povezan.')}</p>` :
        `<form action="/api/auth/google/start?intent=link" method="post">
          <button class="primary" type="submit">${t('Poveži Google nalog')}</button>
        </form>`}
    </div>`;
  return `<section class="author-dashboard"><div class="heading"><h1>${t('Moj profil')}</h1></div>${content}${googleAccount}</section>`;
}

async function loadProfile() {
  try {
    const response = await fetch('/api/my-profile');
    if (!response.ok) throw new Error();
    const data = await response.json();
    authorProfile = data.profile;
    directAvatarUpload = data.directAvatarUpload === true;
    profileUnavailable = false;
  } catch {
    profileUnavailable = true;
  }
  if (page === 'profile') render();
}

async function saveAuthorProfile(event) {
  event.preventDefault();
  const form = event.target;
  const submit = form.querySelector('button[type="submit"]');
  if (submit.disabled) return;
  const feedback = form.querySelector('#profile-status');
  submit.disabled = true;
  feedback.textContent = '';
  try {
    const fields = new FormData(form);
    if (directAvatarUpload) {
      const {country,bio,avatar,remove_avatar:removeAvatar} = Object.fromEntries(fields);
      const payload = {country,bio,removeAvatar};
      if (avatar?.size) {
        payload.avatar = {size:avatar.size,type:uploadFileType(avatar)};
        const {token,upload} = await sendUploadMetadata('/api/my-profile',payload,'prepare');
        await uploadFile(avatar,upload);
        payload.token = token;
      }
      authorProfile = (await sendUploadMetadata('/api/my-profile',payload,'save')).profile;
    } else {
      const response = await fetch('/api/my-profile', {method:'POST',body:fields});
      const data = await response.json();
      if (!response.ok) throw new Error(i18n.error(data.error));
      authorProfile = data.profile;
    }
    accountMenu.refresh();
    if (form.isConnected) {
      render();
      $('#profile-form button[type="submit"]')?.focus({preventScroll:true});
    }
    notify(t('Profil je sačuvan.'));
  } catch (error) {
    feedback.textContent = error instanceof SyntaxError ? t('Profil autora trenutno nije dostupan.') : error.message;
  } finally {
    submit.disabled = false;
  }
}

function renderFollowing() {
  let content = '';
  if (followingUnavailable) {
    content = `<p class="empty">${t('Praćenje trenutno nije dostupno.')}</p>`;
  } else if (!followedAuthors) {
    content = `<p class="empty" role="status">${t('Učitavanje…')}</p>`;
  } else if (!followedAuthors.length) {
    content = `<p class="empty">${t('Još ne pratiš nijednog autora.')}</p>
      <a class="studio-author-link" href="${i18n.homePath()}#slusaj">${t('Istraži katalog')}</a>`;
  } else {
    content = `<ul class="following-list">${followedAuthors.map(author => `<li class="my-track">
      <div class="following-avatar">${author.avatar ? `<img src="${escape(author.avatar)}" alt="" width="49" height="49">`
        : `<span aria-hidden="true">${escape(Array.from(author.name.trim())[0]?.toLocaleUpperCase())}</span>`}</div>
      <div>${author.public ? `<a class="studio-author-link" href="${escape(authorUrl(author.id))}">${escape(author.name)}</a>`
        : `<strong>${escape(author.name)}</strong><p>${t('Profil trenutno nije javan.')}</p>`}
      ${author.country ? `<p>${escape(catalogFacet('country', author.country).label)}</p>` : ''}</div>
      <div class="my-track-actions"><button type="button" data-unfollow="${escape(author.id)}"
        aria-label="${escape(t('Prestani da pratiš') + ' ' + author.name)}">${t('Prestani da pratiš')}</button></div>
    </li>`).join('')}</ul>`;
  }
  return `<section class="author-dashboard"><div class="heading"><h1 tabindex="-1" id="following-heading">${t('Autori koje pratim')}</h1></div>${content}</section>`;
}

function renderPlaylists() {
  const heading = `<div class="heading"><h1>${t('Plejliste')}</h1></div>`;
  if (!playlists) return `<section class="author-dashboard">${heading}<p class="empty" role="status">${t(playlistError ? 'Plejliste trenutno nisu dostupne.' : 'Učitavanje…')}</p></section>`;
  const selected = playlists.find(list => list.id === activePlaylist) || playlists[0];
  const create = `<form id="create-playlist" data-playlist-id="${playlistId()}">
    <label>${t('Naziv nove plejliste')}<input name="name" required maxlength="80"></label>
    <button class="primary" type="submit">${t('Napravi plejlistu')}</button></form>`;
  let contents = `<p>${t('Još nemaš plejlisti.')}</p>`;
  if (selected) {
    activePlaylist = selected.id;
    const list = playlists.map(item => `<button type="button" data-select-playlist="${item.id}" aria-pressed="${item === selected}">
      <span>${escape(item.name)}</span><small>${item.tracks.length}</small></button>`).join('');
    const rows = selected.tracks.map((id, index) => {
      const track = tracks.find(item => item.id === id);
      const name = track?.title || t('Pesma više nije javno dostupna.');
      return `<li class="playlist-row">
        <div>${track ? `<button class="playlist-track-title" type="button" data-play-list-track="${id}">${escape(name)}</button>
          <p>${studioAuthor(track)}</p>` : `<p>${escape(name)}</p>`}</div>
        <div class="playlist-row-actions">
          <button type="button" data-move-playlist="-1" data-item="${id}" ${index === 0 ? 'disabled' : ''} aria-label="${escape(t('Pomeri gore') + ' · ' + name)}">↑</button>
          <button type="button" data-move-playlist="1" data-item="${id}" ${index === selected.tracks.length - 1 ? 'disabled' : ''} aria-label="${escape(t('Pomeri dole') + ' · ' + name)}">↓</button>
          <button type="button" data-remove-playlist="${id}" aria-label="${escape(t('Ukloni iz plejliste') + ' · ' + name)}">×</button>
        </div>
      </li>`;
    }).join('');
    contents = `<div class="playlist-board">
      <div class="playlist-list" role="group" aria-label="${t('Plejliste')}">${list}</div>
      <section class="playlist-current">
        <div class="heading"><h2>${escape(selected.name)}</h2><button type="button" class="primary" data-play-list
          ${selected.tracks.some(id => tracks.some(track => track.id === id)) ? '' : 'disabled'}>${t('Pusti plejlistu')}</button></div>
        ${rows ? `<ol class="playlist-items">${rows}</ol>` : `<p>${t('Dodaj pesme iz kataloga ili radija.')}</p>`}
        <div class="playlist-sharing">
          <p>${t(selected.share ? 'Svako ko ima link može da sluša ovu plejlistu.' : 'Plejlista je privatna. Uključi deljenje da bi drugi mogli da je slušaju preko linka.')}</p>
          ${selected.share ? `<label>${t('Link za deljenje')}<input id="playlist-share-url" type="url" readonly
            value="${escape(new URL(sharedPlaylistUrl(selected.share), location.href).href)}"></label>
            <div class="playlist-share-actions">
              <button type="button" data-copy-playlist>${t('Kopiraj link')}</button>
              <a href="${escape(sharedPlaylistUrl(selected.share))}" target="_blank" rel="noopener">${t('Otvori deljenu plejlistu')}</a>
            </div>` : ''}
          <button type="button" data-share-playlist="${selected.share ? 'off' : 'on'}">${t(selected.share ? 'Isključi deljenje' : 'Uključi deljenje')}</button>
        </div>
      </section></div>`;
  }
  return `<section class="author-dashboard">${heading}${create}${contents}</section>`;
}

function keepPlaylists(result) {
  playlists = result.playlists;
  if (result.playlist) activePlaylist = result.playlist;
  playlistError = false;
  if (page === 'playlists') render();
}

async function loadPlaylists() {
  if (playlistLoading || playlistBusy) return;
  playlistLoading = true;
  try {
    const {response, result} = await playlistRequest();
    if (!response.ok) throw new Error();
    keepPlaylists(result);
  } catch {
    playlistError = true;
    if (page === 'playlists') render();
  } finally {
    playlistLoading = false;
  }
}

async function changePlaylist(payload, button) {
  if (playlistBusy || playlistLoading) return;
  playlistBusy = true;
  button.disabled = true;
  try {
    const {response, result} = await playlistRequest(payload);
    if (!response.ok) {
      notify(i18n.error(result.error));
      return;
    }
    keepPlaylists(result);
    if (page === 'playlists') {
      const selector = payload.action === 'move'
        ? `[data-item="${CSS.escape(payload.track)}"][data-move-playlist]:not(:disabled)`
        : payload.action === 'share' ? '[data-share-playlist]' : `[data-select-playlist="${CSS.escape(result.playlist)}"]`;
      ($(selector) || $('[data-play-list]'))?.focus({preventScroll:true});
    }
    if (payload.action === 'create') notify(t('Plejlista je napravljena.'));
    if (payload.action === 'share') notify(t(payload.enabled ? 'Deljenje je uključeno.' : 'Deljenje je isključeno.'));
  } catch {
    notify(t('Plejliste trenutno nisu dostupne.'));
  } finally {
    playlistBusy = false;
    button.disabled = false;
  }
}

async function copyPlaylistLink() {
  const field = $('#playlist-share-url');
  if (!field) return;
  try {
    await navigator.clipboard.writeText(field.value);
    notify(t('Link je kopiran.'));
  } catch {
    field.focus();
    field.select();
    notify(t('Kopiraj označeni link.'));
  }
}

function playPlaylist(id) {
  const selected = playlists?.find(list => list.id === activePlaylist);
  if (!selected) return;
  const songs = selected.tracks.map(trackId => tracks.find(track => track.id === trackId)).filter(Boolean);
  const first = id ? songs.find(track => track.id === id) : songs[0];
  if (!first) return;
  queue = songs;
  playingPlaylist = true;
  if (current?.id === first.id) audio.currentTime = 0;
  setTrack(first, true);
}

async function loadFollowing() {
  if (loadingFollowing) return;
  loadingFollowing = true;
  try {
    const response = await fetch('/api/following');
    if (!response.ok) throw new Error();
    followedAuthors = (await response.json()).authors;
    followingUnavailable = false;
  } catch {
    followingUnavailable = true;
  } finally {
    loadingFollowing = false;
    if (page === 'following') render();
  }
}

async function unfollowFromStudio(button) {
  const id = button.dataset.unfollow;
  button.disabled = true;
  try {
    const {response, result} = await saveFollowing(id, false);
    if (!response.ok) {
      notify(i18n.error(result.error));
      return;
    }
    followedAuthors = followedAuthors.filter(author => author.id !== id);
    if (page === 'following') {
      render();
      ($('#view [data-unfollow]') || $('#following-heading'))?.focus({preventScroll:true});
    }
    notify(t('Više ne pratiš ovog autora.'));
  } catch {
    notify(t('Praćenje trenutno nije dostupno.'));
  } finally {
    button.disabled = false;
  }
}

const notificationDecisions = {
  approve:'Pesma je odobrena i objavljena',
  changes:'Moderator traži izmene',
  reject:'Pesma je odbijena',
  publication:'Nova pesma autora kog pratiš'
};

function notificationRows() {
  if (notificationsUnavailable) return `<p class="empty">${t('Obaveštenja trenutno nisu dostupna.')}</p>`;
  if (!notifications) return `<p class="empty">${t('Učitavanje…')}</p>`;
  if (!notifications.length) return `<p class="empty">${t('Još nema obaveštenja.')}</p>`;
  return `<ul class="notification-list">${notifications.map(item => `<li class="notification-card" data-unread="${!item.read}">
    <div class="notification-copy">
      <p class="notification-decision">${t(notificationDecisions[item.decision])}</p>
      <strong>${escape(item.title)}</strong>
      ${item.artist ? `<p class="notification-artist">${escape(item.artist)}</p>` : ''}
      ${item.note ? `<p class="review-note">${escape(item.note)}</p>` : ''}
      <div class="notification-meta"><time datetime="${escape(item.created)}">${escape(studioDateFormat.format(new Date(item.created)))}</time>
        ${!item.read ? `<span>${t('Nepročitano')}</span>` : ''}</div>
    </div>
    <button type="button" data-notification="${escape(item.id)}" aria-label="${escape(t('Otvori pesmu') + ' ' + item.title)}">
      ${t('Otvori pesmu')}
    </button>
  </li>`).join('')}</ul>`;
}

function renderNotifications() {
  return `<section class="author-dashboard"><div class="heading"><h1>${t('Obaveštenja')}</h1>
    <button type="button" data-refresh-notifications>${t('Osveži')}</button></div>
    <div id="notification-results">${notificationRows()}</div></section>`;
}

function updateNotificationBadge() {
  const unread = notifications?.filter(item => !item.read).length || 0;
  const badge = $('#unread-notifications');
  badge.hidden = unread === 0;
  badge.textContent = unread > 99 ? '99+' : String(unread);
  const label = unread ? t('Obaveštenja · Nepročitano: {count}').replace('{count}', unread) : t('Obaveštenja');
  badge.parentElement.setAttribute('aria-label', label);
}

function loadNotifications() {
  if (openingNotification || notificationRequest) return notificationRequest;
  notificationRequest = (async () => {
    const previousRows = notifications;
    const wasUnavailable = notificationsUnavailable;
    try {
      const response = await fetch('/api/notifications');
      if (response.status === 401) {
        notifications = null;
        updateNotificationBadge();
      }
      if (!response.ok) throw new Error();
      notifications = (await response.json()).notifications;
      notificationsUnavailable = false;
      updateNotificationBadge();
    } catch {
      notificationsUnavailable = true;
    }
    const changed = wasUnavailable !== notificationsUnavailable || JSON.stringify(previousRows) !== JSON.stringify(notifications);
    const results = $('#notification-results');
    if (results && changed) {
      const focusedId = document.activeElement?.dataset.notification;
      results.innerHTML = notificationRows();
      if (focusedId) results.querySelector(`[data-notification="${CSS.escape(focusedId)}"]`)?.focus({preventScroll:true});
    }
  })().finally(() => { notificationRequest = null; });
  return notificationRequest;
}

async function openNotification(button) {
  if (openingNotification) return;
  openingNotification = true;
  button.disabled = true;
  const id = button.dataset.notification;
  let refresh = false;
  try {
    await notificationRequest;
    const response = await fetch('/api/notifications/read', {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({id})
    });
    const data = await response.json();
    if (!response.ok) {
      notify(i18n.error(data.error));
      refresh = response.status === 410;
      return;
    }
    const item = notifications?.find(entry => entry.id === id);
    if (item) item.read = true;
    updateNotificationBadge();
    if (page === 'notifications') {
      if (data.publicTrack) location.assign(trackUrl(data.publicTrack));
      else {
        storeTrack(data.track);
        openTrackEditor(data.track);
      }
    }
  } catch {
    notify(t('Obaveštenja trenutno nisu dostupna.'));
  } finally {
    openingNotification = false;
    button.disabled = false;
    if (refresh) loadNotifications();
  }
}

function legacyTrackRequest(track, data, progress) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', '/api/tracks' + (track ? '/' + track.id : ''));
    request.responseType = 'json';
    request.upload.addEventListener('progress', event => {
      if (event.lengthComputable) progress(Math.round(100 * event.loaded / event.total));
    });
    request.addEventListener('load', () => {
      if (request.status >= 200 && request.status < 300 && request.response?.track) resolve(request.response.track);
      else reject(new Error(i18n.error(request.response?.error)));
    });
    request.addEventListener('error', () => reject(new Error(t('Server trenutno nije dostupan.'))));
    request.send(data);
  });
}

function uploadFileType(file) {
  const types = {
    mp3:'audio/mpeg', wav:'audio/wav', ogg:'audio/ogg', opus:'audio/ogg', m4a:'audio/mp4',
    mp4:'audio/mp4', flac:'audio/flac', aac:'audio/aac', webm:'audio/webm',
    png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', webp:'image/webp', gif:'image/gif'
  };
  const extension = file.name.split('.').pop().toLowerCase();
  return types[extension] || file.type;
}

async function sendUploadMetadata(endpoint, payload, operation) {
  const response = await fetch(endpoint, {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({...payload,operation})
  });
  const result = await response.json();
  if (!response.ok) throw new Error(i18n.error(result.error));
  return result;
}

function uploadFile(file, {url,type}, progress) {
  return new Promise((resolve,reject) => {
    const upload = new XMLHttpRequest();
    const fail = () => reject(new Error(t('Otpremanje fajla nije završeno. Pokušaj ponovo.')));
    upload.open('PUT',url);
    upload.setRequestHeader('Content-Type',type);
    if (progress) upload.upload.addEventListener('progress',event=>progress(event.loaded));
    upload.addEventListener('error',fail);
    upload.addEventListener('load',()=>upload.status >= 200 && upload.status < 300 ? resolve() : fail());
    upload.send(file);
  });
}

async function saveTrackRequest(track, data, progress) {
  const endpoint = '/api/track-upload';
  const capability = await fetch(endpoint);
  if (capability.status === 404) return legacyTrackRequest(track, data, progress);
  if (!capability.ok) throw new Error(t('Server trenutno nije dostupan.'));

  const payload = Object.fromEntries(data);
  const files = {audio:payload.file, cover:payload.image};
  delete payload.file;
  delete payload.image;
  if (track) payload.trackId = track.id;
  const localFiles = Object.entries(files).filter(([,file])=>file);
  for (const [kind,file] of localFiles) payload[kind] = {size:file.size,type:uploadFileType(file)};
  if (localFiles.length) {
    const prepared = await sendUploadMetadata(endpoint,payload,'prepare');
    if (prepared.track) return prepared.track;
    payload.token = prepared.token;
    const total = localFiles.reduce((size,[,file])=>size+file.size,0);
    let complete = 0;
    for (const [kind,file] of localFiles) {
      await uploadFile(file,prepared.uploads[kind],loaded=>progress(Math.floor((complete + loaded) / total * 100)));
      complete += file.size;
      progress(Math.floor(complete / total * 100));
    }
  }
  return (await sendUploadMetadata(endpoint,payload,'save')).track;
}

function storeTrack(updated, removed = false) {
  myTracks = myTracks.filter(track => track.id !== updated.id);
  if (!removed) myTracks.unshift(updated);
  const published = !removed && updated.status === 'published';
  const index = tracks.findIndex(track => track.id === updated.id);
  if (index >= 0) tracks.splice(index, 1);
  if (published) tracks.unshift(updated);
  if (queue !== tracks) {
    queue = queue.flatMap(track => track.id !== updated.id ? [track] : published ? [updated] : []);
  }
  if (current?.id === updated.id) {
    if (published) {
      current = updated;
      $('#playing').querySelector('strong').textContent = updated.title;
      renderSession();
    } else {
      audio.pause();
      setTrack(queue[0] || tracks[0]);
      if (!queue.length) queue = tracks;
    }
  } else renderSession();
  page = 'mine';
  region = '';
  $('#search').value = '';
  render();
}

function openTrackEditor(track) {
  const editable = !track || editableStatuses.has(track.status);
  const canReplaceAudio = editable && !track?.first_published;
  const field = key => escape(track?.[key] || '');
  const requestId = track ? '' : crypto.randomUUID().replaceAll('-', '');
  const coverField = `<label>${t('Omot')}<input name="image" type="file" accept="image/png,image/jpeg,image/webp,image/gif" aria-describedby="cover-upload-hint"></label>`;
  openDialog(`<div class="heading"><h2>${t(track ? editable ? 'Uredi pesmu' : 'Pregled pesme' : 'Nova pesma')}</h2>${closeButton()}</div>
    ${track ? `<p>${t(trackStatuses[track.status])}${track.review_note ? ' · ' + escape(track.review_note) : ''}</p>` : ''}
    <p class="notice" data-track-quota ${authorQuota ? '' : 'hidden'}>${escape(quotaLabel())}</p>
    ${editable ? `<section class="upload-guidelines"><h3>${t('Smernice pre slanja')}</h3>
      <ul>${guidelines.map(line => `<li>${t(line)}</li>`).join('')}</ul>
      <a href="${i18n.homePath()}#pravila" target="_blank" rel="noopener">${t('Pravila zajednice')}</a></section>` : ''}
    ${track ? '' : `<p class="notice" id="track-limit-message" role="status" hidden>${t('Sva mesta za pesme su zauzeta. Možeš da doradiš postojeću pesmu ili da ukloniš jednu i oslobodiš mesto za novu.')}</p>`}
    <form id="uploadForm" ${track ? '' : 'data-new'}>
      ${editable ? `
      <p class="notice">${t('Audio može imati do 256 MB, a omot do 32 MB.')}</p>
      <label>${t('Naslov')}<input name="title" required maxlength="80" value="${field('title')}"></label>
      <div class="field-row">
        <label>${t('Zemlja autora')}<input name="country" maxlength="60" value="${field('country')}"></label>
        <label>${t('Region')}<select name="region"><option value="">${t('Izaberi region')}</option>
          ${regions.map(region => `<option value="${region}" ${track?.region === region ? 'selected' : ''}>${t(region)}</option>`).join('')}</select></label>
      </div>
      <div class="field-row">
        <label>${t('Jezik pesme')}<input name="language" placeholder="${t('Na primer, srpski ili instrumental')}" maxlength="40" value="${field('language')}"></label>
        <label>${t('Žanr')}<input name="genre" list="genre-options" autocomplete="off" maxlength="40" value="${field('genre')}"></label>
      </div>
      <datalist id="genre-options"></datalist>
      <label class="check"><input type="checkbox" id="suggest-genre"> ${t('Predloži žanr')}</label>
      <p id="genre-hint" class="notice" hidden>${t('Moderator pregleda predloženi žanr zajedno sa pesmom.')}</p>
      ${canReplaceAudio ? `<div class="field-row"><label>${t('Audio fajl')}<input name="file" type="file" accept="audio/*" ${track ? '' : 'required'}></label>
        ${coverField}</div>` : coverField}
      <p class="notice" id="cover-upload-hint">${t('Preporučen je kvadratni omot od najmanje 1500 × 1500 px (1:1). Drži tekst i važne detalje blizu sredine jer široki okviri mogu odseći ivice.')}</p>
      ` : ''}
      <audio id="track-preview" controls ${track ? `src="${escape(track.src)}"` : 'hidden'} preload="metadata" aria-label="${t('Preslušaj pesmu')}"></audio>
      ${editable ? `
      <label>${t('Kako je pesma nastala')}<textarea name="note" maxlength="500">${field('note')}</textarea></label>
      <label class="check"><input type="checkbox" name="rights"> ${t('Potvrđujem da je pesma nastala uz pomoć AI, da imam dozvolu za audio, omot i glasove i da prihvatam pravila zajednice.')}</label>`
      : track?.status === 'published' ? `<p class="notice">${t('Za izmenu objavljenih podataka prvo povuci pesmu i pošalji je ponovo na pregled.')}</p>` : ''}
      <div class="editor-actions">
        ${editable ? `<button name="action" value="${track ? 'edit' : 'draft'}">${t(track ? 'Sačuvaj izmene' : 'Sačuvaj nacrt')}</button>
        <button class="primary" name="action" value="submit">${t('Pošalji na pregled')}</button>` : ''}
        ${track?.status === 'published' ? `<button name="action" value="withdraw">${t('Povuci iz kataloga')}</button>` : ''}
        ${track?.status === 'pending' ? `<button name="action" value="cancel-review">${t('Povuci sa pregleda')}</button>` : ''}
        ${track ? `<button type="submit" name="action" value="delete" formnovalidate ${authorQuota ? '' : 'hidden'}>${t('Trajno ukloni pesmu')}</button>` : ''}
      </div>
      <progress id="upload-progress" max="100" aria-label="${t('Napredak otpremanja')}" hidden></progress>
      <span role="status" id="formStatus"></span>
    </form>`);
  const form = $('#uploadForm');
  const availableGenres = new Map();
  if (editable) {
    const input = form.elements.genre;
    const suggest = form.querySelector('#suggest-genre');
    const options = form.querySelector('#genre-options');
    for (const value of [...genreNames.map(([name]) => name), ...tracks.map(item => item.genre)]) {
      const facet = catalogFacet('genre', value);
      if (facet.key && !availableGenres.has(facet.key)) availableGenres.set(facet.key, facet.label);
    }
    for (const label of [...availableGenres.values()].sort((a,b) => a.localeCompare(b,i18n.locale))) {
      options.append(new Option(label, label));
    }
    const original = catalogFacet('genre', track?.genre);
    input.value = availableGenres.get(original.key) ?? original.label;
    suggest.checked = Boolean(original.key && !availableGenres.has(original.key));
    const updateGenreMode = () => {
      if (suggest.checked) input.removeAttribute('list');
      else input.setAttribute('list', options.id);
      form.querySelector('#genre-hint').hidden = !suggest.checked;
      input.setCustomValidity('');
    };
    updateGenreMode();
    suggest.onchange = () => { updateGenreMode(); input.focus(); };
    input.oninput = () => input.setCustomValidity('');
  }
  refreshTrackQuota();
  const preview = $('#track-preview');
  preview.addEventListener('play', () => audio.pause());
  form.elements.file?.addEventListener('change', event => {
    clearPreview();
    const file = event.target.files[0];
    if (file) previewUrl = URL.createObjectURL(file);
    preview.hidden = !file && !track;
    preview.src = previewUrl || track?.src || '';
  });
  form.onsubmit = async event => {
    event.preventDefault();
    const action = event.submitter?.value || (editable ? track ? 'edit' : 'draft' : '');
    if (!action || form.hidden) return;
    if (action === 'delete') {
      if (!confirm(t('Trajno ukloni pesmu, audio, omot i njenu statistiku?'))) return;
      event.submitter.disabled = true;
      try {
        await sendUploadMetadata('/api/track-upload',{trackId:track.id,confirmed:true},'delete');
        if (dialog.contains(form)) dialog.close();
        storeTrack(track,true);
        refreshTrackQuota();
        notify(t('Pesma je trajno uklonjena.'));
      } catch (error) {
        form.querySelector('#formStatus').textContent = error.message;
      } finally {
        event.submitter.disabled = false;
      }
      return;
    }
    const data = new FormData(form);
    if (editable) {
      const raw = form.elements.genre.value.trim();
      const facet = catalogFacet('genre', raw);
      if (raw && !availableGenres.has(facet.key) && !form.querySelector('#suggest-genre').checked) {
        form.elements.genre.setCustomValidity(t('Izaberi žanr sa liste ili označi „Predloži žanr“.'));
        form.elements.genre.reportValidity();
        return;
      }
      data.set('genre', catalogFacetAliases('genre').get(normalizeCatalogText(raw))?.key ?? availableGenres.get(facet.key) ?? raw);
    }
    data.set('action', action);
    if (requestId) data.set('requestId', requestId);
    for (const name of ['file','image']) if (!data.get(name)?.size) data.delete(name);
    const buttons = form.querySelectorAll('button');
    const status = form.querySelector('#formStatus');
    const progress = form.querySelector('#upload-progress');
    if (action === 'submit' && !data.has('rights')) {
      status.textContent = t('Potvrdi da imaš pravo objavljivanja.');
      return;
    }
    if (action === 'submit' && preview.error) {
      status.textContent = t('Audio fajl nije ispravan ili format ne odgovara fajlu.');
      return;
    }
    buttons.forEach(button => button.disabled = true);
    status.textContent = t(data.has('file') || data.has('image') ? 'Otpremanje pesme…' : 'Čuvanje…');
    try {
      const updated = await saveTrackRequest(track, data, percent => {
        if (data.has('file') || data.has('image')) {
          progress.hidden = false;
          progress.value = percent;
        }
      });
      const formIsOpen = dialog.open && dialog.contains(form);
      storeTrack(updated);
      refreshTrackQuota();
      if (formIsOpen) dialog.close();
      const message = {submit:'Pesma je poslata na pregled.',withdraw:'Pesma je povučena.', 'cancel-review':'Pesma je vraćena u nacrte.'};
      notify(t(message[action] || 'Izmene su sačuvane.'));
    } catch (error) {
      progress.hidden = true;
      if (dialog.open && dialog.contains(form)) status.textContent = error.message;
      else notify(error.message);
    } finally { buttons.forEach(button => button.disabled = false); }
  };
}
const reviewActions = {
  pending: {approve:'Odobri i objavi', changes:'Traži izmenu', reject:'Odbij'},
  published: {hide:'Sakrij iz kataloga', dismiss:'Zatvori prijave bez skrivanja'},
  hidden: {restore:'Vrati u katalog'}
};
const moderationReasons = {
  rights:'Tuđi audio ili omot', voice:'Glas upotrebljen bez dozvole', misleading:'Netačni podaci o pesmi', other:'Drugo'
};
const historyDecisions = {
  approve:'Odobreno', changes:'Vraćeno na doradu', reject:'Odbijeno',
  hide:'Sakriveno iz kataloga', restore:'Vraćeno u katalog', dismiss:'Prijave zatvorene'
};

function moderationHistoryRows() {
  const normalize = text => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'dj');
  const terms = normalize(historyQuery.trim()).split(/\s+/);
  const matches = moderationHistory.filter(review => {
    const text = normalize(review.title + ' ' + review.artist);
    return (!historyDecision || historyDecision === review.decision) && terms.every(term => text.includes(term));
  });
  if (!matches.length) {
    return `<p class="empty">${t(moderationHistory.length ? 'Nema odluka za izabranu pretragu.' : 'Još nema sačuvanih odluka.')}</p>`;
  }
  return `<ul class="review-history">${matches.map(review => `<li class="history-entry">
    <div class="history-track"><strong>${escape(review.title)}</strong><p>${escape(review.artist)}</p></div>
    <div class="history-meta"><span class="history-decision" data-decision="${escape(review.decision)}">${escape(t(historyDecisions[review.decision] || review.decision))}</span>
    <time datetime="${escape(review.created)}">${escape(studioDateFormat.format(new Date(review.created)))}</time></div>
    ${review.note ? `<p class="history-reason">${escape(review.note)}</p>` : ''}
  </li>`).join('')}</ul>`;
}

function renderModeration() {
  const message = {loading:'Učitavanje…', error:'Moderacija trenutno nije dostupna.'};
  let contents;
  if (moderationState !== 'ready') {
    contents = `<p class="empty" role="status">${t(message[moderationState] || message.loading)}</p>`;
  } else if (moderationView === 'history' && !moderationHistory) {
    contents = `<p class="empty" role="status">${t('Istorija odluka trenutno nije dostupna.')}</p>`;
  } else if (moderationView === 'history') {
    const decisions = {'':'Sve odluke', approve:'Odobrene', changes:'Vraćene na doradu', reject:'Odbijene',
      hide:'Sakrivene', restore:'Vraćene u katalog', dismiss:'Zatvorene prijave'};
    contents = `<div class="history-controls field-row">
      <label>${t('Pretraži istoriju')}<input type="search" id="history-query" value="${escape(historyQuery)}"
        placeholder="${t('Naziv pesme ili autor')}"></label>
      <label>${t('Odluka')}<select id="history-decision">${Object.entries(decisions).map(([key,label]) =>
        `<option value="${key}"${key === historyDecision ? ' selected' : ''}>${t(label)}</option>`).join('')}</select></label>
    </div><div id="history-results" aria-live="polite">${moderationHistoryRows()}</div>`;
  } else {
    contents = moderationTracks.map(track => `<article class="my-track">
    <div class="my-cover">${covers(track)}</div>
    <div><strong>${escape(track.title)}</strong><p>${escape(track.artist)} · ${t(trackStatuses[track.status])}</p></div>
    <button data-review-track="${escape(track.id)}">${t('Pregledaj')}</button>
  </article>`).join('') || `<p class="empty">${t('Nema pesama za pregled.')}</p>`;
  }
  return `<section class="author-dashboard"><div class="heading"><h1>${t('Moderacija')}</h1>
    <button data-refresh-review ${moderationState === 'loading' ? 'disabled' : ''}>${t('Osveži')}</button></div>
    <div class="filters" role="group" aria-label="${t('Moderacija')}">
      <button type="button" data-moderation-view="queue" aria-pressed="${moderationView === 'queue'}">${t('Red za pregled')}</button>
      <button type="button" data-moderation-view="history" aria-pressed="${moderationView === 'history'}">${t('Istorija odluka')}</button>
    </div>${contents}</section>`;
}

function setModerationData(data) {
  moderationTracks = data.tracks;
  moderationHistory = data.history ?? null;
  moderationState = 'ready';
}

async function loadModeration() {
  if (moderationState === 'loading') {
    if (page === 'moderation') render();
    return;
  }
  moderationState = 'loading';
  if (page === 'moderation') render();
  try {
    const response = await fetch('/api/moderation');
    if (!response.ok) throw new Error();
    setModerationData(await response.json());
  } catch { moderationState = 'error'; }
  if (page === 'moderation') render();
}

function openTrackReview(track) {
  const metadata = [track.artist, t(track.country), t(track.language), catalogFacet('genre', track.genre).label].filter(Boolean).join(' · ');
  const reports = track.reports.filter(report => !report.resolved);
  openDialog(`<div class="heading"><h2>${escape(track.title)}</h2>${closeButton()}</div>
    <p>${escape(metadata)}</p>
    ${track.other_reports ? `<p class="notice">${t('Prijave za druge pesme autora')}: ${track.other_reports}</p>` : ''}
    <div class="review-cover">${covers(track)}</div>
    <p>${escape(track.note)}</p>
    <audio id="track-preview" controls src="${escape(track.src)}" preload="metadata" aria-label="${t('Preslušaj pesmu')}"></audio>
    ${reports.length ? `<h3>${t('Prijave sadržaja')}</h3><ul>${reports.map(report => `<li>${t(moderationReasons[report.reason])}${report.note ? ' · ' + escape(report.note) : ''}</li>`).join('')}</ul>` : ''}
    <form id="review-form">
      <label>${t('Obrazloženje odluke')}<textarea name="note" maxlength="500"></textarea></label>
      <p class="notice">${t('Obrazloženje je obavezno osim za odobrenje i vraćanje u katalog.')}</p>
      <div class="editor-actions">${Object.entries(reviewActions[track.status]).map(([action,label]) =>
        `<button name="decision" value="${action}" class="${action === 'approve' ? 'primary' : ''}">${t(label)}</button>`).join('')}</div>
      <span role="status"></span>
    </form>`);
  $('#track-preview').addEventListener('play', () => audio.pause());
  $('#review-form').onsubmit = async event => {
    event.preventDefault();
    const decision = event.submitter?.value;
    if (!decision) return;
    const form = event.target;
    const buttons = form.querySelectorAll('button');
    const feedback = form.querySelector('[role=status]');
    buttons.forEach(button => button.disabled = true);
    try {
      const response = await fetch('/api/moderation', {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({track:track.id, decision, note:form.elements.note.value, submission:track.submitted_at})
      });
      const data = await response.json();
      if (!response.ok) { feedback.textContent = i18n.error(data.error); return; }
      setModerationData(data);
      dialog.close();
      render();
      notify(t('Odluka je sačuvana.'));
      try { await refreshTracks(); } catch { /* The decision was already saved. */ }
    } catch { feedback.textContent = t('Server trenutno nije dostupan.'); }
    finally { buttons.forEach(button => button.disabled = false); }
  };
}

async function refreshTracks() {
  refreshTrackQuota();
  const previousVotes = studioVotes;
  const [catalogResponse, mineResponse] = await Promise.all([
    fetch('/api/tracks'), fetch('/api/my-tracks'), loadListenCounts(),
    fetch('/api/votes').then(response => response.ok ? response.json() : null)
      .then(state => { if (!votePending && studioVotes === previousVotes) studioVotes = state; }).catch(() => {})
  ]);
  if (!catalogResponse.ok || !mineResponse.ok) throw new Error();
  const [result, mine] = await Promise.all([catalogResponse.json(),mineResponse.json()]);
  tracks.splice(0, tracks.length, ...result.tracks, ...demo);
  myTracks = mine.tracks;
  if (queue !== tracks) queue = queue.map(track => tracks.find(item => item.id === track.id)).filter(Boolean);
  if (current && !tracks.some(item => item.id === current.id)) {
    audio.pause();
    setTrack(queue[0] || tracks[0]);
  } else if (current) renderSession();
  if (page !== 'moderation') render();
}

$('#upload').onclick = () => openTrackEditor();
document.addEventListener('click',event=>{
  const button=event.target.closest('button');
  if(!button)return;
  if (button.dataset.playlistTrack) {
    if (!playlistBusy && !playlistLoading) openPlaylistPicker(tracks.find(track => track.id === button.dataset.playlistTrack), keepPlaylists);
    return;
  }
  if (button.dataset.selectPlaylist) {
    activePlaylist = button.dataset.selectPlaylist;
    render();
    $('[data-select-playlist][aria-pressed="true"]')?.focus({preventScroll:true});
    return;
  }
  if (button.dataset.sharePlaylist) {
    changePlaylist({action:'share',playlist:activePlaylist,enabled:button.dataset.sharePlaylist === 'on'}, button);
    return;
  }
  if (button.hasAttribute('data-copy-playlist')) {
    copyPlaylistLink();
    return;
  }
  if (button.hasAttribute('data-play-list') || button.dataset.playListTrack) {
    playPlaylist(button.dataset.playListTrack);
    return;
  }
  if (button.dataset.movePlaylist || button.dataset.removePlaylist) {
    const payload = button.dataset.movePlaylist
      ? {action:'move',track:button.dataset.item,direction:Number(button.dataset.movePlaylist)}
      : {action:'remove',track:button.dataset.removePlaylist};
    changePlaylist({...payload, playlist:activePlaylist}, button);
    return;
  }
  if (button.dataset.unfollow) {
    unfollowFromStudio(button);
    return;
  }
  if (button.hasAttribute('data-copy-profile') && authorProfile) {
    navigator.clipboard.writeText(new URL(authorUrl(authorProfile.id), location.href).href)
      .then(() => notify(t('Link je kopiran.')), () => notify(t('Otvori javni profil da kopiraš link.')));
    return;
  }
  if (button.dataset.notification) {
    openNotification(button);
    return;
  }
  if (button.hasAttribute('data-refresh-notifications')) {
    loadNotifications();
    return;
  }
  if (button.hasAttribute('data-retry-quota')) {
    refreshTrackQuota();
    return;
  }
  if (button.dataset.moderationView) {
    moderationView = button.dataset.moderationView;
    render();
    $('[data-moderation-view][aria-pressed="true"]')?.focus({preventScroll:true});
    return;
  }
  if (button.dataset.vote) {
    submitStudioVote(button);
    return;
  }
  if (button.dataset.chartPeriod) {
    chartPeriod = button.dataset.chartPeriod;
    render();
    $('[data-chart-period][aria-pressed="true"]')?.focus({preventScroll:true});
    return;
  }
  const {page:destination,region:filter,play,like,detail:id,tour,close,view}=button.dataset;
  if (view) {
    catalogView = view;
    try { localStorage.setItem('synthune-catalog-view', view); } catch {}
    const grid = $('.studio-grid');
    if (grid) grid.dataset.layout = view;
    document.querySelectorAll('[data-view]').forEach(control => {
      control.setAttribute('aria-pressed', String(control.dataset.view === view));
    });
    return;
  }
  if (button.hasAttribute('data-refresh-review')) loadModeration();
  if (button.dataset.reviewTrack) {
    const track = moderationTracks.find(item => item.id === button.dataset.reviewTrack);
    if (track) openTrackReview(track);
  }
  if (button.hasAttribute('data-new-track')) openTrackEditor();
  if (button.dataset.shareTrack) {
    const track = myTracks.find(item => item.id === button.dataset.shareTrack);
    if (track?.status === 'published') sharePublishedTrack(track);
    return;
  }
  if (button.dataset.trackStats) {
    const track = myTracks.find(item => item.id === button.dataset.trackStats);
    if (track?.status === 'published') openTrackStats(track);
    return;
  }
  if (button.dataset.editTrack) {
    const track = myTracks.find(item => item.id === button.dataset.editTrack);
    if (track) openTrackEditor(track);
  }
  if(button.dataset.queuePlay) setTrack(byId(button.dataset.queuePlay),true);
  if(destination){
    page=destination;region='';$('#search').value='';
    if (button.closest('#studio-menu') && studioMenuToggle.getAttribute('aria-expanded') === 'true') {
      setStudioMenu(false);
      if (studioMenuToggle.offsetWidth) studioMenuToggle.focus({preventScroll:true});
    }
    if (page === 'moderation') loadModeration();
    else if (page === 'profile') {
      render();
      if (!authorProfile) loadProfile();
    }
    else if (page === 'following') {
      render();
      if (!followedAuthors) loadFollowing();
    }
    else if (page === 'playlists') {
      render();
      loadPlaylists();
    }
    else if (page === 'notifications') {
      render();
      loadNotifications();
    }
    else if (page === 'mine') {
      render();
      refreshTracks().catch(() => notify(t('Katalog trenutno nije dostupan.')));
    } else if (page === 'plans') {
      render();
      if (!button.closest('#studio-menu')) $('.artist-plans h1').focus();
      if (!quotaRequest) refreshTrackQuota();
    } else render();
  }
  if(filter!==undefined){region=filter;render();}
  if(play){
    if (button.hasAttribute('data-card-play') && current?.id === play && !audio.paused) {
      audio.pause();
    } else {
      queue=matching(tracks).filter(t=>!region||t.region===region);
      playingPlaylist = false;
      setTrack(byId(play),true);
    }
  }
  if(like){saved.has(like)?saved.delete(like):saved.add(like);try{localStorage.setItem('frekvencija-saved',JSON.stringify([...saved]));}catch{}render();}
  if(id)detail(byId(id));
  if(close!==undefined)dialog.close();
  if(tour!==undefined){
    const pool=tracks.filter(t=>!region||t.region===region);
    const groups = new Map();
    for (const track of pool) {
      const {key} = catalogFacet('country', track.country);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(track);
    }
    const countries=[...groups.values()];
    queue=[];
    playingPlaylist = false;
    for(let i=0;i<Math.max(...countries.map(group=>group.length));i++)for(const group of countries)if(group[i])queue.push(group[i]);
    page='world';render();setTrack(queue[0],true);
  }
});
async function initializeStudio() {
  try {
    const user = await accountMenu.ready;
    if (!user) {
      location.replace('pristup.html?mode=login');
      return;
    }
    studioAccount = user;
    $('#studio-workspace-switch').hidden = false;
    $('[data-site-administration]').hidden = !user.cms_role;
    $('[data-page="moderation"]').hidden = !user.is_moderator;
    const params = new URLSearchParams(location.search);
    const view = params.get('view');
    page = ['discover','profile','mine','plans'].includes(view) ? view : 'mine';
    if (view === 'moderation' && user.is_moderator) page = 'moderation';
    if (params.has('google')) {
      page = 'profile';
      notify(i18n.googleAuthMessage(params.get('google')));
      params.delete('google');
      history.replaceState(null, '', location.pathname + (params.size ? '?' + params : '') + location.hash);
    }
    if (page === 'profile') loadProfile();
    if (page === 'moderation') loadModeration();
    fetch('/api/auth/google/status?link=1').then(response => response.json()).then(({linked}) => {
      if (typeof linked !== 'boolean') return;
      googleAccountLinked = linked;
      if (page === 'profile') render();
    }).catch(() => {});
    loadNotifications();
    setInterval(() => { if (!document.hidden) loadNotifications(); }, 20000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) loadNotifications(); });
    if (page === 'plans') render();
    try { await refreshTracks(); } catch (error) { if (page !== 'plans' && page !== 'moderation') throw error; }
    setTrack(tracks[0]);
    render();
  } catch {
    $('#view').textContent = t('Katalog trenutno nije dostupan.');
  }
}
initializeStudio();
$('#view').addEventListener('submit', event => {
  if (event.target.id === 'profile-form') saveAuthorProfile(event);
  if (event.target.id === 'create-playlist') {
    event.preventDefault();
    const form = event.target;
    changePlaylist({action:'create',playlist:form.dataset.playlistId,name:form.elements.name.value}, form.querySelector('button'));
  }
});
$('#view').addEventListener('input', event => {
  if (event.target.id !== 'history-query' && event.target.id !== 'history-decision') return;
  historyQuery = $('#history-query').value;
  historyDecision = $('#history-decision').value;
  $('#history-results').innerHTML = moderationHistoryRows();
});
addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
