# Site investigation spec: `br-encontrei-me`

- **Site**: Encontrei.me (ETV)
- **Domains tested**: `encontre.me` (DNS resolves to AWS IPs `3.33.130.190`, `15.197.148.33` plus NAT64 records, but HTTPS and HTTP connections time out: curl exit 28, HTTP 000, 0 bytes after 12–25 s); near-miss domain `encontrei.me` (HTTP 200 final `https://encontrei.me/login/`, 15,941 bytes, Invision Community "Login - ETV").
- **Investigated at**: 2026-11-28T23:47:41Z
- **Language / content**: `pt-BR` for `br-*` sites

## Search

- Method / URL: **No public search endpoint.** On the reachable near-miss host `encontrei.me` every content path redirects to the Invision Community login page, e.g. `GET /index.php?/search/&q=matrix` → HTTP 200 final `https://encontrei.me/login/?ref=aHR0cHM6Ly9lbmNvbnRyZWkubWUvaW5kZXgucGhwPy9zZWFyY2gvJnE9bWF0cml4` (`<title>Login - ETV</title>`). `GET /forum/`, `/filmes/`, `/stream/` and plain `/index.php` also redirect to `/login/`. The registered domain `encontre.me` never completed a TCP/TLS connection, so no route could be tested there at all.
- Required headers (Referer, Origin, tokens, cookies): Invision Community session cookie (`IPSSessionFront`/`member_id`/`loggedIn`) plus a CSRF `csrfKey` and a solved hCaptcha would be required; none were available and no attempt was made to bypass them.
- Parameters: standard Invision search `q` would be used after login, but it was not observable.
- Real response sample (short JSON/HTML excerpt): login page: `<form accept-charset='utf-8' method='post' action='https://encontrei.me/login/' class='ipsBox_alt'><input type="hidden" name="csrfKey" value="..."> ... <label for="auth">Nome de usuário ou email</label> ... <div class='h-captcha' data-sitekey="199a692e-45e6-4e54-b41c-2eae8b6a54b8"></div>`, and globals `window.ins = 2; window.register = 'https://encontrei.me/index.php?do=go&p=register&k=...'`.
- Notes: `GET https://encontrei.me/api/` → HTTP 401 with JSON `{"errorCode":"2S290/6","errorMessage":"NO_API_KEY"}`, confirming that even the API surface needs credentials. The page `<meta name="robots" content="noindex, nofollow, noarchive, nosnippet, ...">` and the login wall mean no anonymous catalog can be inspected.

## Detail / media id

- Method / URL: none observable. All guessed paths returned the login shell rather than media data; no sitemap/feed/detail URL was reachable without a session.
- How the TMDB/IMDb id maps to the site id: **unknown**. Nothing in the anonymous HTML exposes an id scheme, a TMDB field or an IMDb field.
- Real response sample: `GET https://encontrei.me/` → HTTP 200 (final `/login/`), 15,941-byte HTML with `<script>` globals and the login form quoted above; no media JSON or detail markup.

## Playback / streams

- Method / URL: none observable. The site is an Invision Community forum portal that gates its content behind login; no player route, embeds list or media URL appeared in any reachable response.
- Required headers / auth flow: registered account + hCaptcha on login; the login form also exposes `window.discord` / `window.telegram` / `window.register` redirect helper links, but no public content.
- Real response sample: `GET https://encontrei.me/api/` → HTTP 401 `{"errorCode":"2S290/6","errorMessage":"NO_API_KEY"}`. No `#EXTM3U`, `.mp4` or player HTML was seen.
- Direct HLS/mp4 URL observed (if any): **none**.
- Is it an embed/player URL only? `n/a` — no player URL of any kind was observed.

## Blockers and limitations

- Cloudflare / captcha / login / WASM / encryption: hCaptcha (site key `199a692e-45e6-4e54-b41c-2eae8b6a54b8`) on the registration/login form; full login gate on all content routes; API returns 401. The domain actually registered in `sites.json` (`encontre.me`) is additionally unreachable from this environment (connection timeouts on both HTTP and HTTPS, IPv4 and `www`).
- Why a direct stream could not be verified: no anonymous search/detail/player response exists to inspect, and the registered domain does not answer at all. Investigating further would require creating an account and solving a captcha, which AGENTS.md §4 explicitly says not to force.

## Recommended decision

- One of: `verified`, `unverified`, `blocked`, `dead`, `stub`
- **Recommended: `blocked`.** The registered host `encontre.me` times out, and the closest working host `encontrei.me` is an Invision Community site with every content route redirected to an hCaptcha-protected login and its API returning HTTP 401. No media id, player or stream was observable. (`dead` would also be defensible for the exact `encontre.me` domain, but `blocked` captures the login/captcha reason that applies to the reachable variant.)

## Implementation notes for the provider

- What `findMedia(title, mediaType)` should do: return `null` with a `TODO` comment stating that the site is login+hCaptcha gated and the registered domain times out. Do not attempt to scrape the login page or submit credentials.
- What `getPlayableStreams(media, mediaType, season, episode)` should do: return `[]` with a `TODO` noting that no public player/stream route exists and that `encontrei.me/api/` answers 401 `NO_API_KEY`. If a future investigation gets a legitimate session, re-check `/index.php?/search/`, forum content pages and their player embeds from inside that session before writing any endpoint.
- Fields to fill in `status/<id>.json`: `status: "blocked"`, `domainsTestados: ["encontre.me","www.encontre.me","encontrei.me"]`, `endpoints: ["/login/", "/index.php?/search/&q={query}", "/api/"]`, `notes` mentioning timeouts on `encontre.me`, Invision Community login redirect + hCaptcha on `encontrei.me`, API HTTP 401, and zero observed media URLs; `supportedTypes: []`, `formats: []`.

## Evidence

- `getent ahosts encontre.me` → records for `64:ff9b::fc5:9421`, `64:ff9b::321:82be`, `3.33.130.190`, `15.197.148.33` (DNS works, no HTTP).
- `curl -sSL -A "<browser UA>" --max-time 12 https://encontre.me/` → curl (28) connection timed out, HTTP 000, 0 bytes; the same for `http://encontre.me/`, `https://www.encontre.me/`, `http://www.encontre.me/` and `https://encontre.me/robots.txt`.
- `curl -sSL -A "<browser UA>" https://encontrei.me/` → HTTP 200, final `https://encontrei.me/login/`, 15,941 bytes, `<title>Login - ETV</title>`, `<div class='h-captcha' data-sitekey="199a692e-45e6-4e54-b41c-2eae8b6a54b8">`.
- `curl -sSL https://encontrei.me/index.php`, `/forum/`, `/filmes/`, `/stream/` → all HTTP 200 with final URL `https://encontrei.me/login/` and the same page body.
- `curl -sSL "https://encontrei.me/index.php?/search/&q=matrix"` → HTTP 200, final `/login/?ref=aHR0cHM6Ly9lbmNvbnRyZWkubWUvaW5kZXgucGhwPy9zZWFyY2gvJnE9bWF0cml4`, 16,046 bytes.
- `curl -sSL https://encontrei.me/api/` → HTTP 401, 65 bytes, `{"errorCode":"2S290/6","errorMessage":"NO_API_KEY"}`.
- `data/reachability.json` (2026-11-28T23:23:07Z) also records `encontre.me` as `alive:false`, `"error":"fetch failed"`.
