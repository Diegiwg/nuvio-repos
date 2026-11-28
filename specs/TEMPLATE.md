# Site investigation spec: `<id>`

- **Site**: `<name>`
- **Domains tested**: `<host>` (HTTP status)
- **Investigated at**: ISO-8601
- **Language / content**: `pt-BR` for `br-*` sites

## Search

- Method / URL:
- Required headers (Referer, Origin, tokens, cookies):
- Parameters:
- Real response sample (short JSON/HTML excerpt):
- Notes:

## Detail / media id

- Method / URL:
- How the TMDB/IMDb id maps to the site id:
- Real response sample:

## Playback / streams

- Method / URL:
- Required headers / auth flow:
- Real response sample:
- Direct HLS/mp4 URL observed (if any):
- Is it an embed/player URL only? `yes/no`

## Metadata sources (rich stream info)

Do not stop at the JSON playback API. Look for details on the site itself:

- detail page HTML: `<title>`, `<meta property="og:*">`, `<meta name="description">`,
  JSON-LD (`application/ld+json`), microdata, `<h1>`, rating, duration, year;
- first-party detail/info endpoints (`/api/movie/<id>`, `/api/info`, `/api/titles/...`);
- TMDB details endpoint (title, year, synopsis, poster, backdrop, genres, rating,
  runtime, cast) using the public key found in the site bundle;
- player/embed page metadata: quality variants, audio tracks, subtitle tracks,
  server/fansub labels, HLS `#EXT-X-MEDIA` and `#EXT-X-STREAM-INF` tags;
- snapshot/thumbnail URLs returned by the episode/release API.

List every source found and which fields it provides. If the site exposes
nothing beyond the playback API, say so explicitly.

## Blockers and limitations

- Cloudflare / captcha / login / WASM / encryption:
- Why a direct stream could or could not be verified:

## Embed extraction assessment (for embed-only sites)

Nuvio's native player cannot render an iframe/JS player page: it needs a direct
HLS/mp4 URL. For every embed-only result, answer:

- Can the player page be fetched without a browser? (HTTP status, challenge)
- Does its HTML contain a direct `.m3u8`/`.mp4` URL, `sources`, `file:` or
  `streamUrl` value?
- Does it load a JS bundle or API that returns the media URL? Name the exact
  file/endpoint and the parameter needed.
- Does the embed require a short-lived token, captcha, login or WASM decrypt?
- Verdict: `extractable`, `embed-only (not usable in Nuvio)`, or `unknown`.

Never return an embed URL as a playable stream unless the verdict is
`extractable` and the direct URL was actually observed.

## Recommended decision

- One of: `verified`, `unverified`, `blocked`, `dead`, `stub`
- Reason (one paragraph):

## Implementation notes for the provider

- What `findMedia(title, mediaType)` should do:
- What `getPlayableStreams(media, mediaType, season, episode)` should do:
- Fields to fill in `status/<id>.json`:

## Evidence

- Commands/curls used and their HTTP status:
