import {createHash, randomUUID} from 'node:crypto';
import {
  S3Client, PutObjectCommand, CopyObjectCommand, DeleteObjectCommand,
  HeadObjectCommand, GetObjectCommand, GetBucketCorsCommand, PutBucketCorsCommand
} from '@aws-sdk/client-s3';
import {getSignedUrl} from '@aws-sdk/s3-request-presigner';
import {ApiError} from './accounts.mjs';

const audioTypes = new Set(['audio/mpeg','audio/wav','audio/x-wav','audio/ogg','audio/mp4',
  'audio/flac','audio/aac','audio/webm']);
const imageTypes = new Set(['image/png','image/jpeg','image/webp','image/gif']);
export const uploadIdPattern = /^[a-f0-9]{32}$/;
export const uploadId = () => randomUUID().replaceAll('-', '');

export function uploadSpec(kind, input) {
  if (input == null) return null;
  const audio = kind === 'audio';
  const avatar = kind === 'avatar';
  const limit = audio ? 256 : avatar ? 5 : 32;
  const label = audio ? 'Audio fajl' : avatar ? 'Profilna slika' : 'Omot';
  const {type, size} = input;
  if (!Number.isSafeInteger(size) || size < 1 || !(audio ? audioTypes : imageTypes).has(type) || (avatar && type === 'image/gif')) {
    throw new ApiError(400, avatar ? 'Profilna slika nije ispravna ili format ne odgovara fajlu.' : 'Format audio fajla ili omota nije podržan.');
  }
  if (size > limit * 1024 * 1024) throw new ApiError(413, label + ' može imati do ' + limit + ' MB.');
  return {type,size};
}

function starts(buffer, value, offset = 0) {
  return buffer.subarray(offset, offset + value.length).equals(Buffer.from(value, 'latin1'));
}

function matchesFormat(bytes, type) {
  switch (type) {
    case 'audio/wav':
    case 'audio/x-wav': return bytes.length >= 44 && (starts(bytes,'RIFF') || starts(bytes,'RF64')) && starts(bytes,'WAVE',8);
    case 'audio/ogg': return starts(bytes,'OggS');
    case 'audio/flac': return starts(bytes,'fLaC');
    case 'audio/mp4': return bytes.length >= 16 && starts(bytes,'ftyp',4);
    case 'audio/webm': return starts(bytes,'\x1a\x45\xdf\xa3');
    case 'audio/mpeg':
    case 'audio/aac': return bytes.length >= 10 && (starts(bytes,'ID3') || (bytes[0] === 255 && (bytes[1] & 224) === 224));
    case 'image/png': return starts(bytes,'\x89PNG\r\n\x1a\n');
    case 'image/jpeg': return starts(bytes,'\xff\xd8\xff');
    case 'image/webp': return starts(bytes,'RIFF') && starts(bytes,'WEBP',8);
    case 'image/gif': return starts(bytes,'GIF87a') || starts(bytes,'GIF89a');
    default: return false;
  }
}

