/**
 * Semantic version bump for the repository and touched providers.
 *
 * Usage:
 *   bun scripts/version.ts minor --reason "new metadata hook"
 *   bun scripts/version.ts major --providers-from-git --reason "TS migration"
 */
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { spawnSync } from 'child_process';
import path from 'path';

const root = path.resolve(import.meta.dir || path.resolve('.'), '..');
const packageFile = path.join(root, 'package.json');
const historyFile = path.join(root, 'data', 'version-history.json');

const reasonIndex = process.argv.indexOf('--reason');
const reason = reasonIndex !== -1 && process.argv[reasonIndex + 1] ?
  process.argv[reasonIndex + 1] : '';

function bumpParts(version: string, bump: string): string {
  const parts = String(version || '0.0.0').split('.').map(function (value: string) {
    const number = parseInt(value, 10);
    return isNaN(number) ? 0 : number;
  });
  if (bump === 'major') return (parts[0] + 1) + '.0.0';
  if (bump === 'minor') return parts[0] + '.' + (parts[1] + 1) + '.0';
  return parts[0] + '.' + parts[1] + '.' + (parts[2] + 1);
}

if (process.argv[2] === 'provider') {
  const id = process.argv[3];
  const providerBump = process.argv[4] || 'minor';
  if (!id || ['patch', 'minor', 'major'].indexOf(providerBump) === -1) {
    console.error('Usage: bun scripts/version.ts provider <id> <patch|minor|major> [--reason "..."]');
    process.exit(2);
  }
  const statusFile = path.join(root, 'status', id + '.json');
  if (!existsSync(statusFile)) {
    console.error('Status file not found: ' + statusFile);
    process.exit(1);
  }
  const data = JSON.parse(readFileSync(statusFile, 'utf8'));
  data.version = bumpParts(data.version, providerBump);
  writeFileSync(statusFile, JSON.stringify(data, null, 2) + '\n');
  console.log('Provider ' + id + ' -> ' + data.version + (reason ? ' — ' + reason : ''));
  process.exit(0);
}

const bump = process.argv[2] || 'minor';
if (['patch', 'minor', 'major'].indexOf(bump) === -1) {
  console.error('Usage: bun scripts/version.ts <patch|minor|major> [--reason "..."] [--providers-from-git]');
  process.exit(2);
}

const pkg = JSON.parse(readFileSync(packageFile, 'utf8'));
const parts = String(pkg.version || '0.0.0').split('.').map(function (value: string) {
  const number = parseInt(value, 10);
  return isNaN(number) ? 0 : number;
});
const major = parts[0];
const minor = parts[1];
const patch = parts[2];
const next = bump === 'major' ? (major + 1) + '.0.0' :
  bump === 'minor' ? major + '.' + (minor + 1) + '.0' :
    major + '.' + minor + '.' + (patch + 1);

pkg.version = next;
writeFileSync(packageFile, JSON.stringify(pkg, null, 2) + '\n');

const history = existsSync(historyFile) ? JSON.parse(readFileSync(historyFile, 'utf8')) : [];
history.unshift({ version: next, bump: bump, reason: reason, at: new Date().toISOString() });
writeFileSync(historyFile, JSON.stringify(history, null, 2) + '\n');

let bumpedProviders = 0;
if (process.argv.indexOf('--providers-from-git') !== -1) {
  const status = spawnSync('git', ['-C', root, 'status', '--porcelain'], { encoding: 'utf8' });
  const lines = String(status.stdout || '').split('\n');
  for (const line of lines) {
    const match = /(?:^|\s)status\/([^\s]+)\.json$/.exec(line);
    if (!match) continue;
    const file = path.join(root, 'status', match[1] + '.json');
    if (!existsSync(file)) continue;
    const data = JSON.parse(readFileSync(file, 'utf8'));
    const version = String(data.version || '0.0.0').split('.').map(function (value: string) {
      const number = parseInt(value, 10);
      return isNaN(number) ? 0 : number;
    });
    data.version = version[0] + '.' + (version[1] + 1) + '.0';
    writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
    bumpedProviders++;
  }
}

console.log('Version ' + next + ' (' + bump + ')' + (reason ? ' — ' + reason : ''));
console.log('Provider status files bumped: ' + bumpedProviders);
