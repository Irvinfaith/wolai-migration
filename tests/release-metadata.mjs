import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { checkRelease } from '../scripts/check-release.mjs';

function fixture(t, change = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), 'wolai-release-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = {
    'manifest.json': { id: 'wolai-migration', version: '1.2.3', minAppVersion: '1.15.1', description: 'Import Wolai notes, attachments, and database views.' },
    'package.json': { name: 'wolai-migration', version: '1.2.3' },
    'package-lock.json': { name: 'wolai-migration', version: '1.2.3', packages: { '': { name: 'wolai-migration', version: '1.2.3' } } },
    'browser-helper/manifest.json': { version: '1.2.3', description: 'Save tables for Obsidian.' },
    'versions.json': { '1.2.3': '1.15.1' },
  };
  change(files);
  mkdirSync(join(dir, 'browser-helper'));
  for (const [path, data] of Object.entries(files)) writeFileSync(join(dir, path), JSON.stringify(data));
  return { dir, root: pathToFileURL(dir + '/') };
}

test('release metadata accepts consistent plugin and browser-helper versions', t => {
  const { root } = fixture(t);
  assert.equal(checkRelease(root, '1.2.3').id, 'wolai-migration');
});

test('release metadata rejects the description that failed the 0.2.0 directory review', t => {
  const { root } = fixture(t, files => {
    files['manifest.json'].description = 'Import Wolai notes, attachments, and database views into Obsidian.';
  });
  assert.throws(() => checkRelease(root), /description must not include "Obsidian"/);
});

test('release metadata rejects version drift in every distributed manifest', async t => {
  for (const path of ['package.json', 'package-lock.json', 'browser-helper/manifest.json']) {
    await t.test(path, t => {
      const { root } = fixture(t, files => { files[path].version = '1.2.2'; });
      assert.throws(() => checkRelease(root), /version must match manifest.json/);
    });
  }
  await t.test('lockfile root package', t => {
    const { root } = fixture(t, files => { files['package-lock.json'].packages[''].version = '1.2.2'; });
    assert.throws(() => checkRelease(root), /version must match manifest.json/);
  });
});

test('release metadata rejects a wrong plugin identity and missing compatibility mapping', t => {
  const { root } = fixture(t, files => {
    files['package.json'].name = 'another-plugin';
    delete files['versions.json']['1.2.3'];
  });
  assert.throws(() => checkRelease(root), error => /name must match/.test(error.message) && /minAppVersion/.test(error.message));
});

test('release metadata rejects prefixed and stale tags', t => {
  const { root } = fixture(t);
  for (const tag of ['v1.2.3', '1.2.2']) assert.throws(() => checkRelease(root, tag), /Release tag/);
});

test('release check CLI enforces GitHub tag refs but allows branch builds', t => {
  const { dir } = fixture(t);
  mkdirSync(join(dir, 'scripts'));
  const script = join(dir, 'scripts', 'check-release.mjs');
  writeFileSync(script, readFileSync(new URL('../scripts/check-release.mjs', import.meta.url)));
  const run = ref => spawnSync(process.execPath, [script], { encoding: 'utf8', env: { ...process.env, GITHUB_REF: ref } });
  const good = run('refs/tags/1.2.3');
  assert.equal(good.status, 0, good.stderr);
  assert.equal(run('refs/heads/main').status, 0);
  const bad = run('refs/tags/1.2.2');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /Release tag/);
});
