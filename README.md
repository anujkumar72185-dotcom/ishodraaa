# Velora (site title: Garden)

Hand-drawn map site (vanilla ES modules, no build step) for Vercel. Static files in `public/`, serverless functions in `api/`.

## Run locally
    node server.js        # http://localhost:3000 (uses an in-memory store, dev only)
    npm test              # API + logic tests
    node tests/browser.mjs && node tests/browser2.mjs   # browser tests (Playwright + Chrome)

## Deploy on Vercel (manual steps needed)
1. Import the folder as a project (Output Directory is already `public`, see vercel.json).
2. Add a free **Upstash Redis** store (Vercel Marketplace). It sets `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (or `KV_REST_API_URL` / `KV_REST_API_TOKEN`).
3. Set `ADMIN_TOKEN` (long random string) to approve notes at `/admin.html`.
4. Optional: `BLESSING_SALT` (random string used for hashing visitor tokens).
Without step 2 the blessing API answers 503 `not_configured` on Vercel; the site still works and says so politely.

## Things to fill in
- Secret word: `public/js/data/config.js` (`secretWord` is now set, plus the `secretNote` text shown after it).
- Real photos: `public/js/data/memories.js` (and recipe/template images). Empty slots show the "Sorry, main pic add nahi kar paya" card.
- Voice notes: put files in `public/voice/` and list them in `public/js/data/voice.js`.
- Pet Garden: opened from the card on the Cat Castle page (public/js/petgarden.js, css/petgarden.css). Pets and progress are saved in the visitor browser only.
- Songs: `public/audio/` + `public/js/data/tracks.js`. "La Maritz" loops site-wide; it starts only after a tap (browsers block autoplay).

## Privacy / limits
One blessing per visitor per rolling 24h, enforced server-side with an anonymous HttpOnly cookie (hashed). This is a friendly limit, not unbypassable (clearing cookies or another device gets around it). No fingerprinting. Notes are moderated before showing.
