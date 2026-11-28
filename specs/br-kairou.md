# Site investigation spec: `br-kairou`

- **Site**: Kairou
- **Domains tested**: `kairou.space` (HTTP 200 final `https://www.kairou.space/`, 5,374-byte SPA shell); assets `/assets/index-D0ZHXFi-.js` HTTP 200 / 587,836 bytes. `www.kairou.space` is the canonical redirect target.
- **Investigated at**: 2026-11-28T23:47:41Z
- **Language / content**: `pt-BR` for `br-*` sites

## Search

- Method / URL: `GET https://www.kairou.space/api/tmdb/search/movie?query=<text>` and `GET https://www.kairou.space/api/tmdb/search/tv?query=<text>` — a same-origin TMDB proxy used by the site's `xf(e,t)` helper (`new URL('/api/tmdb/' + e.replace(/^\//,''), window.location.origin)`). Other confirmed forms: `/api/tmdb/movie/<id>`, `/api/tmdb/tv/<id>`, `/api/tmdb/trending/<all|movie|tv>/week`, `/api/tmdb/discover/<movie|tv>`.
- Required headers (Referer, Origin, tokens, cookies): Browser User-Agent only; no API key, token, cookie or Referer is needed for the TMDB proxy, `/api/extract` or `/api/proxy`. `/api/pb<path>` (PocketBase) and `/api/vip/<id>` are account-only and were not used.
- Parameters: `query` (search text), plus standard TMDB params (`page`, `language`, etc.) passed through by `xf()`. No key needed client-side.
- Real response sample (short JSON/HTML excerpt): `GET /api/tmdb/search/movie?query=matrix` → HTTP 200, 11,402 bytes, Portuguese TMDB data: `{"page":1,"results":[{"adult":false,"id":603,"title":"Matrix","original_title":"The Matrix","overview":"O jovem programador Thomas Anderson ...","release_date":"1999-03-31","vote_average":8.265,...}, ...]}`. `GET /api/tmdb/search/tv?query=breaking%20bad` → HTTP 200, first result `{"id":1396,"name":"Breaking Bad","first_air_date":"2008-01-20"}`.
- Notes: This is the cleanest TMDB-to-site mapping of the batch: the proxy returns TMDB ids directly and in pt-BR, so a provider does not need its own TMDB key.

## Detail / media id

- Method / URL: SPA detail route `GET https://www.kairou.space/movie/603` (HTTP 200, same 5,374-byte SPA shell); metadata comes from `GET /api/tmdb/movie/603`. Series follow `/tv/<id>` plus `/api/tmdb/tv/<id>`.
- How the TMDB/IMDb id maps to the site id: **the site id is the TMDB id**. `GET /api/tmdb/movie/603` → HTTP 200 with `"id":603`, `"imdb_id":"tt0133093"` and pt-BR metadata. The extractor accepts either `tmdbId` or `anilistId`; TMDB is sufficient for all non-anime lookups.
- Real response sample: `{"id":603,"imdb_id":"tt0133093","original_title":"The Matrix","release_date":"1999-03-31", ...}`. `GET /api/extract?type=movie&title=Inception&year=2010` (no id) → HTTP 400 `{"ok":false,"sources":[],"err":"Missing tmdbId or anilistId"}`, confirming the id is mandatory.

## Playback / streams

