# Site investigation spec: `br-brflix`

- **Site**: BRFLIX
- **Domains tested**: `brflix.lat` (HTTP 200, ~589 KB HTML home page; JS bundle `app.js` ~518 KB)
- **Investigated at**: 2026-11-28T23:40:00Z
- **Language / content**: `pt-BR` for `br-*` sites

## Search

- Method / URL: `GET https://brflix.lat/tmdb-cached/search/multi?query=<text>&include_adult=false` (also `/tmdb-cached/search/movie?query=<text>`). The site's own `app.js` calls `fetchFromTMDB('/search/multi', ...)` which is rewritten to this same-origin cached backend. Other confirmed cached detail routes: `GET /tmdb-cached/movie/{tmdbId}` and `GET /tmdb-cached/tv/{tmdbId}`.
- Required headers (Referer, Origin, tokens, cookies): Browser User-Agent is sufficient for search/cached routes; no cookie or token needed. The stream resolver routes additionally accept/expect `X-Brflix-Enc: 1` (the bundle sets it in `fetchSecureStream`), but the same encrypted payload was returned without it.
- Parameters: `query` (search text), `include_adult=false`; detail routes take the TMDB id as a path segment.
- Real response sample (short JSON/HTML excerpt): `GET /tmdb-cached/search/multi?query=fight%20club&include_adult=false` → HTTP 200 `application/json`:
  `{"page":1,"results":[{"id":550,"title":"Clube da Luta","original_title":"Fight Club","overview":"Um homem deprimido ...","release_date":"1999-10-15","media_type":"movie","_brflix_status":"available","_brflix_coming_soon":false,"_brflix_dub":true,"_brflix_leg":true,"_brflix_quality":"720"}, ...]}`
  `GET /tmdb-cached/movie/550` → HTTP 200 with full TMDB metadata including `"imdb_id":"tt0137523"`.
- Notes: `GET /tmdb-cached/tv/66732` returns real Stranger Things metadata. The cached endpoint avoids needing a TMDB key; `userConfig.tmdbApiKey` remains a valid alternative if it changes.

## Detail / media id

- Method / URL: `GET https://brflix.lat/filme/{tmdbId}-{slug}` (e.g. `/filme/550-fight-club` → HTTP 200, ~591 KB SPA HTML). The numeric prefix in every href on the home page is the TMDB id (`/filme/155-the-dark-knight`, `/filme/238-the-godfather`, etc.).
- How the TMDB/IMDb id maps to the site id: **the site id is the TMDB id directly**; no lookup table is needed. `imdb_id` is available from `/tmdb-cached/movie/{id}` when a resolver needs it.
- Real response sample: `GET /filme/550-fight-club` → HTML starting with `<!DOCTYPE html> ... <meta http-equiv="Cache-Control" content="no-cache, no-store, must-revalidate">` and an "Anti-Cache HTTP Meta Tags" / "Absolute Player Protection Shield" inline script. Stream data is not embedded in this HTML; it is fetched at runtime by the resolvers below.

## Playback / streams

