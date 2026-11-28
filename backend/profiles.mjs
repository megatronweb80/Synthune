import {ApiError, avatarUrl, currentUser, json, listTracks, readJson} from './accounts.mjs';
import {uploadId, uploadIdPattern, uploadSpec} from './track-storage.mjs';

async function profiles(query, owner, viewer) {
  const rows = await query(`
    SELECT u.id,u.name,COALESCE(p.country,(
        SELECT country FROM tracks WHERE owner=u.id AND status='published'
        ORDER BY first_published DESC,id LIMIT 1
      ),'') AS country,COALESCE(p.bio,'') AS bio,p.avatar_key,
      (p.owner IS NOT NULL OR EXISTS(
        SELECT 1 FROM tracks WHERE owner=u.id AND status='published'
      )) AS public
    FROM users u LEFT JOIN author_profiles p ON p.owner=u.id
    WHERE ($1::text IS NOT NULL AND u.id=$1)
       OR ($1 IS NULL AND EXISTS(SELECT 1 FROM author_follows f WHERE f.follower=$2 AND f.author=u.id))
    ORDER BY lower(u.name),u.id
  `, [owner,viewer]);
  return rows.map(({avatar_key,...profile})=>({...profile,avatar:avatarUrl(profile.id,avatar_key)}));
}

async function profileFor(query, owner) {
  const [profile] = await profiles(query,owner,null);
  return profile;
}

async function followAuthor(query, user, {author,selected}) {
  if (typeof author !== 'string' || !uploadIdPattern.test(author) || typeof selected !== 'boolean') {
    throw new ApiError(400,'Zahtev nije ispravan.');
  }
  if (author === user.id) throw new ApiError(403,'Ne možeš da pratiš sopstveni profil.');
  if (selected) {
    const profile = await profileFor(query,author);
    if (!profile?.public) throw new ApiError(404,'Profil autora nije pronađen.');
    await query('INSERT INTO author_follows (follower,author) VALUES ($1,$2) ON CONFLICT DO NOTHING',[user.id,author]);
  } else {
    await query('DELETE FROM author_follows WHERE follower=$1 AND author=$2',[user.id,author]);
  }
  return {following:selected};
}

async function saveProfile(query, storage, user, data) {
  const {operation, token, removeAvatar} = data;
  const country = typeof data.country === 'string' ? data.country.trim() : '';
  const bio = typeof data.bio === 'string' ? data.bio.trim() : '';
  if (Array.from(country).length > 60 || Array.from(bio).length > 400 ||
      country.includes(String.fromCharCode(0)) || bio.includes(String.fromCharCode(0))) {
    throw new ApiError(400,'Zemlja može imati do 60, a opis do 400 znakova.');
  }
  const file = uploadSpec('avatar',data.avatar);
  if (file && !storage) throw new ApiError(503,'Otpremanje profilne slike trenutno nije dostupno.');
  if (operation === 'prepare' && file) {
    const batch = uploadId();
    return {token:batch, upload:await storage.upload(user.id,batch,'avatar',file)};
  }
  if (operation !== 'save' || (file && (typeof token !== 'string' || !uploadIdPattern.test(token)))) {
    throw new ApiError(400,'Zahtev nije ispravan.');
  }
  const avatar = file ? await storage.commit(user.id,token,'avatar',file) : null;
  const replace = Boolean(avatar || removeAvatar === 'on');
  const [previous] = replace
    ? await query('SELECT avatar_key FROM author_profiles WHERE owner=$1',[user.id]) : [];
  const [saved] = await query(`
    INSERT INTO author_profiles(owner,country,bio,avatar_key,avatar_type) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT(owner) DO UPDATE SET country=excluded.country,bio=excluded.bio,
      avatar_key=CASE WHEN $6 THEN excluded.avatar_key ELSE author_profiles.avatar_key END,
      avatar_type=CASE WHEN $6 THEN excluded.avatar_type ELSE author_profiles.avatar_type END
    WHERE NOT $6 OR author_profiles.avatar_key IS NOT DISTINCT FROM $7
    RETURNING owner
  `, [user.id,country,bio,avatar?.key || null,avatar?.type || null,replace,previous?.avatar_key || null]);
  if (!saved) {
    if (avatar) await storage.remove(avatar.key).catch(() => {});
    throw new ApiError(409,'Profil je u međuvremenu izmenjen. Osveži stranicu i pokušaj ponovo.');
  }
  if (replace && storage && previous?.avatar_key?.startsWith('tracks/' + user.id + '/')) {
    await storage.remove(previous.avatar_key).catch(() => {});
  }
  return {profile:await profileFor(query,user.id)};
}

export function createProfilesApi(query, storage) {
  return async request => {
    const url = new URL(request.url);
    const {method} = request;
    const author = /^\/api\/authors\/([a-f0-9]{32})$/.exec(url.pathname);
    const avatar = /^\/media\/authors\/([a-f0-9]{32})\/avatar$/.exec(url.pathname);
    try {
      if (author && method === 'GET') {
        const profile = await profileFor(query,author[1]);
        if (!profile?.public) throw new ApiError(404,'Profil autora nije pronađen.');
        const user = await currentUser(query,request);
        let follow = 'guest';
        if (user?.id === author[1]) follow = 'own';
        else if (user) {
          const [row] = await query('SELECT 1 FROM author_follows WHERE follower=$1 AND author=$2',[user.id,author[1]]);
          follow = row ? 'following' : 'available';
        }
        return json({profile,tracks:await listTracks(query,null,null,author[1]),follow});
      }
      if (avatar && ['GET','HEAD'].includes(method)) {
        const [row] = await query('SELECT avatar_key FROM author_profiles WHERE owner=$1',[avatar[1]]);
        if (!row?.avatar_key) throw new ApiError(404,'Profil autora nije pronađen.');
        if (!storage) throw new ApiError(503,'Server trenutno nije dostupan.');
        return new Response(null,{status:307,headers:{
          Location:await storage.read(row.avatar_key,method),'Cache-Control':'no-store','Referrer-Policy':'no-referrer'
        }});
      }
      if (['/api/my-profile','/api/following'].includes(url.pathname) && ['GET','POST'].includes(method)) {
        if (method === 'POST' && request.headers.get('origin') !== url.origin) {
          throw new ApiError(403,'Zahtev mora da potiče sa sajta Synthune.');
        }
        const user = await currentUser(query,request);
        if (url.pathname === '/api/following') {
          if (!user) throw new ApiError(401,'Prijavi se da pratiš autore.');
          return json(method === 'GET' ? {authors:await profiles(query,null,user.id)}
            : await followAuthor(query,user,await readJson(request)));
        }
        if (!user) throw new ApiError(401,'Prijavi se da urediš profil.');
        if (method === 'GET') return json({profile:await profileFor(query,user.id),directAvatarUpload:true});
        return json(await saveProfile(query,storage,user,await readJson(request)));
      }
      throw new ApiError(404,'Stranica nije pronađena.');
    } catch (error) {
      if (error instanceof ApiError) return json({error:error.message},error.status);
      console.error('Synthune profile API failed',{code:error.code || error.name || 'internal'});
      return json({error:'Profil autora trenutno nije dostupan.'},503);
    }
  };
}
