import {homeSections} from './home-fields.mjs';

import {homePath, locales} from './locales.mjs';
export {homePath, locales} from './locales.mjs';
export const builtInImages = {
  'puls-hero.jpg': 'Puls · naslovna fotografija',
  'puls-music.jpg': 'Puls · muzička scena',
  'puls-access.jpg': 'Puls · muzička produkcija',
  'puls-gaming.jpg': 'Puls · igračka oprema',
  'puls-art.jpg': 'Puls · umetnički studio',
  'puls-talk.jpg': 'Puls · radni prostor',
  'hero-listeners-daylight.jpg': 'Synthune · Fotografija na dnevnom svetlu',
  'hero-listeners-mono.jpg': 'Synthune · Crno-bela Hero slika',
  'hero-listeners-ember.jpg': 'Synthune · Hero sa toplim svetlom',
  'hero-listeners.jpg': 'Synthune · originalna Hero slika',
  'hero-ai-studio.webp': 'Synthune · producentkinja u studiju',
  'hero-ai-dance-party.webp': 'Synthune · ples sa slušalicama',
  'hero-ai-group.webp': 'Synthune · muzičari u studiju'
};
const defaultHeroSlides = ['hero-ai-studio.webp','hero-ai-dance-party.webp','hero-ai-group.webp'];
export const featuredLimit = 3;
export const imagePattern = /^[a-f0-9]{64}\.webp$/;
const tags = {paragraph:'p', bulletList:'ul', orderedList:'ol', listItem:'li'};
export const emptyRichText = () => ({type:'doc', content:[{type:'paragraph'}]});

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character =>
    ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[character]));
}

export function safeLink(value) {
  if (typeof value !== 'string' || !value || /[\u0000-\u0020\u007f\\]/.test(value)) return '';
  if (/^#[a-z0-9][a-z0-9_-]*$/i.test(value)) return value;
  if (value.startsWith('/') && !value.startsWith('//')) return value;
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

function cleanRich(doc) {
  const allowed = {
    doc:['paragraph','bulletList','orderedList'],
    paragraph:['text','hardBreak'],
    bulletList:['listItem'],
    orderedList:['listItem'],
    listItem:['paragraph','bulletList','orderedList']
  };
  let remaining = 6500;
  function clean(node, depth) {
    if (!node || depth > 14 || --remaining < 0) throw new Error('Rich text je predugačak.');
    if (node.type === 'hardBreak') return {type:node.type};
    if (node.type === 'text') {
      const text = typeof node.text === 'string' ? node.text : '';
      remaining -= text.length;
      if (remaining < 0) throw new Error('Rich text je predugačak.');
      const marks = Array.isArray(node.marks) ? node.marks.slice(0,4).flatMap(mark => {
        if (mark?.type === 'italic' || mark?.type === 'bold') return [{type:mark.type}];
        const href = mark?.type === 'link' && safeLink(mark.attrs?.href);
        return href ? [{type:'link', attrs:{href}}] : [];
      }) : [];
      return text ? {type:'text',text,...(marks.length ? {marks} : {})} : null;
    }
    const children = Array.isArray(node.content) ? node.content
      .filter(item => allowed[node.type]?.includes(item?.type))
      .map(item => clean(item,depth+1)).filter(Boolean) : [];
    if (node.type === 'doc' && !children.length) children.push({type:'paragraph'});
    if (node.type === 'listItem' && children[0]?.type !== 'paragraph') children.unshift({type:'paragraph'});
    if (['bulletList','orderedList'].includes(node.type) && !children.length) return null;
    const start = node.attrs?.start;
    return {type:node.type,...(node.type === 'orderedList' && Number.isInteger(start) && start > 1 && start < 1000 ? {attrs:{start}} : {}),
      ...(children.length ? {content:children} : {})};
  }
  return doc?.type === 'doc' ? clean(doc,0) : emptyRichText();
}

function string(value, limit, name, required = false) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length > limit) throw new Error(`${name} može imati najviše ${limit} znakova.`);
  if (required && !text) throw new Error(`Popuni polje „${name}“ pre objave.`);
  return text;
}

