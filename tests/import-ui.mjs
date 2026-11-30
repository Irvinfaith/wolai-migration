import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { DOMParser, parseHTML } from 'linkedom';
import { browserHelperDefine } from '../scripts/browser-helper-build.mjs';
import { WebResultWriter } from '../dist/web-result-file.mjs';
import { batchUI } from './browser-ui.mjs';

const compiled = await build({
  entryPoints: ['src/main.ts'], bundle: true, format: 'cjs', platform: 'browser',
  external: ['obsidian', 'electron', './renderer'], target: 'es2022', write: false,
  define: await browserHelperDefine(),
});

async function importWindow() {
  const { document, Event } = parseHTML('<html><body></body></html>');
  const commands = [], written = [], opened = [], savedDownloads = [];
  let clipboard = '';
  function element(tag, options = {}) {
    const el = document.createElement(tag);
    if (options.cls) el.className = options.cls;
    if (options.text) el.textContent = options.text;
    for (const key of ['type', 'value', 'href']) if (options[key] !== undefined) el.setAttribute(key, options[key]);
    for (const [key, value] of Object.entries(options.attr ?? {})) el.setAttribute(key, value);
    el.createEl = (name, settings) => el.appendChild(element(name, settings));
    el.createDiv = settings => el.createEl('div', settings);
    el.createSpan = settings => el.createEl('span', settings);
    el.setText = value => { el.textContent = value; };
    el.empty = () => el.replaceChildren();
    el.addClass = name => el.classList.add(name);
    el.removeClass = name => el.classList.remove(name);
    el.toggleClass = (name, enabled) => el.classList.toggle(name, enabled);
    return el;
  }
  class Modal {
    constructor() {
      this.modalEl = document.body.appendChild(element('div', { cls: 'modal' }));
      this.contentEl = this.modalEl.createDiv();
    }
    setTitle(value) { this.title = value; }
    open() { this.onOpen(); }
    close() { this.modalEl.remove(); this.onClose(); }
  }
  class RendererPlugin {
    async onload() {}
    addCommand(command) { commands.push(command); }
    addRibbonIcon() {}
  }
  const module = { exports: {} };
  const modules = {
    './renderer': { RendererPlugin },
    obsidian: { Modal, setIcon() {}, parseYaml: JSON.parse, stringifyYaml: JSON.stringify },
    electron: { shell: { openExternal: async url => opened.push(url) } },
  };
  runInNewContext(compiled.outputFiles[0].text, {
    module, require: name => modules[name], DOMParser, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer,
    AbortController, Error, URL, Blob, atob, setTimeout, clearTimeout, queueMicrotask,
    async showSaveFilePicker({ suggestedName }) {
      return {
        async createWritable() {
          const chunks = [];
          return new WritableStream({
            write: data => chunks.push(data),
            close: () => savedDownloads.push({ name: suggestedName, data: Buffer.concat(chunks) }),
          });
        },
      };
    },
    navigator: { clipboard: { writeText: async text => { clipboard = text; } } },
  });
  const plugin = new module.exports.default();
  plugin.app = { vault: { getRoot: () => ({ children: [] }) } };
  plugin.writeImport = async result => {
    for (const file of result.files) if (typeof file.data === 'function') file.data = await file.data();
    written.push(result);
  };
  await plugin.onload();
  commands.find(cmd => cmd.id === 'import-wolai-html').callback();
  const modal = plugin.importModal;
  const one = selector => modal.contentEl.querySelector(selector);
  return {
    modal, commands, written, opened, savedDownloads, one,
    get clipboard() { return clipboard; },
    drop(files) {
      const event = new Event('drop', { bubbles: true, cancelable: true });
      event.dataTransfer = { types: ['Files'], files };
      modal.modalEl.dispatchEvent(event);
    },
    button(text) { return [...modal.contentEl.querySelectorAll('button')].find(button => button.textContent === text); },
  };
}

