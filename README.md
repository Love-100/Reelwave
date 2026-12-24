# Reelwave

A responsive app for openly licensed films and artist-authorized SoundCloud embeds.

Website: [Reelwave](https://well-being24x7.blogspot.com/2026/12/reelwave.html)

## GitHub sign-in and Cloudflare deployment

GitHub sign-in is implemented in a Cloudflare Worker. The OAuth client secret and session-signing key stay server-side; the OAuth access token is used to read the user's public profile and is not stored. Sign-in does not grant write access to GitHub or sync the app's saved list.

1. Install Node.js and Wrangler, then authenticate Cloudflare:

   ```sh
gh api --method PATCH repos/Love-100/Reelwave \
  -f homepage='https://well-being24x7.blogspot.com/2026/12/reelwave.html'

   npx wrangler login

   ```

2. Deploy once to create the Worker and get its `workers.dev` URL:

   ```sh
   npx wrangler deploy
   ```

3. In GitHub, create an OAuth App under **Settings → Developer settings → OAuth Apps**. Set its homepage to your Worker URL and its authorization callback to `https://YOUR-WORKER.workers.dev/auth/callback`.

4. Add the OAuth app settings and session key as Cloudflare secrets. Use the exact origin from your Worker URL for `APP_ORIGIN` (no trailing slash):

   ```sh
   npx wrangler secret put APP_ORIGIN
   npx wrangler secret put GITHUB_CLIENT_ID
   npx wrangler secret put GITHUB_CLIENT_SECRET
   npx wrangler secret put SESSION_SECRET
   ```

   Generate a unique session key with `openssl rand -hex 32` and enter its output when prompted for `SESSION_SECRET`. Do not commit secrets or put the client secret in browser code.

5. Deploy again:

   ```sh
   npx wrangler deploy
   ```

The Worker uses the GitHub `read:user` scope, checks OAuth state, creates a signed HttpOnly session cookie, and exposes only `GET /api/me` to the frontend. `/auth/logout` clears the session.

## Local development

Copy `.dev.vars.example` to `.dev.vars`, fill in a GitHub OAuth App configured with the localhost callback, then run:

```sh
npx wrangler dev --local-protocol http
```

Open `http://localhost:8787`. `.dev.vars` is ignored by Git.

Run the OAuth worker tests with Node.js:

```sh
node --test worker.test.mjs
```

## Configure media

Edit `config.js`:

- `jwPlayerLibraryId`: licensed JW Player library ID; blank uses the browser's native video player.
- `soundcloudTrackUrl`: public SoundCloud track or playlist URL whose creator permits embedding. Playback uses SoundCloud's official widget.

The catalog links to openly licensed Blender films. Media playback requires network access to the providers.

## Project files

- `index.html`, `styles.css`, `app.js` — accessible responsive frontend
- `worker.mjs` — GitHub OAuth and signed-session endpoints
- `worker.test.mjs` — OAuth flow and session tests
- `wrangler.jsonc` — Cloudflare Worker and static asset configuration
- `config.js` — public JW Player and SoundCloud configuration
