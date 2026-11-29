/**
 * Generates manifest.json and data/manifest-report.json.
 *
 * Only sites with an "enabled" or "disabled" decision enter the manifest. Sites
 * that are "off" (offline/dead) or "invalid" (provider or status missing/invalid)
 * are left out and flagged in the report.
 *
 * Usage: bun scripts/build-manifest.ts
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { validateAll } = require('./validate-sites');

const root = path.resolve(__dirname, '..');
const registry = require(path.join(root, 'data', 'sites.json'));
const packageInfo = require(path.join(root, 'package.json'));
const report = validateAll();

function statusValue(id, key, fallback) {
  const file = path.join(root, 'status', id + '.json');
  if (!fs.existsSync(file)) return fallback;
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'))[key];
    return value === undefined || value === null || value === '' ? fallback : value;
  } catch (err) {
    return fallback;
  }
}

function statusVersion(id) {
  return String(statusValue(id, 'version', '0.1.0'));
}
const byId = {};
registry.sites.forEach((site) => { byId[site.id] = site; });

function buildEntry(entry) {
  const site = byId[entry.id];
  const domain = site.domains.length ? site.domains[0].host : '';
  let notes = entry.reason;
  if (entry.decision === 'enabled') {
    notes = 'verified and online';
  }

  return {
    id: entry.id,
    name: entry.site,
    description: '[' + entry.status + '] ' + domain + '. ' + String(notes).slice(0, 220),
    version: statusVersion(entry.id),
    author: 'nuvio-stream-aggregators',
    supportedTypes: statusValue(entry.id, 'supportedTypes', ['movie', 'tv']),
    filename: entry.provider,
    enabled: entry.decision === 'enabled',
    formats: statusValue(entry.id, 'formats', ['m3u8', 'mp4']),
    contentLanguage: statusValue(entry.id, 'contentLanguage', site.contentLanguage || ['en']),
    logo: domain ? 'https://www.google.com/s2/favicons?domain=' + domain + '&sz=128' : ''
  };
}

const included = report.filter((entry) => entry.decision === 'enabled' || entry.decision === 'disabled');
const entries = included.map(buildEntry).sort(function (a, b) {
  return String(a.name).toLowerCase().localeCompare(String(b.name).toLowerCase());
});
const counts = {};
report.forEach((entry) => { counts[entry.decision] = (counts[entry.decision] || 0) + 1; });

const manifest = {
  manifestVersion: 1,
  name: entries.filter((entry) => entry.enabled).length + ' of ' + entries.length +
    " - Diegiwg Provider's",
  version: packageInfo.version || '1.0.0',
  description: 'Dedicated scrapers for FMHY aggregators. Offline or invalid sites ' +
    'are flagged in data/manifest-report.json and left out of the manifest.',
  author: 'nuvio-stream-aggregators',
  providers: entries,
  scrapers: entries.map((entry) => Object.assign({}, entry))
};

fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
fs.writeFileSync(path.join(root, 'data', 'manifest-report.json'), JSON.stringify({
  generatedAt: new Date().toISOString(),
  source: registry.source || 'https://fmhy.net/video',
  total: report.length,
  counts,
  included: entries.length,
  enabled: entries.filter((entry) => entry.enabled).length,
  sites: report
}, null, 2) + '\n');

console.log('Manifest generated: ' + entries.length + ' entries, ' +
  entries.filter((entry) => entry.enabled).length + ' enabled, ' +
  (counts.off || 0) + ' off, ' + (counts.invalid || 0) + ' invalid');
