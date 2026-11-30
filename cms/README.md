# Synthune CMS

## Netlify and Neon setup

1. Apply `db/site-cms.sql` to the Neon database used by this Netlify site. The migration is additive.
2. In the Netlify production Functions environment, set `SYNTHUNE_CMS_PUBLISHERS` to the authorized Synthune user ID or a comma-separated list of IDs. The optional `SYNTHUNE_CMS_EDITORS` grants draft and media access. IDs come from `users.id`, or from `/api/session` for an already signed-in account. Studio moderation does not grant CMS access.
3. Create a GitHub App with repository **Contents: Read and write** and install it only on `megatronweb80/Synthune`. Configure `SYNTHUNE_CMS_GITHUB_APP_ID`, `SYNTHUNE_CMS_GITHUB_INSTALLATION_ID` and `SYNTHUNE_CMS_GITHUB_PRIVATE_KEY` as production Functions variables. Keep the private key in Netlify. Drafting works before this integration is configured.
4. Netlify builds production from `main`. The CMS checks `https://synthune.netlify.app/cms-release.json` to verify that the committed release is public. Set `SYNTHUNE_CMS_LIVE_URL` in production if the public origin changes.
5. Deploy, sign in to Synthune and open **Site administration → Open CMS** from the avatar menu. The entry point is `/administracija.html`.

## Publishing

`site-content/home.json` contains the published homepage snapshot. A publish adds referenced optimized images to `site-content/media/` in the same commit. The build renders the Serbian and English pages with their metadata, copies referenced images, versions CSS and JS URLs and serves a release marker. Restoring a release creates a draft. Publish again to make the restored version public.

After a CMS publish has deployed, pull the current `main` before pushing code changes from a local checkout.