function translated(value, limit, name, required) {
  return Object.fromEntries(locales.map(locale => [locale, string(value?.[locale] ?? (locale !== 'sr' ? value?.en : undefined),limit,name,required)]));
}

function rich(value) {
  return Object.fromEntries(locales.map(locale => [locale, cleanRich(value?.[locale] ?? (locale !== 'sr' ? value?.en : undefined))]));
}

function link(value, label, required) {
  const raw = string(value,800,label);
  const href = safeLink(raw);
  if ((raw && !href) || (required && !href)) throw new Error(`Unesi ispravno odredište za „${label}“.`);
  return href;
}

function contrast(background, foreground) {
  function brightness(color) {
    const rgb = color.slice(1).match(/.{2}/g).map(channel => parseInt(channel,16)/255)
      .map(channel => channel <= .04045 ? channel/.1292e2 : ((channel+.055)/1.055)**2.4);
    return rgb[0]*.2126 + rgb[1]*.7152 + rgb[2]*.0722;
  }
  const tones = [brightness(background),brightness(foreground)].sort((a,b)=>b-a);
  return (tones[0]+.05)/(tones[1]+.05);
}

function color(value, fallback) {
  if (!value) return fallback;
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error('Unesi ispravnu boju u HEX formatu.');
  return value.toLowerCase();
}

export function buttonContrast(background, foreground) {
  return contrast(background || '#dce6ff',foreground);
}

function button(value, name, secondary, ready) {
  const background = color(value?.background,secondary ? '' : '#2447df');
  const foreground = color(value?.foreground,secondary ? '#1b2d6f' : '#ffffff');
  if (ready && buttonContrast(background,foreground) < 4.5) {
    throw new Error(`Povećaj kontrast teksta i pozadine za „${name}“ na najmanje 4.5:1.`);
  }
  return {label:translated(value?.label,60,name,ready),href:link(value?.href,name,ready),background,foreground};
}

function links(values, name, ready) {
  if (!Array.isArray(values) || values.length > 20) throw new Error('Lista linkova može imati do 20 stavki.');
  return values.map((item,index) => ({
    label:translated(item?.label,50,`${name} · stavka ${index+1}`,ready && item?.visible !== false),
    href:link(item?.href,`${name} · stavka ${index+1}`,ready && item?.visible !== false),
    visible:item?.visible !== false
  }));
}

function imageFile(value) {
  if (typeof value === 'string' && (Object.hasOwn(builtInImages,value) || imagePattern.test(value))) return value;
  throw new Error('Izaberi sliku iz biblioteke.');
}

function position(value, fallback) {
  return Number.isInteger(value) && value >= 0 && value <= 100 ? value : fallback;
}

function normalizeSection(schema, source, ready) {
  return Object.fromEntries(schema.groups.flatMap(group => group.fields.map(field => {
    const value = source?.[field.key] ?? field.initial;
    if (field.kind === 'image') return [field.key,imageFile(value)];
    if (field.kind === 'rich') return [field.key,rich(value)];
    if (field.kind === 'flag') return [field.key,value !== false];
    if (field.kind === 'action') return [field.key,button(value,field.label,false,ready)];
    if (field.kind === 'colors') {
      const background = color(value?.background,field.initial.background);
      const foreground = color(value?.foreground,field.initial.foreground);
      if (ready && buttonContrast(background,foreground) < 4.5) throw new Error(`Povećaj kontrast za „${field.label}“ na najmanje 4.5:1.`);
      return [field.key,{background,foreground}];
    }
    const text = translated(value,field.max,field.label,ready);
    if (ready && field.initial.sr.includes('{count}') && locales.some(locale=>!text[locale].includes('{count}'))) {
      throw new Error(`Zadrži {count} u polju „${field.label}“ u svim verzijama koje objavljuješ.`);
    }
    return [field.key,text];
  })));
}

