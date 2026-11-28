# FMHY Stream Aggregators for Nuvio TV

A separate provider project for Nuvio, covering the
[Stream Aggregators](https://fmhy.net/video#stream-aggregators) and
[Dedicated Server](https://fmhy.net/video#dedicated-server) sections of FMHY:
**97 services and 159 domains** (including mirrors), extracted into `data/sites.json`.

The 70 Stream Aggregators services keep their original ids and the field
`section: "Stream Aggregators"`. The 27 Dedicated Server services use ids with a
`ds-` prefix (e.g. `ds-showbox`) and `section: "Dedicated Server"`; the prefix avoids
collisions with existing ids. `scripts/parse-fmhy.js` re-extracts both sections.

Each service has a **dedicated provider** in `providers/<id>.js`, written from
`template/provider.js`. No "generic adapter": search and stream extraction are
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
The rest remain listed but disabled, with the reason in the description.

## Automatic manifest process

`scripts/auto-manifest.js` validates **all** sites, generates `manifest.json` and
`data/manifest-report.json`, runs the tests, and commits the result:

```bash
node scripts/auto-manifest.js            # validate + generate + commit
node scripts/auto-manifest.js --refresh  # refresh reachability first
node scripts/auto-manifest.js --push     # push the commit to GitHub
node scripts/auto-manifest.js --dry-run  # simulate only
```

Possible decisions for each site (all recorded in the report):

| Decision | In the manifest? | Meaning |
| --- | --- | --- |
| `enabled` | yes, `enabled: true` | online, valid provider/status and `verified` |
| `disabled` | yes, `enabled: false` | online and valid, but not verified yet |
| `invalid` | **no** | provider/status missing or invalid |
| `off` | **no** | no domain responded or status `dead` |

Sites marked `off` are flagged as `off` in `data/manifest-report.json` and removed
from the manifest. The same applies to `invalid`, to avoid references to
non-existent files.

The repository also has `.github/workflows/auto-manifest.yml`: it runs daily and
can be triggered manually in **Actions → Auto manifest → Run workflow**.
It refreshes reachability and commits/pushes automatically.

## Structure

```
nuvio-stream-aggregators/
├── data/
│   ├── sites.json          # 97 services (70 + 27 ds-*) and their domains (extracted from FMHY)
│   └── reachability.json   # scan of the 159 domains
├── template/provider.js    # Hermes-compatible template for dedicated providers
├── providers/<id>.js       # one provider per service
├── status/<id>.json        # research result for each service
├── scripts/
│   ├── parse-fmhy.js       # re-extracts the list from the FMHY HTML
│   ├── check-domains.js    # re-runs the domain scan
│   ├── build-manifest.js   # generates manifest.json from sites + status
│   └── serve.js            # local server for the Plugin Tester
├── manifest.json           # generated; do not edit by hand
└── test/project.test.js    # structural validation
```

## Commands

```bash
node scripts/parse-fmhy.js /path/to/video.html   # update the service list
node scripts/check-domains.js                    # refresh reachability
node scripts/build-manifest.js                   # regenerate manifest.json
node test/project.test.js                        # validate providers and manifest
node scripts/serve.js                            # serve the manifest on the local network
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

1. Copy `template/provider.js` to `providers/<id>.js`.
2. Implement only `findMedia(title, mediaType)` and
   `getPlayableStreams(media, mediaType, season, episode)` with the real site
   endpoints. Use `makeStream()` to normalize each stream.
3. Write `status/<id>.json`. Mark it `verified` **only** after observing a real
   search or player response.
4. Run `node --check providers/<id>.js`, `node test/project.test.js`, and
   `node scripts/build-manifest.js`.

Provider rules: single file, no `async/await`, no optional chaining, no spread,
no external dependencies. `getStreams` always resolves with an array
(never rejects) so it cannot crash the app.

## Legal notice

This project does not host or distribute content. Third-party sites may change
domains, require login, or block access at any time. Use responsibly and only
where you have the right to access the material.
