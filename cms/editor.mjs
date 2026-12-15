import {Editor} from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import {homeSections} from './home-fields.mjs';
import {cmsSignInUrl,mountCmsMfa} from './mfa-ui.mjs';
import {renderHeader,renderPublicSection} from './home-sections.mjs';
import {
  buttonContrast,builtInImages,emptyRichText,escapeHtml as escape,normalizeHome,renderFaq,
  featuredLimit,homePath,renderFooter,renderHero,safeLink
} from './content.mjs';

const $ = selector => document.querySelector(selector);
const fields = $('#fields');
const publishingFields = $('#publishing-fields');
const state = $('#save-state');
const notice = $('#cms-message');
const frame = $('#preview-frame');
const stage = $('#preview-stage');
const sectionPicker = $('#section-picker');
const sections = {...Object.fromEntries(Object.entries(homeSections).map(([key,schema])=>[key,schema.title])),
  hero:'Hero',faq:'FAQ',footer:'Footer',seo:'SEO',history:'Istorija objava'};
const extensions = [StarterKit.configure({
  blockquote:false,code:false,codeBlock:false,heading:false,horizontalRule:false,
  strike:false,underline:false,trailingNode:false,link:{openOnClick:false,isAllowedUri:url=>Boolean(safeLink(url))}
})];
const richEditors = new Map();
let section = 'hero';
let cmsView = 'content';
let locale = 'sr';
let displayWidth = 1120;
let previewMode = 'ready';
let draft, revision, published, role, publishEnabled;
let images = [], history = [];
let previewTracks = [], trackPreviewError = false;
let dirty = false, busy = false, dragging, mediaDestination, linkEditor, previewTimer, pollTimer;
const mediaUrl = file => Object.hasOwn(builtInImages,file) ? '/' + file : '/api/cms/media/' + encodeURIComponent(file);
const changedSections = () => Object.keys(draft).filter(key => JSON.stringify(draft[key]) !== JSON.stringify(published[key]));

async function api(path = '', options) {
  const response = await fetch('/api/cms' + path,{cache:'no-store',...options});
  const payload = await response.json();
  if (!response.ok) {
    const error = new Error(payload.error || 'CMS trenutno nije dostupan.');
    error.status = response.status;
    error.mfa = payload.mfa;
    throw error;
  }
  return payload;
}