export function normalizeHome(input, ready = false) {
  const hero = input?.hero;
  const faq = input?.faq;
  const seo = input?.seo;
  if (!hero || !faq || !seo || !Array.isArray(faq.items) || faq.items.length > 24) {
    throw new Error('Struktura početne nije ispravna. FAQ može imati do 24 pitanja.');
  }
  const canonical = Object.fromEntries(locales.map(locale => [locale,string(seo.canonical?.[locale],400,'Kanonski URL')]));
  for (const locale of locales) {
    if (canonical[locale] && !safeLink(canonical[locale]).startsWith('https://')) throw new Error('Kanonski URL mora početi sa https://.');
  }
  return {
    ...Object.fromEntries(Object.entries(homeSections).filter(([key])=>key !== 'header')
      .map(([key,schema])=>[key,normalizeSection(schema,input[key],ready)])),
    hero:{
      headline:translated(hero.headline,85,'H1 · Glavni naslov',ready),
      secondLine:translated(hero.secondLine,85,'Drugi red'),
      accent:translated(hero.accent,70,'Naglašeni deo'),
      description:rich(hero.description),
      image:{file:imageFile(hero.image?.file),alt:translated(hero.image?.alt,180,'Alt tekst slike',ready),
        x:position(hero.image?.x,62),y:position(hero.image?.y,48)},
      slides:defaultHeroSlides.map((file,index) => imageFile(hero.slides?.[index] ?? file)),
      equalizer:hero.equalizer !== false,
      primary:button(hero.primary,'Glavno dugme',false,ready),
      secondary:button(hero.secondary,'Pomoćno dugme',true,ready)
    },
    header:{...normalizeSection(homeSections.header,input.header,ready),links:links(input.header?.links,'Glavni meni',ready)},
    footer:{
      brand:translated(input.footer?.brand,80,'Tekst u footeru',ready),
      description:translated(input.footer?.description,160,'Opis u footeru'),
      links:links(input.footer?.links,'Footer',ready)
    },
    faq:{heading:translated(faq.heading,110,'H2 · Naslov FAQ sekcije',ready),
      items:faq.items.map((item,index) => ({
        question:translated(item?.question,160,`FAQ · pitanje ${index+1}`,ready),
        answer:rich(item?.answer)
      }))},
    seo:{
      title:translated(seo.title,85,'SEO naslov',ready),
      description:translated(seo.description,250,'Meta opis',ready),
      canonical,
      socialTitle:translated(seo.socialTitle,100,'Naslov za deljenje'),
      socialDescription:translated(seo.socialDescription,250,'Opis za deljenje'),
      socialImage:imageFile(seo.socialImage),
      indexable:seo.indexable !== false
    }
  };
}

export function renderRichText(node) {
  if (!node) return '';
  if (node.type === 'hardBreak') return '<br>';
  if (node.type === 'text') {
    return (node.marks || []).reduce((html,mark) => {
      if (mark.type === 'bold') return `<strong>${html}</strong>`;
      if (mark.type === 'italic') return `<em>${html}</em>`;
      const href = mark.type === 'link' && safeLink(mark.attrs?.href);
      return href ? `<a href="${escapeHtml(href)}">${html}</a>` : html;
    },escapeHtml(node.text));
  }
  const content = (node.content || []).map(renderRichText).join('');
  const tag = Object.hasOwn(tags,node.type) && tags[node.type];
  const start = tag === 'ol' && Number.isInteger(node.attrs?.start) ? ` start="${node.attrs.start}"` : '';
  return tag ? `<${tag}${start}>${content}</${tag}>` : content;
}

export function publicImage(file) {
  return Object.hasOwn(builtInImages,file) ? '/' + file : '/cms-media/' + encodeURIComponent(file);
}