- Method / URL: `GET https://www.kairou.space/api/extract?type=movie&tmdbId=<id>&title=<title>&year=<year>` and `GET https://www.kairou.space/api/extract?type=tv&tmdbId=<id>&title=<title>&year=<year>&season=<s>&episode=<e>`. The bundle builds this in `Vf(e,t)` with params `type, tmdbId, anilistId, imdbId, title, romajiTitle, nativeTitle, year, season, episode, animeLang, episodesCount, format, early, refresh` and a 25 s default `AbortController` timeout.
- Required headers / auth flow: Browser User-Agent only, anonymous. Every returned source has `needsProxy: true` and a **same-origin** `url` of the form `/api/proxy?url=<encoded target>&referer=<encoded referer>`.
- Real response sample: `GET /api/extract?type=movie&tmdbId=603&title=The%20Matrix&year=1999` → HTTP 200, 9,643 bytes, `{"ok":true,"cached":false,"totalLatencyMs":806,"sources":[...5 items...]}`. First two entries:
  `{"id":"jade-603-movie","provider":"jade","serverLabel":"Jade · PT-BR Dub","title":"Jade PT-BR HLS","url":"/api/proxy?url=https%3A%2F%2Fembedplayer2.xyz%2Fcdn%2Fhls%2Fa5e1bc71ac0d8681dd3324b39b88be33%2Fmaster.m3u8%3Fmd5%3DCBE7tsP3JClqCjVwj9jWIQ%26expires%3D1795916373&referer=https%3A%2F%2Fembedplayer2.xyz%2F","kind":"hls","resolution":"1080p","height":1080,"latencyMs":245,"needsProxy":true,"qualities":[],"audioTracks":[{"label":"Português (Brasil)","language":"pt-BR"}],"subtitles":[]}` and
  `{"id":"iara-603-movie","provider":"iara","title":"Iara PT-BR Dub HLS","url":"/api/proxy?url=https%3A%2F%2Fvid7102402.hclod.qzz.io%2Fst%2F_s3_%2Fv01%2F603%2Fplaylist.m3u8%3Fmd5%3DUlgdvIOQr2nmi19U4HZ_kQ%26expires%3D1795909774&referer=https%3A%2F%2Fv2.watchplay.shop%2F","kind":"hls","resolution":"1080p","height":1080,"needsProxy":true}`.
  TV check `GET /api/extract?type=tv&tmdbId=1396&title=Breaking%20Bad&year=2008&season=1&episode=1` → HTTP 200, 5 sources (`jade-1396-1-1`, `iara-1396-1-1`, `coruja-tt0903747-1-1-0`, `solstice-1396-1-1`, `zephyr-1396-1-1`); kinds seen: `hls`, `mp4` (Zephyr HEVC MP4), `dash` (Zephyr HEVC DASH).
- Direct HLS/mp4 URL observed (if any): **yes.** The iara HLS target decoded from the `url` query parameter is `https://vid7102402.hclod.qzz.io/st/_s3_/v01/603/playlist.m3u8?md5=UlgdvIOQr2nmi19U4HZ_kQ&expires=1795909774`; fetched with `Referer: https://v2.watchplay.shop/` → HTTP 200, `application/vnd.apple.mpegurl`, 43,405 bytes, body starts `#EXTM3U` / `#EXT-X-VERSION:7` / `#EXT-X-TARGETDURATION:5` / `#EXTINF:5.005000, 0000.js`. The site's own proxy URL → HTTP 200, `application/vnd.apple.mpegurl; charset=utf-8`, 246,413 bytes, same `#EXTM3U` but segment URIs rewritten to absolute `/api/proxy?url=...&referer=...` paths. Signed `md5`/`expires` values are short-lived, so URLs must be resolved fresh per playback session.
- Is it an embed/player URL only? `no` — real HLS manifests were fetched; mp4/dash sources are also advertised by the extractor (mp4 body not fetched separately in this pass).

## Blockers and limitations

- Cloudflare / captcha / login / WASM / encryption: none on `kairou.space`. An anti-adblock modal exists in `index.html` (`/js/ads.js`) but is cosmetic; it does not gate the API. VIP/login (`/api/pb`, `/api/vip`) is not required for anonymous extraction.
- Why a direct stream could be verified: `/api/extract` returns direct, signed CDN URLs and the site's proxy relays them with the needed Referer; both the proxied manifest and the underlying target manifest responded with real playlists. Caveat: some upstreams may need the exact Referer and the signed query string, so prefer the site's `/api/proxy` URL (which embeds both) over raw CDN URLs.

## Recommended decision

- One of: `verified`, `unverified`, `blocked`, `dead`, `stub`
- **Recommended: `verified`.** Anonymous TMDB-backed search/detail JSON and a 5-source extraction response were observed for both a movie and a TV episode, and a real `#EXTM3U` manifest was fetched through the site's proxy and directly from the upstream CDN.

## Implementation notes for the provider

