import assert from 'node:assert/strict';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(resolve(root, 'index.html'), 'utf8');
const modules = [...html.matchAll(/<script\b[^>]*type="module"[^>]*src="([^"]+)"/g)].map((match) => match[1]);
assert.ok(modules.length > 0 && modules.every((src) => src.startsWith('./assets/') && src.endsWith('.js')),
  'the root page must load compiled, relative JavaScript instead of TypeScript or a dev server');
assert.ok(!html.includes('/@vite/client'));
for (const [, url] of html.matchAll(/\b(?:src|href)="([^"]+)"/g)) {
  if (/^(?:[a-z]+:|\/\/|#)/i.test(url)) continue;
  assert.ok(url.startsWith('./'), `static resource must work below a GitHub Pages repository path: ${url}`);
  assert.ok(existsSync(resolve(root, decodeURIComponent(url.split(/[?#]/)[0]))), `missing static resource: ${url}`);
}
const source = readFileSync(resolve(root, 'index.dev.html'), 'utf8');
assert.ok(source.includes('src="/src/main.ts"'), 'the editable TypeScript entry remains available');
assert.ok(existsSync(resolve(root, 'src', 'main.ts')));
assert.ok(existsSync(resolve(root, '.nojekyll')), 'Pages must serve the generated site without Jekyll processing');
assert.ok(existsSync(resolve(root, 'data', 'stars.bin')), 'the published root contains the runtime catalogue');
assert.ok(existsSync(resolve(root, 'audio', 'drifting-through-the-nebula.mp3')));
assert.ok(existsSync(resolve(root, 'tours', 'en', 'solar-system.json')));
console.log('Static root entry, relative assets, runtime data and preserved editable source passed.');

if (process.argv.includes('--rebuild')) {
  const previous = JSON.parse(readFileSync(resolve(root, '.static-assets.json'), 'utf8'));
  const unrelated = resolve(root, 'assets', 'static-preservation-test.txt');
  assert.ok(!existsSync(unrelated), 'the temporary preservation fixture must not overwrite an existing file');
  writeFileSync(unrelated, 'preserve unrelated files');
  try {
    const rebuilt = spawnSync(process.env.ComSpec || 'sh',
      process.platform === 'win32' ? ['/d', '/c', 'npm run build:static'] : ['-c', 'npm run build:static'],
      { cwd: root, stdio: 'inherit' });
    assert.equal(rebuilt.status, 0, 'rebuilding the static site succeeds');
    const current = JSON.parse(readFileSync(resolve(root, '.static-assets.json'), 'utf8'));
    for (const stale of previous.filter((name) => !current.includes(name))) {
      assert.ok(!existsSync(resolve(root, 'assets', stale)), `stale compiled asset was not removed: ${stale}`);
    }
    assert.equal(readFileSync(unrelated, 'utf8'), 'preserve unrelated files');
    const checked = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { stdio: 'inherit' });
    assert.equal(checked.status, 0, 'the rebuilt root page still has all its runtime assets');
    console.log('Rebuilding removes only stale generated assets and preserves unrelated files.');
  } finally {
    unlinkSync(unrelated);
  }
}