function renderButton(button, locale, isPrimary) {
  const color = button.foreground;
  const background = button.background ? `;--cms-button-bg:${button.background}` : '';
  return `<a class="${isPrimary ? 'button' : 'quiet'} cms-hero-cta" ${button.href ? `href="${escapeHtml(button.href)}"` : ''}${isPrimary && button.href === '#radio' ? ' data-start-radio' : ''} style="--cms-button-fg:${color}${background}">${escapeHtml(button.label[locale])}</a>`;
}

export function renderFeaturedCards(tracks, thumbnails = []) {
  return tracks.map((track,index) => `<button type="button" class="hero-feature-option" data-featured="${escapeHtml(track.id)}" aria-pressed="false">
    ${track.cover ? `<img src="${escapeHtml(thumbnails[index] || track.cover)}"${!thumbnails[index] && track.cover_sizes?.thumbnail ? ` srcset="${escapeHtml(track.cover_sizes.thumbnail)}"` : ''} width="96" height="54" alt="" fetchpriority="high">` : '<span class="hero-feature-art" aria-hidden="true"></span>'}
    <span><strong>${escapeHtml(track.artist)}</strong><small>${escapeHtml(track.title)}</small></span>
  </button>`).join('');
}

export function renderHero(hero, locale, image = publicImage, featured) {
  const second = [escapeHtml(hero.secondLine[locale]),hero.accent[locale] && `<em>${escapeHtml(hero.accent[locale])}</em>`].filter(Boolean).join(' ');
  const responsive = hero.image.file === 'puls-hero.jpg'
    ? ' srcset="/puls-hero-small.jpg 768w, /puls-hero.jpg 1920w" sizes="100vw"'
    : hero.image.file === 'hero-listeners-daylight.jpg'
    ? ' srcset="/hero-listeners-daylight-640.jpg 640w, /hero-listeners-daylight-1024.jpg 1024w, /hero-listeners-daylight.jpg 1536w" sizes="100vw"'
    : '';
  const slides = hero.slides.map(file => ({
    src:image(file),
    srcset:defaultHeroSlides.includes(file) ? `/${file.replace('.webp','-small.webp')} 768w, /${file} 1672w` : ''
  }));
  return `<section class="hero shell" data-cms-rendered data-hero-slides="${escapeHtml(JSON.stringify(slides))}">
    <div class="intro">
      <p class="hero-track-genre">Synthune</p>
      <h1>${escapeHtml(hero.headline[locale])}${second ? ' ' + second : ''}</h1>
      <div class="hero-default-intro">
        <div class="hero-description">${renderRichText(hero.description[locale])}</div>
        <div class="actions">${renderButton(hero.primary,locale,true)}${renderButton(hero.secondary,locale,false)}</div>
      </div>
      <div class="hero-track-intro" hidden></div>
    </div>
    <figure class="feature">
      <img class="cms-hero-image" src="${escapeHtml(image(hero.image.file))}"${responsive} alt="${escapeHtml(hero.image.alt[locale])}" width="1536" height="1024" style="object-position:${hero.image.x}% ${hero.image.y}%" fetchpriority="high">
      ${hero.equalizer ? '<div class="home-signal hero-signal" data-home-signal="hero" data-home-cue aria-hidden="true"></div>' : ''}
    </figure>
    <div class="hero-side">
      <aside class="hero-featured"${featured.tracks?.length ? '' : ' hidden'}>
        <h2>${escapeHtml(featured.heading)}</h2><div class="hero-feature-list">
          <button type="button" class="hero-feature-option" data-featured="" aria-pressed="true"><img src="${escapeHtml(image(hero.image.file))}" alt="" width="96" height="54"><span><strong>${escapeHtml(featured.radio)}</strong><small>${escapeHtml(featured.station)}</small></span></button>
          ${featured.tracks ? renderFeaturedCards(featured.tracks) : '<!-- hero:featured-tracks -->'}
        </div>
      </aside>
    </div>
    <!-- hero:featured-data -->
  </section>`;
}

export function renderLinks(links, locale, {hiddenHref} = {}) {
  return links.filter(item => item.visible && item.href && item.label[locale])
    .map(item => `<a href="${escapeHtml(item.href)}"${item.href === hiddenHref ? ' hidden' : ''}>${escapeHtml(item.label[locale])}</a>`).join('');
}