- What `findMedia(title, mediaType)` should do: `GET https://www.kairou.space/api/tmdb/search/movie?query=<title>` (or `.../search/tv?...` for `mediaType === 'tv'`), pick the best result by title/year, and return `{ id: String(result.id), tmdbId: result.id, title: result.title || result.name, year: release_date/first_air_date slice, mediaType }`. Fall back to TMDB with `userConfig.tmdbApiKey` only if the proxy fails. No site-specific slug or id conversion is needed.
- What `getPlayableStreams(media, mediaType, season, episode)` should do: call `/api/extract` with `type=movie|tv`, `tmdbId=<id>`, `title=<title>`, `year=<year>` and, for TV, `season`/`episode`; use a generous timeout (upstreams can take ~1 s each, site client uses 25 s). For each `sources[]` entry: skip `kind === 'dash'` (Nuvio expects m3u8/mp4), map `hls → format/type: "m3u8"`, `mp4 → "mp4"`; `resolution`/`height` → `quality` (`1080p`, `720p`, ...); prefix relative `url` with `https://www.kairou.space`; set `headers` to a browser User-Agent and, if using the decoded target URL, the `Referer` from the query parameter. Prefer the `/api/proxy` URL — its manifest rewrites segments to absolute same-origin paths, so plain HLS players work without extra Referer handling. Resolve fresh on every call; `md5`/`expires` expire. Include `provider`/`serverLabel`/language in the stream name and de-duplicate by source id.
- Fields to fill in `status/<id>.json`: `status: "verified"`, `domainsTestados: ["kairou.space","www.kairou.space"]`, `endpoints: ["/api/tmdb/search/movie", "/api/tmdb/search/tv", "/api/tmdb/movie/{id}", "/api/extract", "/api/proxy"]`, `notes` mentioning anonymous pt-BR TMDB proxy, `tmdbId` mandatory, 5 HLS/mp4/dash sources per title, confirmed `#EXTM3U` via proxy and direct CDN with Referer, signed short-lived URLs; `supportedTypes: ["movie","tv"]`, `formats: ["m3u8","mp4"]`.

## Evidence

- `curl -sSL -A "<browser UA>" https://www.kairou.space/` → HTTP 200, 5,374 bytes, module `/assets/index-D0ZHXFi-.js` (HTTP 200, 587,836 bytes).
- `grep` of the bundle resolved the real routes: `/api/tmdb/${e}`, `/api/extract?${n.toString()}`, `/api/imdb/${...}`, `/api/anilist`, `/api/pb${e}`, `/api/vip/${e}`.
- `curl -sSL https://www.kairou.space/api/tmdb/search/movie?query=matrix` → HTTP 200, 11,402 bytes, first result id 603 (sample above).
- `curl -sSL https://www.kairou.space/api/tmdb/search/tv?query=breaking%20bad` → HTTP 200, 2,179 bytes, first result id 1396.
- `curl -sSL https://www.kairou.space/api/tmdb/movie/603` → HTTP 200, 1,835 bytes, `"imdb_id":"tt0133093"`.
- `curl -sSL https://www.kairou.space/movie/603` → HTTP 200, SPA shell.
- `curl -sSL "https://www.kairou.space/api/extract?type=movie&tmdbId=603&title=The%20Matrix&year=1999"` → HTTP 200, 9,643 bytes, `ok:true`, 5 sources (jade, iara, coruja, solstice, zephyr).
- `curl -sSL ".../api/extract?type=tv&tmdbId=1396&title=Breaking%20Bad&year=2008&season=1&episode=1"` → HTTP 200, 5 sources including `zephyr-1396-1-1` (dash).
- `curl -sSL ".../api/extract?type=movie&title=Inception&year=2010"` → HTTP 400, `{"ok":false,"sources":[],"err":"Missing tmdbId or anilistId"}`.
- `curl -sSL "<site /api/proxy?url=<iara HLS>&referer=https://v2.watchplay.shop/">` → HTTP 200, `application/vnd.apple.mpegurl; charset=utf-8`, 246,413 bytes, `#EXTM3U` with proxied segment paths.
- `curl -sSL -H 'Referer: https://v2.watchplay.shop/' "<decoded iara HLS URL>"` → HTTP 200, `application/vnd.apple.mpegurl`, 43,405 bytes, `#EXTM3U` with relative segment names.
