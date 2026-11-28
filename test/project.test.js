/**
 * Validacao estrutural do projeto: lista FMHY, status, providers e manifest.
 * Uso: node test/project.test.js
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const root = path.resolve(__dirname, '..');
const registry = require(path.join(root, 'data', 'sites.json'));
const sites = registry.sites;
const reachability = require(path.join(root, 'data', 'reachability.json'));
const manifest = require(path.join(root, 'manifest.json'));

console.log('Validando projeto FMHY Stream Aggregators:');
const failures = [];

function check(name, fn) {
  try {
    fn();
    console.log('  ok - ' + name);
  } catch (err) {
    console.error('  FAIL - ' + name + ': ' + err.message);
    failures.push(name);
  }
}

check('lista do FMHY tem ids unicos', () => {
  const ids = sites.map((site) => site.id);
  assert.strictEqual(ids.length, new Set(ids).size);
  assert.strictEqual(ids.length, registry.total);
});

check('todo site tem section valida', () => {
  const sections = new Set(registry.sections);
  sites.forEach((site) => {
    assert.ok(sections.has(site.section), 'section invalida em ' + site.id + ': ' + site.section);
    if (site.id.indexOf('ds-') === 0) {
      assert.strictEqual(site.section, 'Dedicated Server', 'id ds-* fora de Dedicated Server: ' + site.id);
    } else {
      assert.strictEqual(site.section, 'Stream Aggregators', 'id sem prefixo fora de Stream Aggregators: ' + site.id);
    }
  });
});

check('varredura de dominios cobre todos os sites', () => {
  const hosts = new Set(sites.flatMap((site) => site.domains.map((domain) => domain.host)));
  assert.strictEqual(Object.keys(reachability.hosts).length, hosts.size);
});

check('todo site tem provider e status', () => {
  sites.forEach((site) => {
    assert.ok(fs.existsSync(path.join(root, 'providers', site.id + '.js')),
      'provider ausente: ' + site.id);
    assert.ok(fs.existsSync(path.join(root, 'status', site.id + '.json')),
      'status ausente: ' + site.id);
  });
});

check('status tem campos obrigatorios e valores validos', () => {
  const allowed = ['verified', 'unverified', 'blocked', 'dead', 'stub', 'error'];
  sites.forEach((site) => {
    const status = JSON.parse(fs.readFileSync(path.join(root, 'status', site.id + '.json'), 'utf8'));
    assert.strictEqual(status.id, site.id, 'id divergente: ' + site.id);
    assert.ok(allowed.indexOf(status.status) !== -1,
      'status invalido em ' + site.id + ': ' + status.status);
    assert.ok(typeof status.notes === 'string' && status.notes.length > 0,
      'sem nota explicativa: ' + site.id);
  });
});

check('manifest cobre todos os sites e so habilita verificados', () => {
  assert.strictEqual(manifest.providers.length, sites.length);
  assert.strictEqual(manifest.scrapers.length, sites.length);
  const ids = new Set(sites.map((site) => site.id));
  manifest.providers.forEach((entry) => {
    assert.ok(ids.has(entry.id), 'entrada desconhecida: ' + entry.id);
    assert.ok(fs.existsSync(path.join(root, entry.filename)), 'arquivo ausente: ' + entry.filename);
    const status = JSON.parse(fs.readFileSync(path.join(root, 'status', entry.id + '.json'), 'utf8'));
    assert.strictEqual(entry.enabled, status.status === 'verified',
      'enabled inconsistente: ' + entry.id);
  });
});

check('providers tem sintaxe valida e compatibilidade Hermes', () => {
  sites.forEach((site) => {
    const file = path.join(root, 'providers', site.id + '.js');
    const source = fs.readFileSync(file, 'utf8');
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');
    const syntax = cp.spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    assert.strictEqual(syntax.status, 0, site.id + ': ' + syntax.stderr.slice(0, 200));
    assert.ok(!/\basync\s+function\b/.test(code), site.id + ': async function');
    assert.ok(!/\bawait\b/.test(code), site.id + ': await');
    assert.ok(!/\?\./.test(code), site.id + ': optional chaining');
    assert.ok(!/REPLACE_ME/.test(code), site.id + ': template nao preenchido');
  });
});

check('providers exportam getStreams', () => {
  sites.forEach((site) => {
    const api = require(path.join(root, 'providers', site.id + '.js'));
    assert.strictEqual(typeof api.getStreams, 'function', site.id);
  });
});

const enabled = manifest.providers.filter((entry) => entry.enabled).length;
const byStatus = {};
sites.forEach((site) => {
  const file = path.join(root, 'status', site.id + '.json');
  if (!fs.existsSync(file)) {
    byStatus.pendente = (byStatus.pendente || 0) + 1;
    return;
  }
  try {
    const status = JSON.parse(fs.readFileSync(file, 'utf8')).status;
    byStatus[status] = (byStatus[status] || 0) + 1;
  } catch (err) {
    byStatus.invalido = (byStatus.invalido || 0) + 1;
  }
});

console.log('\nResumo: ' + sites.length + ' sites, ' + enabled + ' habilitados, status: ' +
  JSON.stringify(byStatus));

if (failures.length) {
  console.error('\n' + failures.length + ' verificacao(oes) falharam.');
  process.exitCode = 1;
} else {
  console.log('\nTodas as verificacoes passaram.');
}
