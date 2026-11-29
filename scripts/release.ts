/**
 * Publishes release metadata for the current manifest commit.
 *
 * Writes data/latest.json with a stable URL and immutable commit-pinned URLs,
 * then creates a GitHub Release for the current version when `gh` is available.
 */
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { spawnSync } from 'child_process';
import path from 'path';

const root = path.resolve(import.meta.dir || path.resolve('.'), '..');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(path.join(root, 'manifest.json'), 'utf8'));

function git(args: string[]): string {
  const result = spawnSync('git', ['-C', root].concat(args), { encoding: 'utf8' });
  return String(result.stdout || '').trim();
}

const sha = git(['rev-parse', 'HEAD']);
const short = sha.slice(0, 7);
const repo = 'Diegiwg/nuvio-repos';

const latest = {
  version: pkg.version,
  name: manifest.name,
  commit: sha,
  shortCommit: short,
  stableManifest: 'https://cdn.jsdelivr.net/gh/' + repo + '@main/manifest.json',
  pinnedRaw: 'https://raw.githubusercontent.com/' + repo + '/' + sha + '/manifest.json',
  pinnedJsDelivr: 'https://cdn.jsdelivr.net/gh/' + repo + '@' + sha + '/manifest.json',
  updatedAt: new Date().toISOString()
};

const latestFile = path.join(root, 'data', 'latest.json');
writeFileSync(latestFile, JSON.stringify(latest, null, 2) + '\n');
console.log('Latest release: ' + pkg.version + ' @ ' + short);

const changed = git(['status', '--porcelain', '--', 'data/latest.json']);
if (changed) {
  git(['add', 'data/latest.json']);
  git(['commit', '-m', 'chore: release ' + pkg.version + ' (' + short + ')']);
}

const tag = 'v' + pkg.version;
const releaseCheck = spawnSync('gh', ['release', 'view', tag, '--repo', repo], { encoding: 'utf8' });
if (releaseCheck.status !== 0) {
  const notes = [
    manifest.name,
    '',
    'Manifest: ' + latest.stableManifest,
    'Pinned (this release): ' + latest.pinnedRaw,
    'Commit: ' + short
  ].join('\n');
  const created = spawnSync('gh', ['release', 'create', tag, '--repo', repo,
    '--title', pkg.version + ' (' + short + ')', '--notes', notes], { encoding: 'utf8' });
  if (created.status === 0) console.log('GitHub Release created: ' + tag);
  else console.log('GitHub Release skipped: ' + String(created.stderr || '').slice(0, 160));
} else {
  console.log('GitHub Release already exists: ' + tag);
}
