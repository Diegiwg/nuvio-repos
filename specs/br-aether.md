# Site investigation spec: `br-aether`

- **Site**: Aether (pstream-based client)
- **Domains tested**: `rentry.co` (HTTP 200; the registry-relevant paste `rentry.co/aetherdomains` HTTP 200), `aether.bar` (HTTP 200, redirects to `https://aether.ist/`), `aether.ist` (HTTP 200, 12,647-byte SPA shell), `aether.st` (HTTP 200, alternative live frontend per the paste), `legacy.aether.mom` (DNS failure: curl (6) "Could not resolve host"). For reference, the app's hardcoded backend `backend.raccoonunbutteredbagel.zip` returned HTTP 403 to every route tried.
- **Investigated at**: 2026-11-28T23:47:41Z
- **Language / content**: `pt-BR` for `br-*` sites; the Aether UI itself is English (the registry section is Portuguese).

## Search

- Method / URL: **No public same-origin search API.** The SPA calls the standard TMDB API directly: `https://api.themoviedb.org/3/` (with `Bf = https://api.tmdb.org/3/` as fallback), e.g. `/search/multi`, `/movie/popular`, `/tv/popular`, `/discover/tv`, `/genre/{movie|tv}/list`. A **public** TMDB read token is hardcoded in the main bundle (`lf.TMDB_READ_API_KEY`, a JWT starting `eyJhbGciOiJIUzI1NiJ9...`) even though `config.js` leaves `VITE_TMDB_READ_API_KEY` empty. `config.js` also leaves `VITE_BACKEND_URL` and `VITE_CORS_PROXY_URL` empty, so the app falls back to the compiled constants.
- Required headers (Referer, Origin, tokens, cookies): TMDB search needs the public bearer token from the bundle (or `userConfig.tmdbApiKey`). The Aether backend additionally expects an auth challenge (`Ya()` returns `jwt|<token>`, `turnstile|<token>` or nothing) for scraper calls; no browser/cookie setup was available.
- Parameters: standard TMDB params (`query`, `api_key`, `language`, `page`, `append_to_response`).
- Real response sample (short JSON/HTML excerpt): `GET https://aether.ist/config.js` → HTTP 200, 899 bytes, `window.__CONFIG__ = { VITE_CORS_PROXY_URL: "", VITE_TMDB_READ_API_KEY: "", VITE_BACKEND_URL: null, ... };`. The SPA HTML contains only `<div id="root"></div>` plus `/assets/index-BSz0Wl0u.js` (HTTP 200, 795,263 bytes); no search data is server-rendered. The rentry paste "Aether Domains" (HTTP 200) states: `https://aether.st` ✅ "New Domain, VPS dep", `https://aether.bar` ❌ "redirects to https://aether.ist", `https://aether.cx` 🟡 "blocked in UK", `https://aether.ist` 🟡 "blocked in UK".
- Notes: `aether.bar` and `aether.ist` serve the same frontend; the registry's `rentry.co` domain is only an informational paste, not an API.

## Detail / media id

- Method / URL: client-side route `GET https://aether.ist/media/movie-603` → HTTP 200, 12,647-byte SPA shell (the same shell as `/`); metadata is fetched in the browser from TMDB (`/${type}/${id}?api_key=...&append_to_response=videos,images`). No server-side detail JSON endpoint exists on `aether.ist`.
- How the TMDB/IMDb id maps to the site id: TMDB id is used directly in the frontend route (`movie-<tmdbId>` / `series-<tmdbId>` pattern in `/media/...`). IMDb ids appear only for external links (`https://www.imdb.com/title/${id}/`). The scraper backend takes its own ids (e.g. `movie-603`) in `/scrape?id=...`, but those requests were blocked.
- Real response sample: `GET https://aether.ist/media/movie-603` → HTML beginning `<!doctype html><html lang="en" dir="ltr"><!--https://www.youtube.com/watch?v=dQw4w9WgXcQ--> ... <title>Aether</title> ... <script type="module" crossorigin src="/assets/index-BSz0Wl0u.js"></script>`. No media data in the body.

## Playback / streams

- Method / URL: the bundle reveals the real pstream-style backend routes, all on the compiled constant `Dn = "https://backend.raccoonunbutteredbagel.zip"`:
  - `GET /meta` (backend health/constants; helper `Hd(e) => Ae('/meta', { baseURL: e })`),
  - `GET /scrape?id=<id>&<media params>` (helper `Js(e).scrapeAll`),
  - `GET /scrape/source?id=<sourceId>&<media params>` (`scrapeSource`),
  - `GET /scrape/embed?id=<id>&url=<embedUrl>` (`scrapeEmbed`),
  - `GET /metadata` (scraper manifest list for a custom backend),
  - auth routes `/auth/login/start`, `/auth/login/complete`, `/auth/register/start`, `/auth/register/complete`.
  Media param builder `Ho(e)` adds `episodeNumber`, `episodeTmdbId`, `seasonNumber`, `title` etc. CORS/M3U8 proxy fallbacks are the compiled constants `https://just.raccoonunbutteredbagel.zip,https://justice.raccoonunbutteredbagel.zip`.
