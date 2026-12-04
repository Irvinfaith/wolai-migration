import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const releaseVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

// Run before building or publishing, so a directory-rejected manifest never becomes a release.
export function checkRelease(root = new URL('../', import.meta.url), tag) {
  const read = path => JSON.parse(readFileSync(new URL(path, root), 'utf8'));
  const manifest = read('manifest.json');
  const pkg = read('package.json');
  const lock = read('package-lock.json');
  const browserManifest = read('browser-helper/manifest.json');
  const versions = read('versions.json');
  const errors = [];

  if (typeof manifest.description !== 'string' || !manifest.description.trim()) {
    errors.push('manifest.json: description is required.');
  } else if (/obsidian/i.test(manifest.description)) {
    errors.push('manifest.json: description must not include "Obsidian" (plugin directory requirement).');
  }
  if (typeof manifest.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(manifest.id)) {
    errors.push('manifest.json: id must contain lowercase letters, digits, and single hyphens.');
  }
  for (const [path, name] of [['package.json', pkg.name], ['package-lock.json', lock.name], ['package-lock.json packages[""]', lock.packages?.['']?.name]]) {
    if (name !== manifest.id) errors.push(`${path}: name must match manifest.json id.`);
  }
  if (typeof manifest.version !== 'string' || !releaseVersion.test(manifest.version)) {
    errors.push('manifest.json: version must be major.minor.patch, without a prefix or suffix.');
  }
  for (const [path, version] of [
    ['package.json', pkg.version],
    ['package-lock.json', lock.version],
    ['package-lock.json packages[""]', lock.packages?.['']?.version],
    ['browser-helper/manifest.json', browserManifest.version],
  ]) {
    if (version !== manifest.version) errors.push(`${path}: version must match manifest.json.`);
  }
  if (typeof manifest.minAppVersion !== 'string' || !releaseVersion.test(manifest.minAppVersion)) {
    errors.push('manifest.json: minAppVersion must be major.minor.patch.');
  }
  if (versions[manifest.version] !== manifest.minAppVersion) {
    errors.push('versions.json: the current version must map to manifest.json minAppVersion.');
  }
  if (tag !== undefined && tag !== manifest.version) {
    errors.push(`Release tag "${tag}" must match manifest.json version "${manifest.version}" exactly.`);
  }
  if (errors.length) throw new Error(`Release metadata check failed:\n- ${errors.join('\n- ')}`);
  return manifest;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values: { tag } } = parseArgs({ options: { tag: { type: 'string' } } });
  const gitTag = process.env.GITHUB_REF?.startsWith('refs/tags/') ? process.env.GITHUB_REF.slice('refs/tags/'.length) : undefined;
  try {
    const manifest = checkRelease(undefined, tag ?? gitTag);
    console.log(`Release metadata valid: ${manifest.id} ${manifest.version}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