function post(path, payload) {
  return api(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
}

function message(text, error = false) {
  notice.textContent = text;
  notice.toggleAttribute('data-error',error);
}

function updateActions() {
  const latest = history[0];
  const sameRevision = latest?.revision === revision;
  const changed = changedSections().length > 0;
  state.textContent = dirty ? 'Nesačuvane izmene'
    : sameRevision ? latest.verified_at ? 'Objavljeno' : 'Objava u toku'
      : revision && changed ? `Nacrt · verzija ${revision}` : 'Objavljena verzija';
  $('#save-draft').disabled = busy || !dirty;
  $('#publish').disabled = busy || dirty || !revision || !changed ||
    role !== 'publisher' || !publishEnabled || (sameRevision && Boolean(latest.commit_sha));
  $('#publish').title = role !== 'publisher' ? 'Za objavu je potrebna dozvola izdavača.'
    : !publishEnabled ? 'Objava čeka podešavanje GitHub App veze.' : '';
  fields.inert = busy;
  publishingFields.inert = busy;
  const summary = $('#admin-draft-state');
  if (summary) summary.textContent = dirty ? 'Nesačuvane izmene'
    : changed && revision ? `Sačuvana verzija ${revision}` : 'Nema izmena za objavu';
}

function change() {
  dirty = true;
  updateActions();
  schedulePreview();
}

function read(path) {
  return path.split('.').reduce((value,key) => value[key],draft);
}

function write(path, value) {
  const keys = path.split('.');
  const name = keys.pop();
  keys.reduce((target,key) => target[key],draft)[name] = value;
  change();
}

function group(title, html) {
  return `<section class="editor-group"><h2>${title}</h2>${html}</section>`;
}

function input(path, label, {max = 120, major = '', href = false, textarea = false, type = ''} = {}) {
  const value = escape(read(path));
  const attributes = `data-path="${path}" maxlength="${max}" ${href ? 'list="site-targets" placeholder="#radio ili https://…"' : ''}`;
  const field = textarea ? `<textarea ${attributes}>${value}</textarea>` : `<input ${attributes} value="${value}">`;
  return `<label class="field${major ? ' major' : ''}"><span>${type ? `<span class="field-type">${type}</span>` : ''}${label}</span>${field}</label>`;
}

function localized(path, label, options) {
  return input(`${path}.${locale}`,label,options);
}

function check(path, label) {
  return `<label class="field check"><input type="checkbox" data-path="${path}" ${read(path) ? 'checked' : ''}>${label}</label>`;
}

function rte(path, label) {
  const id = path.replaceAll('.','-');
  return `<div class="field"><span id="${id}-label">${label} <span class="field-type">Rich text</span></span>
    <div class="editor-shell">
      <div class="editor-toolbar" role="group" aria-label="Formatiranje teksta">
        <button type="button" data-command="bold" aria-label="Podebljano" aria-pressed="false"><strong>B</strong></button>
        <button type="button" data-command="italic" aria-label="Kurziv" aria-pressed="false"><em>I</em></button>
        <button type="button" data-command="link" aria-pressed="false">Link</button>
        <button type="button" data-command="bulletList" aria-label="Lista sa tačkama" aria-pressed="false">• Lista</button>
        <button type="button" data-command="orderedList" aria-label="Numerisana lista" aria-pressed="false">1. Lista</button>
        <button type="button" data-command="undo" aria-label="Poništi uređivanje">↶</button>
        <button type="button" data-command="redo" aria-label="Ponovi uređivanje">↷</button>
      </div>
      <div class="rich-editor" data-rich="${path}" data-label="${id}-label"></div>
    </div></div>`;
}

function mountEditors() {
  for (const element of fields.querySelectorAll('[data-rich]')) {
    const path = element.dataset.rich;
    const toolbar = element.previousElementSibling;
    function updateToolbar(editor) {
      for (const button of toolbar.querySelectorAll('[aria-pressed]')) {
        button.setAttribute('aria-pressed',String(editor.isActive(button.dataset.command)));
      }
    }
    const editor = new Editor({
      element,extensions,content:read(path),enableContentCheck:true,
      editorProps:{attributes:{role:'textbox','aria-multiline':'true','aria-labelledby':element.dataset.label}},
      onUpdate:({editor})=>{ write(path,editor.getJSON()); updateToolbar(editor); },
      onSelectionUpdate:({editor})=>updateToolbar(editor)
    });
    richEditors.set(element,editor);
  }
}

function imageField(path, title) {
  const value = read(path);
  const label = images.find(item=>item.name === value)?.original_name || value;
  return `<img class="feature-image" src="${escape(mediaUrl(value))}" alt="${escape(title)}">
    <p class="editor-note image-note">${escape(label)}</p>
    <div class="image-file">
      <label class="control file-control">Otpremi sliku<input type="file" accept="image/jpeg,image/png,image/webp" data-upload="${path}"></label>
      <button type="button" class="control subtle" data-media="${path}">Izaberi iz biblioteke</button>
    </div>`;
}

function colorField(path, label, fallback) {
  const current = read(path) || fallback;
  const color = /^#[0-9a-f]{6}$/i.test(current) ? current : fallback;
  return `<div class="field"><span>${label}</span><span class="color-pair">
    <input type="color" data-color="${path}" value="${color}" aria-label="${label} · paleta">
    <input data-path="${path}" maxlength="7" value="${escape(read(path))}" placeholder="${fallback}" aria-label="${label} · HEX">
    </span></div>`;
}

function buttonFields(path,title) {
  return group(title,localized(`${path}.label`,'Tekst dugmeta',{max:60}) +
    input(`${path}.href`,'Odredište',{href:true,max:800}) +
    `<div class="field-row">${colorField(`${path}.background`,'Pozadina','#0b141a')}${colorField(`${path}.foreground`,'Tekst','#b5e6e7')}</div>
    <span class="button-sample" data-button-sample="${path}"></span>
    <p class="editor-note" data-contrast="${path}"></p>`);
}

function updateSamples() {
  for (const sample of fields.querySelectorAll('[data-button-sample]')) {
    const {label,background,foreground} = read(sample.dataset.buttonSample);
    sample.textContent = label[locale] || 'Tekst dugmeta';
    sample.style.background = /^#[0-9a-f]{6}$/i.test(background) ? background : 'transparent';
    sample.style.color = /^#[0-9a-f]{6}$/i.test(foreground) ? foreground : '';
    const note = fields.querySelector(`[data-contrast="${sample.dataset.buttonSample}"]`);
    const valid = (!background || /^#[0-9a-f]{6}$/i.test(background)) && /^#[0-9a-f]{6}$/i.test(foreground);
    note.textContent = valid ? `Kontrast ${buttonContrast(background,foreground).toFixed(2)}:1 · Za objavu je potrebno 4.5:1.`
      : 'Boja se unosi kao #RRGGBB.';
  }
}

function range(axis, title) {
  const path = 'hero.image.' + axis;
  return `<label class="field">${title}<input type="range" min="0" max="100" value="${read(path)}" data-path="${path}"></label>`;
}

function heroFields() {
  return group('Naslov i opis',
    localized('hero.headline','Glavni naslov',{max:85,major:true,type:'H1'}) +
    `<div class="field-row">${localized('hero.secondLine','Drugi red',{max:85})}${localized('hero.accent','Naglašeni deo',{max:70})}</div>` +
    rte(`hero.description.${locale}`,'Opis ispod naslova')) +
    group('Slika u Hero sekciji',imageField('hero.image.file','Trenutna Hero slika') +
      localized('hero.image.alt','Alt tekst za sliku',{max:180}) +
      `<div class="field-row">${range('x','Kadar levo / desno')}${range('y','Kadar gore / dole')}</div>`) +
    group('Ostale slike u rotaciji','<div class="slide-grid">'+draft.hero.slides.map((_,index) =>
      '<div class="slide-card"><h3>Slika '+(index+2)+'</h3>'+imageField('hero.slides.'+index,'Slika '+(index+2))+'</div>').join('')+'</div>') +
    group('Izdvojeno',localized('discovery.featured','Naslov liste',{max:80}) +
      '<p class="editor-note">Lista automatski prikazuje do tri najnovije objavljene pesme.</p>') +
    buttonFields('hero.primary','Glavno dugme') + buttonFields('hero.secondary','Pomoćno dugme') +
    group('Efekat na slici',check('hero.equalizer','Prikaži ekvilajzer preko slike'));
}

function repeatedItem(path,index,total,heading,body) {
  return `<article class="repeat-card" data-list="${path}" data-index="${index}">
    <header><h3>${heading} ${index+1}</h3><div class="repeat-controls">
      <button class="control drag-handle" type="button" draggable="true" aria-label="Prevuci ${heading.toLowerCase()} ${index+1}">⠿</button>
      <button class="control" type="button" data-move="-1" aria-label="Pomeri gore" ${index===0?'disabled':''}>↑</button>
      <button class="control" type="button" data-move="1" aria-label="Pomeri dole" ${index===total-1?'disabled':''}>↓</button>
      <button class="control remove" type="button" data-remove>Obriši</button>
    </div></header>${body}</article>`;
}

function linkFields(path) {
  const items = read(path);
  return items.map((item,index) => {
    const base = `${path}.${index}`;
    return repeatedItem(path,index,items.length,'Stavka',
      localized(`${base}.label`,'Naziv stavke',{max:50})+
      input(`${base}.href`,'Odredište',{href:true,max:800})+check(`${base}.visible`,'Prikaži na sajtu'));
  }).join('')+`<button class="control" type="button" data-add="${path}">Dodaj stavku</button>`;
}

function faqFields() {
  const path = 'faq.items';
  const items = draft.faq.items;
  return group('Naslov sekcije',localized('faq.heading','Naslov FAQ sekcije',{type:'H2',max:110,major:true})) +
    group('Pitanja i odgovori',items.map((item,index) => repeatedItem(path,index,items.length,'Pitanje',
      localized(`${path}.${index}.question`,'Pitanje',{max:160})+rte(`${path}.${index}.answer.${locale}`,'Odgovor')
    )).join('')+`<button class="control" type="button" data-add="${path}">Dodaj pitanje</button>`);
}

function seoFields() {
  return group('Rezultat pretrage',localized('seo.title','SEO naslov',{max:85})+
    localized('seo.description','Meta opis',{max:250,textarea:true})+
    localized('seo.canonical','Kanonski URL · prazno koristi adresu stranice',{max:400})+
    check('seo.indexable','Dozvoli indeksiranje početne strane')) +
    group('Kartica za deljenje',localized('seo.socialTitle','Naslov za deljenje',{max:100})+
    localized('seo.socialDescription','Opis za deljenje',{max:250,textarea:true})+imageField('seo.socialImage','Trenutna slika za deljenje'));
}

function historyFields() {
  const format = new Intl.DateTimeFormat('sr-Latn',{dateStyle:'medium',timeStyle:'short'});
  const entries = history.map(row => `<li><div>
    <strong>${row.release === 'initial' ? 'Početna verzija' : `Verzija ${row.revision}`}</strong>
    <p class="editor-note">${escape(format.format(new Date(row.created_at)))} · ${row.verified_at ? 'Objavljeno' : 'Commit poslat'}</p>
    ${row.commit_sha ? `<a href="https://github.com/megatronweb80/Synthune/commit/${row.commit_sha}" target="_blank" rel="noopener">Commit ${row.commit_sha.slice(0,7)}</a>` : ''}
    </div><button class="control" type="button" data-restore="${row.release}">Vrati u nacrt</button></li>`).join('');
  return group('Istorija objava',entries ? `<ul class="history-list">${entries}</ul>` : '<p class="editor-note">Još nema CMS objava.</p>');
}

function renderPublishing() {
  const latest = history[0];
  const releaseStatus = !latest?.commit_sha ? 'Početna verzija'
    : latest.verified_at ? 'Objavljeno na sajtu' : 'Objava u toku';
  const cards = `<dl class="admin-summary">
    <div><dt>Nacrt</dt><dd id="admin-draft-state"></dd></div>
    <div><dt>GitHub veza</dt><dd>${publishEnabled ? 'Podešena' : 'Čeka povezivanje'}</dd></div>
    <div><dt>Poslednja objava</dt><dd>${releaseStatus}</dd></div>
  </dl>`;
  const note = publishEnabled ? '' : '<p class="editor-note">Poveži GitHub App da bi dugme Objavi moglo da pošalje sačuvan nacrt na GitHub.</p>';
  publishingFields.innerHTML = group('Status objave',cards + note) + historyFields();
  updateActions();
}

function showCmsView(requested, updateUrl = false) {
  const publishing = (requested === 'publishing' || requested === 'admin') && role === 'publisher';
  cmsView = publishing ? 'publishing' : 'content';
  $('#workspace').hidden = publishing;
  $('#cms-publishing').hidden = !publishing;
  document.querySelectorAll('[data-cms-view]').forEach(button => {
    if (button.dataset.cmsView === cmsView) button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  });
  if (updateUrl) {
    const url = new URL(location.href);
    if (publishing) url.searchParams.set('view','publishing');
    else url.searchParams.delete('view');
    if (url.href !== location.href) window.history.pushState(null,'',url);
  }
  if (publishing) renderPublishing();
  else renderEditor();
  if (updateUrl) $(publishing ? '#cms-publishing-title' : '#section-title').focus({preventScroll:true});
}

function sectionFields(key) {
  return homeSections[key].groups.map(({title,fields:definitions})=>group(title,definitions.filter(field=>key !== 'discovery' || field.key !== 'featured').map(field=>{
    const path = `${key}.${field.key}`;
    if (field.kind === 'image') return imageField(path,field.label);
    if (field.kind === 'rich') return rte(`${path}.${locale}`,field.label);
    if (field.kind === 'flag') return check(path,field.label);
    if (field.kind === 'action') return `<h3>${field.label}</h3>` + localized(`${path}.label`,'Tekst dugmeta',{max:60}) +
      input(`${path}.href`,'Odredište',{href:true,max:800}) +
      `<div class="field-row">${colorField(`${path}.background`,'Pozadina',field.initial.background)}${colorField(`${path}.foreground`,'Tekst',field.initial.foreground)}</div>`;
    if (field.kind === 'colors') return `<h3>${field.label}</h3><div class="field-row">${colorField(`${path}.background`,'Pozadina',field.initial.background)}${colorField(`${path}.foreground`,'Tekst',field.initial.foreground)}</div>`;
    return localized(path,field.label,{max:field.max,type:field.level,major:Boolean(field.level),textarea:field.max>160});
  }).join(''))).join('');
}

function renderEditor() {
  for (const editor of richEditors.values()) editor.destroy();
  richEditors.clear();
  $('#section-title').textContent = sections[section];
  sectionPicker.value = section;
  document.querySelectorAll('[data-section]').forEach(button => {
    if (button.dataset.section === section) button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  });
  document.querySelectorAll('[data-locale]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.locale === locale)));
  switch (section) {
    case 'hero': fields.innerHTML = heroFields(); break;
    case 'header': fields.innerHTML = sectionFields('header') + group('Stavke glavnog menija',linkFields('header.links')); break;
    case 'footer': fields.innerHTML = group('Sadržaj footera',localized('footer.brand','Naziv uz logo',{max:80})+localized('footer.description','Kratak opis',{max:160})+linkFields('footer.links')); break;
    case 'faq': fields.innerHTML = faqFields(); break;
    case 'seo': fields.innerHTML = seoFields(); break;
    case 'history': fields.innerHTML = historyFields(); break;
    default: fields.innerHTML = sectionFields(section);
  }
  mountEditors();
  updateSamples();
  updateActions();
  renderPreview();
}

function resizePreview() {
  if (!stage.clientWidth) return;
  const scale = Math.min(1,stage.clientWidth/displayWidth);
  frame.style.width = displayWidth+'px';
  frame.style.transform = `scale(${scale})`;
  frame.style.marginLeft = Math.max(0,(stage.clientWidth-displayWidth)/2)+'px';
  stage.style.height = Math.max(190,590*scale)+'px';
}

const previewExpand = $('#preview-expand');
previewExpand.addEventListener('click', () => {
  const expanded = $('#workspace').toggleAttribute('data-wide-preview');
  previewExpand.setAttribute('aria-pressed',String(expanded));
  resizePreview();
});

function renderPreview() {
  clearTimeout(previewTimer);
  const seo = $('#seo-preview');
  const error = $('#preview-error');
  const isSeo = section === 'seo';
  const hidden = section === 'history';
  const states = homeSections[section]?.states;
  const modes = $('#preview-mode');
  $('#preview-state').hidden = !states;
  if (states && modes.dataset.section !== section) {
    modes.dataset.section = section;
    modes.replaceChildren(...Object.entries(states).map(([value,label])=>new Option(label,value)));
  }
  if (states) modes.value = previewMode;
  $('#preview-sizes').hidden = isSeo || hidden;
  $('#preview-title').textContent = isSeo ? 'SEO pregled' : 'Pregled nacrta';
  stage.hidden = isSeo || hidden;
  seo.hidden = !isSeo && !hidden;
  error.hidden = true;
  try {
    const content = normalizeHome(draft);
    if (hidden) {
      seo.innerHTML = '<p class="editor-note">Vraćena verzija otvara se kao nacrt i može da se pregleda pre nove objave.</p>';
      return;
    }
    if (isSeo) {
      const {title,description,canonical,socialImage,socialTitle,socialDescription} = content.seo;
      const name = title[locale];
      const copy = description[locale];
      seo.innerHTML = `<div class="search-preview"><span>${escape(canonical[locale] || `synthune.netlify.app${homePath(locale)}`)}</span>
        <strong>${escape(name)}</strong><p>${escape(copy)}</p></div>
        <div class="social-preview"><img src="${escape(mediaUrl(socialImage))}" alt="">
        <strong>${escape(socialTitle[locale] || name)}</strong><p>${escape(socialDescription[locale] || copy)}</p></div>`;
      return;
    }
    const featured = {tracks:previewTracks,heading:content.discovery.featured[locale],radio:content.radio.heading[locale],station:content.radio.station[locale]};
    if (trackPreviewError && (section === 'hero' || section === 'header')) {
      error.textContent = 'Objavljene pesme trenutno nisu dostupne za pregled.';
      error.hidden = false;
    }
    const previews = {
      hero:renderHero(content.hero,locale,mediaUrl,featured),
      header:renderHeader(content.header,locale,true) + renderHero(content.hero,locale,mediaUrl,featured),
      faq:renderFaq(content.faq,locale),
      footer:renderFaq(content.faq,locale) + `<footer class="footer">${renderFooter(content.footer,locale)}</footer>`
    };
    frame.srcdoc = `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
      <link rel="stylesheet" href="/fonts/typography.css"><link rel="stylesheet" href="/public.css"><link rel="stylesheet" href="/motion.css"><link rel="stylesheet" href="/account-menu.css"><link rel="stylesheet" href="/experience.css">
      <style>body{padding-top:12px}a,button{pointer-events:none}.hero-slide-controls button,.hero-feature-option{pointer-events:auto}.help{padding-top:25px}.hero-signal::after{content:'▂▅▃▆▇▄▃▅';letter-spacing:.12em}.guest-account[hidden]{display:flex}.public-player{position:relative;margin-top:20px}</style>
      </head><body class="homepage">${previews[section] ?? renderPublicSection(section,content[section],locale,previewMode,mediaUrl)}</body></html>`;
    resizePreview();
  } catch (failure) {
    error.textContent = failure.message;
    error.hidden = false;
  }
}

frame.addEventListener('load', () => {
  const hero = frame.contentDocument?.querySelector('.hero[data-hero-slides]');
  if (!hero) return;
  const translate = (serbian,english) => locale === 'sr' ? serbian : synthuneTranslations[locale]?.[english] ?? english;
  startHeroSlideshow(hero,translate);
  const defaultIntro = hero.querySelector('.hero-default-intro');
  const trackIntro = hero.querySelector('.hero-track-intro');
  const genre = hero.querySelector('.hero-track-genre');
  hero.querySelector('.hero-feature-list').addEventListener('click', event => {
    const button = event.target.closest('[data-featured]');
    if (!button) return;
    const track = previewTracks.find(item => item.id === button.dataset.featured);
    for (const option of hero.querySelectorAll('[data-featured]')) {
      option.setAttribute('aria-pressed',String(option === button));
    }
    defaultIntro.hidden = Boolean(track);
    trackIntro.hidden = !track;
    genre.textContent = track?.genre || 'Synthune';
    if (!track) return;
    const metadata = [track.country,track.genre].filter(Boolean).join(' · ');
    trackIntro.innerHTML = '<h2 class="hero-track-title">'+escape(track.title)+'</h2>'
      + '<p class="hero-track-artist"><span>'+escape(track.artist)+(metadata ? '<small>'+escape(metadata)+'</small>' : '')+'</span></p>'
      + '<div class="actions"><button class="button hero-track-play" type="button">▶ '+escape(translate('Pusti pesmu','Play track'))+'</button>'
      + '<a class="quiet">'+escape(translate('Javna stranica','Public page'))+'</a></div>';
  });
});

async function loadPreviewTracks() {
  try {
    const response = await fetch('/api/tracks',{cache:'no-store',signal:AbortSignal.timeout(6000)});
    if (!response.ok) throw new Error();
    const {tracks} = await response.json();
    previewTracks = tracks.filter(track => track.status === 'published').slice(0,featuredLimit);
  } catch {
    trackPreviewError = true;
  }
  if (cmsView === 'content' && (section === 'hero' || section === 'header')) renderPreview();
}

function schedulePreview() {
  clearTimeout(previewTimer);
  updateSamples();
  previewTimer = setTimeout(renderPreview,140);
}

function insertItem(path) {
  const list = read(path);
  if (list.length >= (path === 'faq.items' ? 24 : 20)) return;
  const localizedBlank = () => ({sr:'',en:''});
  list.push(path === 'faq.items' ? {question:localizedBlank(),answer:{sr:emptyRichText(),en:emptyRichText()}}
    : {label:localizedBlank(),href:'',visible:true});
  change();
  renderEditor();
  fields.querySelector(`[data-list="${path}"][data-index="${list.length-1}"] input`).focus();
}

function moveItem(path, from, to) {
  const list = read(path);
  if (from === to || to < 0 || to >= list.length) return;
  list.splice(to,0,list.splice(from,1)[0]);
  change();
  renderEditor();
  fields.querySelector(`[data-list="${path}"][data-index="${to}"] .drag-handle`).focus();
}

function openLibrary(path) {
  mediaDestination = path;
  $('#media-grid').innerHTML = images.map(item => `<button type="button" class="media-tile" data-image="${escape(item.name)}">
    <img src="${escape(mediaUrl(item.name))}" alt="" loading="lazy"><span>${escape(item.original_name)}</span></button>`).join('');
  $('#media-dialog').showModal();
}

async function compressImage(file) {
  if (!['image/jpeg','image/png','image/webp'].includes(file.type)) throw new Error('Izaberi JPG, PNG ili WebP sliku.');
  if (file.size > 24 * 1024 * 1024) throw new Error('Izvorna slika može imati najviše 24 MB.');
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    for (const max of [1800,1400,1000]) {
      const scale = Math.min(1,max/Math.max(bitmap.width,bitmap.height));
      canvas.width = Math.max(1,Math.round(bitmap.width*scale));
      canvas.height = Math.max(1,Math.round(bitmap.height*scale));
      context.drawImage(bitmap,0,0,canvas.width,canvas.height);
      const image = await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',.83));
      if (image?.type === 'image/webp' && image.size <= 768*1024) return image;
    }
    throw new Error('Slika ne može da se optimizuje u ovom pregledaču.');
  } finally { bitmap.close(); }
}

function asyncAction(action) {
  return async (...args) => {
    if (busy) return;
    busy = true;
    message('');
    updateActions();
    try { await action(...args); }
    catch (error) {
      if (error.mfa) showMfa(error.mfa);
      else message(error.message,true);
    }
    finally { busy = false; updateActions(); }
  };
}

const uploadImage = asyncAction(async (file,path) => {
  const body = await compressImage(file);
  const {image} = await api('/media',{method:'POST',headers:{
    'Content-Type':'image/webp','X-Image-Name':encodeURIComponent(file.name)
  },body});
  if (!images.some(item=>item.name === image.name)) images.unshift(image);
  write(path,image.name);
  renderEditor();
  message('Slika je u biblioteci i izabrana je za ovaj nacrt.');
});

function setDraft(saved) {
  draft = normalizeHome(saved.document);
  revision = saved.revision;
  dirty = false;
}

const save = asyncAction(async () => {
  const result = await post('/draft',{revision,document:draft});
  setDraft(result.draft);
  message('Nacrt je sačuvan.');
});

function updateRelease(latest) {
  const previous = history[0];
  history = [latest,...history.filter(item=>item.release !== latest.release)];
  updateActions();
  if (previous?.release === latest.release && previous.verified_at === latest.verified_at && previous.commit_sha === latest.commit_sha) return;
  if (cmsView === 'publishing') renderPublishing();
  else if (section === 'history') renderEditor();
}

function pollDeploy(latest) {
  clearTimeout(pollTimer);
  if (!latest?.commit_sha || latest.verified_at) return;
  const started = Date.now();
  async function checkLive() {
    try {
      const {latest:current,published:live} = await api('/status');
      if (!current || current.release !== latest.release) return;
      updateRelease(current);
      if (current.verified_at) {
        published = normalizeHome(live);
        updateActions();
        message('Objavljeno. Nova verzija je dostupna na sajtu.');
        return;
      }
    } catch {}
    if (Date.now()-started < 180000) pollTimer = setTimeout(checkLive,5000);
    else message('Commit je na GitHubu. Sačekaj završetak Netlify deploya i ponovo otvori CMS da proveriš status.');
  }
  pollTimer = setTimeout(checkLive,2500);
}

const publish = asyncAction(async () => {
  $('#publish-dialog').close();
  const {latest} = await post('/publish',{revision});
  updateRelease(latest);
  message(latest.verified_at ? 'Verzija je objavljena.' : 'Commit je poslat na GitHub. Netlify objava je u toku.');
  pollDeploy(latest);
});

const restore = asyncAction(async release => {
  if (dirty) throw new Error('Prvo sačuvaj trenutne izmene.');
  const {draft:saved} = await post('/restore',{revision,release});
  setDraft(saved);
  section = 'hero';
  showCmsView('content',true);
  message('Prethodna verzija je vraćena u nacrt.');
});

fields.addEventListener('input',event => {
  const control = event.target;
  if (control.dataset.path) {
    const value = control.type === 'checkbox' ? control.checked : control.type === 'range' ? Number(control.value) : control.value;
    write(control.dataset.path,value);
    const picker = fields.querySelector(`[data-color="${control.dataset.path}"]`);
    if (picker && /^#[0-9a-f]{6}$/i.test(value)) picker.value = value;
  }
  if (control.dataset.color) {
    write(control.dataset.color,control.value);
    fields.querySelector(`[data-path="${control.dataset.color}"]`).value = control.value;
  }
});

fields.addEventListener('change',event => {
  const control = event.target;
  if (control.dataset.upload && control.files[0]) uploadImage(control.files[0],control.dataset.upload);

});

function selectSection(next) {
  section = next;
  previewMode = 'ready';
  renderEditor();
}

sectionPicker.addEventListener('change', () => selectSection(sectionPicker.value));

document.addEventListener('click',event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.cmsView) {
    if (button.dataset.cmsView !== cmsView) showCmsView(button.dataset.cmsView,true);
    return;
  }
  if (button.dataset.cmsPane) {
    $('#workspace').dataset.mobilePane = button.dataset.cmsPane;
    document.querySelectorAll('[data-cms-pane]').forEach(control =>
      control.setAttribute('aria-pressed',String(control === button)));
    resizePreview();
    return;
  }
  if (button.dataset.section) {
    selectSection(button.dataset.section);
    $('#section-title').focus({preventScroll:true});
  }
  if (button.dataset.locale) {
    locale = button.dataset.locale;
    renderEditor();
  }
  if (button.dataset.width) {
    displayWidth = Number(button.dataset.width);
    document.querySelectorAll('[data-width]').forEach(control=>control.setAttribute('aria-pressed',String(control === button)));
    resizePreview();
  }
  if (button.dataset.add) insertItem(button.dataset.add);
  const card = button.closest('[data-list]');
  if (card) {
    const {list,index} = card.dataset;
    if (button.dataset.move) moveItem(list,Number(index),Number(index)+Number(button.dataset.move));
    if (button.hasAttribute('data-remove')) {
      read(list).splice(Number(index),1);
      change();
      renderEditor();
      fields.querySelector(`[data-add="${list}"]`).focus();
    }
  }
  if (button.dataset.media) openLibrary(button.dataset.media);
  if (button.dataset.image) {
    write(mediaDestination,button.dataset.image);
    $('#media-dialog').close();
    renderEditor();
    fields.querySelector(`[data-media="${mediaDestination}"]`).focus();
  }
  if (button.hasAttribute('data-close-dialog')) button.closest('dialog').close();
  if (button.dataset.restore) restore(button.dataset.restore);
  if (button.dataset.command) {
    const editor = richEditors.get(button.closest('.editor-shell').querySelector('[data-rich]'));
    const command = button.dataset.command;
    if (command === 'link') {
      linkEditor = editor;
      $('#link-url').value = editor.getAttributes('link').href || '';
      $('#link-error').textContent = '';
      $('#link-dialog').showModal();
      return;
    }
    const methods = {bold:'toggleBold',italic:'toggleItalic',bulletList:'toggleBulletList',orderedList:'toggleOrderedList',undo:'undo',redo:'redo'};
    editor.chain().focus()[methods[command]]().run();
  }
});

fields.addEventListener('dragstart',event => {
  const handle = event.target.closest('.drag-handle');
  if (!handle) return;
  const card = handle.closest('[data-list]');
  dragging = {path:card.dataset.list,index:Number(card.dataset.index)};
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain',card.dataset.index);
});
fields.addEventListener('dragover',event => {
  const card = event.target.closest('[data-list]');
  if (!card || dragging?.path !== card.dataset.list) return;
  event.preventDefault();
  fields.querySelector('[data-drop-target]')?.removeAttribute('data-drop-target');
  card.setAttribute('data-drop-target','');
});
fields.addEventListener('drop',event => {
  const card = event.target.closest('[data-list]');
  if (!card || dragging?.path !== card.dataset.list) return;
  event.preventDefault();
  moveItem(dragging.path,dragging.index,Number(card.dataset.index));
  dragging = null;
});
fields.addEventListener('dragend',() => {
  dragging = null;
  fields.querySelector('[data-drop-target]')?.removeAttribute('data-drop-target');
});

$('#link-form').addEventListener('submit',event => {
  event.preventDefault();
  const href = safeLink($('#link-url').value.trim());
  if (!href) {
    $('#link-error').textContent = 'Unesi ispravan link.';
    return;
  }
  $('#link-dialog').close();
  linkEditor.chain().focus().extendMarkRange('link').setLink({href}).run();
});
$('#remove-link').addEventListener('click',() => {
  $('#link-dialog').close();
  linkEditor.chain().focus().extendMarkRange('link').unsetLink().run();
});
$('#save-draft').addEventListener('click',save);
$('#publish').addEventListener('click',() => {
  try {
    normalizeHome(draft,true);
    $('#publish-changes').innerHTML = changedSections().map(key=>`<li>${sections[key]}</li>`).join('');
    $('#publish-dialog').showModal();
  } catch (error) { message(error.message,true); }
});
$('#confirm-publish').addEventListener('click',publish);
$('#preview-mode').addEventListener('change',event => {
  previewMode = event.target.value;
  renderPreview();
});
addEventListener('beforeunload',event => {
  if (!dirty) return;
  event.preventDefault();
  event.returnValue = true;
});
addEventListener('popstate',() => {
  if (role && $('#cms-mfa').hidden) showCmsView(new URLSearchParams(location.search).get('view'));
});
new ResizeObserver(resizePreview).observe(stage);

const mfa = mountCmsMfa(post,loadCms);
$('#cms-mfa-manage').addEventListener('click',() => showMfa('rotate'));

function showMfa(mode) {
  $('#workspace').hidden = true;
  $('#cms-publishing').hidden = true;
  $('#cms-actions').hidden = true;
  $('#cms-areas').hidden = true;
  $('#cms-workspace-switch').hidden = true;
  message('');
  mfa.open(mode);
}

async function loadCms() {
  try {
    const data = await api();
    if (!dirty) setDraft(data.draft);
    published = normalizeHome(data.published);
    ({images,history,role,publishEnabled} = data);
    mfa.close();
    $('#cms-workspace-switch').hidden = false;
    $('#cms-areas').hidden = role !== 'publisher';
    $('#editor-history').hidden = role === 'publisher';
    sectionPicker.replaceChildren(...Array.from(document.querySelectorAll('.cms-navigation [data-section]:not([hidden])'),
      button => new Option(sections[button.dataset.section],button.dataset.section)));
    $('#cms-actions').hidden = false;
    $('#cms-mfa-manage').hidden = data.mfaEnabled !== true;
    updateActions();
    showCmsView(new URLSearchParams(location.search).get('view'));
    pollDeploy(history[0]);
    loadPreviewTracks();
    message(role === 'publisher' && !publishEnabled ? 'Za objavu je potrebno povezati GitHub App. Čuvanje nacrta je dostupno.' : '');
  } catch (error) {
    if (error.mfa) {
      showMfa(error.mfa);
      return;
    }
    mfa.close();
    message(error.message,true);
    if (error.status === 401) {
      const signIn = document.createElement('a');
      signIn.href = cmsSignInUrl;
      signIn.textContent = 'Otvori prijavu';
      notice.append(document.createElement('br'),signIn);
    }
  }
}

await loadCms();
