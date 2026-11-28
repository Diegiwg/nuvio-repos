# Site investigation spec: `br-pomfy`

- **Site**: Pomfy
- **Domains tested**: `pomfy.online` (HTTP 200 after redirect to `pomfy.my/`, 27 KB SvelteKit shell), `pomfy.stream` (HTTP 200 Next.js landing, 26 KB; `/play` redirects to `pomfy.my/`). Related API/docs host `api.pomfy.stream` (HTTP 200, 48 KB documentation page) and player host `pomfy-cdn.shop` (HTTP 200 embed shell).
- **Investigated at**: 2026-11-28T23:40:00Z
- **Language / content**: `pt-BR` for `br-*` sites

## Search

- Method / URL: The SvelteKit search page is `GET https://pomfy.my/buscar?q=<text>`. Its bundle (`/_app/immutable/nodes/6.BPE6IH5X.js`) first calls `GET /api/catalogo-ids` and filters TMDB search results by the returned id sets. No public Pomfy text-search JSON endpoint was exposed; TMDB search (with `userConfig.tmdbApiKey`) plus the id filter is the realistic path.
- Required headers (Referer, Origin, tokens, cookies): Browser User-Agent only for `/api/*` endpoints; no cookie or token was needed for read endpoints.
- Parameters: `q` (page search box), `id`, `tipo` (`filme`/`serie`), `temporada`, `episodio` for the watch API.
- Real response sample (short JSON/HTML excerpt): `GET https://pomfy.my/api/catalogo-ids` → HTTP 200:
  `{"filmes":[3933,59440,1480665,1811599,...,238,381283,...],"series":[...]}`.
  `GET /buscar?q=...` renders `<meta name="description" content="Encontre filmes e séries na Pomfy."/>`; the bundle comment `O TMDB não respondeu — tente pesquisar de novo` confirms TMDB is the upstream search source.
- Notes: TMDB ids are used everywhere on this service — the official API docs state "Funciona apenas com IDs do TMDB". So the provider can search via TMDB and keep only ids present in `/api/catalogo-ids`.

## Detail / media id

- Method / URL: `GET https://pomfy.my/api/filme-data?id={tmdbId}` and `GET https://pomfy.my/api/serie-data?id={tmdbId}` (both confirmed in bundles; `filme-data` tested live). Site pages: `/filme/{id}` and `/serie/{id}`; player page `/assistir/{id}?tipo=serie&temporada=<s>&episodio=<e>`.
- How the TMDB/IMDb id maps to the site id: 1:1 — the API takes the TMDB id directly. `GET /api/filme-data?id=550` returned HTTP 200 with `{"playerUrl":"https://pomfy-cdn.shop/e/gkcq8gbiwh4r","visitaInfo":{"contagem":625,...},"emDestaque":false,"colecoes":[],"genreMap":{...}}`.
- Real response sample: also `GET https://pomfy.my/assistir/550` → HTTP 200 SSR HTML with `<title>Clube da Luta (1999) — Pomfy</title>` and `og:image https://image.tmdb.org/t/p/original/c6OLXfKAk5BKeR6broC8pYiCquX.jpg`, but the player body is client-rendered.

## Playback / streams

- Method / URL: `GET https://pomfy.my/api/watch-sources?id=550&tipo=filme&temporada=1&episodio=1` (same endpoint works on `pomfy.online`). This is the endpoint the player bundle `/_app/immutable/nodes/5.CXE8iojh.js` calls: ``fetch(`/api/watch-sources?${d}`)``.
- Required headers / auth flow: Browser User-Agent; no auth needed for the observed responses. The API docs' own player routes (`https://api.pomfy.stream/filme/{id}` and `/serie/{id}/{season}/{episode}`) return HTTP 403 to direct clients with the message "Conteúdo bloqueado / Este conteúdo só pode ser acessado via incorporação em sites ou aplicativos autorizados" and `x-frame-options: ALLOWALL`, `content-security-policy: frame-ancestors *` — i.e. embedding is deliberately the only supported usage.
- Real response sample: HTTP 200 `application/json`:
  `{"mode":"direct","sources":[{"kind":"byse","label":"Servidor 1","description":"Mais rápido e com boa qualidade","embedUrl":"https://pomfy-cdn.shop/e/gkcq8gbiwh4r","token":"gkcq8gbiwh4r.019c54324b76e0bd3072452df2c973b67fb26a04326212007bc9ee6ec73ace57"}]}`.
  For TV, `?id=66732&tipo=serie&temporada=1&episodio=1` returned the same shape with `embedUrl: "https://pomfy-cdn.shop/e/l7lk3koxrwk9/"`.
  `GET https://pomfy-cdn.shop/e/gkcq8gbiwh4r` → HTTP 200, 1605-byte `<title>Byse Frontend</title>` SPA shell referencing `/assets/index-DocunfmE.js`, with no `<video>` or media source in the HTML. The JS is a 282 KB React bundle whose API client builds `/api/${operation}` URLs; no m3u8/mp4 literal was found in it.