const url = id => 'https://www.wolai.com/' + id;
function archive(...ids) {
  const tables = ids.map(id => `<div class="wolai-block wolai-text" id="${id}"><div><a href="${url(id)}">无标题数据表格</a></div></div>`).join('');
  const zip = zipSync({
    'Root/手记.html': strToU8(`<html><body><article><p>正文</p><table><tr><td>普通表内容</td></tr></table>${tables}</article></body></html>`),
    'Root/media/附件.txt': strToU8('附件内容'),
  });
  return new File([zip], '手记.zip');
}
function table(sourceUrl, skipped = []) {
  const row = 'Row' + sourceUrl.split('/').pop();
  return { format: 'wolai-migration-web-table-v2', sourceUrl, title: '数据表格', headers: ['名称'],
    rows: [{ id: row, cells: [row] }], layouts: { types: ['primary'], skipped,
      views: [{ name: '表格', kind: 'table', order: [0], members: [row] }] } };
}
async function resultFile(...entries) {
  const chunks = [];
  const writer = await WebResultWriter.open({ write: async chunk => chunks.push(chunk), close: async () => {}, abort: async () => {} }, entries.map(e => e.sourceUrl));
  for (const entry of entries) await writer.append(entry);
  await writer.finish();
  return new File(chunks, '表格.wolai.jsonl');
}
async function until(check) {
  const deadline = Date.now() + 5000;
  while (!check() && Date.now() < deadline) await new Promise(r => setTimeout(r, 5));
  assert.ok(check(), 'expected import state was not reached');
}

test('the only import command automatically writes ordinary tables, notes and attachments from one ZIP', async () => {
  const ui = await importWindow();
  assert.deepEqual(ui.commands.map(c => [c.id, c.name]), [['import-wolai-html', '一键导入 wolai 笔记']]);
  assert.equal(ui.one('select'), null);
  assert.equal(ui.one('.wolai-browser-install'), null);
  ui.drop([archive()]);
  await until(() => ui.written.length);
  assert.equal(ui.written[0].stats.assets, 1);
  assert.match(ui.written[0].files.find(f => f.path === ui.written[0].rootPath).data, /普通表内容/);
  assert(!ui.modal.modalEl.isConnected);
});

test('one import hands its ZIP table list to the browser extension and commits the returned file with the notes', async () => {
  const ui = await importWindow();
  ui.drop([archive('Books', 'Projects')]);
  await until(() => ui.button('复制表格清单'));
  assert.match(ui.one('.wolai-picker-summary').textContent, /2 张多维表格/);
  assert.equal(ui.written.length, 0);
  const copy = ui.button('复制表格清单');
  const importFile = ui.one('button[aria-label="导入表格文件"]');
  assert(!copy.closest('details') && !importFile.closest('details'));
  const guide = ui.one('.wolai-browser-install');
  const sections = ui.modal.contentEl.querySelectorAll('.wolai-table-picker details:not([hidden]) > summary');
  assert.deepEqual([...sections].map(section => section.textContent), ['下载并安装浏览器插件']);
  assert.match(guide.textContent, /chrome:\/\/extensions.*edge:\/\/extensions/);
  guide.open = true;
  await ui.button('下载浏览器插件 ZIP').onclick();
  const [download] = ui.savedDownloads;
  assert.equal(download.name, 'wolai-migration-browser-helper.zip');
  const files = unzipSync(download.data);
  const manifest = JSON.parse(strFromU8(files['browser-helper/manifest.json']));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, 'Wolai Migration Browser Helper');
  for (const name of [manifest.action.default_popup, 'popup.js', 'batch.html', 'batch.js', 'reader.js', 'ui.css']) {
    assert(files['browser-helper/' + name]?.byteLength, name);
  }
  assert.equal(ui.written.length, 0);
  await copy.onclick();
  assert.deepEqual(ui.opened, []);
  ui.one('.wolai-browser-handoff a').click();
  await until(() => ui.opened.length);
  assert.deepEqual(ui.opened, [url('Books')]);
  assert.deepEqual(JSON.parse(ui.clipboard).urls, [url('Books'), url('Projects')]);
  const browser = batchUI(sourceUrl => ({ status: 'ready', table: table(sourceUrl) }));
  browser.paste(ui.clipboard);
  await browser.el('start').onclick();
  assert(!browser.committed);
  assert.deepEqual(browser.visits, [url('Books'), url('Projects')]);
  await browser.el('download').onclick();
  assert(browser.committed);
  const input = ui.one('input[aria-label="表格文件"]');
  let openedFilePicker = false;
  input.addEventListener('click', () => { openedFilePicker = true; });
  importFile.click();
  assert(openedFilePicker);
  Object.defineProperty(input, 'files', { value: [new File(browser.chunks, '浏览器导出的表格.wolai.jsonl')] });
  input.onchange();
  await until(() => ui.written.length);
  const [result] = ui.written;
  assert.equal(ui.written.length, 1);
  assert.equal(result.stats.pages, 1);
  assert.equal(result.stats.databases, 2);
  assert.equal(result.stats.records, 2);
  assert.equal(result.stats.dbPlaceholders, 0);
  assert.equal(result.files.filter(f => f.path.endsWith('.base')).length, 2);
  assert(result.files.every(f => f.path.startsWith('手记/')));
  assert.match(result.files.find(f => f.path.endsWith('/RowBooks.md')).data, /RowBooks/);
  assert(!ui.modal.modalEl.isConnected);
});

