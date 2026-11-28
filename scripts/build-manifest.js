/**
 * Gera manifest.json a partir de data/sites.json + status/<id>.json.
 * So entra habilitado no manifest o site marcado como "verified" no status.
 * Uso: node scripts/build-manifest.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const sites = require(path.join(root, 'data', 'sites.json')).sites;

function readStatus(id) {
  const file = path.join(root, 'status', id + '.json');
  if (!fs.existsSync(file)) return { status: 'pending', note: 'sem pesquisa' };
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    return { status: 'error', note: 'status invalido: ' + err.message };
  }
}

function buildEntry(site) {
  const status = readStatus(site.id);
  const filename = 'providers/' + site.id + '.js';
  const hasProvider = fs.existsSync(path.join(root, filename));
  const domain = site.domains[0] ? site.domains[0].host : '';
  const notes = status.note ? ' ' + String(status.note).slice(0, 220) : '';

  return {
    id: site.id,
    name: site.name,
    description: '[' + status.status + '] ' + domain + '.' + notes,
    version: status.version || '0.1.0',
    author: 'nuvio-stream-aggregators',
    supportedTypes: status.supportedTypes || ['movie', 'tv'],
    filename,
    enabled: status.status === 'verified' && hasProvider,
    formats: status.formats || ['m3u8', 'mp4'],
    logo: domain ? 'https://www.google.com/s2/favicons?domain=' + domain + '&sz=128' : ''
  };
}

const entries = sites.map(buildEntry);
const manifest = {
  manifestVersion: 1,
  name: 'FMHY Stream Aggregators para Nuvio',
  version: '1.0.0',
  description: 'Scrapers dedicados para os Stream Aggregators listados no FMHY. ' +
    'Entradas nao verificadas ficam desabilitadas.',
  author: 'nuvio-stream-aggregators',
  providers: entries,
  scrapers: entries.map((entry) => Object.assign({}, entry))
};

fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log('Manifest gerado: ' + entries.length + ' providers, ' +
  entries.filter((entry) => entry.enabled).length + ' habilitados');
