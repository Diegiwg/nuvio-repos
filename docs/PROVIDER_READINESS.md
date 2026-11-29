# Provider readiness checklist

One provider at a time. A provider is only considered ready when every item
below is true.

## 1. Source and build

- [ ] `src/providers/<id>.ts` exists and follows `_template.ts` / `rive.ts`.
- [ ] Uses shared libs (`http`, `tmdb`, `matching`, `stream`, `preflight`); no
      duplicated boilerplate.
- [ ] No `async`/`await`, optional chaining, spread, `eval` or external imports.
- [ ] `bun scripts/build.ts` generates `build/providers/<id>.js`.
- [ ] `node --check build/providers/<id>.js` passes and `require()` exports
      `getStreams`, `config` and (when applicable) `enrichMetadata`.

## 2. Real endpoints only

- [ ] Every endpoint came from the spec, the site HTML or a JS bundle.
- [ ] No invented URL, no fake quality, no embed returned as playable stream.
- [ ] A real `getStreams()` call produced at least one `#EXTM3U`/mp4 URL with
      HTTP 200 (or the blocker is documented in `status/<id>.json`).
- [ ] Short-lived/signed URLs set `allow_pre_fetch: false`; single-use tickets
      are never probed.

## 3. Useful metadata

- [ ] `config.nameStyle: 'rich'`.
- [ ] `enrichMetadata()` maps provider-specific fields (server, fansub, audio,
      subtitles, size, codec, resolution, latency, TTL) into the stream.
- [ ] `formatName()` produces a name with technical info only: quality,
      server, 🔊 audio, 💬 subtitles, 📶 bitrate, ⏳ TTL, ✅ pre-flight.
- [ ] Cast, genres and rating stay in `title`/`description`, not in `name`.

## 4. Status and version

- [ ] `status/<id>.json` has all required fields, `notes` in English and
      `version` as a **string**.
- [ ] Status is honest: `verified` only with observed media; otherwise
      `unverified`, `blocked`, `dead` or `stub` with a TODO.
- [ ] `supportedTypes` and `contentLanguage` were **studied per site** from
      real search/player responses — never copy/paste `["movie","tv"]` or
      `["en"]` without evidence. TV-only sites use `["tv"]`, anime-first sites
      use `["anime"]`, Brazilian sites use `["pt-BR"]`, etc.
- [ ] `bun scripts/version.ts provider <id> <patch|minor|major> --reason "..."`
      was run.

## 5. Publish

- [ ] `bun test/project.test.ts` passes.
- [ ] `bun scripts/auto-manifest.ts --push` regenerates the manifest, creates
      a release and publishes `data/latest.json`.
- [ ] Confirm via GitHub API that the provider entry points to
      `build/providers/<id>.js` with the new version.

## Order

Work sequentially: finish one provider completely, publish, then pick the next.
Suggested order: providers visible in the app with real streams first
(7Movies, Catflix, Atlantic, ShuttleTV, SweetFox, Movy, Vumeto), then the rest.
