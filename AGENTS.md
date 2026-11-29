# AGENTS.md — Nuvio Stream Aggregators

Instructions for any agent (human or automated) working in this repository.
Read this **before** creating or editing providers.

## 1. What this project is

A repository of **dedicated JavaScript providers for Nuvio TV**, built from
[FMHY](https://fmhy.net/video) lists. Each service in the list has its own file in
`build/providers/<id>.js` that finds playable streams for a movie, series, or episode
identified by TMDB.

There is no "generic adapter": search and stream extraction are investigated
**site by site**. This is more work, but it prevents a broken site from taking
down all the other providers.

### Scope and order (roadmap)

1. **Stream Aggregators** — `#stream-aggregators` section (70 services, ids without a prefix).
2. **Dedicated Server** — `#dedicated-server` section (27 services, `ds-*` ids).
3. **Anime Streaming** — `#anime-streaming` section (`anime-*` ids), **after** the two above.
4. **TV Streaming** — `#tv-streaming` section (`tv-*` ids).
5. **Multi-Server** — `#multi-server` section (`ms-*` ids), last.

Prefixes exist because the same names appear in several sections. Never rename an
existing id: files and the manifest depend on it.

### Source rule (strict)

Everything outside `build/` is **TypeScript** or JSON. `build/` holds the
generated/legacy JavaScript that Nuvio actually loads. Scripts, tests, the
provider template and provider sources live in `scripts/*.ts`, `test/*.ts`,
`template/provider.ts` and `src/providers/*.ts`. Run them with Bun:

```bash
bun scripts/auto-manifest.ts
bun test/project.test.ts
```

Legacy `providers/*.js` files are treated as build artifacts and are moved to
`build/providers/` as each provider is migrated to TypeScript.

### Versioning rule

Never leave a changed release at the same version. Before committing:

- `bun scripts/version.ts <patch|minor|major> --reason "..."` for the repository;
- `bun scripts/version.ts provider <id> <patch|minor|major> --reason "..."` for
  the provider you changed;
- `bun scripts/version.ts minor --providers-from-git --reason "..."` to bump all
  status files touched in the working tree.

`build-manifest.ts` copies `package.json.version` into the manifest and each
`status/<id>.json` version into its provider entry. History goes to
`data/version-history.json`.

## 2. Structure

| Path | Role |
| --- | --- |
| `data/sites.json` | canonical registry: id, name, section, domains; **generated/validated by scripts** |
| `data/reachability.json` | domain scan (HTTP, Cloudflare, errors) |
| `template/provider.ts` | required template for new providers |
| `build/providers/<id>.js` | one dedicated provider per service, single file |
| `status/<id>.json` | site/research result and trust classification |
| `manifest.json` | **generated**; never edit by hand |
| `scripts/parse-fmhy.ts` | extracts sections from the FMHY HTML into `sites.json` |
| `scripts/check-domains.ts` | refreshes `reachability.json` |
| `scripts/build-manifest.ts` | generates `manifest.json` from sites + status |
| `scripts/serve.ts` | local server for the Nuvio Plugin Tester |
| `test/project.test.ts` | structural and compatibility validation |
| `scripts/validate-sites.ts` | classifies each site as enabled/disabled/invalid/off |
| `data/manifest-report.json` | generated report with each site's decision |
| `scripts/auto-manifest.ts` | validates, generates, commits (and optionally pushes) |

## 3. Provider contract

Every `build/providers/<id>.js` must:

- be a **single, self-contained file** (Nuvio loads the file directly);
- export `getStreams(tmdbId, mediaType, season, episode, userConfig)` via
  `module.exports`, `globalThis.getStreams`, and `global.getStreams`;
- **always resolve with an array** (never reject the Promise), even on a network error;
- use **ES5-friendly / Hermes-compatible** code: no `async`, `await`, `?.`, `...`
  (spread), classes, or external `import`/`require`;
- implement search and extraction with **real** endpoints discovered on the site;
- use the template's `makeStream()` to normalize the output.

Minimum returned stream format:

```js
{
  id: "<provider>:<unique-identifier>",
  name: "ProviderName 1080p",
  title: "Title • Ep 2 • 1080p • ProviderName",
  url: "https://.../master.m3u8",   // http(s), m3u8 or mp4
  quality: "1080p",                  // 4k, 1080p, 720p, 480p, 360p
  format: "m3u8",
  type: "m3u8",
  headers: { "User-Agent": "...", "Referer": "..." },
  provider: "<id>"
}
```

`findMedia(title, mediaType)` must return `{ id, title, ... }` or `null`.
`getPlayableStreams(media, mediaType, season, episode)` must return the list of
streams. When the site does not allow it, return `[]` with a `TODO` comment
explaining what is missing.

## 4. Research rules (very important)

1. **Never invent an endpoint.** Use `curl -sSL -A "Mozilla/5.0 ..."`, `webfetch`,
   and JS bundle inspection to find real routes.
2. Test a route before writing the provider: observe a real HTTP response
   (JSON with results, an `#EXTM3U` manifest, etc.).
3. Respect the time limit: if a site does not render or requires a browser,
   classify it as `blocked`/`unverified` and write a safe stub.
4. Sites protected by Cloudflare, Turnstile, captcha, WebAssembly, or SSE streaming
   do not need to be forced. Document the block in `status` and move on.
5. TMDB keys embedded in bundles are public and may change; the provider accepts
   `userConfig.tmdbApiKey` as an alternative.
6. Do not persist secrets, session tokens, or user cookies in files.

## 5. Status rules

Each `status/<id>.json` **must** contain:

```json
{
  "id": "<id>",
  "site": "Name",
  "status": "verified | unverified | blocked | dead | stub | error",
  "checkedAt": "ISO-8601",
  "domainsTestados": ["..."],
  "endpoints": ["..."],
  "notes": "reason for the classification (required)",
  "version": "0.1.0",
  "supportedTypes": ["movie", "tv"],
  "formats": ["m3u8", "mp4"]
}
```

Meanings:

- `verified`: you **observed** a search or player responding with real data;
- `unverified`: the site responds, but the API/player was not confirmed;
- `blocked`: Cloudflare/403/captcha/verification;
- `dead`: domain is offline;
- `stub`: not enough information;
- `error`: unexpected failure during the investigation.

Only `verified` is enabled in the manifest — and only if the provider exists.
All others stay out of the manifest entirely; they are tracked only in
`data/manifest-report.json` with the reason.

## 6. Workflow

For each site:

1. Research and validate the endpoints.
2. Copy `template/provider.ts` to `build/providers/<id>.js` and implement the two
   specific functions.
3. Write `status/<id>.json`.
4. Run `node --check build/providers/<id>.js`.
5. Commit **only your own files** (use an explicit pathspec with `git add`).
6. At the end of the batch, run `bun scripts/auto-manifest.ts`. It validates each
   site, generates `manifest.json` + `data/manifest-report.json`, and commits only
   those files. Use `--refresh` to refresh reachability and `--push` to publish.
   `off`/`invalid` sites stay **out** of the manifest, with the reason in the
   report; never reinsert those sites manually.

Collaboration rules:

- **At most 3 concurrent subagents.** The rest stay queued and are resumed later;
  partial work must be committed before pausing.
- Never edit `manifest.json` by hand — regenerate it with `scripts/build-manifest.ts`.
- Never alter another agent's providers/status. If a fix is needed, mention it in
  the report to the coordinator.
- When told to stop: stop immediately, commit what you have, and report what is
  pending and your partial findings. This avoids lost work.

## 7. Commands

```bash
bun scripts/parse-fmhy.ts /path/to/video.html   # re-extract FMHY sections
bun scripts/check-domains.ts                    # refresh reachability
bun scripts/build-manifest.ts                   # regenerate manifest.json
bun test/project.test.ts                        # validate providers and manifest
bun scripts/serve.ts                            # serve the manifest on the local network
```

If `npm` is unavailable, use `node` directly. If the main session's shell fails
with `SIGTRAP`, delegate commands to a subagent and preserve work in small commits.

## 8. Definition of "done"

A service is only done when:

- `build/providers/<id>.js` exists, passes `node --check`, and exports `getStreams`;
- `status/<id>.json` exists with `notes` filled in and an honest status;
- `bun test/project.test.ts` passes for that site;
- `manifest.json` was regenerated after the changes.

A `verified` provider should still pass the Plugin Tester in the debug build of
Nuvio before being recommended to end users.

## 9. Legal notice

This project does not host or distribute content. Sites may change domains,
require login, or block access at any time. Use responsibly and only where you
have the right to access the material.
