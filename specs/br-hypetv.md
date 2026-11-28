# Site investigation spec: `br-hypetv`

- **Site**: HypeTV
- **Domains tested**: `hypetvbr.com` (HTTP 200, 7,501-byte SPA shell; bundles `/assets/index-Cr8wT1N0.js` HTTP 200 / 522,532 bytes and `/assets/ui-VygTwrtf.js` HTTP 200 / 42,809 bytes)
- **Investigated at**: 2026-11-28T23:47:41Z
- **Language / content**: `pt-BR` for `br-*` sites

## Search

- Method / URL: **No public search endpoint exists.** HypeTV is an Xtream Codes client: it loads the user's server list from `GET https://hypetvbr.com/api/lists` and then searches locally over the catalogs fetched from each Xtream server (`${server}/player_api.php?username=...&password=...&action=...`). The only catalog-like public route is `GET https://hypetvbr.com/api/discover`, which returns curated rows with **titles only** (`{"rows":[{"id":"top-movie","title":"Top 10 filmes da semana","titles":[{"title":"Vingadores: Doutor Destino","original":"Avengers: Doomsday","year":"2026"}, ...]}]}`); it contains no media ids and no stream URLs.
- Required headers (Referer, Origin, tokens, cookies): Browser User-Agent is enough for `api/discover`, `api/lists`. A real Xtream server URL + username/password (or a `/api/dev` code that unlocks `api/x/k/<key>/<listId>`) is required for any actual catalog/playback; no such credentials were available in this investigation.
- Parameters: none for the public routes. The client-side filter uses normalized `{title, original, year}` fields; no `q`/`query` parameter is sent anywhere in the bundles (verified by grepping every `api/` string in both JS files).
- Real response sample (short JSON/HTML excerpt): `GET /api/discover` → HTTP 200, `{"rows":[{"id":"top-movie","title":"Top 10 filmes da semana","caption":"em alta no mundo, dos que a lista tem","kind":"movie","ranked":true,"titles":[{"title":"Vingadores: Doutor Destino","original":"Avengers: Doomsday","year":"2026"}, ...]}]}`. `GET /api/lists` → HTTP 200, body exactly `[]`. `GET /api/apoiadores` → HTTP 200, `{"supporters":[...]}`.
- Notes: The HTML declares `<meta name="hypetv-url" content="https://hypetvbr.com">`; `ui-VygTwrtf.js` defines `F = () => document.querySelector('meta[name="hypetv-url"]').content`, and every API call is built with `new URL('api/<route>', F())`. No hidden public server exists: `api/x/0`, `api/x/1`, `api/x/2` and `api/x/k/test/1` all returned HTTP 404 `{"error":"Não encontrado"}`.

## Detail / media id

- Method / URL: No public detail route. For a user-supplied Xtream list the client calls `${server}/player_api.php?username=<u>&password=<p>&action=vod_info&id=<id>` (movies) / `action=get_series_info&series_id=<id>` (series), using the proxy prefix `https://hypetvbr.com/api/x/<listId>` for built-in/dev lists. The routes are constructed in `index-Cr8wT1N0.js` (`class ... { async api(e,t){ ... new URLSearchParams({username,password,...e}) ... `${n}/player_api.php?${a}` } }`).
- How the TMDB/IMDb id maps to the site id: **it does not**. The catalog is provider-defined Xtream content with numeric Xtream ids; TMDB ids are only used for optional metadata enrichment (`api/similar?kind=&name=&year=&tmdb=`, `api/trailer?...`, `api/ratings?...`, `api/saga?...`). Those enrichment routes are not a media lookup and were not used to derive a stream.
- Real response sample: `GET https://hypetvbr.com/api/pessoa` → HTTP 200 `{"enabled":true}`. `GET https://hypetvbr.com/api/lists` → HTTP 200 `[]`, proving that no built-in server list is exposed anonymously. No Xtream catalog JSON could be obtained.

## Playback / streams

- Method / URL: For an Xtream login the client builds stream URLs from the server's own response via `get.php?username=<u>&password=<p>&stream=<streamId>` (live) or `<stream_id>.ts`/`.m3u8` (VOD), rewritten by `Md(e,t)` from `https://<any-host>/api/x/...` to the local `api/x/` origin. Playback data always comes from the Xtream server, never from a HypeTV-owned public endpoint.
- Required headers / auth flow: Valid Xtream credentials (or a dev code POSTed to `api/dev`, which answers `{"key":...,"lists":[...]}` and unlocks `api/x/k/<key>/<listId>`). Without them the `api/x/*` proxy returns 404. No cookie or Referer was needed for the public routes.
- Real response sample: `GET https://hypetvbr.com/api/x/1` → HTTP 404, `{"error":"Não encontrado"}`. No `#EXTM3U`, no mp4 and no player JSON were observed from this site.
- Direct HLS/mp4 URL observed (if any): **none**. The site may relay third-party Xtream HLS/TS streams once a user logs in, but no URL was observable anonymously and nothing was fetched successfully.
- Is it an embed/player URL only? `n/a` — the player consumes Xtream stream URLs, not an embeddable public player page.

