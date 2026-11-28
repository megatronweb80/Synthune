import { cp, mkdir, readdir } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const output = new URL('dist/', root);
const assets = /^(?:[a-z][a-z0-9-]*\.(?:html|css|js)|cover-[0-5]\.jpg|demo-[0-5]\.wav|hero-listeners\.jpg|(?:synthune-icon|google-signin)\.png)$/;

await mkdir(output, {recursive: true});
const files = await readdir(root, {withFileTypes: true});
for (const file of files) {
  if (file.isFile() && assets.test(file.name)) {
    await cp(new URL(file.name, root), new URL(file.name, output));
  }
}
await cp(new URL('fonts/', root), new URL('fonts/', output), {recursive: true});
