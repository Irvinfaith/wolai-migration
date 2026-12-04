import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { DOMParser } from 'linkedom';

async function uiScript(entry) {
  const built = await build({ entryPoints: [entry], bundle: true, platform: 'browser', target: 'es2022', write: false });
  return built.outputFiles[0].text;
}
const [batchScript, popupScript, batchHtml, popupHtml] = await Promise.all([
  uiScript('src/browser-batch.ts'), uiScript('src/browser-helper.ts'),
  readFile('browser-helper/batch.html', 'utf8'), readFile('browser-helper/popup.html', 'utf8'),
]);
const urls = ['https://www.wolai.com/First', 'https://www.wolai.com/Second'];
const ready = url => ({ status: 'ready', table: {
  format: 'wolai-migration-web-table-v2', sourceUrl: url, title: '示例', headers: ['名称'],
  rows: [{ id: 'Row' + url.split('/').pop(), cells: ['一条记录'] }],
  layouts: { types: ['primary'], skipped: [], views: [] },
} });

function browserStorage() {
  const files = new Map(), held = new Set();
  let aborted = false;
  const directory = {
    async *keys() { yield* [...files.keys()]; },
    async removeEntry(name) { files.delete(name); },
    async getFileHandle(name) {
      if (!files.has(name)) files.set(name, []);
      return {
        async getFile() { return new File(files.get(name), name); },
        async createWritable() {
          const chunks = [];
          return {
            write: async data => chunks.push(data),
            close: async () => files.set(name, chunks),
            abort: async () => { aborted = true; },
          };
        },
      };
    },
  };
  const navigator = {
    storage: {
      getDirectory: async () => ({ getDirectoryHandle: async () => directory }),
    },
    locks: {
      async request(name, _options, useLock) {
        if (held.has(name)) return useLock(null);
        held.add(name);
        try { return await useLock({ name }); }
        finally { held.delete(name); }
      },
    },
  };
  return { navigator, files, get aborted() { return aborted; } };
}

export function batchUI(read, storage = browserStorage()) {
  const doc = new DOMParser().parseFromString(batchHtml, 'text/html');
  const chunks = [], visits = [], focused = [], saveOptions = [];
  let source = urls[0], committed = false;
  const context = {
    document: doc, window: { setTimeout }, location: { hash: '#9' }, TextEncoder, URL, Error, SyntaxError, JSON, setTimeout,
    crypto: { randomUUID },
    navigator: storage.navigator,
    chrome: {
      tabs: {
        get: async () => ({ status: 'complete', url: source }),
        getCurrent: async () => ({ id: 11 }),
        update: async (id, options) => { focused.push(id); if (options.url) source = options.url; },
      },
      scripting: { executeScript: async () => { visits.push(source); return [{ result: await read(source) }]; } },
    },
    async showSaveFilePicker(options) {
      saveOptions.push(options);
      return {
        name: '表格.wolai.jsonl',
        createWritable: async () => new WritableStream({
          write: data => chunks.push(new TextDecoder().decode(data)),
          close: () => { committed = true; },
        }),
      };
    },
  };
  runInNewContext(batchScript, context);
  const el = id => doc.getElementById(id);
  function paste(value) { el('request').value = value; el('request').oninput(); }
  return { el, paste, chunks, visits, focused, context, storage, saveOptions, get committed() { return committed; } };
}
const list = JSON.stringify({ format: 'wolai-migration-web-request-v1', urls });
const footer = ui => JSON.parse(ui.chunks.join('').trimEnd().split('\n').at(-1));

