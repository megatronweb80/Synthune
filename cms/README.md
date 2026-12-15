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

## Two-factor protection for CMS

1. Run `db/cms-mfa.sql` on the same production Neon database as `db/site-cms.sql`. The migration is additive and can run again. Sessions issued before the migration must sign in again to enroll.
2. After the migration, set `SYNTHUNE_CMS_MFA_KEY` as a secret and `SYNTHUNE_CMS_MFA_ENABLED=true` in Netlify's production Functions environment. Generate a 32-byte key with `openssl rand -hex 32` and store its 64-character hex output securely. Keep the same key across deployments because it encrypts the enrolled authenticator secrets.
3. Deploy the CMS functions and sign in to an authorized Synthune account. Open `/administracija.html`, scan the QR code in a TOTP authenticator, and confirm setup. Keep the eight one-time recovery codes somewhere separate from the phone.
4. Use a recovery code to open the CMS if the authenticator is unavailable. During that flow, choose **Poveži novi telefon** to register a replacement. Confirming the replacement invalidates the old codes and previously verified CMS sessions.

From the CMS, use **Rezervni kodovi** and a fresh authenticator code to replace the current set.

Before activation, existing CMS role checks protect access. Configure both variables together. A key also activates the check, and leaving the activation flag set while the key is missing blocks CMS access. Once activated, both CMS roles require verification tied to the current Synthune session for up to eight hours.
