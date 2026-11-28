/**
 * Valida cada site do registro e decide se entra no manifest.
 *
 * Decisoes:
 *   enabled  - online, provider valido, status "verified"
 *   disabled - online e valido, mas status nao verificado
 *   invalid  - provider/status ausente ou invalido (fora do manifest)
 *   off      - dominio fora do ar ou status "dead" (fora do manifest)
 *
 * Uso: node scripts/validate-sites.js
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
  const relative = 'providers/' + site.id + '.js';
  const file = path.join(root, relative);
  if (!fs.existsSync(file)) return { ok: false, reason: 'provider ausente' };

  const check = cp.spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (check.status !== 0) {
    return { ok: false, reason: 'sintaxe invalida: ' + String(check.stderr || '').slice(0, 160) };
  }

  const source = fs.readFileSync(file, 'utf8');
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  if (/\basync\s+function\b/.test(code) || /\bawait\b/.test(code)) {
    return { ok: false, reason: 'async/await nao suportado por Hermes' };
  }
  if (/\?\./.test(code) || /REPLACE_ME/.test(code)) {
    return { ok: false, reason: 'optional chaining ou template nao preenchido' };
  }

  try {
    const resolved = require.resolve(file);
    delete require.cache[resolved];
    const api = require(file);
    if (!api || typeof api.getStreams !== 'function') {
      return { ok: false, reason: 'getStreams nao exportado' };
    }
  } catch (err) {
    return { ok: false, reason: 'falha ao carregar: ' + err.message.slice(0, 160) };
  }

  return { ok: true, relative, reason: 'provider valido' };
}

function validateStatus(site) {
  const status = readJson(path.join(root, 'status', site.id + '.json'));
  if (!status) return { ok: false, status: 'pending', reason: 'status ausente ou invalido' };
  if (ALLOWED_STATUS.indexOf(status.status) === -1) {
    return { ok: false, status: status.status, reason: 'status desconhecido: ' + status.status };
  }
  if (typeof status.notes !== 'string' || !status.notes.trim()) {
    return { ok: false, status: status.status, reason: 'notes obrigatorio ausente' };
  }
  return { ok: true, status: status.status, notes: status.notes, data: status, reason: 'status valido' };
}

function decide(site) {
  const online = isOnline(site);
  const provider = validateProvider(site);
  const status = validateStatus(site);

  let decision;
  let reason;

  if (!online || status.status === 'dead') {
    decision = 'off';
    reason = !online ? 'nenhum dominio respondeu (offline)' : 'status dead';
  } else if (!provider.ok || !status.ok) {
    decision = 'invalid';
    reason = [!provider.ok ? provider.reason : '', !status.ok ? status.reason : '']
      .filter(Boolean).join('; ');
  } else if (status.status === 'verified') {
    decision = 'enabled';
    reason = 'verificado, online e provider valido';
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
  console.log('Validacao: ' + registry.sites.length + ' sites ' + JSON.stringify(counts));
  report.filter((entry) => entry.decision === 'off' || entry.decision === 'invalid')
    .forEach((entry) => console.log('  ' + entry.decision.toUpperCase() + ' ' + entry.id + ' — ' + entry.reason));
}
