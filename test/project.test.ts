/**
 * Structural validation of the project: FMHY list, status, providers, and manifest.
 * Usage: bun test/project.test.ts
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

console.log('Validating the FMHY Stream Aggregators project:');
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

check('FMHY list has unique ids', () => {
  const ids = sites.map((site) => site.id);
  assert.strictEqual(ids.length, new Set(ids).size);
  assert.strictEqual(ids.length, registry.total);
});

check('every site has a valid section', () => {
  const sections = new Set(registry.sections);
  sites.forEach((site) => {
    assert.ok(sections.has(site.section), 'invalid section on ' + site.id + ': ' + site.section);
    if (site.id.indexOf('ds-') === 0) {
      assert.strictEqual(site.section, 'Dedicated Server', 'ds-* id outside Dedicated Server: ' + site.id);
    } else if (site.id.indexOf('anime-') === 0) {
      assert.strictEqual(site.section, 'Anime Streaming', 'anime-* id outside Anime Streaming: ' + site.id);
    } else if (site.id.indexOf('br-') === 0) {
      assert.strictEqual(site.section, 'Pirataria.link BR', 'br-* id outside Pirataria.link BR: ' + site.id);
    } else if (site.id.indexOf('tv-') === 0) {
      assert.strictEqual(site.section, 'TV Streaming', 'tv-* id outside TV Streaming: ' + site.id);
    } else if (site.id.indexOf('ms-') === 0) {
      assert.strictEqual(site.section, 'Multi-Server', 'ms-* id outside Multi-Server: ' + site.id);
    } else {
      assert.strictEqual(site.section, 'Stream Aggregators', 'unprefixed id outside Stream Aggregators: ' + site.id);
    }
  });
});

check('domain scan covers every site', () => {
  const hosts = new Set(sites.flatMap((site) => site.domains.map((domain) => domain.host)));
  assert.strictEqual(Object.keys(reachability.hosts).length, hosts.size);
});

const report = require(path.join(root, 'scripts', 'validate-sites')).validateAll();
const byId = {};
report.forEach((entry) => { byId[entry.id] = entry; });
const included = report.filter((entry) => entry.decision === 'enabled' || entry.decision === 'disabled');
const manifestIds = new Set(manifest.providers.map((entry) => entry.id));

check('report covers every site with a decision and a reason', () => {
  assert.strictEqual(report.length, sites.length);
  const allowed = ['enabled', 'disabled', 'invalid', 'off'];
  report.forEach((entry) => {
    assert.ok(allowed.indexOf(entry.decision) !== -1, 'invalid decision: ' + entry.id);
    assert.ok(typeof entry.reason === 'string' && entry.reason.length > 0,
      'missing reason: ' + entry.id);
  });
});

check('included sites have a valid provider and status', () => {
  included.forEach((entry) => {
    assert.ok(entry.provider && fs.existsSync(path.join(root, entry.provider)),
      'missing provider: ' + entry.id);
    assert.ok(fs.existsSync(path.join(root, 'status', entry.id + '.json')),
      'missing status: ' + entry.id);
  });
});

check('manifest contains only eligible sites', () => {
  assert.strictEqual(manifest.providers.length, included.length);
  assert.strictEqual(manifest.scrapers.length, included.length);
  included.forEach((entry) => {
    assert.ok(manifestIds.has(entry.id), 'missing manifest entry: ' + entry.id);
  });
  manifest.providers.forEach((entry) => {
    const decision = byId[entry.id] && byId[entry.id].decision;
    assert.ok(decision === 'enabled' || decision === 'disabled',
      'ineligible entry in manifest: ' + entry.id);
    assert.strictEqual(entry.enabled, decision === 'enabled',
      'inconsistent enabled value: ' + entry.id);
  });
});

check('manifest copies studied per-provider fields', () => {
  manifest.providers.forEach((entry) => {
    const file = path.join(root, 'status', entry.id + '.json');
    if (!fs.existsSync(file)) return;
    const status = JSON.parse(fs.readFileSync(file, 'utf8'));
    ['supportedTypes', 'contentLanguage', 'formats'].forEach((field) => {
      if (status[field] === undefined) return;
      assert.deepStrictEqual(entry[field], status[field],
        field + ' mismatch for ' + entry.id);
    });
  });
});

check('off and invalid sites stay out of the manifest', () => {
  report.filter((entry) => entry.decision === 'off' || entry.decision === 'invalid')
    .forEach((entry) => {
      assert.ok(!manifestIds.has(entry.id), 'site ' + entry.decision + ' in manifest: ' + entry.id);
    });
});

check('providers have valid syntax and Hermes compatibility', () => {
  sites.filter((site) => byId[site.id].provider).forEach((site) => {
      const file = path.join(root, byId[site.id].provider);
      const source = fs.readFileSync(file, 'utf8');
      const code = source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/[^\n]*/g, '');
      const syntax = cp.spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
      assert.strictEqual(syntax.status, 0, site.id + ': ' + syntax.stderr.slice(0, 200));
      assert.ok(!/\basync\s+function\b/.test(code), site.id + ': async function');
      assert.ok(!/\bawait\b/.test(code), site.id + ': await');
      assert.ok(!/\?\./.test(code), site.id + ': optional chaining');
      assert.ok(!/REPLACE_ME/.test(code), site.id + ': unfilled template');
    });
});

check('providers export getStreams', () => {
  sites.filter((site) => byId[site.id].provider).forEach((site) => {
      const api = require(path.join(root, byId[site.id].provider));
      assert.strictEqual(typeof api.getStreams, 'function', site.id);
    });
});

const enabled = manifest.providers.filter((entry) => entry.enabled).length;
const byStatus = {};
sites.forEach((site) => {
  const file = path.join(root, 'status', site.id + '.json');
  if (!fs.existsSync(file)) {
    byStatus.pending = (byStatus.pending || 0) + 1;
    return;
  }
  try {
    const status = JSON.parse(fs.readFileSync(file, 'utf8')).status;
    byStatus[status] = (byStatus[status] || 0) + 1;
  } catch (err) {
    byStatus.invalid = (byStatus.invalid || 0) + 1;
  }
});

console.log('\nSummary: ' + sites.length + ' sites, ' + enabled + ' enabled, status: ' +
  JSON.stringify(byStatus));

if (failures.length) {
  console.error('\n' + failures.length + ' check(s) failed.');
  process.exitCode = 1;
} else {
  console.log('\nAll checks passed.');
}
