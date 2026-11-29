/**
 * Builds standalone provider files from TypeScript sources using Bun.
 *
 * Usage: bun scripts/build.ts   (or: bun run build)
 * Output: build/providers/<id>.js + build/configs.json
 *
 * Run with Bun: the build uses Bun.build, so Node/npm/esbuild are not needed.
 */
const fs = require('fs');
const path = require('path');

if (typeof Bun === 'undefined' || !Bun.build) {
  console.error('This build requires Bun. Install: curl -fsSL https://bun.sh/install | bash');
  process.exit(1);
}

const root = path.resolve(__dirname, '..');
const srcDir = path.join(root, 'src', 'providers');
const outDir = path.join(root, 'build', 'providers');
const configFile = path.join(root, 'build', 'configs.json');

if (!fs.existsSync(srcDir)) {
  console.error('Missing src/providers directory');
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });
const entries = fs.readdirSync(srcDir).filter(function (file) {
  return file.endsWith('.ts') && file.charAt(0) !== '_';
});

(async function () {
  for (const file of entries) {
    const id = file.replace(/\.ts$/, '');
    const result = await Bun.build({
      entrypoints: [path.join(srcDir, file)],
      outdir: outDir,
      format: 'cjs',
      target: 'browser',
      minify: false,
      naming: id + '.js'
    });
    if (!result.success) {
      for (const message of result.logs) console.error(String(message));
      throw new Error('build failed for ' + id);
    }
  }

  const configs = {};
  for (const file of entries) {
    const id = file.replace(/\.ts$/, '');
    const built = path.join(outDir, id + '.js');
    delete require.cache[require.resolve(built)];
    const api = require(built);
    configs[id] = api.config || null;
    if (configs[id] && api.enrichMetadata) configs[id].hasCustomEnricher = true;
  }
  fs.writeFileSync(configFile, JSON.stringify(configs, null, 2) + '\n');
  console.log('Built ' + entries.length + ' providers with Bun into build/providers/');
})().catch(function (err) {
  console.error(err);
  process.exitCode = 1;
});
