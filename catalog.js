const demo = [
  ['Neon posle kiše','Luma Circuit','Srbija','Evropa','Srpski','Synthwave','8f55ff','ff9872'],
  ['Midnight in Shibuya','Yoru Signal','Japan','Azija','Japanski','City pop','e53961','55abf0'],
  ['Sol de Vidro','Nova Maré','Brazil','Južna Amerika','Portugalski','Elektronika','f27432','e7d85d'],
  ['Blue Hour','Static Bloom','Kanada','Severna Amerika','Engleski','Ambient','2454e0','89dadb'],
  ['Lagos After Dark','Omi Frequency','Nigerija','Afrika','Engleski','Afrobeats','3f8f6f','dfba46'],
  ['Svetla na moru','Adria Signal','Hrvatska','Evropa','Hrvatski','Downtempo','b64873','f3bba2']
].map(([title,artist,country,region,language,genre,a,b], id) => ({id:String(id), title,artist,country,region,language,genre,a,b, src:'demo-'+id+'.wav', demo:true}));

const demoReleaseDates = ['2026-11-20', '2026-09-14', '2026-11-22', '2026-07-03', '2026-10-02', '2026-08-21'];
const authorUrl = id => 'index.html?autor=' + encodeURIComponent(id);
const trackUrl = id => 'index.html?pesma=' + encodeURIComponent(id);

const catalogFields = ['region', 'genre', 'country', 'language'];
const catalogRegions = ['Evropa', 'Azija', 'Afrika', 'Severna Amerika', 'Južna Amerika', 'Okeanija', 'Antarktik'];
// English label, Serbian label (if different), then accepted spellings.
const genreNames = [
  ['Pop'], ['Rock','Rok'], ['Hip-Hop','Hip-Hop','Hip Hop','Hiphop','Hip‐Hop','Hip‑Hop'],
  ['Rap','Rep'], ['R&B','R&B','RnB','Rhythm and Blues'], ['Electronic','Elektronika'],
  ['Drum & Bass','Drum & Bass','Drum and Bass','Drum n Bass','DnB'],
  ['Ambient'], ['Synthwave'], ['City pop'], ['Afrobeats'], ['Downtempo'],
  ['House'], ['Techno','Tehno'], ['Trance'], ['Disco','Disko'], ['Trap','Trep'],
  ['Folk'], ['Jazz','Džez'], ['Classical','Klasična muzika'], ['Metal'], ['Punk','Pank'],
  ['Soul'], ['Funk','Fank'], ['Country','Kantri'], ['Reggae','Rege'], ['Blues','Bluz'],
  ['Indie'], ['K-pop','K-pop','Kpop'], ['Reggaeton'], ['Afrobeat']
];
const catalogLocaleAliases = ['en', 'sr-Latn', 'sr-Cyrl', 'es', 'de', 'pt', 'fr'];
const catalogAliases = new Map();
const catalogMetadata = new Map(catalogFields.map(field => [field, new Map()]));

function normalizeCatalogText(value) {
  return String(value ?? '').toLowerCase().normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1').replaceAll('đ', 'dj')
    .trim().replace(/\s+/g, ' ');
}

function catalogFacetAliases(field) {
  if (catalogAliases.has(field)) return catalogAliases.get(field);
  const aliases = new Map();
  if (field === 'country' || field === 'language') {
    const type = field === 'country' ? 'region' : 'language';
    const names = catalogLocaleAliases.map(locale => new Intl.DisplayNames(locale, {type, fallback:'none'}));
    for (const first of 'abcdefghijklmnopqrstuvwxyz') {
      for (const second of 'abcdefghijklmnopqrstuvwxyz') {
        const code = first + second;
        const canonical = type === 'region' ? new Intl.Locale('und-' + code).region : new Intl.Locale(code).toString();
        const labels = names.map(display => display.of(canonical));
        if (!labels[0] || canonical === 'ZZ') continue;
        const entry = {key:canonical, labels};
        for (const name of [code, canonical, ...labels]) {
          if (name) aliases.set(normalizeCatalogText(name), entry);
        }
      }
    }
  } else if (field === 'genre') {
    for (const [english, serbian = english, ...variants] of genreNames) {
      const entry = {key:english, labels:[english, serbian], variants};
      for (const name of [...entry.labels, ...variants]) aliases.set(normalizeCatalogText(name), entry);
    }
  } else {
    const names = catalogRegions;
    for (const name of names) {
      const english = i18n.englishText(name);
      const entry = {key:normalizeCatalogText(name), labels:[english, name]};
      aliases.set(normalizeCatalogText(name), entry);
      aliases.set(normalizeCatalogText(english), entry);
    }
  }
  catalogAliases.set(field, aliases);
  return aliases;
}

function catalogFacet(field, value) {
  const raw = String(value ?? '').trim();
  const cache = catalogMetadata.get(field);
  if (cache.has(raw)) return cache.get(raw);
  const normalized = normalizeCatalogText(raw);
  const entry = catalogFacetAliases(field).get(normalized);
  const localIndex = catalogLocaleAliases.indexOf(i18n.locale);
  const label = !entry ? raw
    : field === 'country' || field === 'language'
      ? entry.labels[localIndex] ?? entry.labels[0]
      : t(entry.labels[1]);
  const facet = {
    key: entry ? 'known:' + entry.key : normalized && 'name:' + normalized,
    label: entry ? label.charAt(0).toLocaleUpperCase(i18n.locale) + label.slice(1) : label,
    terms: normalizeCatalogText([raw, label, ...(entry?.labels ?? []), ...(entry?.variants ?? [])].join(' '))
  };
  cache.set(raw, facet);
  return facet;
}

function catalogSearchTerms(query) {
  const normalized = normalizeCatalogText(query);
  return normalized ? normalized.split(' ') : [];
}

function trackMatchesCatalogSearch(track, terms) {
  if (!terms.length) return true;
  const text = [normalizeCatalogText(track.title), normalizeCatalogText(track.artist),
    ...catalogFields.map(field => catalogFacet(field, track[field]).terms)];
  return terms.every(term => text.some(value => value.includes(term)));
}

async function saveFollowing(author, selected) {
  const response = await fetch('/api/following', {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({author, selected})
  });
  return {response, result: await response.json()};
}

async function saveVote(track, selected) {
  const response = await fetch('/api/votes', {
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({track, selected})
  });
  const result = await response.json();
  return {response, result};
}
