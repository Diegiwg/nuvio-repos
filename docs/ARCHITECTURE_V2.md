# Architecture v2 proposal

Goal: keep the current working system intact while moving source code to
TypeScript, sharing logic between providers and adding a per-provider
`allow_pre_fetch` flag.

## Why

Today every `providers/<id>.js` is a standalone copy of the same boilerplate:
HTTP helper, TMDB lookup, title matching, quality normalization, stream card.
That is ~97 copies of the same code. Any fix has to be applied 97 times.

## Target layout

```
src/
  lib/
    types.ts        # Stream, ProviderConfig, Media, ProviderModule
    http.ts         # fetchJson / fetchText, Hermes-safe
    tmdb.ts         # resolveMediaTitle, resolveImdbId
    matching.ts     # normalizeTitle, pickByTitle
    stream.ts       # makeStream, normalizeQuality
    preflight.ts    # pre_fetch + stream enrichment
  providers/
    <id>.ts         # one small file per site
    _template.ts
build/
  providers/<id>.js # generated, standalone, Hermes-safe
  configs.json      # generated per-provider config map
scripts/
  build.js          # esbuild: src/providers/*.ts -> build/providers/*.js
  validate-sites.js # reads build/configs.json + statuses
  auto-manifest.js  # build -> validate -> generate -> commit
manifest.json       # points to build/providers/<id>.js
```

Shared TypeScript modules are **bundled into each generated JS file**.
The Nuvio app never imports anything at runtime: every provider stays a
single self-contained file, which is a hard requirement of the app.

## Build rules

- `esbuild` bundles each `src/providers/<id>.ts` with `format: 'cjs'`,
  `platform: 'browser'`, `target: 'es2016'`, `bundle: true`, `minify: false`.
- Source still uses Promise chains (no `async`/`await`) so Hermes is safe
  even before downleveling.
- Generated files expose `module.exports = { getStreams, config }` plus the
  three globals (`module.exports`, `globalThis.getStreams`, `global.getStreams`).
- `scripts/build.ts` also writes `build/configs.json` with each provider's
  `allow_pre_fetch`, `formats`, `supportedTypes` and `contentLanguage`.

## `allow_pre_fetch`

Each provider config carries:

```ts
export const config: ProviderConfig = {
  id: 'example',
  name: 'Example',
  base: 'https://example.com',
  supportedTypes: ['movie', 'tv'],
  contentLanguage: ['en'],
  allow_pre_fetch: true
};
```

When `allow_pre_fetch` is `false`, `preflightStreams()` returns the streams
untouched. Use `false` for providers with single-use tickets/tokens (for
example MeowTV), where probing the URL would consume the ticket before the
user taps play.

When `true`, `preflightStreams()` runs a short check before returning:

1. GET the `m3u8` with the same headers (3–5s timeout);
2. require `#EXTM3U`, parse `#EXT-X-STREAM-INF` for resolution/bandwidth;
3. GET the first segment with a small Range request;
4. drop dead streams, measure latency, enrich `name`/`title` with
   server, bitrate, audio/subtitle hints and latency.

Tradeoff: extra network calls slow down source discovery. Limit probing to
the first 4 streams and keep the timeout short.

## Migration phases

1. Add this structure and the build script; keep the existing JS manifest working.
2. Migrate the 35 BR sites (still to be written) directly to `src/providers/*.ts`.
3. Convert existing JS providers in small batches, generating into `build/providers/`.
4. Switch `manifest.json` filenames from `providers/<id>.js` to `build/providers/<id>.js`
   only after all sites are migrated; regenerate and publish.
5. Keep `providers/` as a compatibility copy until the new manifest is validated
   in the Nuvio Plugin Tester.

## Validation

`auto-manifest.js` becomes:

```
build.js -> validate-sites.js -> build-manifest.js -> test -> commit -> push
```

Offline validation must still pass with no network: `node --check` on every
generated file, config/schema checks, and the same `off`/`invalid` rules.