test('bulk UI parses first and offers the same file after a successful, cancelled, or failed save', async () => {
  const ui = batchUI(ready), { el, paste } = ui;
  assert(el('start').disabled);
  assert(el('download').hidden);
  paste('普通文本');
  assert(el('start').disabled);
  assert.equal(el('request').getAttribute('aria-invalid'), 'true');
  assert.match(el('status').textContent, /清单格式/);
  paste(list);
  assert(!el('start').disabled && el('editor').hidden);
  assert.equal(el('start').textContent, '开始解析表格');
  assert.match(el('request-count').textContent, /待解析 2 张/);
  el('request').select = () => {};
  el('edit').onclick();
  assert.equal(el('request').value, list);
  assert(!el('editor').hidden);

  await el('start').onclick();
  assert.equal(el('title').textContent, '表格解析完成', el('status').textContent);
  assert.equal(ui.focused.at(-1), 11);
  assert.equal(ui.saveOptions.length, 0);
  assert(!ui.committed && el('exported-file').hidden);
  assert(el('start').hidden && !el('download').hidden);
  assert.equal(el('download').textContent, '下载表格文件');
  assert.deepEqual(ui.visits, urls);

  const save = ui.context.showSaveFilePicker;
  const cancelSave = async () => { throw Object.assign(new Error('cancelled'), { name: 'AbortError' }); };
  ui.context.showSaveFilePicker = cancelSave;
  await el('download').onclick();
  assert.match(el('status').textContent, /解析结果已保留/);
  assert(!el('download').disabled && !el('download').hidden);
  ui.context.showSaveFilePicker = async () => ({
    createWritable: async () => new WritableStream({ write() { throw new Error('disk write failed'); } }),
  });
  await el('download').onclick();
  assert.match(el('status').textContent, /导出失败/);
  assert(!ui.committed && !el('download').hidden);

  ui.context.showSaveFilePicker = save;
  await el('download').onclick();
  assert(ui.committed);
  assert.equal(el('title').textContent, '表格文件已导出');
  assert.match(el('result-hint').textContent, /导入表格文件/);
  assert.equal(el('file-name').textContent, '表格.wolai.jsonl');
  assert.match(ui.saveOptions[0].suggestedName, /\.wolai\.jsonl$/);
  assert(!el('download').hidden && !el('download').disabled && el('start').hidden);
  assert.equal(el('download').textContent, '重新下载表格文件');
  assert.equal(el('again'), null);
  assert.equal(footer(ui).records, 2);
  const firstExport = ui.chunks.join('');
  ui.chunks.length = 0;

  ui.context.showSaveFilePicker = cancelSave;
  await el('download').onclick();
  assert.equal(el('title').textContent, '表格文件已导出');
  assert.equal(el('file-name').textContent, '表格.wolai.jsonl');
  assert.equal(el('download').textContent, '重新下载表格文件');

  ui.context.showSaveFilePicker = async options => ({ ...await save(options), name: '表格副本.wolai.jsonl' });
  await el('download').onclick();
  assert.equal(el('file-name').textContent, '表格副本.wolai.jsonl');
  assert.equal(ui.chunks.join(''), firstExport);
  assert.deepEqual(ui.visits, urls);
  assert.equal(ui.storage.files.size, 1);
});

test('bulk UI pauses after the current table and resumes parsing without rereading', async () => {
  let enter, release;
  const entered = new Promise(resolve => { enter = resolve; });
  const ui = batchUI(async url => {
    if (url === urls[0]) {
      enter();
      await new Promise(resolve => { release = resolve; });
    }
    return ready(url);
  });
  const { el } = ui;
  ui.paste(list);
  const running = el('start').onclick();
  await entered;
  el('pause').onclick();
  assert(el('pause').disabled);
  release();
  await running;
  assert.equal(el('title').textContent, '已暂停解析');
  assert.equal(el('counter').textContent, '1 / 2');
  assert(!ui.committed && !ui.saveOptions.length);
  await el('back').onclick();
  assert(!ui.storage.aborted);
  assert.equal(el('title').textContent, '已暂停解析');
  assert(!el('discard-confirmation').hidden && el('start').disabled);
  el('keep-results').onclick();
  assert(el('discard-confirmation').hidden && !el('start').disabled);
  await el('start').onclick();
  assert.equal(el('title').textContent, '表格解析完成');
  assert.deepEqual(ui.visits, urls);
  assert.match(el('totals').textContent, /2 张表格 · 2 条记录/);
  assert(el('issues').hidden && !ui.saveOptions.length);
  await el('download').onclick();
  assert.equal(footer(ui).records, 2);
});

test('login, retry and per-table issues remain actionable through export', async () => {
  let signedIn = false;
  const ui = batchUI(url => url === urls[0] ? ready(url) : { status: signedIn ? 'partial' : 'login' });
  const { el } = ui;
  ui.paste(list);
  await el('start').onclick();
  assert.equal(el('title').textContent, '请先登录 wolai');
  assert.equal(el('counter').textContent, '1 / 2');
  assert(!el('source').hidden && !ui.saveOptions.length);
  await el('source').onclick();
  assert.equal(ui.focused.at(-1), 9);
  signedIn = true;
  await el('start').onclick();
  assert.equal(el('title').textContent, '本批解析结束');
  assert.deepEqual(ui.visits, [urls[0], urls[1], urls[1]]);
  assert.match(el('totals').textContent, /1 \/ 2 张表格/);
  assert.equal(el('issue-count').textContent, '1 张表格需检查');
  assert.equal(el('failures').querySelector('a').getAttribute('href'), urls[1]);
  await el('download').onclick();
  assert(ui.committed);
  assert.equal(footer(ui).failures, 1);

  const stopped = batchUI(() => ({ status: 'login' }));
  stopped.paste(list);
  await stopped.el('start').onclick();
  await stopped.el('back').onclick();
  assert(stopped.storage.aborted);
  assert.equal(stopped.storage.files.size, 0);
  assert(!stopped.committed && !stopped.el('start').disabled);
  assert.equal(stopped.el('request').value, list);
});

