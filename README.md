# FMHY Stream Aggregators for Nuvio TV

A separate provider project for Nuvio, covering the
[Stream Aggregators](https://fmhy.net/video#stream-aggregators) and
[Dedicated Server](https://fmhy.net/video#dedicated-server) sections of FMHY:
**97 services and 159 domains** (including mirrors), extracted into `data/sites.json`.

The 70 Stream Aggregators services keep their original ids and the field
`section: "Stream Aggregators"`. The 27 Dedicated Server services use ids with a
`ds-` prefix (e.g. `ds-showbox`) and `section: "Dedicated Server"`; the prefix avoids
collisions with existing ids. `scripts/parse-fmhy.ts` re-extracts both sections.

Each service has a **dedicated provider** in `providers/<id>.js`, written from
`template/provider.ts`. No "generic adapter": search and stream extraction are
investigated site by site.

## Execution order (roadmap)

1. Complete the 70 **Stream Aggregators** services (in progress).
2. Complete the 27 **Dedicated Server** services (`ds-*`).
3. After that, add the
   [Anime Streaming](https://fmhy.net/video#anime-streaming) section, with ids
   prefixed with `anime-` to avoid collisions with movie/TV sites.
4. Add the
   [TV Streaming](https://fmhy.net/video#tv-streaming) section, with ids prefixed with
   `tv-` (it shares some names with the previous sections).
5. Finally, add the
   [Multi-Server](https://fmhy.net/video#multi-server) section, with ids prefixed with
   `ms-`.

Batches are processed with at most **3 concurrent subagents**; the rest stay in a
queue and resume without losing work already committed.

## Current status

`data/reachability.json` records a scan performed with a browser User-Agent:
125 domains returned HTTP 200 and 29 presented an anti-bot challenge. This **does not**
mean the site is functional — the real service status is decided by
`status/<id>.json`, where each provider is classified as:

| Status | Meaning | Enabled in the manifest? |
| --- | --- | --- |
| `verified` | Search or player endpoint observed responding with real data | yes |
| `unverified` | Site responds, but the API/route was not confirmed | no |
| `blocked` | Cloudflare/403 or another block | no |
| `dead` | Domain is offline | no |
| `stub` | Not enough information; safe provider that returns `[]` | no |

Only `verified` providers with a present file are enabled in `manifest.json`.
Everything else is tracked in `data/manifest-report.json` only, so the catalog
never lists a source that cannot play.

## Automatic manifest process

`scripts/auto-manifest.ts` validates **all** sites, generates `manifest.json` and
`data/manifest-report.json`, runs the tests, and commits the result:

```bash
bun scripts/auto-manifest.ts            # validate + generate + commit
bun scripts/auto-manifest.ts --refresh  # refresh reachability first
bun scripts/auto-manifest.ts --push     # push the commit to GitHub
bun scripts/auto-manifest.ts --dry-run  # simulate only
```

Possible decisions for each site (all recorded in the report):

| Decision | In the manifest? | Meaning |
| --- | --- | --- |
| `enabled` | yes, `enabled: true` | online, valid provider/status and `verified` |
| `disabled` | **no** | online and valid, but not verified yet |
| `invalid` | **no** | provider/status missing or invalid |
| `off` | **no** | no domain responded or status `dead` |

Sites marked `off` are flagged as `off` in `data/manifest-report.json` and removed
from the manifest. The same applies to `invalid`, to avoid references to
non-existent files.

The repository also has `.github/workflows/auto-manifest.yml`: it runs daily and
can be triggered manually in **Actions → Auto manifest → Run workflow**.
It refreshes reachability and commits/pushes automatically.

## Versioning

Semantic versioning is enforced:

- `package.json` holds the repository release version; `manifest.json` copies it.
- each `status/<id>.json` has its own provider version, copied into the manifest entry.
- bump the repository with `bun scripts/version.ts <patch|minor|major> --reason "..."`;
- bump one provider with `bun scripts/version.ts provider <id> <patch|minor|major> --reason "..."`;
- `--providers-from-git` bumps every status file changed in the working tree.
- `data/version-history.json` records every bump.

Current release: `1.1.0`. New providers start at `0.1.0`.

## Release channels

Every published manifest produces `data/latest.json` and a GitHub Release:

- stable install URL (cache-busted via jsDelivr):
  `https://cdn.jsdelivr.net/gh/Diegiwg/nuvio-repos@main/manifest.json`
- immutable manifest pinned to the release commit:
  `https://raw.githubusercontent.com/Diegiwg/nuvio-repos/<commit>/manifest.json`
- release metadata:
  `https://cdn.jsdelivr.net/gh/Diegiwg/nuvio-repos@main/data/latest.json`

`scripts/release.ts` writes these URLs and creates the GitHub Release. The
workflow also runs on pushes to `main` (with a guard against bot loops), so
each new commit is announced as a release.

## Structure

```
nuvio-stream-aggregators/
├── data/
│   ├── sites.json          # 132 services (FMHY + pirataria.link BR) and domains
│   └── reachability.json   # domain scan with alive/offline status
├── src/
│   ├── lib/*.ts            # shared HTTP, TMDB, matching, streams, preflight
│   └── providers/*.ts      # provider sources (TypeScript)
├── template/provider.ts    # Hermes-compatible template
├── build/providers/*.js    # generated/legacy JS loaded by Nuvio
├── status/<id>.json        # research result for each service
├── scripts/*.ts            # parser, validator, manifest builder, Bun bundler
├── manifest.json           # generated; do not edit by hand
└── test/project.test.ts    # structural validation
```

Everything outside `build/` is TypeScript or JSON.

## Commands

```bash
bun scripts/parse-fmhy.ts /path/to/video.html   # update the service list
bun scripts/check-domains.ts                    # refresh reachability
bun scripts/build-manifest.ts                   # regenerate manifest.json
bun test/project.test.ts                        # validate providers and manifest
bun scripts/serve.ts                            # serve the manifest on the local network
```

Without `npm`: use the `node` commands above directly.

## Installing in Nuvio

After pushing to GitHub:

```
https://raw.githubusercontent.com/Diegiwg/nuvio-repos/main/manifest.json
```

In **Settings → Content & Discovery → Plugins → Add Plugin**. Only enable the
providers you have tested on your device (the Plugin Tester in the debug build of
the app is the most reliable environment for this).

## How to add/improve a provider

1. Copy `template/provider.ts` to `src/providers/<id>.ts`.
2. Implement only `findMedia(title, mediaType)` and
   `getPlayableStreams(media, mediaType, season, episode)` with the real site
   endpoints. Use `makeStream()` and the shared libs to normalize each stream.
3. Write `status/<id>.json`. Mark it `verified` **only** after observing a real
   search or player response.
4. Run `bun scripts/build.ts` to generate `build/providers/<id>.js`, then
   `bun test/project.test.ts` and `bun scripts/auto-manifest.ts`.

Provider rules: single file, no `async/await`, no optional chaining, no spread,
no external dependencies. `getStreams` always resolves with an array
(never rejects) so it cannot crash the app.

## Legal notice

This project does not host or distribute content. Third-party sites may change
domains, require login, or block access at any time. Use responsibly and only
where you have the right to access the material.
