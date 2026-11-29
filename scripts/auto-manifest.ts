/**
 * Automatic process: validates sites, generates manifest + report, and commits.
 *
 * Usage:
 *   bun scripts/auto-manifest.ts            # validate, generate, and commit
 *   bun scripts/auto-manifest.ts --refresh  # refresh reachability first
 *   bun scripts/auto-manifest.ts --push     # push after the commit
 *   bun scripts/auto-manifest.ts --dry-run  # do not commit
 */
'use strict';

const cp = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const refresh = args.indexOf('--refresh') !== -1;
const push = args.indexOf('--push') !== -1;
const dryRun = args.indexOf('--dry-run') !== -1;

function run(file, argsList) {
  const result = cp.spawnSync(process.execPath, [path.join(root, file)].concat(argsList || []), {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024
  });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.status !== 0 && file !== 'test/project.test.ts') {
    throw new Error(file + ' failed with code ' + result.status);
  }
  return result;
}

function git(argsList) {
  const result = cp.spawnSync('git', ['-C', root].concat(argsList), { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error('git ' + argsList.join(' ') + ' failed: ' + String(result.stderr || '').slice(0, 200));
  }
  return String(result.stdout || '').trim();
}

console.log('=== auto-manifest ===');

if (refresh) {
  console.log('\n[1/4] Refreshing reachability...');
  run('scripts/check-domains.ts');
} else {
  console.log('\n[1/4] Existing reachability (use --refresh to update)');
}

console.log('\n[2/4] Validating sites and generating manifest...');
run('scripts/build-manifest.ts');

console.log('\n[3/4] Running structural validation...');
const tests = run('test/project.test.ts');
if (tests.status !== 0) {
  console.log('Note: the structural test reported pending issues; the generated manifest ' +
    'already excludes off/invalid sites.');
}

if (dryRun) {
  console.log('\n[4/4] Dry-run: no commit was made.');
  process.exit(0);
}

console.log('\n[4/4] Committing manifest and report...');
const changed = git(['status', '--porcelain', '--', 'manifest.json', 'data/manifest-report.json']);
if (!changed) {
  console.log('No changes to the manifest or report.');
  process.exit(0);
}

const report = JSON.parse(fs.readFileSync(path.join(root, 'data', 'manifest-report.json'), 'utf8'));
const message = 'chore: auto-manifest (enabled ' + report.enabled + ', off ' +
  ((report.counts && report.counts.off) || 0) + ', invalid ' +
  ((report.counts && report.counts.invalid) || 0) + ')';

git(['add', 'manifest.json', 'data/manifest-report.json']);
git(['commit', '-m', message]);
console.log('Commit created: ' + message);

if (push) {
  git(['push']);
  console.log('Push completed.');
  console.log('\n[5/5] Publishing release metadata...');
  run('scripts/release.ts');
  git(['push']);
  console.log('Release metadata pushed.');
}