test('returning to the list keeps parsed records until an explicit discard, including Escape', async () => {
  const ui = batchUI(url => url === urls[0] ? ready(url) : { status: 'login' });
  const { el } = ui;
  ui.paste(list);
  await el('start').onclick();
  assert.equal(el('counter').textContent, '1 / 2');
  let focus = '';
  el('keep-results').focus = () => { focus = 'keep'; };
  el('back').focus = () => { focus = 'back'; };
  await el('back').onclick();
  assert.equal(focus, 'keep');
  assert(!el('discard-confirmation').hidden && el('actions').hidden);
  assert.match(el('discard-message').textContent, /清除已解析的 1 张/);
  assert(!ui.storage.aborted && ui.storage.files.size === 1);
  await el('start').onclick();
  assert.equal(ui.visits.length, 2, 'reading cannot resume behind the discard prompt');
  let escaped = false;
  el('discard-confirmation').onkeydown({ key: 'Escape', preventDefault() { escaped = true; } });
  assert(escaped && el('discard-confirmation').hidden && !el('actions').hidden);
  assert.equal(focus, 'back');
  assert(!ui.storage.aborted && ui.storage.files.size === 1);
  assert.equal(el('title').textContent, '请先登录 wolai');
  await el('back').onclick();
  await el('discard-results').onclick();
  assert(ui.storage.aborted);
  assert.equal(ui.storage.files.size, 0);
  assert.equal(el('title').textContent, '批量解析表格');
  assert(el('discard-confirmation').hidden && !el('start').disabled);
  assert.equal(el('request').value, list);
});

test('browser issue template treats source view names as text and keeps safe external links', async () => {
  const ui = batchUI(url => {
    const result = ready(url);
    result.table.layouts.skipped = ['<img src=x onerror=alert(1)>'];
    return result;
  });
  ui.paste(list);
  await ui.el('start').onclick();
  assert.equal(ui.el('failures').querySelectorAll('li').length, 2);
  assert.equal(ui.el('failures').querySelector('img'), null);
  assert.match(ui.el('failures').textContent, /<img src=x onerror=alert\(1\)>/);
  const link = ui.el('failures').querySelector('a');
  assert.equal(link.getAttribute('href'), urls[0]);
  assert.equal(link.getAttribute('target'), '_blank');
  assert.equal(link.getAttribute('rel'), 'noopener noreferrer');
});

test('the same source can be read again while open result pages keep their own export files', async () => {
  const storage = browserStorage();
  storage.files.set('8.jsonl', [new Uint8Array([1])]);
  storage.files.set('batch-' + randomUUID() + '.jsonl', [new Uint8Array([1])]);
  let signedIn = false;
  const first = batchUI(url => signedIn ? ready(url) : { status: 'login' }, storage);
  first.paste(list);
  await first.el('start').onclick();
  assert.equal(storage.files.size, 1);
  const [firstFile] = storage.files.keys();
  assert.match(firstFile, /^batch-/);
  const otherTab = batchUI(ready, storage);
  otherTab.paste(list);
  await otherTab.el('start').onclick();
  assert.match(otherTab.el('status').textContent, /已有解析任务/);
  assert.deepEqual(otherTab.visits, []);

  signedIn = true;
  await first.el('start').onclick();
  await otherTab.el('start').onclick();
  assert(!otherTab.el('download').hidden);
  assert.equal(storage.files.size, 2);
  assert(storage.files.has(firstFile));
  await first.el('download').onclick();
  await otherTab.el('download').onclick();
  assert.equal(footer(first).records, 2);
  assert.equal(footer(otherTab).records, 2);
});

test('extension popup guides users to a Wolai source and opens the batch parser from it', async () => {
  async function openPopup(url) {
    const doc = new DOMParser().parseFromString(popupHtml, 'text/html'), opened = [];
    const context = {
      document: doc, window: { close() {} },
      chrome: {
        runtime: { getURL: path => 'extension://test/' + path },
        tabs: { query: async () => [{ id: 7, url }], create: async opt => opened.push(opt.url) },
      },
    };
    runInNewContext(popupScript, context);
    await new Promise(resolve => setImmediate(resolve));
    return { el: id => doc.getElementById(id), opened };
  }
  const wrong = await openPopup('about:blank');
  assert(wrong.el('batch').disabled);
  assert.match(wrong.el('status').textContent, /打开 wolai 原表/);
  const ok = await openPopup(urls[0]);
  assert(!ok.el('batch').disabled);
  assert.equal(ok.el('batch').textContent, '批量解析表格');
  await ok.el('batch').onclick();
  assert.deepEqual(ok.opened, ['extension://test/batch.html#7']);
});