export const policyLabels = {
  sr: {terms:'Uslovi korišćenja',privacy:'Politika privatnosti',refunds:'Politika povraćaja novca'},
  en: {terms:'Terms and Conditions',privacy:'Privacy Policy',refunds:'Refund Policy'},
  es: {terms:'Términos y condiciones',privacy:'Política de privacidad',refunds:'Política de reembolsos'},
  de: {terms:'Nutzungsbedingungen',privacy:'Datenschutzerklärung',refunds:'Erstattungsrichtlinie'},
  pt: {terms:'Termos e condições',privacy:'Política de privacidade',refunds:'Política de reembolso'},
  fr: {terms:'Conditions d’utilisation',privacy:'Politique de confidentialité',refunds:'Politique de remboursement'}
};

export function renderPolicyLinks(locale) {
  const suffix = locale === 'sr' ? '-sr' : '';
  const language = locale === 'sr' ? 'sr-Latn' : 'en';
  return Object.entries(policyLabels[locale]).map(([page,label]) =>
    `<a href="/${page}${suffix}.html" hreflang="${language}">${escapeHtml(label)}</a>`).join('');
}

export function renderFooter(footer, locale) {
  const brand = escapeHtml(footer.brand[locale]);
  const description = escapeHtml(footer.description[locale]);
  return `<div class="shell" data-cms-rendered>
    <div class="footer-identity"><a class="brand" href="${homePath(locale)}">
      <span class="brand-icon" aria-hidden="true"><i></i><i></i><i></i></span>${brand}</a>
      ${description ? `<p>${description}</p>` : ''}</div>
    <nav>${renderLinks(footer.links,locale)}${renderPolicyLinks(locale)}</nav>
  </div>`;
}

export function renderFaq(faq, locale) {
  const questions = faq.items.map(item => `<details><summary>${escapeHtml(item.question[locale])}</summary>${renderRichText(item.answer[locale])}</details>`).join('');
  return `<section class="shell help" id="pravila" aria-labelledby="faq-heading" data-cms-rendered>
    <h2 id="faq-heading">${escapeHtml(faq.heading[locale])}</h2>
    <div class="faq-list">${questions}</div>
  </section>`;
}

export function renderSeo(seo, locale, origin) {
  const canonical = language => seo.canonical[language] || new URL(homePath(language),origin).href;
  const absoluteImage = new URL(publicImage(seo.socialImage),origin).href;
  const title = escapeHtml(seo.title[locale]);
  const description = escapeHtml(seo.description[locale]);
  return `<title data-cms-rendered>${title}</title>
<meta name="description" content="${description}" data-cms-rendered>
<meta name="robots" content="${seo.indexable ? 'index, follow' : 'noindex, follow'}">
<link rel="canonical" href="${escapeHtml(canonical(locale))}">
${locales.map(language => `<link rel="alternate" hreflang="${language}" href="${escapeHtml(canonical(language))}">`).join('\n')}
<link rel="alternate" hreflang="x-default" href="${escapeHtml(canonical('en'))}">
<meta property="og:type" content="website">
<meta property="og:url" content="${escapeHtml(canonical(locale))}">
<meta property="og:title" content="${escapeHtml(seo.socialTitle[locale]) || title}">
<meta property="og:description" content="${escapeHtml(seo.socialDescription[locale]) || description}">
<meta property="og:image" content="${escapeHtml(absoluteImage)}">
<meta name="twitter:card" content="summary_large_image">`;
}

export function usedImages(document) {
  const sectionImages = Object.entries(homeSections).flatMap(([key,schema]) => schema.groups.flatMap(group =>
    group.fields.filter(field => field.kind === 'image').map(field => document[key][field.key])));
  return [...new Set([document.hero.image.file,...document.hero.slides,document.seo.socialImage,...sectionImages])].filter(file => imagePattern.test(file));
}
