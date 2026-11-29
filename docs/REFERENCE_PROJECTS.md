# Reference projects: stream extraction patterns for Nuvio providers

Research date: 2026-11-28. All repositories and file paths below were checked
through the GitHub API / raw file endpoints. Links point to the default branch
at the time of writing; line numbers drift, so file paths are the stable
reference. Nothing here is legal advice, and no credential from any project was
copied.

**How to read each entry**

- **Repo** — public source, with a state note (active / archived / unavailable).
- **Path** — the relevant file or HTTP endpoint.
- **Idea** — short description of the technique.
- **Application** — what we can realistically use in a single-file,
  ES5-friendly Nuvio provider (`getStreams`, no `require`, no server), or why
  the technique is server/app-only.

Two important context notes:

1. This repository's `AGENTS.md` requires Hermes-safe providers (no
   `async`/`await`, optional chaining, spread, classes, or external modules).
   The community Nuvio wiki
   ([plugins.md](https://github.com/haaihond/Nuvio-Wiki/blob/main/docs/integrations/plugins.md))
   says newer app builds run plugins in a sandboxed **QuickJS** runtime, while
   older tutorials target **Hermes**. Both are constrained script runtimes:
   assume no Node built-ins, no arbitrary `eval`, no WebView, and no native
   crypto. `docs/ARCHITECTURE_V2.md` in this repo keeps the stricter Hermes
   rules and bundles shared helpers into each generated file.
2. Several of the best examples are **server-side addons** (Stremio) or
   **native apps** (CloudStream). Their techniques are useful as design
   patterns but cannot be executed verbatim from a Nuvio provider file.

## Project index

| Project | Repo | Strongest technique for us | State |
| --- | --- | --- | --- |
| WebStreamr | https://github.com/webstreamr/webstreamr | source/extractor split, TTL caches, sorting, FlareSolverr | archived 2026-03 |
| MediaFlow Proxy | https://github.com/mhdzumair/mediaflow-proxy | server-side extraction, AES-GCM payloads, HLS proxy URL shape | active |
| CloudStream | https://github.com/recloudstream/cloudstream | JS unpackers, AES helpers, HLS variant parsing, WebView Cloudflare flow | active |
| Anify | https://github.com/Eltik/Anify | `sources[].file`/`tracks[]`, RC4/base64 helpers, meta providers | active but anime-oriented |
| Consumet API | https://github.com/consumet/api.consumet.org | historical multi-provider extractor model | GitHub API returns HTTP 451 |
| Miruro API | https://github.com/walterwhite-69/Miruro-API | pipe encoding + realistic Cloudflare limits | active |
| AIOStreams | https://github.com/Viren070/AIOStreams | dedup by fingerprint/DSU, configurable sorting | active |
| Bytewatch | https://github.com/93bx/bytewatch-stremio-addon | bounded stream pre-test and scoring | active |
| NuvioStreamsAddon | https://github.com/tapframe/NuvioStreamsAddon | iframe → `data-hash` → `file:` → HLS variants | archived 2026-02 |
| nuvio-providers | https://github.com/yoruix/nuvio-providers | `src/` → esbuild → standalone provider, Hermes notes | active |
| noble-ciphers | https://github.com/paulmillr/noble-ciphers | pure-JS AES-GCM/CBC without WebCrypto | active |
| crypto-js | https://github.com/brix/crypto-js | pure-JS AES-CBC + MD5 EVP KDF pattern | active (mature) |

---

## 1. HLS / MP4 extraction from player and embed pages

### WebStreamr — extractor registry and per-host extractors

- **Repo:** https://github.com/webstreamr/webstreamr
- **Paths:** `src/extractor/Extractor.ts`, `src/extractor/ExtractorRegistry.ts`,
  `src/extractor/VixSrc.ts`, `src/extractor/Mixdrop.ts`, `src/utils/embed.ts`
- **Idea:** A `Source` finds candidate embed URLs (catalog/search pages); an
  `Extractor` turns one embed URL into one or more direct `UrlResult`s. The
  registry normalizes URLs, caches results with a per-extractor TTL (15 min by
  default; VixSrc 6 h), and returns an *error result* instead of throwing, so
  one dead host does not kill the whole `/stream` response. `VixSrc` reads
  `token`, `expires` and `url` out of the page script and rebuilds the playlist
  URL; `Mixdrop` detects "can't find the file" and parses the file size;
  `src/utils/embed.ts` unwraps Dean Edwards `eval(function(p,a,c,k,e,d)...)`
  with the small `unpacker` npm package and then applies host-specific regexes.
- **Short excerpt** (`src/extractor/VixSrc.ts`, condensed):

  ```js
  const token = html.match(/['"]token['"]: ?['"](.*?)['"]/)[1];
  const expires = html.match(/['"]expires['"]: ?['"](.*?)['"]/)[1];
  playlistUrl.searchParams.append('token', token);
  playlistUrl.searchParams.append('expires', expires);
  ```

- **Application:** Adopt the two-stage mental model even though our files are
  single-file: `findMedia()` ≈ Source, `getPlayableStreams()` ≈ Extractor.
  Prefer regexes over `eval` (Hermes/QuickJS cannot safely run page JS), cache
  nothing across invocations unless the runtime gives us a safe in-memory map,
  and always resolve with an array — WebStreamr's "error result" maps to our
  "`[]` + honest `status`". The `unpacker` dependency is not allowed here; see
  the targeted unpackers below.

### tapframe/NuvioStreamsAddon — VidSrc server chain

- **Repo:** https://github.com/tapframe/NuvioStreamsAddon (archived)
- **Path:** `providers/vidsrcextractor.js`
- **Idea:** Reads the catalog page with Cheerio, takes the first `<iframe src>`
  as the base origin, collects `.serversList .server[data-hash]` entries,
  fetches `${origin}/prorcp/${hash}` with browser-like headers, extracts
  `file: '...'` from the script, fetches the master playlist, then parses
  `#EXT-X-STREAM-INF:RESOLUTION=...` / `BANDWIDTH=...`, resolves relative URLs
  with `new URL(part, masterUrl).href`, and sorts variants by height descending.
  There is a `fetchWrapper` that optionally routes through a proxy supplied via
  `VIDSRC_PROXY_URL`.
- **Short excerpt** (condensed):

  ```js
  const match = body.match(/file:\s*'([^']*)'/);
  // ... fetch match[1] with Referer: prorcpUrl ...
  const full = new URL(streamUrlPart, masterM3U8Url).href;
  ```

- **Application:** This is the closest public analogue to our target pattern:
  iframe → server id → script → `file:`/`sources` → m3u8 → quality variants.
  Port the *idea* with plain `String.match`/`indexOf` (no Cheerio, no proxy
  env var), keep the original page URL as `Referer`, and do not assume the
  server-id route still exists — verify each site live before writing a
  provider. Repo is archived, so treat it as historical evidence only.

### MediaFlow Proxy — declarative server-side host extraction

- **Repo:** https://github.com/mhdzumair/mediaflow-proxy
- **Paths:** `docs/usage/extractor.md`, `mediaflow_proxy/extractors/factory.py`,
  `mediaflow_proxy/routes/extractor.py`, e.g. `mediaflow_proxy/extractors/filemoon.py`
- **Idea:** One endpoint, `GET /extractor/video?host=Filemoon&d=<page>&api_password=...`,
  dispatches to host-specific extractors and returns JSON with
  `destination_url`, `request_headers`, and a proxy URL. Optional extensions
  (`.m3u8`, `.mp4`) make Android/ExoPlayer pick the right media source;
  `redirect_stream=true` returns a 302 to the proxied manifest. Extractors set
  `Referer` to the embed page, because many CDNs reject playback without it.
- **Application:** The URL/header shape is a good checklist for our stream
  objects (`url` + `headers.Referer` + `headers.User-Agent`), and the extension
  trick explains why some providers must return a URL that visibly ends in
  `.m3u8`. We cannot run this proxy from a provider; a user-configured proxy
  base URL could be an opt-in `userConfig` feature, but do not store passwords.

### CloudStream — generic M3U8 extractor and HLS helper

- **Repo:** https://github.com/recloudstream/cloudstream
- **Paths:**
  `library/src/commonMain/kotlin/com/lagradost/cloudstream3/extractors/GenericM3U8.kt`,
  `library/src/commonMain/kotlin/com/lagradost/cloudstream3/extractors/StreamEmbed.kt`,
  `library/src/commonMain/kotlin/com/lagradost/cloudstream3/utils/M3u8Helper.kt`,
  `library/src/commonMain/kotlin/com/lagradost/cloudstream3/utils/HlsPlaylistParser.kt`
- **Idea:** `GenericM3U8` uses a `WebViewResolver` interceptor, waits until the
  final URL contains `master.m3u8`, then calls `M3u8Helper.generateM3u8()` with
  the response headers. `M3u8Helper2` parses master playlists, emits one link
  per variant with `height`/bandwidth, resolves relative segment URLs, and can
  decrypt AES-128 segments (`#EXT-X-KEY`, default IV derived from segment
  index). `HlsPlaylistParser` is a compact, portable parser for
  `#EXT-X-STREAM-INF`, `#EXT-X-MEDIA` (AUDIO/SUBTITLES), `#EXT-X-KEY`, etc.
- **Application:** Copy the **tag vocabulary**, not the Kotlin: our providers
  can parse `#EXT-X-STREAM-INF` lines with a few regexes and return the master
  playlist URL (the player handles variants and HLS encryption). Do not attempt
  to decrypt media segments inside a provider — the app's player is the right
  layer, and segment keys are often tokenized per session.

### Anify — `sources`, `tracks`, and resolution variants

- **Repo:** https://github.com/Eltik/Anify
- **Paths:** `anify-backend/src/helper/extractor.ts`,
  `anify-backend/src/content/impl/sources.ts`
- **Idea:** One `extract(server)` function dispatches per host, but all branches
  fill the same `Source` shape: `sources: [{url, quality}]` and
  `tracks: [{file, label, kind}]`. Several branches read the player API JSON
  (`result.sources[0].file`), parse `RESOLUTION=(\d+)x(\d+)` from a master
  playlist to add explicit variants, and copy subtitle tracks into
  `result.subtitles`. Failures are swallowed and return `undefined`, so other
  servers can be tried.
- **Application:** Our `makeStream()` should be the only output shape, with
  quality normalized to our allowed values. Subtitle/audio hints from
  `tracks`/`#EXT-X-MEDIA` can be appended to `title` (Nuvio has no separate
  subtitle field in our stream contract). Note the file itself calls its own
  implementation "very messy" — use it as a catalogue of payload shapes, not
  as a template.

### Obfuscated JavaScript without `eval`

- **Repos / paths:**
  - https://github.com/webstreamr/webstreamr — `src/utils/embed.ts` (`unpacker` + regexes)
  - https://github.com/recloudstream/cloudstream —
    `library/src/commonMain/kotlin/com/lagradost/cloudstream3/utils/JsUnpacker.kt`,
    `JsHunter.kt`, `JsInterpreter.kt`
  - https://github.com/mhdzumair/mediaflow-proxy — `mediaflow_proxy/utils/packed.py`
- **Idea:** Three levels of defense: (1) detect `eval(function(p,a,c,k,e,d)` and
  unpack the symbol table without executing JS; (2) CloudStream's `JsHunter`
  handles the `eval(function(h,u,n,t,e,r)` variant; (3) `JsInterpreter` is a
  deliberately small pure-Kotlin interpreter for the JS subset found in hoster
  scripts, with an instruction/time budget so `while(true){}` cannot hang it.
  MediaFlow's `packed.py` is the same P.A.C.K.E.R logic in Python plus an
  `eval_solver()` that searches the unpacked code with caller-supplied regexes.
- **Short excerpt** (`JsInterpreter.kt` header, summarized): supports
  declarations, arithmetic/bitwise ops, string and array methods, `parseInt`,
  `Math.*`, loops and functions; evaluation is bounded by
  `JS_DEFAULT_MAX_INSTRUCTIONS` / `JS_DEFAULT_MAX_EXECUTION_TIME`.
- **Application:** For our providers, implement only level (1) as a small
  in-file symbol-table decoder if a site is otherwise unreachable, and cap the
  output size/iterations. Porting a JS interpreter into every standalone file
  is disproportionate; if a site needs full JS execution, classify it
  `blocked`/`unverified` per `AGENTS.md` rather than shipping an `eval`.

---

## 2. Cloudflare, Turnstile, captcha and anti-bot — what is actually possible

### WebStreamr — server-side FlareSolverr integration (and its limits)

- **Repo:** https://github.com/webstreamr/webstreamr (archived)
- **Paths:** `README.md`, `src/utils/Fetcher.ts` (look for `cf-mitigated`,
  `triggeredCloudflareTurnstile`, `FLARESOLVERR_ENDPOINT`)
- **Idea:** On `cf-mitigated: challenge` or a detected Turnstile token, the
  fetcher either throws `BlockedError` or calls FlareSolverr
  (`POST /v1`, `cmd: request.get`) with a **per-host session**, caches the
  solution for 15 min, copies only `cf_*`/`__cf*`/`__ddg*` cookies into a cookie
  jar, and reuses the solution's `userAgent` for subsequent requests. It also
  has per-host semaphores, retry/time-out caches, and configurable proxies.
  The README nevertheless says: "FlareSolverr cookies cannot be used because
  Cloudflare does techniques like TLS fingerprinting"; it also documents
  IP-bound hosters and shared-IP blocks.
- **Application:** **Not portable to a provider.** We have no FlareSolverr,
  no cookie jar guarantee, and no control over the TLS stack. What *is*
  portable: detect challenge responses in our own `fetch` and return `[]`
  quickly instead of retrying; never persist challenge cookies or tokens in the
  repo.

### CloudStream — WebView-based `cf_clearance` in the native app

- **Repo:** https://github.com/recloudstream/cloudstream
- **Paths:**
  `app/src/main/java/com/lagradost/cloudstream3/network/CloudflareKiller.kt`,
  `library/src/androidMain/kotlin/com/lagradost/cloudstream3/network/WebViewResolver.android.kt`
- **Idea:** An OkHttp interceptor watches for HTTP 403/503 with
  `Server: cloudflare[-nginx]`, then launches an Android `WebView` with the
  **default WebView User-Agent** (Cloudflare dislikes mismatched UAs), waits
  for `cf_clearance` in `CookieManager`, stores cookies per host, and replays
  the request with those cookies plus the WebView UA. `useOkhttp = false` is
  explicitly recommended for Cloudflare.
- **Application:** **Not available to us**: a Nuvio provider is a script in a
  sandbox, not the app, and cannot instantiate a WebView or read the app's
  cookie store. It does explain why simply copying a `cf_clearance` value from
  a desktop browser into `headers` often fails — the UA/TLS/session must match.
  If the app ever exposes a user-configured cookie/UA, treat it as opt-in input
  and never write it to `status/` or `data/`.

### Bytewatch — headful browser on a server

- **Repo:** https://github.com/93bx/bytewatch-stremio-addon
- **Paths:** `README.md`, `unified-extractor.js`, `browser-pool.js`
- **Idea:** Runs a pooled **headful** Chrome via `puppeteer-real-browser` +
  Xvfb, with an allow-list request blocker (player host + media CDN only,
  everything else blocked) so ad scripts cannot eat server-menu clicks.
  README notes ~1.5 GB RAM and that this is why a server is required.
- **Application:** **Not portable.** It is a useful argument for building a
  remote Stremio-style addon instead of a plugin if a site absolutely requires
  a browser. Inside Nuvio, classify such sites as `blocked`.

### Miruro API — TLS impersonation is a server-side property

- **Repo:** https://github.com/walterwhite-69/Miruro-API
- **Paths:** `README.md`, `api.py` (`_encode_pipe_request`, `_decode_pipe_response`)
- **Idea:** Uses `curl_cffi` with a Chrome TLS fingerprint to talk to
  `/api/secure/pipe`. The README warns that Vercel/Railway/Render datacenter
  IPs are hard-blocked and recommends a clean VPS/residential IP. The pipe
  payload is base64url-encoded JSON; responses are base64url + gzip.
- **Application:** **Not portable.** Provider `fetch` cannot impersonate a
  browser TLS fingerprint or choose an exit IP. It does tell us that the
  "decrypt the request" approach only moves the problem: the endpoint itself
  is behind IP and TLS fingerprint controls. Document such sites as blocked and do not chase
  them.

### Consumet API — availability/legal warning

- **Repo:** https://github.com/consumet/api.consumet.org
- **Observation:** The GitHub API returned **HTTP 451** for this repository on
  2026-11-28, so no source file could be verified. It is widely referenced by
  anime front-ends (e.g. https://github.com/Eltik/Anify and
  https://github.com/1Anime/V2, which note Consumet is unmaintained).
- **Application:** Do not treat Consumet source paths as stable references.
  Its conceptual pattern — one adapter per provider, normalized
  `{sources, subtitles, quality}` — is already represented here by Anify and
  MediaFlow, which have verifiable files. This is also a reminder that public
  scraper projects can disappear for legal reasons.

### Practical boundary for our providers

Possible from a Nuvio provider script:

- send our own `User-Agent`, `Referer`, `Origin`, `Accept-Language` on `fetch`;
- follow redirects and parse redirect chains manually if needed;
- decode base64/base64url, gzip-like wrappers if the runtime has DecompressionStream (guard it), P.A.C.K.E.R-style symbol tables, simple XOR/RC4;
- detect `cf-mitigated`/403/503/captcha markers and fail fast.

Not possible (or not safe) from the provider sandbox:

- solving Turnstile / managed or interactive Cloudflare challenges;
- matching a browser TLS/JA3/JA4 fingerprint or changing IP reputation;
- running FlareSolverr, Puppeteer, or a WebView;
- reusing server cookies or a single-use ticket fetched by another process;
- arbitrary `eval`/`new Function` if the host disables it (assume it does).

Legal/ToS note: bypassing anti-bot controls may violate a site's terms or
local law. The pattern to copy is *graceful failure and honest status*, not the
circumvention itself.

---

## 3. Payload decryption without `crypto.subtle`

### noble-ciphers — pure JS AES-GCM/CBC

- **Repo:** https://github.com/paulmillr/noble-ciphers
- **Paths:** `README.md`, `aes.ts`/`aes.ts`-family modules; standalone build
  `noble-ciphers.js` published in Releases
- **Idea:** Audited, dependency-light JS implementations of AES-GCM, GCM-SIV,
  CBC, CTR, ECB, CFB, Salsa/ChaCha/Poly1305. The README explicitly supports
  React Native with a `getRandomValues` polyfill
  (https://github.com/LinusU/react-native-get-random-values) and offers a
  standalone single-file build. No WebCrypto is required for the pure JS path
  (the `webcrypto.js` entry is a separate async wrapper).
- **Application:** Best candidate if a provider *must* decrypt an AES-GCM
  playback blob: bundle only the needed file at build time, avoid `crypto.subtle`
  feature detection as the only path, and guard randomness. Our current
  contract forbids external `require`, so this only works via the
  `docs/ARCHITECTURE_V2.md` bundling step, with license/bundle-size review.

### crypto-js + Anify helpers — AES-CBC, MD5 KDF, RC4, base64

- **Repos / paths:**
  - https://github.com/brix/crypto-js — `src/core.js`, `src/aes.js`, `src/evpkdf.js`
  - https://github.com/Eltik/Anify — `anify-backend/src/helper/index.ts`
    (`rc4Cypher`, `b64encode`, `b64decode`, `serializeText`),
    `anify-backend/src/helper/extractor.ts` (`CryptoJS` import)
- **Idea:** CryptoJS uses OpenSSL-style `Salted__` + 8-byte salt and an MD5-based
  EVP KDF to derive key and IV for AES-CBC. Anify's helper is a tiny pure-JS
  RC4 keystream and a hand-written base64 codec, used by several hoster
  extractors. Both are synchronous and need no `crypto.subtle`.
- **Short excerpt** (Anify `rc4Cypher`, essence):

  ```ts
  // KSA over 256 bytes with key.charCodeAt(i % key.length), then PRGA:
  o += String.fromCharCode(data.charCodeAt(h) ^ r[(r[u] + r[s]) % 256]);
  ```

- **Application:** RC4/XOR and base64 are cheap enough to inline for a specific
  host if a real payload requires them; keep them isolated and unit-tested.
  Do **not** copy Anify's embedded TMDB key or any other credential. CryptoJS
  is larger and unmaintained; prefer noble-ciphers for new AES work, and note
  that `yoruix/nuvio-providers` marks `crypto-js` as an *external* module
  because their app provided it — our app does not guarantee that.

### CloudStream — CryptoJS-compatible AES helpers

- **Repo:** https://github.com/recloudstream/cloudstream
- **Paths:**
  `library/src/commonMain/kotlin/com/lagradost/cloudstream3/extractors/helper/AesHelper.kt`,
  `CryptoJSHelper.kt`, `library/src/commonMain/kotlin/com/lagradost/cloudstream3/utils/M3u8Helper.kt`
- **Idea:** `AesHelper` parses `{ct, iv, s}` payloads, derives key+IV with a
  single-iteration MD5 EVP KDF (salt from `s`, IV length from `iv`), and decrypts
  AES-CBC with PKCS padding toggled by a flag. `CryptoJSHelper` reproduces the
  `Salted__` prefix and MD5 KDF for full CryptoJS compatibility. It uses the
  multiplatform `dev.whyoleg.cryptography` library, not WebCrypto.
  `M3u8Helper2.getDecrypted()` handles HLS AES-128 segments with implicit IVs.
- **Application:** Use this as the algorithm blueprint (KDF details, padding,
  salt/IV placement), not as copyable code. For HLS `#EXT-X-KEY`, let the
  player decrypt; only decrypt an *embed page payload* when no simpler
  endpoint exists.

### MediaFlow Proxy — AES-256-GCM playback blob

- **Repo:** https://github.com/mhdzumair/mediaflow-proxy
- **Path:** `mediaflow_proxy/extractors/filemoon.py`, `mediaflow_proxy/utils/aes.py`,
  `mediaflow_proxy/utils/aesgcm.py`
- **Idea:** The FileMoon API returns a `playback` object with base64url
  `key_parts`, `iv` and `payload`; the last 16 bytes of the payload are the GCM
  auth tag. The extractor joins the key parts, calls `AESGCM(key).decrypt(iv,
  ciphertext + tag, None)`, and reads `sources[].mime_type` to find the HLS URL.
- **Short excerpt** (condensed):

  ```py
  tag = payload[-16:]; ciphertext = payload[:-16]
  plaintext = AESGCM(key).decrypt(iv, ciphertext + tag, None)
  ```

- **Application:** This is the exact shape we see in JS players; port to a
  bundled pure-JS GCM implementation (noble) and check the tag before trusting
  the URL. Keep it server-side if a simple embed/API route is unavailable;
  failed authentication means the payload changed, not that we should retry
  blindly.

### P.A.C.K.E.R is obfuscation, not encryption

Covered above (`src/utils/embed.ts`, `JsUnpacker.kt`, `utils/packed.py`).
Unpacking must be bounded: validate the symbol-table length against `count`,
cap output size, and never execute the unpacked code. WASM-based packers are
not realistically portable into our single-file providers; classify as blocked.

---

## 4. Metadata enrichment: TMDB/IMDb, meta tags, JSON-LD, subtitles, audio, size, server

### WebStreamr — TMDB ⇄ IMDb mapping with explicit fixes

- **Repo:** https://github.com/webstreamr/webstreamr
- **Paths:** `src/utils/tmdb.ts`, `src/utils/id/TmdbId.ts`, `src/utils/id/ImdbId.ts`
- **Idea:** Uses `GET /3/find/{imdb_id}?external_source=imdb_id` and
  `/3/{movie|tv}/{id}/external_ids` with a Bearer token, caches both mapping
  directions in `Map`s, serializes requests per URL with a mutex, and keeps
  hand-written corrections for known seasonal ID mismatches. `getTmdbNameAndYear()`
  supplies title/year/original title for stream labels.
- **Application:** Mirrors our `userConfig.tmdbApiKey` approach: pass the key in
  at runtime, do not embed one. The IMDb↔TMDB cache idea only works in-process;
  our provider should do at most one lookup and fall back to the supplied
  title. The "manual mismatch fix" pattern is useful: a small explicit map is
  safer than fuzzy title matching for known edge cases.

### WebStreamr — page-level metadata carried with each URL

- **Repo / paths:**
  `src/source/CineHDPlus.ts` (`meta[property="og:title"]` + formatted S/E),
  `src/source/FourKHDHub.ts` (`.file-title`, `.movie-card-title`, Levenshtein
  against the TMDB title),
  `src/source/Movix.ts` (`iframe_src` used as the referer),
  `src/source/VixSrc.ts` (`#EXT-X-MEDIA:TYPE=AUDIO...LANGUAGE="..."` scan),
  `src/extractor/Mixdrop.ts` (`bytes.parse()` on a `[\d.,]+ ?[GM]B` match),
  `src/utils/StreamResolver.ts` (builds label/title from these fields)
- **Idea:** Metadata is attached to a URL as it travels through the pipeline:
  `sourceLabel`, `extractorId`, `countryCodes`, `title`, `height`, `bytes`,
  `referer`. The resolver prints flags, resolution, size and "file host from
  source" in the Stremio labels. There is no JSON-LD parser in this project;
  HTML `og:` tags and title/attribute selectors do the job.
- **Application:** Our `makeStream()` can do the same with plain string ops:
  use `og:title` or `<title>` as a fallback name, keep the page URL as
  `Referer`, append `1080p • host • subtitle/audio language` to `title`, and
  parse size from the player page when available. JSON-LD is worth checking
  (`<script type="application/ld+json">`) only when a site's search page is
  otherwise unparseable; it is not a common pattern in these repos.

### Anify — TMDB as a meta provider, plus subtitle tracks

- **Repo:** https://github.com/Eltik/Anify
- **Paths:** `anify-backend/src/mappings/impl/meta/tmdb.ts`,
  `anify-backend/src/helper/extractor.ts`
- **Idea:** `search/multi` results are normalized to `{id, title, altTitles,
  img, year, format, providerId}`; `altTitles` includes original and localized
  titles, which helps matching releases across languages. Host branches copy
  `tracks[]` into `subtitles` with label/lang.
- **Application:** Take the normalization shape (title + alt titles + year),
  not the embedded `apiKey` in that file — it is a public, changeable key and
  must not be copied into our repo. Subtitle/audio hints go into `title` or
  `name` because our stream contract has no subtitle array.

### CloudStream — HLS playlist as metadata source

- **Repo / path:** https://github.com/recloudstream/cloudstream —
  `library/src/commonMain/kotlin/com/lagradost/cloudstream3/utils/HlsPlaylistParser.kt`,
  `utils/M3u8Helper.kt`
- **Idea:** Parses `RESOLUTION`, `BANDWIDTH`/`AVERAGE-BANDWIDTH`, `CODECS`,
  `FRAME-RATE`, `AUDIO`, `SUBTITLES` group ids, `#EXT-X-MEDIA` languages and
  `#EXT-X-KEY` methods. `M3u8Helper2.hslLazy()` refuses variants with no video
  or no audio when required, which avoids returning broken audio-only tracks.
- **Application:** A lightweight regex pass over the master playlist gives us
  `quality`, bitrate, audio/subtitle language hints and a cheap validity check
  before returning streams — useful even when preflight probing is disabled.

---

## 5. Aggregation, deduplication, quality/latency ordering, pre-testing

### WebStreamr — parallel sources, fallback sources, one comparator

- **Repo / paths:** https://github.com/webstreamr/webstreamr —
  `src/utils/StreamResolver.ts`, `src/source/Source.ts`,
  `src/extractor/ExtractorRegistry.ts`, `src/utils/height.ts`, `src/utils/resolution.ts`
- **Idea:** Non-fallback sources are queried in parallel; a source with
  `useOnlyWithMaxUrlsFound` is queried only if not enough results exist for its
  languages — a good way to keep rate-limited hosts as backups. Results are
  sorted by: error last/first policy, external links last, height desc, size
  desc, source priority desc, label; then exact `url.href` duplicates are
  removed. Response TTL is the **minimum** TTL of the returned URLs. `height.ts`
  guesses height with `/\d+x(\d+)|(\d+)p/`; `resolution.ts` snaps arbitrary
  heights to our usual ladder (2160/1080/720/480/...).
- **Short excerpt** (sort order, condensed):

  ```ts
  const height = (b.meta?.height ?? 0) - (a.meta?.height ?? 0);
  if (height) return height;
  const bytes = (b.meta?.bytes ?? 0) - (a.meta?.bytes ?? 0);
  if (bytes) return bytes;
  return (b.meta?.priority ?? 0) - (a.meta?.priority ?? 0);
  ```

- **Application:** Straightforward to reproduce in ES5 inside `preflightStreams()`:
  order by normalized quality → advertised size/bitrate → trust priority, then
  dedupe by full URL (including query/token). Because our providers are
  independent files, cross-provider dedup and global ranking belong in the
  shared layer/build, not in each provider.

### AIOStreams — configurable dedup and sorting (design reference)

- **Repo / paths:** https://github.com/Viren070/AIOStreams —
  `packages/core/src/streams/deduplicator.ts`, `packages/core/src/streams/sorter.ts`,
  `packages/core/src/streams/fetcher.ts`
- **Idea:** Dedup keys are configurable: normalized filename (extension and
  repost suffixes stripped), `infoHash + fileIdx`, NZB URL, and `smartDetect`
  — a hash of size/bitrate/parsed attributes with **geometric bucketing**
  (~10% rounding) so near-identical releases collide. A disjoint-set union
  groups transitive duplicates, then tiebreakers (seeders, age, addon order)
  choose a winner. The sorter builds a numeric key array from configurable
  criteria (cached, size, bitrate, seeders, age, language, resolution, ...),
  with per-movie/series/anime overrides and pinned addons.
- **Application:** Too large to bundle into a provider. Use the ideas: dedupe
  by canonicalized URL + normalized quality/size rather than raw URL only, and
  make ranking an explicit comparator with tiebreakers instead of ad-hoc
  `sort()` calls. Their `packages/core/src/presets/nuviostreams.ts` and
  `webstreamr.ts` are useful reminders that Nuvio/WebStreamr are already
  consumed as upstream sources.

### Bytewatch — bounded, scored stream verification

- **Repo / paths:** https://github.com/93bx/bytewatch-stremio-addon —
  `unified-extractor.js` (`verifyCandidate`, `scoreCandidate`,
  `verifyCandidatesWithMode`), `README.md`
- **Idea:** For each candidate it fetches the manifest twice (plain and with
  replayed `User-Agent`/`Referer`/`Origin`/`Accept-Language`), checks
  `#EXTM3U`, resolves the first non-comment line to a segment, and issues a
  `Range: bytes=0-1023` GET to confirm the segment. Modes: `fast` (no segment
  test, max 2 candidates), `balanced` (segment test on the first), `strict`
  (plain+replay + all candidates, 12 s timeout). A score combines format,
  replay status, manifest validity, segment 200/206 and a penalty for
  ad/marker URLs. Verification runs with concurrency 3 and a hard timeout.
- **Short excerpt** (essence):

  ```js
  const manifestOk = String(replay.data).includes('#EXTM3U');
  const firstSegment = lines.find(l => l && !l.startsWith('#'));
  await axios.get(new URL(firstSegment, url).toString(),
    { headers: { ...replayHeaders, Range: 'bytes=0-1023' } });
  ```

- **Application:** This is the pattern behind our `allow_pre_fetch` design, but
  **enable it only where safe**: a manifest GET can consume a one-time ticket
  or bind it to the verifying IP. Cap candidates (e.g. 3–4), cap timeout
  (3–5 s), check `Range` support defensively, and never let a probe failure
  reject the Promise — drop that stream and keep the rest. Skip probing
  entirely for `{allow_pre_fetch: false}` providers.

### CloudStream — ranking is a player concern

- **Repo / paths:** https://github.com/recloudstream/cloudstream —
  `app/src/main/java/com/lagradost/cloudstream3/ui/player/source_priority/QualityDataHelper.kt`,
  `SourcePriorityDialog.kt`, `PlayerSubtitleHelper.kt`
- **Idea:** The app stores source priority profiles and quality preferences and
  applies them at playback, not inside each extractor. Extractors simply emit
  `ExtractorLink`s with `quality`, `referer`, `headers`, `type`.
- **Application:** Keep provider output simple and normalized
  (`quality`, `format`, `headers`); do not encode user ranking preferences in
  provider files. A shared `preflightStreams()` is the right place for any
  global ordering.

---

## 6. Build patterns: `src/` → standalone bundle, Hermes/QuickJS guards

### yoruix/nuvio-providers — esbuild to one file per provider

- **Repo:** https://github.com/yoruix/nuvio-providers
- **Paths:** `build.js`, `DOCUMENTATION.md`, `providers/_template.js`, `src/_template/extractor.js`
- **Idea:** Sources live in `src/<provider>/`, the app reads generated
  `providers/<provider>.js`. `build.js` calls esbuild with
  `bundle: true, format: 'cjs', platform: 'neutral', target: 'es2016', minify: false`,
  an optional `--minify`, and a list of modules left external because the app
  supposedly provides them (`cheerio`, `crypto-js`, `axios`). It also has a
  `--transpile` mode that rewrites legacy single files in place. The
  documentation warns that Hermes cannot execute `async function` in loaded
  plugin code and that Node tests passing does not prove the provider works
  in-app; network work must not happen at module top level; the Plugin Tester
  requires the compiled file.
- **Short excerpt** (build options, condensed):

  ```js
  esbuild.build({ bundle: true, format: 'cjs', platform: 'neutral',
                  target: 'es2016', minify: false, outfile });
  ```

- **Application:** Matches `docs/ARCHITECTURE_V2.md` here: bundle shared `src/lib/*`
  helpers into each generated file, keep `module.exports` + the two globals,
  and validate generated output with `node --check`. Differences we should keep:
  our sources use Promise chains (no `async` at all), and we must **not** mark
  modules external, because our runtime contract forbids `require`. Minified
  builds should be opt-in for debugging reasons (stack traces).

### Runtime guards to keep in every generated file

- **Sources:** https://github.com/yoruix/nuvio-providers (`DOCUMENTATION.md`,
  §1 and §9) and https://github.com/haaihond/Nuvio-Wiki (`docs/integrations/plugins.md`)
- **Idea:** The wiki describes the plugin runtime as an embedded QuickJS
  sandbox ("fetches and parses", not a general-purpose native module) and
  warns that pre-rewrite manifest examples may no longer apply. The provider
  guide lists concrete failures: `SyntaxError: async functions are unsupported`,
  `fetch is not defined` in old Node, and crashes from top-level work.
- **Application:** Keep the strict subset from `AGENTS.md`, add cheap guards
  such as `typeof fetch === 'function'` / `typeof AbortController === 'function'`
  before using them, wrap every Promise in a final `.catch(function () { return []; })`,
  and test in the debug build's Plugin Tester. `node --check` alone proves only
  syntax, not runtime compatibility.

---

## 7. Single-use tokens and expiring signed URLs

### WebStreamr — TTLs, lazy extraction, and `expires` parameters

- **Repo / paths:** https://github.com/webstreamr/webstreamr —
  `src/extractor/ExtractorRegistry.ts`, `src/controller/ExtractController.ts`,
  `src/extractor/VixSrc.ts`
- **Idea:** Every `UrlResult` carries a `ttl`; cache entries store an absolute
  `expires` timestamp, and the resolver sets `Cache-Control: max-age=<min TTL>`.
  VixSrc's URLs contain `token=...&expires=<epoch>` and use a 6 h TTL. For
  formats that Android cannot proxy cleanly, the registry returns a short
  `/extract/?index=N&url=<embed>` URL and the controller re-runs extraction at
  play time and 302-redirects to the freshly minted stream. Cache keys include
  the extractor id, normalized URL, proxy URL and a `cacheVersion` for manual
  invalidation; empty results are cached much longer than failures.
- **Application:** We cannot expose a redirect endpoint, but we can mimic the
  policy: preserve the full signed URL (including `token`/`expires`), avoid
  rewriting/normalizing query order, and treat `expires` as a validity deadline.
  Do not cache or pre-test streams from hosts known to mint one-time tickets.

### Bytewatch — short TTL because CDN tokens are session/IP-bound

- **Repo / paths:** https://github.com/93bx/bytewatch-stremio-addon —
  `README.md` (`STREAM_CACHE_TTL=300`), `unified-extractor.js`
- **Idea:** The README says "CDN tokens are session/IP-bound and short-lived",
  hence a 5 min stream cache, and stream URLs are proxied through the addon to
  inject `Referer`/`Origin`/`User-Agent`; verification is deliberately limited
  because it talks to the CDN from the addon's IP, not the player's.
- **Application:** Strong evidence that `allow_pre_fetch` must be per-provider:
  a HEAD/GET from the device may be harmless for a public HLS manifest but
  fatal for a ticket-bound URL. Keep probe results (if any) in memory only and
  never persist the ticket in `status/` or `data/`.

### Anify — per-extraction tokens and resolver POSTs

- **Repo / path:** https://github.com/Eltik/Anify —
  `anify-backend/src/helper/extractor.ts` (`extractMyCloud`)
- **Idea:** Fetches a fresh `futoken`, POSTs `{query, futoken}` to an external
  resolver, then uses the returned `rawURL` with `Referer` and
  `X-Requested-With` headers to get `sources[].file` and subtitle `tracks[]`.
- **Application:** Demonstrates why a stored stream URL can go stale: the token
  is obtained at lookup time. Our providers should re-run extraction on every
  `getStreams()` call instead of persisting URLs, and should not preflight when
  the URL shape suggests a one-time resolver.

### MediaFlow — proxies keep headers on every request

- **Repo / paths:** https://github.com/mhdzumair/mediaflow-proxy —
  `docs/usage/extractor.md`, `mediaflow_proxy/routes/proxy.py`,
  `mediaflow_proxy/utils/hls_utils.py`
- **Idea:** `h_*` query parameters carry the original request headers into the
  proxy; the HLS proxy rewrites playlist/segment URLs so the CDN sees the
  needed `Referer`/`Origin` on **every** request, not just the first one. This
  matters for signed URLs whose segments check headers or expiry.
- **Application:** We cannot proxy, so the best we can do is return the correct
  `headers` object with the stream and avoid modifying the signed URL. If a
  site requires header rewriting inside the playlist, it is not a good fit for
  a client-side provider.

---

## Honest limitations

- **Legal/ToS:** These projects index or scrape third-party sites, sometimes
  with content of unclear licensing. Consumet's GitHub response (451) and the
  archived state of WebStreamr / NuvioStreamsAddon show links rot for legal and
  operational reasons. Do not copy embedded API keys (Anify's TMDB key, Censys
  credentials in `anify-backend/src/proxies/impl/scrapeProxies.ts`), cookies, or
  user data, and do not use these techniques to bypass paywalls.
- **Runtime:** No server-side helpers, headless browsers, WebView, FlareSolverr,
  TLS impersonation, or guaranteed `crypto.subtle`. Anything needing those
  belongs in a remote addon or must be marked `blocked`.
- **Reliability:** Host-specific routes (`/prorcp/`, `/api/videos/{code}`,
  `secure/pipe`) change without notice. Every endpoint here must be re-tested
  live before a provider is marked `verified`; this document records
  *techniques*, not working endpoints.
- **Scope:** Our manifest is generated; a reference project's provider shape is
  not a license to bypass `template/provider.js`, `status/` rules, or the
  single-file/single-global contract.

## Top 5 techniques to adopt (in priority order)

1. **Structured two-stage extraction with zero `eval`:** a media lookup step
   plus a host-specific step that reads `iframe`, `data-hash`, `sources`,
   `file:`/`streamUrl`, and `#EXT-X-STREAM-INF` with bounded regexes
   (WebStreamr `Extractor`/`ExtractorRegistry`, NuvioStreamsAddon
   `vidsrcextractor.js`, CloudStream `JsUnpacker`).
2. **Bounded, opt-in preflight verification:** check `#EXTM3U`, resolve the
   first segment, issue a small `Range` GET with replayed headers, cap
   candidates and timeouts, and skip entirely when `allow_pre_fetch === false`
   (Bytewatch `verifyCandidate`, WebStreamr `Fetcher`).
3. **Quality/size/priority comparator + URL dedup, with TTL and `expires`
   awareness:** keep signed URLs byte-for-byte, dedupe on the full URL, and
   never persist a one-time ticket (WebStreamr `StreamResolver`/
   `ExtractorRegistry`, AIOStreams `deduplicator.ts`).
4. **Metadata carried with every stream:** TMDB/IMDb mapping via user-supplied
   key, `og:title`/file-title fallbacks, `Referer` from the embed page, and
   quality/audio/subtitle/size hints from playlists (WebStreamr `tmdb.ts` +
   source classes, Anify `meta/tmdb.ts`, CloudStream `HlsPlaylistParser`).
5. **`src/` → one standalone Hermes-safe bundle per provider:** esbuild
   `cjs`/`es2016`, shared helpers inlined, no external `require`, runtime
   feature guards, always resolve `[]`, and validate in the Plugin Tester
   (yoruix `build.js`/`DOCUMENTATION.md` plus this repo's
   `docs/ARCHITECTURE_V2.md`).
