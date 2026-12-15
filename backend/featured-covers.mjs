import {featuredLimit} from '../cms/content.mjs';

const maxThumbnailBytes = 48 * 1024;

async function readThumbnail(origin, path) {
  if (!path?.startsWith('/.netlify/images?')) return '';
  const response = await fetch(new URL(path,origin), {redirect:'error',signal:AbortSignal.timeout(3000)});
  const size = Number(response.headers.get('content-length'));
  if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'image/webp' || size > maxThumbnailBytes) {
    await response.body?.cancel();
    return '';
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.byteLength;
    if (length > maxThumbnailBytes) return '';
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks,length);
  return bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP'
    ? 'data:image/webp;base64,' + bytes.toString('base64') : '';
}

export function createFeaturedCoverReader(origin, seed = {}) {
  // Paths include the cover revision, so a replaced cover gets a new cache entry.
  const cache = new Map(Object.entries(seed));
  return async path => {
    if (!path) return '';
    if (cache.has(path)) return cache.get(path);
    const pending = readThumbnail(origin,path).catch(() => '');
    cache.set(path,pending);
    if (cache.size > 24) cache.delete(cache.keys().next().value);
    const result = await pending;
    if (!result && cache.get(path) === pending) cache.delete(path);
    return result;
  };
}

export async function prebuildFeaturedCovers(origin) {
  const response = await fetch(new URL('/api/tracks',origin),{redirect:'error',signal:AbortSignal.timeout(5000)});
  if (!response.ok) throw new Error(`Public catalog returned ${response.status}`);
  const {tracks} = await response.json();
  const read = createFeaturedCoverReader(origin);
  const covers = await Promise.all(tracks.slice(0,featuredLimit).map(async track => {
    const path = track.cover_sizes?.thumbnail;
    return [path,await read(path)];
  }));
  return Object.fromEntries(covers.filter(([,image]) => image));
}
