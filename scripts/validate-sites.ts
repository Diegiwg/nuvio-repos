/**
 * Validates each site in the registry and decides whether it enters the manifest.
 *
 * Decisions:
 *   enabled  - online, valid provider, status "verified"
 *   disabled - online and valid, but status not verified
 *   invalid  - provider/status missing or invalid (left out of the manifest)
 *   off      - domain offline or status "dead" (left out of the manifest)
 *
 * Usage: bun scripts/validate-sites.ts
 */
'use strict';

const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const root = path.resolve(__dirname, '..');
const registry = require(path.join(root, 'data', 'sites.json'));
const reachFile = path.join(root, 'data', 'reachability.json');
const reachability = fs.existsSync(reachFile) ? require(reachFile) : { hosts: {} };

const ALLOWED_STATUS = ['verified', 'unverified', 'blocked', 'dead', 'stub', 'error', 'pending'];

function readJson(file) {
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    return null;
  }
}

function isOnline(site) {
  for (let i = 0; i < site.domains.length; i++) {
    const host = site.domains[i].host;
    const entry = reachability.hosts && reachability.hosts[host];
    if (entry && entry.alive === true) return true;
  }
  return false;
}

function validateProvider(site) {
  const builtRelative = 'build/providers/' + site.id + '.js';
  const builtFile = path.join(root, builtRelative);
  const legacyRelative = 'providers/' + site.id + '.js';
  const legacyFile = path.join(root, legacyRelative);
  const relative = fs.existsSync(builtFile) ? builtRelative : legacyRelative;
  const file = fs.existsSync(builtFile) ? builtFile : legacyFile;
  if (!fs.existsSync(file)) return { ok: false, reason: 'provider missing' };

  const check = cp.spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (check.status !== 0) {
    return { ok: false, reason: 'invalid syntax: ' + String(check.stderr || '').slice(0, 160) };
  }

  const source = fs.readFileSync(file, 'utf8');
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  if (/\basync\s+function\b/.test(code) || /\bawait\b/.test(code)) {
    return { ok: false, reason: 'async/await not supported by Hermes' };
  }
  if (/\?\./.test(code) || /REPLACE_ME/.test(code)) {
    return { ok: false, reason: 'optional chaining or unfilled template' };
  }

  try {
    const resolved = require.resolve(file);
    delete require.cache[resolved];
    const api = require(file);
    if (!api || typeof api.getStreams !== 'function') {
      return { ok: false, reason: 'getStreams not exported' };
    }
  } catch (err) {
    return { ok: false, reason: 'failed to load: ' + err.message.slice(0, 160) };
  }

  return { ok: true, relative, reason: 'valid provider' };
}

function validateStatus(site) {
  const status = readJson(path.join(root, 'status', site.id + '.json'));
  if (!status) return { ok: false, status: 'pending', reason: 'status missing or invalid' };
  if (ALLOWED_STATUS.indexOf(status.status) === -1) {
    return { ok: false, status: status.status, reason: 'unknown status: ' + status.status };
  }
  if (typeof status.notes !== 'string' || !status.notes.trim()) {
    return { ok: false, status: status.status, reason: 'required notes missing' };
  }
  if (typeof status.version !== 'string') {
    return { ok: false, status: status.status, reason: 'version must be a string' };
  }
  return { ok: true, status: status.status, notes: status.notes, data: status, reason: 'valid status' };
}

function decide(site) {
  const online = isOnline(site);
  const provider = validateProvider(site);
  const status = validateStatus(site);

  let decision;
  let reason;

  if (!online || status.status === 'dead') {
    decision = 'off';
    reason = !online ? 'no domain responded (offline)' : 'dead status';
  } else if (!provider.ok || !status.ok) {
    decision = 'invalid';
    reason = [!provider.ok ? provider.reason : '', !status.ok ? status.reason : '']
      .filter(Boolean).join('; ');
  } else if (status.status === 'verified') {
    decision = 'enabled';
    reason = 'verified, online, and valid provider';
  } else {
    decision = 'disabled';
    reason = status.status + ': ' + status.notes;
  }

  return {
    id: site.id,
    site: site.name,
    section: site.section || '',
    decision,
    online,
    reason,
    status: status.status,
    provider: provider.relative || null,
    checkedAt: new Date().toISOString()
  };
}

function validateAll() {
  return registry.sites.map(decide);
}

module.exports = { validateAll, decide, isOnline, validateProvider, validateStatus, root };

if (require.main === module) {
  const report = validateAll();
  const counts = {};
  report.forEach((entry) => { counts[entry.decision] = (counts[entry.decision] || 0) + 1; });
  console.log('Validation: ' + registry.sites.length + ' sites ' + JSON.stringify(counts));
  report.filter((entry) => entry.decision === 'off' || entry.decision === 'invalid')
    .forEach((entry) => console.log('  ' + entry.decision.toUpperCase() + ' ' + entry.id + ' — ' + entry.reason));
}