export function createTrackStorage(env = process.env) {
  const {SYNTHUNE_S3_ENDPOINT:endpoint, SYNTHUNE_S3_REGION:region, SYNTHUNE_S3_BUCKET:bucket,
    SYNTHUNE_S3_KEY:accessKeyId, SYNTHUNE_S3_SECRET:secretAccessKey} = env;
  if (!endpoint || !region || !bucket || !accessKeyId || !secretAccessKey) return null;
  const client = new S3Client({
    region, endpoint, forcePathStyle:true, credentials:{accessKeyId,secretAccessKey},
    requestChecksumCalculation:'WHEN_REQUIRED', responseChecksumValidation:'WHEN_REQUIRED',
    maxAttempts:2
  });
  const object = Key => ({Bucket:bucket,Key});
  const remove = key => client.send(new DeleteObjectCommand(object(key)), {abortSignal:AbortSignal.timeout(5000)});
  const stagingKey = (owner, id, kind) => `uploads/${owner}/${id}/${kind}`;
  const origin = env.SYNTHUNE_UPLOAD_ORIGIN || 'https://synthune.netlify.app';
  let cors;

  async function ensureCors() {
    const options = {abortSignal:AbortSignal.timeout(8000)};
    let rules = [];
    try {
      const configuration = await client.send(new GetBucketCorsCommand({Bucket:bucket}), options);
      rules = configuration.CORSRules || [];
    } catch (error) {
      if (error.name !== 'NoSuchCORSConfiguration') throw error;
    }
    const methods = ['PUT','GET','HEAD'];
    const headers = ['content-type','range'];
    if (rules.some(rule=>rule.AllowedOrigins?.includes(origin) &&
        methods.every(method=>rule.AllowedMethods?.includes(method)) &&
        headers.every(header=>rule.AllowedHeaders?.some(allowed=>allowed.toLowerCase() === header)))) return;
    const rule = {
      ID:'synthune-browser-upload', AllowedOrigins:[origin], AllowedMethods:methods, AllowedHeaders:headers,
      ExposeHeaders:['ETag','Content-Range','Accept-Ranges'], MaxAgeSeconds:300
    };
    await client.send(new PutBucketCorsCommand({
      Bucket:bucket,CORSConfiguration:{CORSRules:[...rules.filter(existing=>existing.ID !== rule.ID),rule]}
    }), options);
  }

  return {
    async upload(owner, id, kind, file, expiresIn = 900) {
      cors ??= ensureCors().catch(error=>{ cors = undefined; throw error; });
      await cors;
      const url = await getSignedUrl(client, new PutObjectCommand({
        ...object(stagingKey(owner,id,kind)), ContentLength:file.size, ContentType:file.type
      }), {expiresIn, signableHeaders:new Set(['content-length','content-type'])});
      return {url,type:file.type};
    },

    async commit(owner, id, kind, file) {
      const staging = stagingKey(owner,id,kind);
      const key = `tracks/${owner}/${uploadId()}/${kind}`;
      const signal = AbortSignal.timeout(38000);
      let copied = false;
      try {
        const metadata = await client.send(new HeadObjectCommand(object(staging)), {abortSignal:signal});
        if (metadata.ContentLength !== file.size || metadata.ContentType !== file.type) {
          throw new ApiError(400, 'Format audio fajla ili omota nije podržan.');
        }
        // Only the server can write the destination. Reusing an upload URL cannot change a reviewed file.
        copied = true;
        await client.send(new CopyObjectCommand({
          ...object(key), CopySource:bucket + '/' + staging, CopySourceIfMatch:metadata.ETag
        }), {abortSignal:signal});
        const audio = kind === 'audio';
        const {Body, ContentLength, ContentType} = await client.send(new GetObjectCommand({
          ...object(key), ...(audio ? {} : {Range:'bytes=0-63'})
        }), {abortSignal:signal});
        const hash = audio ? createHash('sha256') : null;
        if (ContentType !== file.type || (audio && ContentLength !== file.size)) {
          Body?.destroy?.();
          throw new ApiError(400, 'Format audio fajla ili omota nije podržan.');
        }
        let size = 0;
        let header = Buffer.alloc(0);
        for await (const chunk of Body) {
          size += chunk.length;
          if (size > file.size) throw new ApiError(400, 'Format audio fajla ili omota nije podržan.');
          if (header.length < 64) header = Buffer.concat([header, Buffer.from(chunk.subarray(0,64-header.length))]);
          hash?.update(chunk);
        }
        if (!matchesFormat(header,file.type) || (audio && size !== file.size)) {
          throw new ApiError(400, audio ? 'Audio fajl nije ispravan ili format ne odgovara fajlu.'
            : kind === 'avatar' ? 'Profilna slika nije ispravna ili format ne odgovara fajlu.'
            : 'Format audio fajla ili omota nije podržan.');
        }
        return {key,type:file.type,hash:hash?.digest('hex')};
      } catch (error) {
        if (copied) await remove(key).catch(() => {});
        if (error.$metadata?.httpStatusCode === 404) throw new ApiError(400, 'Otpremanje fajla nije završeno. Pokušaj ponovo.');
        throw error;
      } finally {
        await remove(staging).catch(() => {});
      }
    },

    remove,
    removeStaged(owner,id,kind) {
      return remove(stagingKey(owner,id,kind));
    },
    async size(key) {
      const metadata = await client.send(new HeadObjectCommand(object(key)), {abortSignal:AbortSignal.timeout(5000)});
      if (!Number.isSafeInteger(metadata.ContentLength) || metadata.ContentLength < 0) throw new Error('Missing object size');
      return metadata.ContentLength;
    },
    read(key, method, responseCacheControl) {
      const command = method === 'HEAD' ? new HeadObjectCommand(object(key))
        : new GetObjectCommand({...object(key),ResponseCacheControl:responseCacheControl});
      return getSignedUrl(client, command, {expiresIn:300});
    }
  };
}