- Direct HLS/mp4 URL observed (if any): none. Only embed URLs on `pomfy-cdn.shop` were observed.
- Is it an embed/player URL only? `yes`.

## Blockers and limitations

- Cloudflare / captcha / login / WASM / encryption: Cloudflare fronts the hosts but does not challenge `/api/*`. The API docs player routes are intentionally 403 for direct access ("conteúdo bloqueado ... via incorporação"). The Byse player is a JS application; resolving its internal file -> stream API would require further reverse engineering of the 282 KB bundle and likely a signed token exchange. Per project rules this is not forced.
- Why a direct stream could or could not be verified: Search, detail and embed-source APIs are fully confirmed with real JSON, but the final `pomfy-cdn.shop/e/<code>` page is an SPA that emits no direct HLS/mp4 in its HTML. A provider cannot return a playable URL from the confirmed data alone.

## Recommended decision

- One of: `verified`, `unverified`, `blocked`, `dead`, `stub`
- **Recommended: `unverified`.** The site is alive and its JSON APIs work, but only embed URLs are exposed; no direct HLS/mp4 was verified, so an enabled provider cannot actually hand Nuvio a playable stream. Keep it disabled with "embed-only, direct stream not verified" as the reason.

## Implementation notes for the provider

- What `findMedia(title, mediaType)` should do: search TMDB with `userConfig.tmdbApiKey` (`/search/multi`), then keep only ids present in `GET https://pomfy.my/api/catalogo-ids` (`filmes` for movie, `series` for tv). Return `{ id: <tmdb id>, title, ... }`, or `null` if no id intersects.
- What `getPlayableStreams(media, mediaType, season, episode)` should do: `TODO` — call `/api/watch-sources?id=<tmdbId>&tipo=filme|serie&temporada=<s>&episodio=<e>`, read `sources[].embedUrl`, and stop there. Since the embed is not a playable m3u8/mp4, return `[]` until the Byse CDN's direct media API is verified. Do not return the embed URL as a `url` field; it violates the provider contract. Optionally note the embed URL in a TODO comment for a future implementer.
- Fields to fill in `status/<id>.json`: `status: "unverified"`, `domainsTestados: ["pomfy.online", "pomfy.stream", "pomfy.my", "api.pomfy.stream", "pomfy-cdn.shop"]`, `endpoints: ["/api/catalogo-ids", "/api/filme-data?id=", "/api/serie-data?id=", "/api/watch-sources?id=", "/filme/{tmdbId}", "/serie/{tmdbId}/{season}/{episode}"]`, `notes` describing confirmed JSON APIs plus the direct-access 403 and embed-only playback; `supportedTypes: ["movie","tv"]`, `formats: []`.

## Evidence

- `curl -sSL -A "<browser UA>" https://pomfy.online/` → HTTP 200, final URL `https://pomfy.my/`, 27499 bytes, `<title>Pomfy — Início</title>`, link `https://api.pomfy.stream`.
- `curl -sSL https://pomfy.stream/` → HTTP 200, 26013 bytes, Next.js shell; `/play?tmdb=550` → HTTP 200 final URL `https://pomfy.my/?tmdb=550`.
- `curl -sSL https://api.pomfy.stream/` → HTTP 200, 48215 bytes; text includes "GET https://api.pomfy.stream/filme/550", "GET https://api.pomfy.stream/serie/66732/1/2", "GET https://api.pomfy.stream/lista?tipo=..." and "incorporado em <iframe> ou webview".
- `curl -sSL https://api.pomfy.stream/filme/550` → HTTP 403, 7233 bytes, body text "Conteúdo bloqueado / Este conteúdo só pode ser acessado via incorporação em sites ou aplicativos autorizados"; headers include `server: cloudflare`, `x-frame-options: ALLOWALL`. `/serie/66732/1/2` → HTTP 403, 7275 bytes. `/lista?tipo=filmes&formato=json` → curl timeout (40 s, 0 bytes).
- `curl -sSL https://pomfy.my/api/watch-sources?id=550&tipo=filme&temporada=1&episodio=1` → HTTP 200 JSON as quoted above; TV variant idem.
- `curl -sSL https://pomfy.my/api/filme-data?id=550` → HTTP 200 JSON with `playerUrl`. `/api/catalogo-ids` → HTTP 200 JSON with `filmes`/`series` arrays.
- `curl -sSL https://pomfy-cdn.shop/e/gkcq8gbiwh4r` → HTTP 200, 1605 bytes `<title>Byse Frontend</title>`; its `/assets/index-DocunfmE.js` → HTTP 200, 282213 bytes, no direct media URL found.