- Method / URL: `GET https://brflix.lat/best-stream-resolve?mediaType=movie&tmdbId=550&hq=0&dubbed=0&_t=<epoch_ms>` and `GET https://brflix.lat/zeus-resolve?mediaType=movie&tmdbId=550` (TV: `mediaType=tv&tmdbId=66732&season=1&episode=1`). Other backend resolvers visible in `app.js`: `/webstreamr-resolve`, `/youtube-resolve`, `/moon-lovers-resolve`, `/froststream-resolve`, plus proxy routes `/dynamic-proxy/...`, `/megaembed-proxy`, `/embedplayer-proxy`, `/clickhost-proxy`.
- Required headers / auth flow: `X-Brflix-Enc: 1`; browser User-Agent. Responses are AES-GCM encrypted with a **public key hardcoded in `app.js`**: `STREAM_ENC_KEY_HEX = '4f9c2d1e8a7b6c5d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d'`. Unpacking: split `payload` on `:` into `[ivB64, tagB64, cipherB64]`; import the 32-byte key as AES-GCM; decrypt `cipher || tag` with `iv`; JSON.parse the UTF-8 plaintext.
- Real response sample: raw resolver response (HTTP 200, `application/json`):
  `{"ok":true,"enc":true,"payload":"T1QRtEFvz4oJHayP:cl+T6oZ8jJiu/79UX167vw==:9JVq6amV...=="}`.
  After decryption, `/best-stream-resolve` returned:
  `{"ok":true,"url":"/dynamic-proxy/79caf.9ljp.com/vod/1/2023/06/16/91c510a97be2/index5.m3u8?wsSecret=ad543839781af56ef91e5f62eb56b97c&wsTime=6b0b664b","type":"hls","provider":"BRFLIX Ultra HD","quality":720,"candidates":[...]}`.
  `/zeus-resolve?mediaType=movie&tmdbId=550` decrypted to a `candidates` array whose first item is
  `{"url":"/dynamic-proxy/79caf.9ljp.com/vod/1/2025/09/04/282504e25b54/index5.m3u8?wsSecret=6c6953f28758daaa2817e77554a961c7&wsTime=6b0b664b","rawUrl":"https://79caf.9ljp.com/vod/1/2025/09/04/282504e25b54/index5.m3u8?...","type":"hls","quality":720,"dubbed":true,"provider":"BRFLIX Ultra HD","headers":{}}` (plus mirrored `http://79caf.e5n7.com` candidates and a 720p non-dubbed variant).
  TV `/zeus-resolve?mediaType=tv&tmdbId=66732&season=1&episode=1` (slow, ~90 s) decrypted to `{"ok":true,"url":"/dynamic-proxy/http__cdn.curiosinhone.sbs/series/play/c05a0ce5-335f-450a-8e0b-c525623ee242/188/329476.mp4","type":"mp4","quality":1080,"dubbed":true,"headers":{"User-Agent":"IPTVSmartersPro"},"candidates":[...]}`. `/best-stream-resolve` for the same TV episode returned `{"ok":false,"error":"All providers failed — FrostStream: ... | Zeus: Zeus provider timed out after 20000ms"}`, so prefer the direct Zeus resolver for TV.
- Direct HLS/mp4 URL observed (if any): **yes, both**. `GET https://79caf.9ljp.com/vod/1/2025/09/04/282504e25b54/index5.m3u8?wsSecret=6c6953f28758daaa2817e77554a961c7&wsTime=6b0b664b` → HTTP 200 `application/vnd.apple.mpegurl`, body begins `#EXTM3U`, `#EXT-X-VERSION:3`, `#EXT-X-MEDIA-SEQUENCE:0`, `#EXT-X-TARGETDURATION:23`, `#EXTINF:22.291667, 0000.ts?sz=3162536&m8=...`. `HEAD http://cdn.curiosinhone.sbs/series/play/c05a0ce5-335f-450a-8e0b-c525623ee242/188/329476.mp4` with `User-Agent: IPTVSmartersPro` → HTTP/1.1 200, `Content-Type: video/mp4`, `Content-Length: 718206816`, `Accept-Ranges: bytes`. Note: the brflix `/dynamic-proxy/...` variants timed out from this environment; use the `rawUrl` values instead.
- Is it an embed/player URL only? `no` — direct HLS and direct mp4 URLs were observed.

## Blockers and limitations

- Cloudflare / captcha / login / WASM / encryption: Cloudflare is present but no challenge was served. The only real obstacle is the AES-GCM payload wrapping; the key is shipped publicly in `/app.js`, so this is obfuscation rather than a secret. `wsSecret`/`wsTime` query values are time-limited and must be freshly resolved for each playback session. Hermes may not provide `crypto.subtle` AES-GCM, so a pure-JS AES-GCM implementation (or a thin native bridge) may be required in the provider.
- Why a direct stream could or could not be verified: It was verified — both the HLS manifest and the mp4 headers were fetched directly. TV resolution is slow (Zeus timed out at 20 s in the parallel resolver and the direct resolver needed ~90 s), so implementations should allow a long timeout and fall back to `[]`.

## Recommended decision

