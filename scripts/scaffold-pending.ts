/**
 * Creates honest placeholder providers/status files for registered sites that
 * have not been researched yet. Stubs return [] and are excluded from the
 * manifest by the validator (status: stub, formats: []).
 *
 * Usage: bun scripts/scaffold-pending.ts
 */
import { readFileSync, writeFileSync, existsSync } from 'fs';
import path from 'path';

const root = path.resolve(import.meta.dir || path.resolve('.'), '..');
const registry = JSON.parse(readFileSync(path.join(root, 'data', 'sites.json'), 'utf8'));

function slug(value: string): string {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function providerSource(id: string, name: string, section: string): string {
  return `/**\n * ${name} — placeholder provider for Nuvio TV.\n *\n * PENDING RESEARCH: no real search/playback endpoint was observed for this\n * site yet. This file is intentionally a safe stub: it never invents URLs and\n * never returns an embed/player page as a playable stream.\n * Section: ${section}\n */\n(function () {\n  'use strict';\n\n  var PROVIDER_ID = '${id}';\n  var PROVIDER_NAME = ${JSON.stringify(name)};\n\n  function findMedia(title, mediaType) {\n    // TODO: research the real search endpoint and return { id, title, ... }.\n    console.log('[' + PROVIDER_ID + '] search not researched yet');\n    return Promise.resolve(null);\n  }\n\n  function getPlayableStreams(media, mediaType, season, episode) {\n    // TODO: research the real playback endpoint. Only return direct HLS/mp4.\n    return Promise.resolve([]);\n  }\n\n  function getStreams(tmdbId, mediaType, season, episode) {\n    return findMedia(String(tmdbId || ''), mediaType).then(function (media) {\n      if (!media) return [];\n      return getPlayableStreams(media, mediaType, season, episode);\n    }).then(function (streams) {\n      return Array.isArray(streams) ? streams : [];\n    }).catch(function () { return []; });\n  }\n\n  var api = {\n    getStreams: getStreams,\n    config: {\n      id: PROVIDER_ID,\n      name: PROVIDER_NAME,\n      base: '',\n      supportedTypes: [],\n      contentLanguage: [],\n      formats: [],\n      allow_pre_fetch: false,\n      nameStyle: 'rich',\n      hasCustomEnricher: false\n    }\n  };\n\n  if (typeof module !== 'undefined' && module.exports) module.exports = api;\n  if (typeof globalThis !== 'undefined') globalThis.getStreams = getStreams;\n  if (typeof global !== 'undefined') global.getStreams = getStreams;\n})();\n`;
}

let created = 0;
for (const site of registry.sites) {
  const statusFile = path.join(root, 'status', site.id + '.json');
  if (existsSync(statusFile)) continue;

  const sourceFile = path.join(root, 'src', 'providers', site.id + '.ts');
  if (!existsSync(sourceFile)) {
    writeFileSync(sourceFile, providerSource(site.id, site.name, site.section || ''));
  }

  const types = site.section === 'Anime Streaming' ? ['anime'] : ['movie', 'tv'];
  const status = {
    id: site.id,
    site: site.name,
    status: 'stub',
    checkedAt: new Date().toISOString(),
    domainsTestados: site.domains.map((domain: any) => domain.host),
    endpoints: [],
    notes: 'Pending research: no real search or playback endpoint was observed for this site. Safe placeholder returns an empty array. TODO: investigate the real API and replace this stub.',
    version: '0.1.0',
    supportedTypes: types,
    formats: [],
    contentLanguage: site.contentLanguage || ['en'],
    allow_pre_fetch: false
  };
  writeFileSync(statusFile, JSON.stringify(status, null, 2) + '\n');
  created++;
}

console.log('Created ' + created + ' honest stubs.');
