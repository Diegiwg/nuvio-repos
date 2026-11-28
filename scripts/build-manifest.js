/**
 * Gera manifest.json e data/manifest-report.json.
 *
 * So entram no manifest os sites com decisao "enabled" ou "disabled". Sites
 * "off" (offline/dead) e "invalid" (provider ou status ausente/invalido) ficam
 * de fora e sao marcados no relatorio.
 *
 * Uso: node scripts/build-manifest.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { validateAll } = require('./validate-sites');

const root = path.resolve(__dirname, '..');
const registry = require(path.join(root, 'data', 'sites.json'));
const report = validateAll();
const byId = {};
registry.sites.forEach((site) => { byId[site.id] = site; });

function buildEntry(entry) {
  const site = byId[entry.id];
  const domain = site.domains.length ? site.domains[0].host : '';
  let notes = entry.reason;
  if (entry.decision === 'enabled') {
    notes = 'verificado e online';
  }

  return {
    id: entry.id,
    name: entry.site,
    description: '[' + entry.status + '] ' + domain + '. ' + String(notes).slice(0, 220),
    version: '0.1.0',
    author: 'nuvio-stream-aggregators',
    supportedTypes: ['movie', 'tv'],
    filename: entry.provider,
    enabled: entry.decision === 'enabled',
    formats: ['m3u8', 'mp4'],
    logo: domain ? 'https://www.google.com/s2/favicons?domain=' + domain + '&sz=128' : ''
  };
}

const included = report.filter((entry) => entry.decision === 'enabled' || entry.decision === 'disabled');
const entries = included.map(buildEntry);
const counts = {};
report.forEach((entry) => { counts[entry.decision] = (counts[entry.decision] || 0) + 1; });

const manifest = {
  manifestVersion: 1,
  name: 'FMHY Stream Aggregators para Nuvio',
  version: '1.0.0',
  description: 'Scrapers dedicados dos agregadores FMHY. Sites offline ou invalidos ' +
    'sao marcados em data/manifest-report.json e deixados fora do manifest.',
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

console.log('Manifest gerado: ' + entries.length + ' entradas, ' +
  entries.filter((entry) => entry.enabled).length + ' habilitadas, ' +
  (counts.off || 0) + ' off, ' + (counts.invalid || 0) + ' invalidos');