- One of: `verified`, `unverified`, `blocked`, `dead`, `stub`
- **Recommended: `verified`.** Real TMDB-backed search and detail JSON were observed, and the resolver returned direct HLS (movie) and direct mp4 (episode) URLs that responded with a real manifest and `video/mp4` headers. Main risk is endpoint/key rotation and short-lived signed HLS query strings.

## Implementation notes for the provider

- What `findMedia(title, mediaType)` should do: call `GET https://brflix.lat/tmdb-cached/search/multi?query=<title>&include_adult=false`; keep results whose `_brflix_status === 'available'` (skip `_brflix_coming_soon`), map `media_type === 'tv' ? 'tv' : 'movie'`, and return `{ id: <tmdb id>, title, imdbId: undefined, ... }`. For a known TMDB id, `GET /tmdb-cached/movie/<id>` or `/tmdb-cached/tv/<id>` gives full metadata and `imdb_id`. Fallback: standard TMDB with `userConfig.tmdbApiKey`.
- What `getPlayableStreams(media, mediaType, season, episode)` should do: call `/zeus-resolve?mediaType=movie&tmdbId=<id>` (movie) or `/zeus-resolve?mediaType=tv&tmdbId=<id>&season=<s>&episode=<e>` (TV) with `X-Brflix-Enc: 1`; decrypt the payload as described; iterate `candidates`, prefer `rawUrl` over the `/dynamic-proxy/` URL, map `type` hls/mp4 to `format`/`type`, `quality`/`height` to `quality` (720/1080), `dubbed` into the stream name, and propagate `headers` (notably `User-Agent: IPTVSmartersPro`). De-duplicate identical raw URLs and resolve one fresh URL per call because `wsTime` expires. Use `/best-stream-resolve` only as a secondary fallback for movies.
- Fields to fill in `status/<id>.json`: `status: "verified"`, `domainsTestados: ["brflix.lat"]`, `endpoints: ["/tmdb-cached/search/multi", "/tmdb-cached/movie/{id}", "/tmdb-cached/tv/{id}", "/zeus-resolve", "/best-stream-resolve", "/dynamic-proxy/{host}/{path}"]`, `notes` mentioning the public AES-GCM key in `/app.js`, the confirmed `#EXTM3U` and `video/mp4` responses, and that URLs are signed/short-lived; `supportedTypes: ["movie","tv"]`, `formats: ["m3u8","mp4"]`.

## Evidence

- `curl -sSL -A "<browser UA>" https://brflix.lat/` → HTTP 200, 589343 bytes, `<title>BRFLIX | Assistir Filmes Online Grátis, Séries e Animes HD Dublado</title>`, script `/app.js?v=26.9.16_hybrid_4h_vast`.
- `curl -sSL https://brflix.lat/app.js?v=26.9.16_hybrid_4h_vast` → HTTP 200, 518179 bytes; contains `STREAM_ENC_KEY_HEX`, `fetchSecureStream` (`headers.set('X-Brflix-Enc','1')`), `/zeus-resolve`, `/best-stream-resolve`, `/search/multi`.
- `curl -sSL .../tmdb-cached/search/multi?query=fight%20club&include_adult=false` → HTTP 200 JSON, first result id 550 as quoted above.
- `curl -sSL .../zeus-resolve?mediaType=movie&tmdbId=550` → HTTP 200, 2669 bytes, `{"ok":true,"enc":true,"payload":"..."}`; AES-256-GCM decryption with the public key produced the m3u8 `rawUrl` quoted above.
- `curl -sSL "https://79caf.9ljp.com/vod/1/2025/09/04/282504e25b54/index5.m3u8?wsSecret=...&wsTime=6b0b664b"` → HTTP 200, body starts `#EXTM3U` (segments shown above).
- `curl -sSL .../zeus-resolve?mediaType=tv&tmdbId=66732&season=1&episode=1` (90 s timeout) → HTTP 200, 5313 bytes; decrypted payload contains mp4 `rawUrl` with `headers: {"User-Agent":"IPTVSmartersPro"}`.
- `curl -sSIL -A "IPTVSmartersPro" http://cdn.curiosinhone.sbs/series/play/c05a0ce5-335f-450a-8e0b-c525623ee242/188/329476.mp4` → HTTP/1.1 200, `Content-Type: video/mp4`, 718206816 bytes.
