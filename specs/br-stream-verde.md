# Site investigation spec: `br-stream-verde`

- **Site**: Stream Verde
- **Domains tested**: `streamverde.net` (HTTP 200, ~626 KB home page, ~302 KB movie detail; WordPress, StreamVid theme, JWS StreamVid plugin; Cloudflare Turnstile script present)
- **Investigated at**: 2026-11-28T23:42:00Z
- **Language / content**: `pt-BR` for `br-*` sites

## Search

- Method / URL: `GET https://streamverde.net/?s=<query>` (standard WordPress search). Confirmed with `?s=365+dias`.
- Required headers (Referer, Origin, tokens, cookies): Browser User-Agent is sufficient; no token or login was needed. First attempt with a 35 s timeout timed out; the same URL with an 80 s timeout returned HTTP 200 — the site is simply slow.
- Parameters: `s` (search terms).
- Real response sample (short JSON/HTML excerpt): HTTP 200, 289345 bytes, `<title>Você pesquisou por 365 dias - Stream Verde</title>` and result links such as `/movie/365-dias-hoje/`, `/movie/protegendo-estrelas/`, `/movie/musk/`.
- Notes: `GET https://streamverde.net/wp-json/wp/v2/movie?search=365&per_page=3` → HTTP 404 `{"code":"rest_no_route",...}`, so do not rely on that REST route. The WP root `/wp-json/` responds and lists namespaces `sv/v1`, `asf/v1`, `steamverde/v1`, etc., but no movie search route was verified.

## Detail / media id

- Method / URL: `GET https://streamverde.net/movie/{slug}/`, e.g. `/movie/365-dias-hoje/` → HTTP 200, 302474 bytes.
- How the TMDB/IMDb id maps to the site id: The site uses its own slug, not a TMDB id. Search results provide the slug directly; a TMDB-to-slug lookup must go through the HTML search page and title matching. The player iframe on the detail page carries an IMDb id (`tt12996154` in the sample).
- Real response sample: `<div class="videos_player ratio_21x9 iframe vjs-waiting" data-playerid="450070">` followed by
  `<iframe src="https://superflixapi.boats/filme/tt12996154?vast=#color:90CC00#noLink#transparent#noBackground" width="100%" height="500px" ...></iframe>`.

## Playback / streams

- Method / URL: Playback is delegated to a third-party embed discovered in the detail HTML: `GET https://superflixapi.boats/filme/{imdbId}?vast=...`. The site's own plugin JS (`jws-streamvid-public.js`, `jws_tmdb_import-public.js`) contains no stream extraction logic — `jws_streamvid.js` only polls `jws_script.ajax_url` with `action: 'check_live_stream_status'` for live channels; `jws_tmdb_import-public.js` is an empty jQuery stub.
- Required headers / auth flow: Browser User-Agent. Cloudflare Turnstile (`https://challenges.cloudflare.com/turnstile/v0/api.js`) is loaded on the site but was not solved.
- Real response sample: `GET https://superflixapi.boats/filme/tt12996154.json` → HTTP 200 HTML `<title>Not Found</title>` (no JSON). `GET https://superflixapi.boats/filme/10360` (an id advertised on the SuperFlixAPI home page) and `GET https://superflixapi.boats/serie/133043/1/1.json` → HTML `<title>Verificação</title>` with a `captcha-pattern` container — a verification/captcha gate. The documented SuperFlix embed URLs on that site's home page use numeric ids (`/filme/10360`, `/serie/286702`), while Stream Verde emits IMDb-style ids, so no working JSON path was confirmed.
- Direct HLS/mp4 URL observed (if any): none. No `.m3u8`, `.mp4` or `file:` source appears in the Stream Verde detail page or in its public plugin bundles.
- Is it an embed/player URL only? `yes` — Stream Verde is an aggregator of the `superflixapi.boats` embed.

## Blockers and limitations

- Cloudflare / captcha / login / WASM / encryption: Cloudflare Turnstile is loaded on streamverde.net; the embedded SuperFlixAPI endpoint responds with a "Verificação" captcha page to direct clients. The site was still readable without solving any challenge.
- Why a direct stream could or could not be verified: The only player is a cross-origin iframe. The third party gates its player behind a captcha and its `.json` route returned "Not Found" for the tested ids, so no media manifest could be observed. Do not attempt to bypass the captcha.

## Recommended decision

- One of: `verified`, `unverified`, `blocked`, `dead`, `stub`
- **Recommended: `unverified`.** Search and detail pages respond with real content and a real embed URL, but playback is entirely third-party and captcha-gated; no direct HLS/mp4 was observed. Keep the entry disabled with "embed-only via SuperFlixAPI, direct stream not verified" as the reason.

## Implementation notes for the provider

- What `findMedia(title, mediaType)` should do: `GET https://streamverde.net/?s=<title>` with a generous timeout (~80 s), parse the result HTML for `/movie/<slug>/` links (and `/tv/<slug>/` if TV results appear), score them against the requested TMDB title, and return `{ id: <slug>, title, imdbId?: ... }`. No numeric id API exists. Consider a short in-memory cache because the site is slow.
- What `getPlayableStreams(media, mediaType, season, episode)` should do: `TODO` — fetch `https://streamverde.net/movie/<slug>/`, regex the `videos_player` iframe `src` to obtain the SuperFlixAPI URL and IMDb id, then stop. The embed is captcha-gated and exposes no m3u8/mp4, so return `[]` until a direct source is verified. Never return the iframe URL as a stream `url`.
- Fields to fill in `status/<id>.json`: `status: "unverified"`, `domainsTestados: ["streamverde.net", "superflixapi.boats"]`, `endpoints: ["/?s=", "/movie/{slug}/", "https://superflixapi.boats/filme/{imdbId}"]`, `notes` describing the working search/detail HTML, the third-party iframe, the `/filme/...json` 404 and the "Verificação" captcha; `supportedTypes: ["movie","tv"]`, `formats: []`.

## Evidence

- `curl -sSL -A "<browser UA>" https://streamverde.net/` → HTTP 200, 626076 bytes, `<title>Stream Verde - Filmes, Séries, Animes, Doramas, Novelas e Canais de TV !</title>`; scripts include `jws_tmdb_import-public.js`, `jws-streamvid-public.js`, Cloudflare Turnstile.
- `curl -sSL -A "<browser UA>" --max-time 35 "https://streamverde.net/?s=365+dias"` → timeout; retry with `--max-time 80` → HTTP 200, 289345 bytes, `<title>Você pesquisou por 365 dias - Stream Verde</title>` with `/movie/365-dias-hoje/` in results.
- `curl -sSL -A "<browser UA>" https://streamverde.net/movie/365-dias-hoje/` → HTTP 200, 302474 bytes; iframe to `https://superflixapi.boats/filme/tt12996154?vast=#color:90CC00#noLink#transparent#noBackground` with `data-playerid="450070"`.
- `curl -sSL https://streamverde.net/wp-content/plugins/jws-streamvid/public/assets/js/jws-streamvid-public.js?ver=5.1` → HTTP 200, 5627 bytes; only AJAX action `check_live_stream_status`. `jws_tmdb_import-public.js` → HTTP 200, 838 bytes, empty stub.
- `curl -sSL https://superflixapi.boats/filme/tt12996154.json` → `<title>Not Found</title>`; `curl -sSL https://superflixapi.boats/filme/10360` and `.../serie/133043/1/1.json` → `<title>Verificação</title>` captcha page.
- `curl -sSL https://streamverde.net/wp-json/wp/v2/movie?search=365&per_page=3` → HTTP 404 `rest_no_route`.
