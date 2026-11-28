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

const report = require(path.join(root, 'scripts', 'validate-sites')).validateAll();
const byId = {};
report.forEach((entry) => { byId[entry.id] = entry; });
const included = report.filter((entry) => entry.decision === 'enabled' || entry.decision === 'disabled');
const manifestIds = new Set(manifest.providers.map((entry) => entry.id));

check('relatorio cobre todos os sites com decisao e motivo', () => {
  assert.strictEqual(report.length, sites.length);
  const allowed = ['enabled', 'disabled', 'invalid', 'off'];
  report.forEach((entry) => {
    assert.ok(allowed.indexOf(entry.decision) !== -1, 'decisao invalida: ' + entry.id);
    assert.ok(typeof entry.reason === 'string' && entry.reason.length > 0,
      'sem motivo: ' + entry.id);
  });
});

check('sites incluidos tem provider e status validos', () => {
  included.forEach((entry) => {
    assert.ok(fs.existsSync(path.join(root, 'providers', entry.id + '.js')),
      'provider ausente: ' + entry.id);
    assert.ok(fs.existsSync(path.join(root, 'status', entry.id + '.json')),
      'status ausente: ' + entry.id);
  });
});

check('manifest contem apenas sites elegiveis', () => {
  assert.strictEqual(manifest.providers.length, included.length);
  assert.strictEqual(manifest.scrapers.length, included.length);
  included.forEach((entry) => {
    assert.ok(manifestIds.has(entry.id), 'entrada ausente no manifest: ' + entry.id);
  });
  manifest.providers.forEach((entry) => {
    const decision = byId[entry.id] && byId[entry.id].decision;
    assert.ok(decision === 'enabled' || decision === 'disabled',
      'entrada nao elegivel no manifest: ' + entry.id);
    assert.strictEqual(entry.enabled, decision === 'enabled',
      'enabled inconsistente: ' + entry.id);
  });
});

check('sites off e invalidos ficam fora do manifest', () => {
  report.filter((entry) => entry.decision === 'off' || entry.decision === 'invalid')
    .forEach((entry) => {
      assert.ok(!manifestIds.has(entry.id), 'site ' + entry.decision + ' no manifest: ' + entry.id);
    });
});

check('providers tem sintaxe valida e compatibilidade Hermes', () => {
  sites.filter((site) => fs.existsSync(path.join(root, 'providers', site.id + '.js')))
    .forEach((site) => {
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
  sites.filter((site) => fs.existsSync(path.join(root, 'providers', site.id + '.js')))
    .forEach((site) => {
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