- Required headers / auth flow: browser UA plus an auth challenge (JWT or Turnstile) for backend calls; the app also supports user-supplied backend URL, CORS proxy URLs, Real-Debrid/Febbox/Wyzie keys in settings. Nothing public was available to satisfy these.
- Real response sample: `GET https://backend.raccoonunbutteredbagel.zip/meta` → HTTP 403, 4,587 bytes, Cloudflare challenge page: `<title>Attention Required! | Cloudflare</title> ... <h2>Sorry, you have been blocked</h2> ... You are unable to access raccoonunbutteredbagel.zip ... Cloudflare Ray ID: a61d3fb98b9252ee`. Identical 403 for `/scrape?id=movie-603&type=movie&title=The%20Matrix`, `/scrape/source?id=movie-603`, and for both proxy hosts `just.raccoonunbutteredbagel.zip` and `justice.raccoonunbutteredbagel.zip`.
- Direct HLS/mp4 URL observed (if any): **none from Aether itself.** The bundle contains demo URLs only (`https://alpha-charlott.github.io/video-openh264/Sintel_master.m3u8`, `https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4`) used by settings/tests — these are sample media, not Aether results, and were not treated as provider endpoints.
- Is it an embed/player URL only? `n/a` — playback depends on the blocked scraper backend; no player URL was returned.

## Blockers and limitations

- Cloudflare / captcha / login / WASM / encryption: Cloudflare 403 on the hardcoded backend and both fallback proxies; the app's own code expects optional Turnstile (`TURNSTILE_KEY`) and JWT auth before scraping. `legacy.aether.mom` no longer resolves; `aether.bar` is deprecated and redirects.
- Why a direct stream could not be verified: the only stream-producing API is the CF-blocked backend, and no account/turnstile token could be obtained. The frontend's TMDB token allows metadata search only; it never returns media URLs. Per AGENTS.md §4.4 the Cloudflare block was documented rather than forced.

## Recommended decision

- One of: `verified`, `unverified`, `blocked`, `dead`, `stub`
- **Recommended: `blocked`.** The frontend is alive on `aether.ist`/`aether.st`, but the backend that performs `/scrape` and the proxy hosts all answer HTTP 403 with a Cloudflare block page, and no HLS/mp4 could be observed. The domain in `sites.json` that points at Aether (`aether.bar`) is deprecated, and `legacy.aether.mom` has no DNS.

## Implementation notes for the provider

- What `findMedia(title, mediaType)` should do: return `null` with a `TODO`. TMDB metadata can be fetched with a public/`userConfig.tmdbApiKey` key, but that would only reproduce a TMDB search, not an Aether media id, so it should not be presented as a working provider.
- What `getPlayableStreams(media, mediaType, season, episode)` should do: return `[]` with a `TODO` stating that `https://backend.raccoonunbutteredbagel.zip/scrape` and its `/scrape/source`, `/scrape/embed` and proxy fallbacks were HTTP 403 (Cloudflare). If a future investigation has a working backend URL, re-verify `/meta`, `/scrape?id=movie-<tmdbId>&type=...&seasonNumber=&episodeNumber=` and the returned stream objects before coding; never copy the demo Sintel URLs from the bundle.
- Fields to fill in `status/<id>.json`: `status: "blocked"`, `domainsTestados: ["rentry.co","aether.bar","aether.ist","aether.st","legacy.aether.mom","backend.raccoonunbutteredbagel.zip"]`, `endpoints: ["/config.js", "/assets/index-BSz0Wl0u.js", "https://backend.raccoonunbutteredbagel.zip/meta", ".../scrape", ".../scrape/source", ".../scrape/embed"]`, `notes` describing the CF 403 on backend/proxies, the login/Turnstile requirement, the public TMDB token in the bundle (metadata only), and that no media URL was observed; `supportedTypes: []`, `formats: []`.

## Evidence

- `curl -sSL -A "<browser UA>" https://rentry.co/` → HTTP 200, 125,736 bytes (generic paste host); `https://rentry.co/aetherdomains` → HTTP 200, 13,372 bytes (domain status table quoted above).
- `curl -sSL -A "<browser UA>" https://aether.bar/` → HTTP 200, final `https://aether.ist/`, 12,647 bytes.
- `curl -sSL -A "<browser UA>" https://aether.ist/` → HTTP 200; `https://aether.ist/config.js` → HTTP 200, 899 bytes, all `VITE_*` values empty/null; `https://aether.ist/assets/index-BSz0Wl0u.js` → HTTP 200, 795,263 bytes; `https://aether.ist/assets/auth-BXStSppl.js` → HTTP 200, 354,625 bytes.
- Bundle grep found `Dn="https://backend.raccoonunbutteredbagel.zip"`, `CORS_PROXY_URL:"https://just.raccoonunbutteredbagel.zip,https://justice.raccoonunbutteredbagel.zip"`, `/meta`, `/scrape`, `/scrape/source`, `/scrape/embed`, `/auth/login/start`, `/metadata`, and the TMDB base `https://api.themoviedb.org/3/`.
- `curl -sSL https://aether.ist/media/movie-603` → HTTP 200, 12,647-byte SPA shell (no server-side detail data).
- `curl -sSL https://backend.raccoonunbutteredbagel.zip/meta` → HTTP 403, 4,587 bytes, Cloudflare "Sorry, you have been blocked" (Ray ID `a61d3fb98b9252ee`).
- `curl -sSL "https://backend.raccoonunbutteredbagel.zip/scrape?id=movie-603&type=movie&title=The%20Matrix"` → HTTP 403, same Cloudflare body; `/scrape/source?id=movie-603` and `/` also HTTP 403.
- `curl -sSL https://just.raccoonunbutteredbagel.zip/` and `https://justice.raccoonunbutteredbagel.zip/` → HTTP 403, same Cloudflare body.
- `curl -sSL https://legacy.aether.mom/` → curl (6) "Could not resolve host: legacy.aether.mom".
- `curl -sSL https://aether.st/` → HTTP 200, 15,665 bytes; `https://aether.st/config.js` → HTTP 200, 899 bytes (same empty config).
