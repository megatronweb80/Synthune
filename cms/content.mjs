import {homeSections} from './home-fields.mjs';

export const locales = ['sr', 'en'];
export const defaultImage = 'hero-listeners.jpg';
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
  if (required && !text) throw new Error(`Popuni polje „${name}“ na oba jezika pre objave.`);
  return text;
}

function translated(value, limit, name, required) {
  return Object.fromEntries(locales.map(locale => [locale, string(value?.[locale],limit,name,required)]));
}

function rich(value) {
  return Object.fromEntries(locales.map(locale => [locale, cleanRich(value?.[locale])]));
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
  return contrast(background || '#0b141a',foreground);
}

function button(value, name, secondary, ready) {
  const background = color(value?.background,secondary ? '' : '#96eee7');
  const foreground = color(value?.foreground,secondary ? '#b5e6e7' : '#081619');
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
  if (value === defaultImage || (typeof value === 'string' && imagePattern.test(value))) return value;
  throw new Error('Izaberi sliku iz biblioteke.');
}

function position(value, fallback) {
  return Number.isInteger(value) && value >= 0 && value <= 100 ? value : fallback;
}

function normalizeSection(schema, source, ready) {
  return Object.fromEntries(schema.groups.flatMap(group => group.fields.map(field => {
    const value = source?.[field.key] ?? field.initial;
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
      throw new Error(`Zadrži {count} u polju „${field.label}“ na oba jezika.`);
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
  const featured = hero.featured;
  if (featured && (typeof featured.id !== 'string' || !/^(?:[0-5]|[a-f0-9]{32})$/.test(featured.id))) {
    throw new Error('Izaberi ispravnu istaknutu pesmu.');
  }
  const canonical = translated(seo.canonical,400,'Kanonski URL');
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
      equalizer:hero.equalizer !== false,
      featured:featured ? {id:featured.id,title:string(featured.title,100,'Istaknuta pesma',ready),
        artist:translated(featured.artist,135,'Autor istaknute pesme',ready)} : null,
      primary:button(hero.primary,'Glavno dugme',false,ready),
      secondary:button(hero.secondary,'Pomoćno dugme',true,ready)
    },
    header:{...normalizeSection(homeSections.header,input.header,ready),links:links(input.header?.links,'Glavni meni',ready)},
    footer:{brand:translated(input.footer?.brand,80,'Tekst u footeru',ready),links:links(input.footer?.links,'Footer',ready)},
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
  return file === defaultImage ? '/' + defaultImage : '/cms-media/' + encodeURIComponent(file);
}

function renderButton(button, locale, isPrimary) {
  const color = button.foreground;
  const background = button.background ? `;--cms-button-bg:${button.background}` : '';
  return `<a class="${isPrimary ? 'button' : 'quiet'} cms-hero-cta" ${button.href ? `href="${escapeHtml(button.href)}"` : ''} style="--cms-button-fg:${color}${background}">${escapeHtml(button.label[locale])}</a>`;
}

export function renderHero(hero, locale, image = publicImage) {
  const second = [escapeHtml(hero.secondLine[locale]),hero.accent[locale] && `<em>${escapeHtml(hero.accent[locale])}</em>`].filter(Boolean).join(' ');
  const feature = hero.featured;
  const playLabel = locale === 'sr' ? 'Pusti' : 'Play';
  return `<section class="hero shell" data-cms-rendered>
    <div class="intro">
      <h1>${escapeHtml(hero.headline[locale])}${second ? '<br>' + second : ''}</h1>
      <div class="hero-description">${renderRichText(hero.description[locale])}</div>
      <div class="actions">${renderButton(hero.primary,locale,true)}${renderButton(hero.secondary,locale,false)}</div>
    </div>
    <figure class="feature">
      <img class="cms-hero-image" src="${escapeHtml(image(hero.image.file))}" alt="${escapeHtml(hero.image.alt[locale])}" width="1536" height="1024" style="object-position:${hero.image.x}% ${hero.image.y}%" fetchpriority="high">
      ${hero.equalizer ? '<div class="home-signal hero-signal" data-home-signal="hero" data-home-cue aria-hidden="true"></div>' : ''}
      ${feature ? `<figcaption data-hero-track="${escapeHtml(feature.id)}"><div><strong>${escapeHtml(feature.title)}</strong><span>${escapeHtml(feature.artist[locale])}</span></div><button class="play" type="button" data-sample="${escapeHtml(feature.id)}" aria-label="${playLabel} ${escapeHtml(feature.title)}" aria-pressed="false">▶</button></figcaption>` : ''}
    </figure>
  </section>`;
}

export function renderLinks(links, locale) {
  return links.filter(item => item.visible && item.href && item.label[locale])
    .map(item => `<a href="${escapeHtml(item.href)}">${escapeHtml(item.label[locale])}</a>`).join('');
}

export function renderFooter(footer, locale) {
  return `<div class="shell" data-cms-rendered><strong>${escapeHtml(footer.brand[locale])}</strong>${renderLinks(footer.links,locale)}</div>`;
}

export function renderFaq(faq, locale) {
  const questions = faq.items.map(item => `<details><summary>${escapeHtml(item.question[locale])}</summary>${renderRichText(item.answer[locale])}</details>`).join('');
  return `<section class="shell help" id="pravila" aria-labelledby="faq-heading" data-cms-rendered>
    <div><h2 id="faq-heading">${escapeHtml(faq.heading[locale])}</h2><div class="faq-rings" data-home-cue aria-hidden="true"><i></i><i></i><i></i></div></div>
    <div class="faq-list">${questions}</div>
  </section>`;
}

export function homePath(locale) {
  return locale === 'en' ? '/index-en.html' : '/';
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
<link rel="alternate" hreflang="sr" href="${escapeHtml(canonical('sr'))}">
<link rel="alternate" hreflang="en" href="${escapeHtml(canonical('en'))}">
<link rel="alternate" hreflang="x-default" href="${escapeHtml(canonical('sr'))}">
<meta property="og:type" content="website">
<meta property="og:url" content="${escapeHtml(canonical(locale))}">
<meta property="og:title" content="${escapeHtml(seo.socialTitle[locale]) || title}">
<meta property="og:description" content="${escapeHtml(seo.socialDescription[locale]) || description}">
<meta property="og:image" content="${escapeHtml(absoluteImage)}">
<meta name="twitter:card" content="summary_large_image">`;
}

export function usedImages(document) {
  return [...new Set([document.hero.image.file,document.seo.socialImage])].filter(file => imagePattern.test(file));
}