test('partial, truncated and mismatched browser files keep the ZIP and verified tables pending for retry', async () => {
  const ui = await importWindow();
  const events = [table(url('One')), {sourceUrl:url('Two'),status:'unavailable'}];
  ui.drop([await resultFile(...events), archive('One', 'Two')]);
  const summary = () => ui.one('.wolai-picker-summary')?.textContent ?? '';
  await until(() => summary().includes('1 / 2'));
  assert.equal(ui.written.length, 0);
  ui.button('复制待解析表格清单').click();
  await until(() => JSON.parse(ui.clipboard || '{}').urls?.length);
  assert.deepEqual(JSON.parse(ui.clipboard).urls, [url('Two')]);
  const complete = await resultFile(table(url('Two')));
  const truncated = (await complete.text()).trimEnd().split('\n').slice(0,-1).join('\n')+'\n';
  for (const [file, reason] of [[new File([truncated], '截断.jsonl'), '缺少结束标记'], [await resultFile(table(url('Other'))), '不匹配']]) {
    ui.drop([file]);
    await until(() => ui.one('.wolai-table-picker .wolai-import-status')?.textContent.includes(reason));
    assert.match(summary(), /1 \/ 2/);
    assert.equal(ui.written.length, 0);
  }
  ui.drop([complete]);
  await until(() => ui.written.length);
  assert.equal(ui.written[0].stats.records, 2);
  assert.equal(ui.written[0].stats.dbPlaceholders, 0);
});

test('skipped views require explicit acceptance and leaving a pending import writes nothing', async () => {
  const ui = await importWindow();
  ui.drop([archive('One'), await resultFile(table(url('One'), ['看板']))]);
  await until(() => ui.one('.wolai-picker-issues')?.hidden === false);
  assert.equal(ui.written.length, 0);
  ui.button('按已解析的视图完成导入').click();
  await until(() => ui.written.length);
  assert.match(ui.written[0].files.find(f => f.path === ui.written[0].reportPath).data, /未导入的视图.*看板/);
  const cancelled = await importWindow();
  cancelled.drop([archive('One')]);
  await until(() => cancelled.button('复制表格清单'));
  cancelled.modal.close();
  await until(() => !cancelled.modal.operation);
  assert.equal(cancelled.written.length, 0);
});

test('a failed table stays pending until a matching result file arrives', async () => {
  const ui = await importWindow();
  ui.drop([archive('Missing'), await resultFile({ sourceUrl: url('Missing'), status: 'unavailable' })]);
  await until(() => ui.one('.wolai-picker-issues')?.hidden === false);
  assert.match(ui.one('.wolai-picker-issues').textContent, /原表不可访问/);
  assert.equal(ui.written.length, 0);
  assert(ui.button('按已解析的视图完成导入').hidden);
  assert.equal(ui.button('保留 1 张待解析表格的原链接并导入'), undefined);
  await ui.button('复制待解析表格清单').onclick();
  assert.deepEqual(JSON.parse(ui.clipboard).urls, [url('Missing')]);

  ui.drop([new File([JSON.stringify(table(url('Missing')))], '旧版表格.json')]);
  await until(() => ui.written.length);
  assert.equal(ui.written[0].stats.databases, 1);
  assert.equal(ui.written[0].stats.records, 1);
  assert.equal(ui.written[0].stats.dbPlaceholders, 0);
});

test('a legacy database supplement can accompany the same import while remaining tables go to the browser', async () => {
  const zip = new File([zipSync({
    'wolai-bases.json': strToU8(JSON.stringify({version:1,databases:[{id:'One',title:'原表',path:'One.base',schema:[],records:[],attachments:[]}]})),
    'vault/One.base': strToU8(JSON.stringify({views:[{type:'table',name:'原表'}]})),
  })], '数据库.zip');
  for (const files of [[archive('One','Two'),zip],[zip,archive('One','Two')]]) {
    const ui = await importWindow();
    ui.drop(files);
    await until(() => ui.button('复制表格清单'));
    assert.match(ui.one('.wolai-picker-summary').textContent,/检测到 1 张/);
    assert.equal(ui.written.length,0);
    ui.drop([await resultFile(table(url('Two')))]);
    await until(() => ui.written.length);
    assert.equal(ui.written[0].stats.databases,2);
    assert.equal(ui.written[0].stats.dbPlaceholders,0);
  }
});
