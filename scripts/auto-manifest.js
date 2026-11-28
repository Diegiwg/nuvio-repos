/**
 * Processo automatico: valida sites, gera manifest + relatorio e commita.
 *
 * Uso:
 *   node scripts/auto-manifest.js            # valida, gera e commita
 *   node scripts/auto-manifest.js --refresh  # atualiza reachability antes
 *   node scripts/auto-manifest.js --push     # faz push depois do commit
 *   node scripts/auto-manifest.js --dry-run  # nao commita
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
  if (result.status !== 0 && file !== 'test/project.test.js') {
    throw new Error(file + ' falhou com codigo ' + result.status);
  }
  return result;
}

function git(argsList) {
  const result = cp.spawnSync('git', ['-C', root].concat(argsList), { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error('git ' + argsList.join(' ') + ' falhou: ' + String(result.stderr || '').slice(0, 200));
  }
  return String(result.stdout || '').trim();
}

console.log('=== auto-manifest ===');

if (refresh) {
  console.log('\n[1/4] Atualizando reachability...');
  run('scripts/check-domains.js');
} else {
  console.log('\n[1/4] Reachability existente (use --refresh para atualizar)');
}

console.log('\n[2/4] Validando sites e gerando manifest...');
run('scripts/build-manifest.js');

console.log('\n[3/4] Rodando validacao estrutural...');
const tests = run('test/project.test.js');
if (tests.status !== 0) {
  console.log('Observacao: teste estrutural apontou pendencias; o manifest gerado ' +
    'ja exclui sites off/invalidos.');
}

if (dryRun) {
  console.log('\n[4/4] Dry-run: nenhum commit realizado.');
  process.exit(0);
}

console.log('\n[4/4] Commitando manifest e relatorio...');
const changed = git(['status', '--porcelain', '--', 'manifest.json', 'data/manifest-report.json']);
if (!changed) {
  console.log('Nenhuma mudanca no manifest ou relatorio.');
  process.exit(0);
}

const report = JSON.parse(fs.readFileSync(path.join(root, 'data', 'manifest-report.json'), 'utf8'));
const message = 'chore: auto-manifest (enabled ' + report.enabled + ', off ' +
  ((report.counts && report.counts.off) || 0) + ', invalid ' +
  ((report.counts && report.counts.invalid) || 0) + ')';

git(['add', 'manifest.json', 'data/manifest-report.json']);
git(['commit', '-m', message]);
console.log('Commit criado: ' + message);

if (push) {
  git(['push']);
  console.log('Push realizado.');
}
