import { build } from 'vite';
import { cpSync, existsSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.env.REACH_PACKAGE === '1') throw new Error('A Reach package must not overwrite the static explorer.');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(root, 'dist');
const manifest = resolve(root, '.static-assets.json');
const previous = existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')) : [];
if (!Array.isArray(previous) || previous.some((name) =>
  typeof name !== 'string' || !name || name === '.' || name === '..' || /[\\/]/.test(name))) {
  throw new Error('Invalid static asset manifest; refusing to remove any files.');
}

process.chdir(root);
await build({ base: './' });

const protectedNames = new Set([
  '.git', '.github', '.gitignore', '.static-assets.json', 'src', 'scripts', 'public',
  'Docs', 'validation', 'node_modules',
  'index.dev.html', 'package.json', 'package-lock.json', 'vite.config.ts', 'tsconfig.json',
  'README.md', 'NOTICE.md', 'LICENSE',
]);
const entries = readdirSync(dist);
for (const name of entries) {
  if (protectedNames.has(name)) throw new Error(`Build output would overwrite an editable project file: ${name}`);
}
if (!entries.includes('index.html')) throw new Error('The static build did not produce index.html.');
const assets = readdirSync(resolve(dist, 'assets'));
for (const name of entries.filter((name) => name !== 'index.html')) {
  cpSync(resolve(dist, name), resolve(root, name), { recursive: true });
}
writeFileSync(resolve(root, 'index.html'), readFileSync(resolve(dist, 'index.html'), 'utf8').replace(/\r\n?/g, '\n'));
for (const name of previous.filter((name) => !assets.includes(name))) {
  const stale = resolve(root, 'assets', name);
  if (existsSync(stale)) unlinkSync(stale);
}
writeFileSync(manifest, JSON.stringify(assets.sort(), null, 2) + '\n');
console.log('Wrote the static site at the repository root; editable source remains in index.dev.html and src.');
