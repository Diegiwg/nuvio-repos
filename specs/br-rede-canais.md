# Site investigation spec: `br-rede-canais`

- **Site**: Rede Canais
- **Domains tested**: `redecanais.by` (HTTP 000 — connection timed out after 30 s and again after 20 s), `redecanais.fm` (HTTP/2 302 to a Google search redirect), `redecanais.cool` (HTTP/2 302 to the same Google search redirect)
- **Investigated at**: 2026-11-28T23:38:00Z
- **Language / content**: `pt-BR` for `br-*` sites

## Search

- Method / URL: No search route exists on any of the three registered domains. Probes were `GET https://redecanais.by/`, `GET https://redecanais.fm/`, `GET https://redecanais.cool/`.
- Required headers (Referer, Origin, tokens, cookies): Browser User-Agent `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36` was used. No header made `redecanais.by` respond.
- Parameters: none.
- Real response sample (short JSON/HTML excerpt): For `redecanais.fm` / `redecanais.cool` the raw response headers were:
  `HTTP/2 302`, `server: cloudflare`, `x-robots-tag: noindex, nofollow`, `location: https://www.google.com/url?sa=t&esrc=s&source=web&query=redecanais&q=%68%74%74%70%73%3A%2F%2F%2572%2565%2564%2565%2563%2561%256E%2561%2569%2573%2E%2562%2579%2F...`. Following the redirect yields a 394-byte Google interstitial, not a site page. For `redecanais.by`: `curl: (28) Connection timed out after 30001 milliseconds`, `HTTP:000 SIZE:0`.
- Notes: The `.fm` and `.cool` domains are parked/hijacked to a Google result for "redecanais" whose encoded query points back at the dead `.by` domain. There is no HTML, no JS bundle and no API to inspect.

## Detail / media id

- Method / URL: none.
- How the TMDB/IMDb id maps to the site id: unknown — no detail page or catalogue is reachable.
- Real response sample: none (all three domains failed as described above).

## Playback / streams

- Method / URL: none discovered.
- Required headers / auth flow: unknown.
- Real response sample: none.
- Direct HLS/mp4 URL observed (if any): no.
- Is it an embed/player URL only? `no` (there is no player at all on the registered domains).

## Blockers and limitations

- Cloudflare / captcha / login / WASM / encryption: The two responding domains sit behind Cloudflare but are not challenged — they simply 302 to Google. `redecanais.by` does not complete a TCP/TLS connection from this environment.
- Why a direct stream could or could not be verified: The service itself is gone from the registered domains. No search, detail or player route can be observed, so no endpoint can be honestly documented. Attempting to chase new mirror domains is out of scope for this batch (only domains from `data/sites.json` were tested).

## Recommended decision

- One of: `verified`, `unverified`, `blocked`, `dead`, `stub`
- **Recommended: `dead`.** The canonical domain times out and the two alternates redirect to a Google search page rather than serving the site. There is nothing to implement against. Keep the entry disabled with the reason "domains offline / parked to Google redirect".

## Implementation notes for the provider

- What `findMedia(title, mediaType)` should do: return `null` unconditionally. Do not attempt HTTP requests to dead domains.
- What `getPlayableStreams(media, mediaType, season, episode)` should do: return `[]` with a `TODO` comment noting that no reachable domain or real search/playback endpoint exists as of 2026-11-28.
- Fields to fill in `status/<id>.json`: `status: "dead"`, `domainsTestados: ["redecanais.by", "redecanais.fm", "redecanais.cool"]`, `endpoints: []`, `notes` describing the timeout and the 302-to-Google parking, `supportedTypes: []`, `formats: []`.

## Evidence

- `curl -sSL -A "<browser UA>" --max-time 30 https://redecanais.by/` → `curl: (28) Connection timed out`, HTTP 000, 0 bytes.
- `curl -sSL -A "<browser UA>" --max-time 20 https://redecanais.by/` → same timeout (HTTP 000).
- `curl -sSL -A "<browser UA>" https://redecanais.fm/` → HTTP 200 after redirect to `google.com/url?...query=redecanais...`, 394 bytes.
- `curl -sSI -A "<browser UA>" https://redecanais.fm/` → HTTP/2 302 with the Google `location` header shown above.
- `curl -sSI -A "<browser UA>" https://redecanais.cool/` → HTTP/2 302, identical `location`.
