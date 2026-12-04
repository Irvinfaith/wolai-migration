import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { zipSync } from 'fflate';
import { parseHTML } from 'linkedom';
import { readZipSync } from '../dist/archive.mjs';

const compiled = await build({
  stdin: {
    contents: `export { cleanFileName } from './src/core/file-name';
      export { buildBaseLayouts } from './src/core/base-layouts';
      export { WolaiFormView } from './src/database-views';`,
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
  },
  bundle: true, format: 'cjs', external: ['obsidian'], write: false,
});
const module = { exports: {} };
class BasesView { constructor(controller) { this.config = controller.config; } }
runInNewContext(compiled.outputFiles[0].text, { module, require: () => ({ BasesView }) });
const { cleanFileName, buildBaseLayouts, WolaiFormView } = module.exports;

test('all C0 controls are rejected in ZIP paths, even for excluded members', () => {
  for (let code = 0; code < 32; code++) {
    const name = 'folder/note' + String.fromCharCode(code) + '.md';
    const zip = zipSync({ [name]: new Uint8Array([65]) });
    assert.throws(() => readZipSync(zip), /不安全的文件路径/, `control ${code}`);
    assert.throws(() => readZipSync(zip, undefined, () => false), /不安全的文件路径/, `excluded control ${code}`);
  }
  const name = '文件夹/旅行 🌏.md';
  assert.deepEqual(Object.keys(readZipSync(zipSync({ [name]: new Uint8Array([65]) }))), [name]);
});

test('filename cleanup preserves Unicode while replacing controls and link delimiters', () => {
  for (let code = 0; code < 32; code++) {
    assert.equal(cleanFileName('前' + String.fromCharCode(code) + '后'), '前 后', `control ${code}`);
  }
  assert.equal(cleanFileName(' \\/:*?"<>|#^[] 旅行 🌏 café '), '旅行 🌏 café');
  assert.equal(cleanFileName('记录\u007f边界'), '记录\u007f边界');
});

test('a record belonging to multiple board groups keeps every group and its view order', () => {
  const { extra, views } = buildBaseLayouts({ types: ['text'], skipped: [], views: [{
    name: '看板', kind: 'kanban', order: [0], members: ['B', 'A'],
    groups: [{ name: '待办', members: ['A', 'B'] }, { name: '重要', members: ['A'] }, { name: '本周', members: ['A'] }],
  }] }, ['标题'], ['A', 'B']);
  assert.equal(extra.get('B')._wolai_group_1, '待办');
  assert.deepEqual(Array.from(extra.get('A')._wolai_group_1), ['待办', '重要', '本周']);
  assert.equal(extra.get('B')._wolai_view_order_1, 1);
  assert.equal(views[0].groupBy.property, 'note._wolai_group_1');
});

test('editable form configuration ignores malformed options without coercing them into choices', () => {
  const { document } = parseHTML('<html><body></body></html>');
  const makeElement = (tag, options = {}) => {
    const element = document.createElement(tag);
    if (options.text) element.textContent = options.text;
    for (const key of ['type', 'value']) if (options[key] !== undefined) element.setAttribute(key, options[key]);
    element.createEl = (name, settings) => element.appendChild(makeElement(name, settings));
    element.createDiv = settings => element.createEl('div', settings);
    element.empty = () => element.replaceChildren();
    return element;
  };
  const config = {
    fields: [null, { name: '分类', label: '分类', type: 'select', options: ['工作', null, 2, {}, [], '工作', ''], initial: '个人' }],
    recordsFolder: 'records', databaseId: 'Table1',
  };
  const container = makeElement('div');
  const view = new WolaiFormView({ config: { get: name => config[name] } }, container, async () => {});
  view.onDataUpdated();
  assert.deepEqual([...container.querySelectorAll('option')].map(option => option.value), ['', '工作', '个人']);
});
