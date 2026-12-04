import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { zipSync } from 'fflate';
import { buildBrowserHelper, packBrowserHelper } from './browser-helper-build.mjs';
import { checkRelease } from './check-release.mjs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root));
const { values: { tag } } = parseArgs({ options: { tag: { type: 'string' } } });
const manifest = checkRelease(root, tag);

// Include only deliverables and their documentation. In particular, local exports never enter the bundle.
const entries = ['main.js', 'manifest.json', 'styles.css', 'versions.json', 'README.md', 'CONTRIBUTING.md',
  'CHANGELOG.md', 'SECURITY.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'tools/package_bases.py'];
const files = Object.fromEntries(entries.map((path) => [`${manifest.id}/${path}`, read(path)]));
const output = `release/${manifest.id}-${manifest.version}.zip`;
const browserOutput = `release/${manifest.id}-browser-helper-${manifest.version}.zip`;
const browserZip = await packBrowserHelper(await buildBrowserHelper());
mkdirSync(new URL('release/', root), { recursive: true });
writeFileSync(new URL(output, root), zipSync(files, { mtime: new Date('2020-01-01T12:00:00Z') }));
writeFileSync(new URL(browserOutput, root), browserZip);
console.log(output);
console.log(browserOutput);