## Blockers and limitations

- Cloudflare / captcha / login / WASM / encryption: no Cloudflare or captcha on `hypetvbr.com` itself. The blocker is architectural: the service is a frontend for private Xtream Codes subscriptions and exposes no anonymous catalog or stream API. `/api/lists` being `[]` means even the built-in list feature is unavailable without a code/account.
- Why a direct stream could or could not be verified: every stream-producing route requires credentials that cannot be discovered from the HTML, the two JS bundles, or any public JSON endpoint. Per AGENTS.md rule 1 no endpoint was invented, so no provider can be built from observed data.

## Recommended decision

- One of: `verified`, `unverified`, `blocked`, `dead`, `stub`
- **Recommended: `unverified`.** The domain and its API shell are alive and respond with real JSON (`api/discover`, `api/lists`, `api/pessoa`, `api/apoiadores`), but the search/playback API that yields streams is private Xtream-backed and was not confirmed. Do not mark `verified`: no media detail, HLS manifest or mp4 was ever observed.

## Implementation notes for the provider

- What `findMedia(title, mediaType)` should do: return `null` with a `TODO` comment. There is no public id space to map a TMDB id onto. Only if a future `userConfig` supplies an Xtream server/username/password should the provider query `${server}/player_api.php?...&action=vod_search&search=<title>` (or fetch `vod_streams`/`series_streams` and filter locally by normalized title/year), and even then the endpoint must be re-verified against that server before use.
- What `getPlayableStreams(media, mediaType, season, episode)` should do: return `[]` with a `TODO` stating that HypeTV needs user-supplied Xtream credentials and no anonymous stream endpoint exists. Never emit `/api/x/<id>` URLs: they 404 for all ids tested.
- Fields to fill in `status/<id>.json`: `status: "unverified"`, `domainsTestados: ["hypetvbr.com"]`, `endpoints: ["/api/discover", "/api/lists", "/api/pessoa", "/api/apoiadores", "/api/x/{listId}"]`, `notes` explaining that this is an Xtream Codes frontend, `/api/lists` is empty anonymously and `/api/x/*` 404s, so no public media/stream route could be verified; `supportedTypes: []` (or `["movie","tv"]` only as intended-but-unverified), `formats: []`.

## Evidence

- `curl -sSL -A "<browser UA>" https://hypetvbr.com/` → HTTP 200, 7,501 bytes, `<meta name="hypetv-url" content="https://hypetvbr.com">`, module `/assets/index-Cr8wT1N0.js`.
- `curl -sSL -A "<browser UA>" https://hypetvbr.com/assets/index-Cr8wT1N0.js` → HTTP 200, 522,532 bytes; contains `api/discover`, `api/lists`, `api/x/${e.id}`, `api/x/k/${i}/${e.id}`, `/player_api.php?`, `/xmltv.php?`, `api/legenda?`, `api/trailer?`.
- `curl -sSL -A "<browser UA>" https://hypetvbr.com/assets/ui-VygTwrtf.js` → HTTP 200, 42,809 bytes; contains `meta[name="hypetv-url"]`, `new URL('api/', J())`, `/api/art`.
- `curl -sSL https://hypetvbr.com/api/discover` → HTTP 200, JSON with `rows[].titles[]` (title/original/year only, no ids/URLs).
- `curl -sSL https://hypetvbr.com/api/lists` → HTTP 200, body `[]`.
- `curl -sSL https://hypetvbr.com/api/pessoa` → HTTP 200, `{"enabled":true}`.
- `curl -sSL https://hypetvbr.com/api/apoiadores` → HTTP 200, `{"supporters":[...]}`.
- `curl -sSL https://hypetvbr.com/api/x/0` and `/api/x/1`, `/api/x/2`, `/api/x/k/test/1` → HTTP 404, `{"error":"Não encontrado"}`.
- `curl -sSL https://hypetvbr.com/api/art?kind=movie&name=Matrix&year=1999` → HTTP 404, `{"error":"Não encontrado"}` (art route is not public without a session).
