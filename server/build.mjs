// Bundles the server (and the workspace engine/seed packages) into dist/.
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const external = Object.keys(pkg.dependencies).filter((d) => !d.startsWith('@agent-ledger/'));

const common = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  external,
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  loader: { '.json': 'json' },
};

await build({ ...common, entryPoints: { index: 'src/index.ts', migrate: 'src/scripts/migrate.ts', seed: 'src/scripts/seed.ts' }, outdir: 'dist' });
console.info('server built to dist/');
