import {createSign} from 'node:crypto';
import {ApiError} from './accounts.mjs';

const repo = 'megatronweb80/Synthune';
const snapshotPath = 'site-content/home.json';

export function githubPublisher(env = process.env, fetcher = fetch) {
  const id = env.SYNTHUNE_CMS_GITHUB_APP_ID;
  const installation = env.SYNTHUNE_CMS_GITHUB_INSTALLATION_ID;
  const key = env.SYNTHUNE_CMS_GITHUB_PRIVATE_KEY;
  if (!/^\d+$/.test(id || '') || !/^\d+$/.test(installation || '') || !key) return null;

  return async function publish(release, document, images) {
    const signal = AbortSignal.timeout(18000);
    async function send(path, token, method = 'GET', body) {
      const response = await fetcher('https://api.github.com' + path, {
        method, signal, headers:{Accept:'application/vnd.github+json', Authorization:`Bearer ${token}`,
          'X-GitHub-Api-Version':'2026-03-10', ...(body ? {'Content-Type':'application/json'} : {})},
        ...(body ? {body:JSON.stringify(body)} : {})
      });
      if (response.status === 409 || response.status === 422) {
        throw new ApiError(409,'GitHub nije prihvatio promenu grane. Proveri dozvole za objavu ili pokušaj ponovo ako je u međuvremenu stigao drugi commit.');
      }
      if (!response.ok) throw new ApiError(502,`GitHub nije prihvatio zahtev za objavu (${response.status}).`);
      return response.json();
    }
    const now = Math.floor(Date.now()/1000);
    const base64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const unsigned = `${base64({alg:'RS256',typ:'JWT'})}.${base64({iat:now-60,exp:now+540,iss:id})}`;
    const signature = createSign('RSA-SHA256').update(unsigned).sign(key.replace(/\\n/g,'\n'),'base64url');
    const {token} = await send(`/app/installations/${installation}/access_tokens`,`${unsigned}.${signature}`,'POST',{
      repositories:['Synthune'], permissions:{contents:'write'}
    });
    const git = (path,method,body) => send(`/repos/${repo}/git${path}`,token,method,body);
    const {object:{sha:head}} = await git('/ref/heads/main');
    const {content} = await send(`/repos/${repo}/contents/${snapshotPath}?ref=${head}`,token);
    const previous = JSON.parse(Buffer.from(content,'base64').toString('utf8'));
    if (previous.release === release) return head;

    const {tree:{sha:baseTree}} = await git(`/commits/${head}`);
    const blobs = await Promise.all(images.map(async ({name,base64:content}) => {
      const {sha} = await git('/blobs','POST',{content,encoding:'base64'});
      return {path:`site-content/media/${name}`,mode:'100644',type:'blob',sha};
    }));
    const {sha:tree} = await git('/trees','POST',{base_tree:baseTree,tree:[
      {path:snapshotPath,mode:'100644',type:'blob',content:JSON.stringify({release,document},null,2)+'\n'},
      ...blobs
    ]});
    const {sha} = await git('/commits','POST',{message:'Publish Synthune CMS content',tree,parents:[head]});
    await git('/refs/heads/main','PATCH',{sha,force:false});
    return sha;
  };
}
