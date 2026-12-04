import './browser-ui.mjs';
import './import-ui.mjs';
import './release-metadata.mjs';
import './core-boundaries.mjs';
import assert from 'node:assert/strict';
import { openAsBlob, readFileSync, readdirSync } from 'node:fs';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { strFromU8, strToU8, zipSync } from 'fflate';
import { DOMParser } from 'linkedom';
import { convertExport, convertPreparedArchive, ImportCancelledError, listDatabaseReferences, prepareArchive, writeConverted } from '../dist/importer.mjs';
import { columnLabel, openWorkbook } from '../dist/xlsx-preview.mjs';
import { readDatabaseSupplement } from '../dist/database-supplement.mjs';
import { addFileTables, createTabularSupplement, openTabularFile } from '../dist/tabular-supplement.mjs';
import { captureWolaiWebTable, createWebTableRequest, readWebTableBatch, readWebTableRequest } from '../dist/wolai-web-table.mjs';
import { indexWebResultFile, WebResultWriter } from '../dist/web-result-file.mjs';
import { readZip, readZipSync } from '../dist/archive.mjs';
import { readImportIndex, restrictIndexToImports } from '../dist/import-index.mjs';
import { readColumns, readDatabaseForm, readImage, readProgress, readTable, readTemplate } from '../dist/block-data.mjs';

const parseHTML = (html) => new DOMParser().parseFromString(html, 'text/html');
const parseXml = (xml) => new DOMParser().parseFromString(xml, 'application/xml');
const fixture = zipSync({
  'export/专题.html': strToU8(`<!DOCTYPE html><html><body>
    <header><div class="banner"><span class="icon" data-symbol="🏠"></span><div class="image" style="background-image:url('media/封面.png')"></div></div></header>
    <article><div class="wolai-sub-page" id="childid"><a href="专题/子页面.html">子页面</a></div></article>
  </body></html>`),
  'export/专题/子页面.html': strToU8('<html><body><article><p id="textid">子页面正文</p></article></body></html>'),
  'export/media/封面.png': new Uint8Array([1, 2, 3]),
});

function memoryVault() {
  const entries = new Map();
  let timestamp = 0;
  const parentOf = (path) => entries.get(path.slice(0, path.lastIndexOf('/')));
  const add = (path, values) => {
    assert(!entries.has(path));
    const entry = { path, ...values };
    entries.set(path, entry);
    parentOf(path)?.children.push(entry);
    return entry;
  };
  return {
    entries,
    getAbstractFileByPath: (path) => entries.get(path) ?? null,
    async createFolder(path) { return add(path, { children: [] }); },
    async create(path, data) { return add(path, { data, stat: { mtime: ++timestamp } }); },
    async createBinary(path, data) { return this.create(path, data); },
    async delete(entry) {
      assert(!entry.children?.length);
      entries.delete(entry.path);
      const parent = parentOf(entry.path);
      if (parent) parent.children.splice(parent.children.indexOf(entry), 1);
    },
  };
}

test('restores the hierarchy, local cover and per-import report', () => {
  const result = convertExport(fixture, { parseHTML, targetRoot: '归档' });
  const root = result.index.nodes[result.rootPath];
  assert.equal(result.stats.pages, 2);
  assert.equal(root.icon.emoji, '🏠');
  assert.equal(root.cover, '归档/media/封面.png');
  assert.equal(root.children.length, 1);
  assert.equal(result.index.nodes[root.children[0]].title, '子页面');
  assert.equal(result.index.blockPaths.textid, root.children[0]);
  assert(result.files.some(({ path }) => path === root.cover));
  assert.equal(result.reportPath, '归档/_wolai/迁移报告.md');
  const report = result.files.find(({ path }) => path === result.reportPath).data;
  assert.equal(result.stats.unresolvedReferences, 0);
  assert.doesNotMatch(report, /怎样补迁/);
  assert(result.files.every(({ path }) => path.startsWith('归档/')));
  assert.throws(() => convertExport(fixture, { parseHTML, targetRoot: '.obsidian' }), /不能以点号开头/);
});

test('preserves original heading levels and progress, and replaces only matched external covers', () => {
  const original = zipSync({
    'Root123/版式.html': strToU8(`<html><body class="small-font"><header><div class="image has" style="background-position-y: 32%; background-image: url('https://example.com/cover')"></div></header>
      <article><h1 id="section">正文标题</h1>
      <details><summary><div class="marker"></div><h1>折叠标题</h1></summary><p>内容</p></details>
      <details><summary><h4>下级标题</h4></summary><p>内容</p></details>
      <div class="wolai-block wolai-progress" id="bar"><progress value="3" max="5"></progress></div></article></body></html>`),
  });
  const supplement = readDatabaseSupplement(zipSync({
    'wolai-bases.json': strToU8(JSON.stringify({ version: 1, databases: [], covers: [{ id: 'Root123', path: '旧库/封面.jpg' }] })),
    'vault/旧库/封面.jpg': Uint8Array.of(1, 2, 3),
  }), JSON.parse, JSON.stringify);
  const without = convertExport(original, { parseHTML });
  const withCover = convertExport(original, { parseHTML, databaseSupplement: supplement });
  const root = withCover.index.nodes[withCover.rootPath];
  const markdown = withCover.files.find(({ path }) => path === withCover.rootPath).data;
  assert.match(markdown, /^# 正文标题 \^w-section$/m);
  assert.match(markdown, /"title":"# 折叠标题"/);
  assert.match(markdown, /"title":"#### 下级标题"/);
  assert.match(markdown, /```wolai-progress\n\{"value":3,"max":5\}/);
  assert.equal(without.index.nodes[without.rootPath].cover, 'https://example.com/cover');
  assert.equal(root.settings.cover_position, '32%');
  assert.equal(root.settings.wolai_export_layout, true);
  assert.equal(root.settings.is_small_text, true);
  assert.equal(root.cover, '版式/_wolai/cover-Root123.jpg');
  assert.deepEqual(withCover.files.find(({ path }) => path === root.cover).data, Uint8Array.of(1, 2, 3));
  assert.equal(withCover.stats.cachedCovers, 1);
  const demoted = convertExport(original, { parseHTML, demoteH1: true });
  const demotedMarkdown = demoted.files.find(({ path }) => path === demoted.rootPath).data;
  assert.match(demotedMarkdown, /^## 正文标题/m);
  assert.match(demotedMarkdown, /"title":"## 折叠标题"/);
});

test('keeps numbered-list child blocks, image placement and rich table cells', () => {
  const bytes = zipSync({
    'export/排版.html': strToU8(`<html><article>
      <ol start="9"><li><span>第一项</span><ul><li><span>子项</span></li></ul>
        <div class="wolai-block"><figure class="wolai-center" style="width: 213.333px"><img src="media/图.png"><figcaption><b>图注</b></figcaption></figure></div>
      </li><li><span>第二项</span><ol><li><a href="https://example.com">参考</a></li></ol></li></ol>
      <details open><summary><span>检查</span></summary><div class="wolai-block"><figure class="wolai-right" style="width: 45%"><img src="media/图.png"></figure></div></details>
      <div class="wolai-simple-table"><table><thead><tr><th colspan="2" style="width: 240px; text-align: center">表头</th></tr></thead>
      <tbody><tr><th scope="row">类型</th><td><p>一行</p><ul><li>事项</li></ul></td></tr></tbody></table></div>
      <div class="wolai-text"><div><span><a href="https://www.wolai.com/Abc123">无标题数据表格</a></span></div></div>
    </article></html>`),
    'export/media/图.png': new Uint8Array([1, 2, 3]),
  });
  const result = convertExport(bytes, { parseHTML });
  const { data } = result.files.find(({ path }) => path === result.rootPath);
  assert.match(data, /^9\. 第一项\n {3}- 子项$/m);
  assert.match(data, /^ {3}```wolai-image$/m);
  assert.match(data, /^10\. 第二项\n {4}1\. \[参考\]\(https:\/\/example\.com\)$/m);
  const image = JSON.parse(data.match(/```wolai-image\n +([^\n]+)\n/)[1]);
  assert.deepEqual(image, { markdown: '![[排版/media/图.png]]', caption: '**图注**', align: 'center', width: '213.333px' });
  const fold = JSON.parse(data.match(/```wolai-toggle\n([^\n]+)\n/)[1]);
  assert.equal(fold.open, true);
  assert.match(fold.markdown, /"align":"right","width":"45%"/);
  const table = JSON.parse(data.match(/```wolai-table\n([^\n]+)\n/)[1]);
  assert.deepEqual(table.rows[0][0], { markdown: '表头', header: 'col', width: 240, align: 'center', colspan: 2 });
  assert.equal(table.rows[1][0].header, 'row');
  assert.equal(table.rows[1][1].markdown, '一行\n\n- 事项');
  assert.match(data, /```wolai-table-source\n\{"url":"https:\/\/www\.wolai\.com\/Abc123"\}/);
  assert.equal(result.stats.dbPlaceholders, 1);
  assert.equal(result.stats.unresolvedReferences, 1);
  const report = result.files.find(({ path }) => path === result.reportPath).data;
  assert.match(report, /复制表格清单/);
});

test('reads Excel sheet names, cached results and sparse column addresses', () => {
  const bytes = zipSync({
    'xl/workbook.xml': strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="明细" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/sharedStrings.xml': strToU8('<sst><si><r><t>金额</t></r><r><t>合计</t></r></si></sst>'),
    'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row r="4"><c r="B4" t="s"><v>0</v></c><c r="D4"><f>3+4</f><v>7</v></c><c r="BA4" t="inlineStr"><is><t>备考</t></is></c><c r="ZZ4"><v>15</v></c></row></sheetData></worksheet>'),
  });
  const workbook = openWorkbook(bytes, parseXml);
  assert.deepEqual(workbook.sheets, ['明细']);
  const sheet = workbook.readSheet(0);
  assert.equal(sheet.columns, 53);
  assert.equal(sheet.truncatedColumns, true);
  assert.equal(sheet.rows[0].number, 4);
  assert.equal(sheet.rows[0].cells.get(2), '金额合计');
  assert.equal(sheet.rows[0].cells.get(4), '7');
  assert.equal(sheet.rows[0].cells.get(53), '备考');
  assert.equal(columnLabel(53), 'BA');
});

test('reads CSV delimiters, BOMs, quoted values and rejects malformed input', () => {
  const csv = openTabularFile('采购.csv', strToU8('\ufeffsep=;\r\n编号;备注;空值\r\n001;"一;二\r\n""原样""";\r\n'), parseXml);
  assert.deepEqual(csv.readSheet(0), [['编号', '备注', '空值'], ['001', '一;二\r\n"原样"', '']]);
  const utf16 = Buffer.from('\ufeff列名\r\n记录', 'utf16le');
  assert.deepEqual(openTabularFile('表.csv', utf16, parseXml).readSheet(0), [['列名'], ['记录']]);
  assert.throws(() => openTabularFile('错.csv', strToU8('列\n"未闭合'), parseXml), /未闭合/);
  assert.throws(() => openTabularFile('错.csv', strToU8('列\n"关闭"再加内容'), parseXml), /引号格式/);
  assert.throws(() => openTabularFile('空.csv', strToU8('列\n\n'), parseXml), /至少一行/);
});

test('reads the selected worksheet without the attachment preview column limit', () => {
  const bytes = zipSync({
    'xl/workbook.xml': strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="目录" r:id="r1"/><sheet name="明细" r:id="r2"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="r1" Type="test/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Type="test/worksheet" Target="worksheets/sheet2.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData/></worksheet>'),
    'xl/worksheets/sheet2.xml': strToU8('<worksheet><sheetData><row><c r="A1" t="inlineStr"><is><t>名称</t></is></c><c r="CA1" t="inlineStr"><is><t>远端列</t></is></c></row><row><c r="A2" t="inlineStr"><is><t>桌子</t></is></c><c r="CA2"><f>3+4</f><v>7</v></c></row></sheetData></worksheet>'),
  });
  const xlsx = openTabularFile('备货.xlsx', bytes, parseXml);
  assert.deepEqual(xlsx.sheets, ['目录', '明细']);
  assert.throws(() => xlsx.readSheet(0), /至少一行/);
  const rows = xlsx.readSheet(1);
  assert.equal(rows[0].at(-1), '远端列');
  assert.equal(rows[1].at(-1), '7');
  assert.equal(rows[1][0], '桌子');
  assert.equal(openWorkbook(bytes, parseXml).readSheet(1).truncatedColumns, true);
});

test('builds Bases from supplied table rows and resolves only unambiguous source IDs', () => {
  const archive = prepareArchive({
    'RootId/采购.html': strToU8(`<article>
      <p id="WordId">实际存在的块</p>
      <p><a href="https://www.wolai.com/Table1#Record1">已有记录</a>
      <a href="https://www.wolai.com/Record1#Record1">同一条</a>
      <a href="https://www.wolai.com/Table2#Record1">不同表</a>
      <a href="https://www.wolai.com/Record2">同名也缺失</a>
      <a href="https://www.wolai.com/RepeatId">重复 ID</a>
      <a href="https://www.wolai.com/WordId#WordId">原块</a></p>
      <div class="wolai-block wolai-text" id="Table1"><div><a href="https://www.wolai.com/Table1">无标题数据表格</a></div></div>
      <div class="wolai-block wolai-text"><div><a href="https://www.wolai.com/Table1#Table1">无标题数据表格</a></div></div>
      <div class="wolai-block wolai-text"><div><a href="https://www.wolai.com/RootId#Table2">无标题数据表格</a></div></div>
    </article>`),
  }, { parseHTML });
  const references = listDatabaseReferences(archive);
  assert.deepEqual(references.map(({ id, pageTitle }) => [id, pageTitle]), [['Table1', '采购'], ['Table2', '采购']]);
  const rows = [
    ['名称', '编号', '编号', 'tags', 'Wolai 原记录链接'],
    ['台灯', '001', 'ON', '[旧]', 'https://www.wolai.com/Table1#Record1'],
    ['台灯', '002', 'OFF'],
    ['窗帘', '003', '', '', 'https://www.wolai.com/RepeatId'],
    ['书柜', '004', '', '', 'https://www.wolai.com/RepeatId'],
    ['卡片', '005', '', '', 'https://www.wolai.com/WordId#WordId'],
  ];
  const databaseSupplement = createTabularSupplement([
    { source: references[0], title: '灯具表', fileName: '灯具.csv', rows },
  ], references, JSON.parse, JSON.stringify);
  const result = convertPreparedArchive(archive, { databaseSupplement });
  const files = new Map(result.files.map(({ path, data }) => [path, data]));
  const body = files.get(result.rootPath);
  const base = Object.values(result.index.nodes).find(({ type }) => type === 'database');
  const first = base.children[0];
  assert.equal(base.children.length, rows.length - 1);
  assert.match(base.children[1], /台灯 2\.md$/);
  assert.equal(result.stats.recordLinks, 2);
  assert(body.includes(`[[${first.slice(0, -3)}|已有记录]]`));
  assert(body.includes(`[[${first.slice(0, -3)}|同一条]]`));
  assert(body.includes(`![[${base.path}]]`));
  assert(body.includes('https://www.wolai.com/Table2#Record1'));
  assert(body.includes('https://www.wolai.com/Record2'));
  assert(body.includes('https://www.wolai.com/RepeatId'));
  assert(body.includes('#^w-WordId|原块'));
  assert(body.includes('wolai-table-source'));
  const [properties, recordBody] = files.get(first).split('---\n').slice(1);
  assert.equal(recordBody, '');
  assert.deepEqual(JSON.parse(properties), {
    '名称': '台灯', '编号': '001', '编号 2': 'ON', 'tags 2': '[旧]', 'Wolai 原记录链接': 'https://www.wolai.com/Table1#Record1',
    _wolai_database: 'Table1', _wolai_order: 1,
  });
  const { views, filters } = JSON.parse(files.get(base.path));
  assert.deepEqual(views[0].order, ['file.name', 'note.名称', 'note.编号', 'note.编号 2', 'note.tags 2', 'note.Wolai 原记录链接']);
  assert.deepEqual(views[0].sort, [{ property: 'note._wolai_order', direction: 'ASC' }]);
  assert(filters.and.includes(`file.inFolder("${base.recordsFolder}")`));
  assert.match(files.get('采购/_wolai/迁移报告.md'), /灯具\.csv/);
});

test('recognizes named table blocks, distinguishes ordinary links and keeps the source title through import', () => {
  const tableUrl = 'https://www.wolai.com/Materials1';
  const recipeUrl = 'https://www.wolai.com/RootId#Recipe2';
  const archive = prepareArchive({
    'RootId/制作.html': strToU8(`<article>
      <div class="wolai-block wolai-text" id="Materials1"><div><span class="inline-wrap"><a href="${tableUrl}"><span>材料明细</span></a></span></div></div>
      <div class="wolai-block wolai-text" id="Recipe2"><div><a href="${recipeUrl}">配方</a></div></div>
      <div class="wolai-block wolai-text" id="Ordinary"><div><a href="https://www.wolai.com/Elsewhere">名称相同的普通笔记</a></div></div>
      <div class="wolai-block wolai-text" id="Inline"><div>段落说明：<a href="https://www.wolai.com/Inline">返回本段</a></div></div>
      <div class="wolai-block wolai-text" id="Backlink"><div><a class="wolai-bi-link" href="https://www.wolai.com/Backlink">页面引用</a></div></div>
      <div class="wolai-block wolai-text" id="OtherHost"><div><a href="https://wolai.com.example.org/OtherHost">外站链接</a></div></div>
    </article>`),
  }, { parseHTML });
  const references = listDatabaseReferences(archive);
  assert.deepEqual(references.map(({ id, tableTitle }) => [id, tableTitle]), [['Materials1', '材料明细'], ['Recipe2', '配方']]);
  assert.deepEqual(readWebTableRequest(createWebTableRequest(references)), [tableUrl, recipeUrl]);
  const sample = { format: 'wolai-migration-web-table-v1', sourceUrl: tableUrl, title: '数据表格',
    headers: ['名称'], rows: [{ id: 'Ore1', cells: ['铜矿'] }] };
  const selection = readWebTableBatch(JSON.stringify({ format: 'wolai-migration-web-batch-v1', tables: [sample],
    failures: [{ sourceUrl: recipeUrl, status: 'not-a-table' }] }), references);
  const databaseSupplement = createTabularSupplement(selection.assignments, references, JSON.parse, JSON.stringify);
  const result = convertPreparedArchive(archive, { databaseSupplement, tableFailures: selection.failures });
  const files = new Map(result.files.map(({ path, data }) => [path, data]));
  const table = Object.values(result.index.nodes).find(({ type }) => type === 'database');
  assert.equal(table.title, '材料明细');
  assert.equal(table.children.length, 1);
  assert(files.get(result.rootPath).includes(`![[${table.path}]]`));
  assert(files.get(result.rootPath).includes(`[配方](${recipeUrl})`));
  assert.equal(result.stats.dbPlaceholders, 1);
  assert(files.get(result.reportPath).includes('制作 / 配方 · 未识别到表格视图'));
});

test('detects wolai login, verifies the source table, and matches captured record IDs', async () => {
  const url = 'https://www.wolai.com/Table1';
  const login = parseHTML('<html><body>您尚未登录 wolai，立即登录</body></html>');
  assert.deepEqual(await captureWolaiWebTable(login, url), { status: 'login' });
  const table = parseHTML(`<html><body><div data-view-type="table">
    <div data-rbd-droppable-id="Table1-database-header-list"><div data-rbd-draggable-id="draggable-Title">标题</div></div>
    <div data-database-block-id="Table1"><div data-test-id="virtuoso-item-list" style="padding-top: 0px; padding-bottom: 0px">
      <div data-block-id="dbRow-Row101-Instance1"><div class="database-row-wrapper">
        <div class="database-cell" data-property-id="Title"><span>插座面板</span><button class="node-btn">打开</button></div>
      </div></div>
    </div></div></div></body></html>`);
  const result = await captureWolaiWebTable(table, url);
  assert.equal(result.status, 'ready');
  const text = JSON.stringify(result.table);
  assert.throws(() => readWebTableBatch(text, [{ id: 'Wrong', url, pageTitle: '安装计划' }]), /不匹配/);
  const [assignment] = readWebTableBatch(text, [{ id: 'Table1', url, pageTitle: '安装计划' }]).assignments;
  assert.deepEqual(assignment.rows, [['标题', 'Wolai 原记录链接'], ['插座面板', 'https://www.wolai.com/Row101']]);
  assert.deepEqual(await captureWolaiWebTable(table, 'https://wolai.com.example.com/Table1'), { status: 'not-a-table' });
  table.querySelector('[data-test-id="virtuoso-item-list"]').setAttribute('style', 'padding-bottom: 0.5px');
  assert.deepEqual(await captureWolaiWebTable(table, url), { status: 'partial' });
  table.querySelector('[data-test-id="virtuoso-item-list"]').setAttribute('style', 'padding-bottom: 0px');
  const form = parseHTML(`<html><body><div data-rbd-droppable-id="Table1-table-view-tabs">
    <div role="button"><div>表单视图</div></div><div role="button"><div>表格视图</div></div>
    </div></body></html>`);
  form.querySelector('[role="button"]:last-child > div').onclick = () => { form.body.innerHTML = table.body.innerHTML; };
  assert.equal((await captureWolaiWebTable(form, url)).status, 'ready');
});

test('matches a single browser batch of 50 tables by source and preserves failures', () => {
  const references = Array.from({ length: 50 }, (_, index) => ({ id: `Table${index}`, url: `http://wolai.com/Table${index}/`, pageTitle: `测试表 ${index}` }));
  const urls = readWebTableRequest(createWebTableRequest(references));
  assert.equal(urls.length, 50);
  assert.equal(urls[0], 'https://www.wolai.com/Table0');
  const batch = { format: 'wolai-migration-web-batch-v1', tables: urls.slice(0, -1).map((sourceUrl, index) => ({
    format: 'wolai-migration-web-table-v1', sourceUrl, title: `测试表 ${index}`, headers: ['名称'],
    rows: [{ id: `Row${index}`, cells: [`记录 ${index}`] }],
  })), failures: [{ sourceUrl: urls.at(-1), status: 'partial' }] };
  const { assignments, failures } = readWebTableBatch(JSON.stringify(batch), references);
  assert.equal(assignments.length, 49);
  assert.deepEqual(assignments[41].rows[1], ['记录 41', 'https://www.wolai.com/Row41']);
  assert.deepEqual(failures, [{ source: references[49], status: 'partial' }]);
  const archive = prepareArchive({ 'Root/测试.html': strToU8(`<article>${urls.map((url) =>
    `<div class="wolai-text"><div><a href="${url}">无标题数据表格</a></div></div>`).join('')}</article>`) }, { parseHTML });
  const databaseSupplement = createTabularSupplement(assignments, references, JSON.parse, JSON.stringify);
  const result = convertPreparedArchive(archive, { databaseSupplement, tableFailures: failures });
  assert.equal(result.stats.databases, 49);
  assert.equal(result.stats.dbPlaceholders, 1);
  assert.match(result.files.find(({ path }) => path === result.reportPath).data, /测试表 49 · 未能核对全部行或列/);
});

test('collects virtualized rows across overlapping windows and restores scroll position', { timeout: 10000 }, async () => {
  const table = parseHTML(`<html><body><div data-view-type="table">
    <div data-rbd-droppable-id="Table1-database-header-list"><div data-rbd-draggable-id="draggable-Title">标题</div></div>
    <div data-database-block-id="Table1"><div data-virtuoso-scroller><div data-test-id="virtuoso-item-list"></div></div></div>
    </div></body></html>`);
  const scroller = table.querySelector('[data-virtuoso-scroller]');
  const list = table.querySelector('[data-test-id="virtuoso-item-list"]');
  const count = 120;
  const pageSize = 10;
  const rowHeight = 30;
  let position = 480;
  const render = () => {
    const first = Math.floor(position / rowHeight);
    const last = Math.min(first + pageSize, count);
    list.setAttribute('style', `padding-top: ${first * rowHeight}px; padding-bottom: ${(count - last) * rowHeight}px`);
    list.innerHTML = Array.from({ length: last - first }, (_, offset) => {
      const index = first + offset;
      return `<div data-item-index="${index}"><div data-block-id="dbRow-Row${index}-Instance${index}"><div class="database-row-wrapper"><div class="database-cell" data-property-id="Title">第 ${index} 行</div></div></div></div>`;
    }).join('');
  };
  Object.defineProperties(scroller, {
    clientHeight: { value: pageSize * rowHeight }, scrollHeight: { value: count * rowHeight },
    scrollTop: { get: () => position, set: (value) => { position = Math.max(0, Math.min(value, (count - pageSize) * rowHeight)); render(); } },
    getBoundingClientRect: { value: () => ({ top: 0 }) },
  });
  table.defaultView.getComputedStyle = () => ({ overflowY: 'auto' });
  render();
  const captured = await captureWolaiWebTable(table, 'https://www.wolai.com/Table1');
  assert.equal(captured.status, 'ready');
  assert.deepEqual(captured.table.rows.map(({ id }) => id), Array.from({ length: count }, (_, index) => `Row${index}`));
  assert.equal(position, 480);
});

test('restores a native Base, scoped views, linked record notes and their attachments by source ID', () => {
  const original = zipSync({
    'export/采购.html': strToU8(`<article>
      <ul><li>一盏<a href="https://www.wolai.com/Row123#Row123">台灯</a></li></ul>
      <div class="wolai-text"><div><a href="https://www.wolai.com/Table123#Row123">看这条记录</a></div></div>
      <details><summary>备选</summary><p><a href="https://www.wolai.com/Row123">备用台灯</a></p></details>
      <p><a href="https://www.wolai.com/MissingRow#MissingRow">旧记录</a></p>
      <div class="wolai-block wolai-text" id="Table123"><div><a href="https://www.wolai.com/Table123">无标题数据表格</a></div></div>
      <div class="wolai-text"><div>另一处引用 <a href="https://www.wolai.com/Table123">查看清单</a></div></div>
      <div class="wolai-text"><div><a href="https://www.wolai.com/Unknown123">无标题数据表格</a></div></div>
    </article>`),
  });
  const title = '采购清单';
  const path = '旧采购/清单.base';
  const record = { path: '旧采购/records/台灯.md', title: '台灯', sourceId: 'Row123' };
  const picture = '旧采购/图片/台灯.png';
  const views = [{ type: 'table', name: '清单', order: ['note.金额'], sort: [{ property: 'note.金额', direction: 'DESC' }] }];
  const source = { id: 'Table123', title, path, schema: [{ name: '名称', type: 'primary' }], records: [record], attachments: [picture] };
  const supplement = readDatabaseSupplement(zipSync({
    'wolai-bases.json': strToU8(JSON.stringify({ version: 1, databases: [source] })),
    [`vault/${path}`]: strToU8(JSON.stringify({ views })),
    [`vault/${record.path}`]: strToU8(`---\n{"_wolai_database":"Table123","金额":18}\n---\n\n# 台灯\n\n![[${picture}]]\n`),
    [`vault/${picture}`]: Uint8Array.of(1, 2, 3),
  }), JSON.parse, JSON.stringify);
  const result = convertExport(original, { parseHTML, targetRoot: '验收', databaseSupplement: supplement });
  const files = new Map(result.files.map(({ path, data }) => [path, data]));
  const table = [...files.keys()].find((name) => name.endsWith('.base'));
  const node = result.index.nodes[table];
  const config = JSON.parse(files.get(table));
  assert.equal(result.stats.databases, 1);
  assert.equal(result.stats.records, 1);
  assert.equal(result.stats.recordLinks, 3);
  assert.equal(result.stats.dbPlaceholders, 1);
  assert.deepEqual(config.views, views);
  assert(config.filters.and.includes(`file.inFolder("${node.recordsFolder}")`));
  assert(result.index.nodes[result.rootPath].children.includes(table));
  assert(files.get(result.rootPath).includes(`![[${table}]]`));
  assert(files.get(result.rootPath).includes(`[[${table}|采购清单]]`));
  assert(files.get(result.rootPath).includes('wolai-table-source'));
  assert.equal(node.type, 'database');
  assert.equal(node.children.length, 1);
  assert.equal(result.index.nodes[node.children[0]].databasePath, table);
  const recordPath = node.children[0].slice(0, -3);
  const body = files.get(result.rootPath);
  for (const label of ['台灯', '看这条记录', '备用台灯']) {
    assert(body.includes(`[[${recordPath}|${label}]]`));
  }
  assert(!body.includes(`![[${recordPath}`));
  assert(!body.includes('https://www.wolai.com/Row123'));
  assert.match(body, /\[旧记录\]\(https:\/\/www\.wolai\.com\/MissingRow#MissingRow\)/);
  assert.match(files.get(node.children[0]), /"金额":18/);
  const attachment = [...files.keys()].find((name) => name.endsWith('/台灯.png'));
  assert(files.get(node.children[0]).includes(`![[${attachment}]]`));
});

test('leaves out-of-export references external, even when a different local page has the same title', () => {
  const todo = 'https://www.wolai.com/ExternalTodo#ExternalTodo';
  const absentBlock = 'https://www.wolai.com/InterviewId/#MissingBlock';
  const droppedBlock = 'https://www.wolai.com/InterviewId/#EmptyBlock';
  const zip = zipSync({
    'RootId/计划.html': strToU8(`<article>
      <p><a class="wolai-bi-link" href="${todo}"><span class="embed-page">todo</span></a>，<a href="${todo}">todo</a></p>
      <p><a href="https://wolai.com/InterviewId">同包面试</a> <a href="https://www.wolai.com/InterviewId/#InterviewBlock">段落</a>
      <a href="${absentBlock}">缺失段落</a> <a href="${droppedBlock}">已丢弃的空块</a>
      <a href="计划/没导出的页面.html">没导出的页面</a></p>
      <p id="LocalBlock">同页目标</p><p><a href="#LocalBlock">同页引用</a></p>
      <div class="wolai-sub-page" id="InterviewId"><a href="计划/面试.html">面试</a></div>
      <div class="wolai-sub-page" id="OtherTodo"><a href="计划/todo.html">todo</a></div>
    </article>`),
    'RootId/计划/面试.html': strToU8('<article><p id="InterviewBlock">目标段落</p><div class="wolai-block" id="EmptyBlock"></div></article>'),
    'RootId/计划/todo.html': strToU8('<article><p>另一篇同名笔记</p></article>'),
  });
  const result = convertExport(zip, { parseHTML });
  const files = new Map(result.files.map(({ path, data }) => [path, data]));
  const body = files.get(result.rootPath);
  const report = files.get(result.reportPath);
  assert.equal(result.stats.externalLinks, 4);
  assert.equal(result.stats.unresolvedReferences, 5);
  assert.equal(result.stats.pages, 3);
  assert(![...files.keys()].some((path) => path.includes('/引用页面/')));
  assert.equal(result.index.blockPaths.EmptyBlock, undefined);
  assert.equal(result.index.blockPaths.InterviewBlock, '计划/计划/面试.md');
  assert.equal(body.split(`[todo](${todo})`).length - 1, 2);
  assert(body.includes('[[计划/计划/面试|同包面试]]'));
  assert(body.includes('[[计划/计划/面试#^w-InterviewBlock|段落]]'));
  assert(body.includes('[[计划/计划#^w-LocalBlock|同页引用]]'));
  assert(body.includes(`[缺失段落](${absentBlock})`));
  assert(body.includes(`[已丢弃的空块](${droppedBlock})`));
  assert(report.includes(`todo · 页面或记录未随导出提供 · <${todo}>（2 处）`));
  assert(report.includes(`缺失段落 · 目标块未生成可跳转的锚点 · <${absentBlock}>`));
  assert.match(report, /勾选「包含子页面」/);
  assert.doesNotMatch(report, /复制表格清单/);
});

test('restores row-only references from a selected supplement and ignores ordinary page payloads', () => {
  const zip = zipSync({
    'RootId/计划.html': strToU8('<article><p><a href="https://www.wolai.com/RecordId#RecordId">记录</a>、<a href="https://www.wolai.com/PageId#PageId">包外页面</a></p></article>'),
  });
  const record = 'vaultname/record.md';
  const table = 'vaultname/entries.base';
  const supplement = readDatabaseSupplement(zipSync({
    'wolai-bases.json': strToU8(JSON.stringify({
      version: 1,
      databases: [{ id: 'TableId', title: '数据表', path: table, schema: [], records: [{ path: record, title: '记录', sourceId: 'RecordId' }], attachments: [] }],
      referencedPages: [{ sourceId: 'PageId', path: 'vaultname/page.md' }],
    })),
    [`vault/${record}`]: strToU8('---\n{"_wolai_database":"TableId"}\n---\n# 记录'),
    [`vault/${table}`]: strToU8('{"views":[{"type":"table","name":"数据表"}]}'),
    'vault/vaultname/page.md': strToU8('# 不在 HTML ZIP 的页面'),
  }), JSON.parse, JSON.stringify);
  const result = convertExport(zip, { parseHTML, databaseSupplement: supplement });
  const body = result.files.find((file) => file.path === result.rootPath).data;
  const recordNode = Object.values(result.index.nodes).find((node) => node.type === 'record');
  assert.equal(result.stats.recordLinks, 1);
  assert.equal(result.stats.pages, 1);
  assert.equal(result.stats.externalLinks, 1);
  assert(body.includes(`[[${recordNode.path.slice(0, -3)}|记录]]`));
  assert(body.includes('[包外页面](https://www.wolai.com/PageId#PageId)'));
  assert(!result.files.some((file) => file.path.endsWith('/page.md')));
});

test('automatically picks an unused folder and reserves it before writing', async () => {
  const vault = memoryVault();
  await vault.createFolder('专题');
  await vault.createFolder('专题 (2)');
  const result = convertExport(fixture, { parseHTML, isTargetOccupied: (path) => vault.entries.has(path) });
  assert.equal(result.rootPath, '专题 (3)/专题.md');
  const root = '专题 (3)';
  await vault.createFolder(root);
  await assert.rejects(writeConverted(vault, result.files, { exclusiveRoot: root }), /导入目录已被占用/);
  assert.deepEqual([...vault.entries.keys()], ['专题', '专题 (2)', root]);
});

test('limits ZIP expansion before extraction and respects cancellation', async () => {
  const smallLimits = { compressed: 1024, expanded: 90, entry: 70, entries: 6 };
  const archive = zipSync({ 'first.txt': new Uint8Array(64), 'second.txt': new Uint8Array(64) });
  assert.throws(() => readZipSync(archive, smallLimits), /解压内容超过/);
  assert.deepEqual(Object.keys(readZipSync(archive, smallLimits, ({ name }) => name === 'first.txt')), ['first.txt']);
  const controller = new AbortController();
  const reading = readZip(archive, controller.signal);
  controller.abort();
  await assert.rejects(reading, { name: 'ImportCancelledError' });
  const extracted = await readZip(archive, new AbortController().signal);
  assert.deepEqual(Object.keys(extracted).sort(), ['first.txt', 'second.txt']);
});

test('keeps only verified import folders when reading an index from an older plugin', () => {
  const result = convertExport(fixture, { parseHTML });
  const original = result.index;
  const plain = '既有/笔记.md';
  const historical = '归档/迁移/root.md';
  const sibling = '归档/手写.md';
  const index = {
    ...original,
    roots: [...original.roots, plain, historical, sibling],
    nodes: {
      ...original.nodes,
      [plain]: { path: plain, title: '笔记', type: 'page', children: [] },
      [historical]: { path: historical, type: 'page', title: 'root', children: [sibling],
        sourceId: 'HistoricalId', sourceUrl: 'https://www.wolai.com/HistoricalId' },
      [sibling]: { path: sibling, title: '手写', type: 'page', children: [] },
    },
    blockPaths: { ...original.blockPaths, unrelated: plain },
  };
  const scoped = restrictIndexToImports(readImportIndex(index));
  assert.deepEqual(scoped.roots, [result.rootPath, historical]);
  assert(!scoped.nodes[plain] && !scoped.nodes[sibling]);
  assert.deepEqual(scoped.nodes[historical].children, []);
  assert.deepEqual(scoped.blockPaths, original.blockPaths);
});

test('normalizes legacy index defaults and rejects invalid stored node fields', () => {
  const root = '归档/归档.md';
  const saved = {
    version: 1,
    roots: [root],
    nodes: {
      [root]: { path: root, title: '归档', type: 'page', children: null, icon: null,
        sourceId: 'LegacyId', sourceUrl: 'https://www.wolai.com/LegacyId' },
    },
  };
  const index = restrictIndexToImports(readImportIndex(saved));
  assert.deepEqual(index.roots, [root]);
  assert.deepEqual(index.nodes[root].children, []);
  assert.deepEqual(index.blockPaths, {});
  for (const invalid of [{ children: '无效' }, { children: ['缺失.md'] }, { schema: [null] }, { icon: { path: [] } }]) {
    assert.throws(() => readImportIndex({ ...saved, nodes: { [root]: { ...saved.nodes[root], ...invalid } } }),
      /页面定义不完整|子页面定义缺失/);
  }
});

test('reads existing block payloads while rejecting invalid render inputs', () => {
  assert.deepEqual(readColumns('[{"markdown":"正文","weight":2}]'), [{ markdown: '正文', weight: 2 }]);
  assert.deepEqual(readTable('{"rows":[[{"markdown":"表头","header":true,"colspan":2}]]}').rows,
    [[{ markdown: '表头', header: true, colspan: 2 }]]);
  assert.deepEqual(readTemplate('{"name":"新建记录","body":"# 新记录"}'), { name: '新建记录', body: '# 新记录' });
  assert.deepEqual(readTemplate('{"name":"新建记录","template":"模板.md"}'), { name: '新建记录', template: '模板.md' });
  assert.throws(() => readTemplate('{"name":"新建记录"}'), /模板定义无效/);
  assert.throws(() => readColumns('[{"markdown":"正文","weight":"2"}]'), /分栏数据无效/);
  assert.throws(() => readImage('{"markdown":"正文","caption":"","align":"left","width":["15%"]}'), /图片版式无效/);
  assert.throws(() => readProgress('{"value":7,"max":5}'), /无效的进度值/);
  assert.throws(() => readTable('{"rows":[[null]]}'), /表格单元格无效/);
  assert.throws(() => readDatabaseForm('{"base":"台账.base","form":{"name":"录入","fields":[null]}}'), /表单定义无效/);
});

test('cancellation rolls back this import and allows a same-folder retry', async () => {
  const vault = memoryVault();
  await vault.create('已有笔记.md', '保留');
  await vault.createFolder('专题');
  const result = convertExport(fixture, { parseHTML });
  let cancelled = false;
  await assert.rejects(writeConverted(vault, result.files, {
    isCancelled: () => cancelled,
    onProgress: (done) => { cancelled = done === 2; },
    commit: async () => assert.fail('cancelled imports must not commit their index'),
  }), ImportCancelledError);
  assert.deepEqual([...vault.entries.keys()], ['已有笔记.md', '专题']);
  assert.equal(vault.entries.get('已有笔记.md').data, '保留');
  let committed = false;
  await writeConverted(vault, result.files, { commit: async () => { committed = true; } });
  assert(committed);
  assert(result.files.every(({ path }) => vault.entries.has(path)));
});

test('a write conflict or failed index commit leaves prior content intact', async () => {
  const vault = memoryVault();
  const original = await vault.create('已有.md', '原内容');
  const files = [
    { path: '新目录/新笔记.md', data: '新内容' },
    { path: '已有.md', data: '不能覆盖' },
  ];
  await assert.rejects(writeConverted(vault, files), /文件已存在/);
  await assert.rejects(writeConverted(vault, files.slice(0, 1), {
    commit: async () => { throw new Error('索引保存失败'); },
  }), /索引保存失败/);
  assert.deepEqual([...vault.entries.values()], [original]);
  assert.equal(original.data, '原内容');
});

test('checks conversion and link targets in a real export when supplied', { skip: !process.env.WOLAI_ZIP }, () => {
  const archive = prepareArchive(readZipSync(readFileSync(process.env.WOLAI_ZIP)), { parseHTML });
  const references = listDatabaseReferences(archive);
  if (process.env.WOLAI_EXPECT_TABLES) assert.equal(references.length, Number(process.env.WOLAI_EXPECT_TABLES));
  const result = convertPreparedArchive(archive, {});
  const paths = new Set(result.files.map(({ path }) => path));
  assert(result.stats.pages > 0);
  assert(paths.has(result.rootPath));
  assert.equal(paths.size, result.files.length);
  for (const node of Object.values(result.index.nodes)) {
    assert(paths.has(node.path));
    assert(node.children.every((child) => paths.has(child)));
    if (node.cover && !/^https?:\/\//i.test(node.cover)) assert(paths.has(node.cover));
  }
  for (const { data } of result.files) {
    if (typeof data !== 'string') continue;
    for (const [, target] of data.matchAll(/\[\[([^\]#|]+)(?:[^\]]*)\]\]/g)) {
      if (!target.includes('/')) continue; // Exclude illustrative wiki syntax in the report.
      assert(paths.has(target) || paths.has(`${target}.md`), `Unresolved wiki link: ${target}`);
    }
  }
  for (const { path, data } of result.files) {
    if (!/\.xlsx$/i.test(path) || typeof data === 'string') continue;
    const workbook = openWorkbook(data, parseXml);
    const sheets = workbook.sheets.map((_name, index) => workbook.readSheet(index));
    assert(sheets.some((sheet) => sheet.rows.length > 0));
    console.log(`Workbook: ${sheets.length} sheets, ${sheets.reduce((total, sheet) => total + sheet.rows.length, 0)} rows with values`);
  }
  if (process.env.WOLAI_PY_VAULT) checkReference(result, process.env.WOLAI_PY_VAULT);
  console.log(`Real export: ${result.stats.pages} pages, ${result.stats.assets} assets, ${result.files.length} output files`);
});

function checkReference(result, reference) {
  const files = new Map(result.files.map(({ path, data }) => [path, data]));
  const pages = readdirSync(reference, { recursive: true, withFileTypes: false })
    .filter((path) => path.endsWith('.md') && !path.startsWith('.obsidian/') && !path.startsWith('_wolai/'));
  assert(pages.length > 0);
  function normalizeFences(text) {
    return text.replace(/```wolai-([a-z]+)\n([\s\S]*?)\n```/g, (fence, kind, body) => {
      try {
        const value = JSON.parse(body, (key, item) => key === 'markdown' && typeof item === 'string' ? normalizeFences(item) : item);
        return `\`\`\`wolai-${kind}\n${JSON.stringify(value)}\n\`\`\``;
      } catch {
        return fence;
      }
    });
  }
  for (const path of pages) {
    assert.equal(typeof files.get(path), 'string', `Reference page missing: ${path}`);
    assert.equal(normalizeFences(files.get(path)), normalizeFences(readFileSync(join(reference, path), 'utf8')), path);
  }
}

test('captures a timeline and its list as one set of notes, including ancient dates and a restored source tab', async () => {
  const ref = { id:'Hist', url:'https://www.wolai.com/Hist', pageTitle:'历史' };
  const doc = parseHTML(`<html><body><div data-rbd-droppable-id="Hist-table-view-tabs">
    <div role="button" aria-selected="true" data-rbd-draggable-id="draggable-Hist-G"><div>历代</div></div>
    <div role="button" data-rbd-draggable-id="draggable-Hist-L"><div>年表</div></div></div>
    <div data-block-id="Hist"><div data-area="database"></div></div></body></html>`);
  const area=doc.querySelector('[data-area=database]');
  const row='<div class="text-break"><span data-section-index="0">样例朝代</span></div>';
  const show=(kind,key)=>{
    area.innerHTML=`<div class="database-${kind}-area"><div data-view-id="${key}" data-view-type="${kind}" data-area="board-column">
      <div class="database-row-wrapper" data-area="page-block" data-block-id="dbRow-R1-Body">${row}</div></div>
      ${kind==='gantt' ? '<div class="database-row-wrapper" data-block-id="dbRow-R1-Shadow"></div><div data-in-timeline="true" data-block-id="dbRow-timeline-R1-Bar" aria-label="0100/01/01-0220/01/01, 43829 天"></div>' : ''}</div>`;
  };
  const tabs=doc.querySelectorAll('[role=button]');tabs[0].firstElementChild.onclick=()=>show('gantt','G');
  tabs[1].firstElementChild.onclick=()=>show('list','L');show('gantt','G');
  const result=await captureWolaiWebTable(doc,ref.url);
  assert.equal(result.status,'ready');
  assert(area.querySelector('.database-gantt-area'));
  assert.equal(result.table.format,'wolai-migration-web-table-v2');
  assert.deepEqual(result.table.rows,[{id:'R1',cells:['样例朝代','0100-01-01','0220-01-01']}]);
  assert.deepEqual(result.table.layouts.views.map(v=>v.kind),['timeline','list']);
  const selection=readWebTableBatch(JSON.stringify(result.table),[ref]);
  const supplement=createTabularSupplement(selection.assignments,[ref],JSON.parse,JSON.stringify);
  const db=supplement.databases.get('Hist');
  const base=JSON.parse(strFromU8(supplement.files['vault/'+db.path]));
  assert.deepEqual(base.views.map(v=>v.type),['wolai-timeline','list','table']);
  assert.deepEqual([base.views[0].start,base.views[0].end],['note.开始日期','note.结束日期']);
  area.querySelector('[data-in-timeline]').setAttribute('data-block-id','dbRow-timeline-Wrong-Bar');
  const partial=await captureWolaiWebTable(doc,ref.url);
  assert.equal(partial.status,'ready');
  assert.deepEqual(partial.table.layouts.views.map(v=>v.kind),['list']);
  assert.match(partial.table.layouts.skipped[0],/历代.*未能核对/);
});

test('imports a standalone form schema without inventing responses and rejects malformed view references', async () => {
  const ref={id:'FormA',url:'https://www.wolai.com/FormA',pageTitle:'测试'};
  const doc=parseHTML('<html><body><div data-database-block-id="FormA"><div id="wolai-form-editor"><div><div><label>项目</label><span>必填</span></div><div class="form-input-area"><div contenteditable="true"></div></div></div></div></div></body></html>');
  const captured=await captureWolaiWebTable(doc,ref.url);
  assert.equal(captured.status,'ready');
  assert.deepEqual(captured.table.rows,[]);
  const [assignment]=readWebTableBatch(JSON.stringify(captured.table),[ref]).assignments;
  const supplement=createTabularSupplement([assignment],[ref],JSON.parse,JSON.stringify);
  const db=supplement.databases.get(ref.id);
  assert.deepEqual(db.records,[]);
  assert(db.webViews.formOnly);
  const base=JSON.parse(strFromU8(supplement.files['vault/'+db.path]));
  assert.equal(base.views[0].fields[0].required,true);
  assert.equal(base.views[1].type,'table');
  const layout=captured.table.layouts.views[0];
  layout.fields[0].column=99;assert.throws(()=>readWebTableBatch(JSON.stringify(captured.table),[ref]));
  layout.fields[0].column=0;layout.members=['outside'];assert.throws(()=>readWebTableBatch(JSON.stringify(captured.table),[ref]));
  delete captured.table.layouts;assert.throws(()=>readWebTableBatch(JSON.stringify(captured.table),[ref]));
  assert.deepEqual(await captureWolaiWebTable(doc,'https://www.wolai.com/Ordinary'),{status:'not-a-table'});
});

test('maps gallery cards and counted kanban columns to native Bases and rejects a missing board row', async () => {
  const ref={id:'Board',url:'https://www.wolai.com/Board',pageTitle:'项目'};
  const body=(layout)=>`<div data-block-id="Board"><div data-area="database"><div class="database-${layout}-area">
    ${layout==='board' ? '<div class="board-column-header" data-column-id="g" data-column-value="已排期">已排期 1</div>' : ''}
    <div data-area="board-column" data-column-id="g" data-view-type="${layout}"><div class="database-row-wrapper" data-area="page-block" data-block-id="dbRow-TaskA-X">
    <div class="text-break"><span data-section-index="0">任务一</span></div><div data-property-id="Owner" data-property-name="负责人">示例</div></div></div></div></div></div>`;
  for (const [layout,expected] of [['gallery','cards'],['board','kanban']]) {
    const doc=parseHTML('<html><body>'+body(layout)+'</body></html>');
    const captured=await captureWolaiWebTable(doc,ref.url);assert.equal(captured.status,'ready');
    const [assignment]=readWebTableBatch(JSON.stringify(captured.table),[ref]).assignments;
    const s=createTabularSupplement([assignment],[ref],JSON.parse,JSON.stringify),db=s.databases.get(ref.id);
    const view=JSON.parse(strFromU8(s.files['vault/'+db.path])).views[0];
    assert.equal(view.type,expected);
    assert.deepEqual(captured.table.rows[0].cells,['任务一','示例']);
    if(layout==='board'){
      assert.deepEqual(view.groupOrder,['已排期']);
      assert.equal(view.groupBy.property,'note._wolai_group_1');
      doc.querySelector('.board-column-header').textContent='已排期 2';
      assert.deepEqual(await captureWolaiWebTable(doc,ref.url),{status:'partial'});
    }
  }
});

test('collects a virtual list beyond the initial viewport and restores its scroll position', {timeout:8000}, async () => {
  const doc=parseHTML('<html><body><div data-block-id="ListA"><div data-area="database"><div class="database-list-area"><div data-virtuoso-scroller><div data-test-id="virtuoso-item-list"></div></div></div></div></div></body></html>');
  const scroller=doc.querySelector('[data-virtuoso-scroller]'), list=doc.querySelector('[data-test-id]');
  let position=90;
  const count=34, pageSize=8, rowHeight=15;
  const render=()=>{
    const first=Math.floor(position/rowHeight), last=Math.min(first+pageSize,count);
    list.setAttribute('style',`padding-top: ${first*rowHeight}px; padding-bottom: ${(count-last)*rowHeight}px`);
    list.innerHTML=Array.from({length:last-first},(_,offset)=>{
      const n=first+offset;
      return `<div data-item-index="${n}"><div class="database-row-wrapper" data-area="page-block" data-block-id="dbRow-R${n}-Card"><div class="text-break"><span data-section-index="0">记录 ${n}</span></div></div></div>`;
    }).join('');
  };
  Object.defineProperties(scroller,{
    clientHeight:{value:pageSize*rowHeight},scrollHeight:{value:count*rowHeight},
    scrollTop:{get:()=>position,set:value=>{position=Math.max(0,Math.min(value,(count-pageSize)*rowHeight));render();}},
  });
  doc.defaultView.getComputedStyle=()=>({overflowY:'auto'});
  render();
  const result=await captureWolaiWebTable(doc,'https://www.wolai.com/ListA');
  assert.equal(result.status,'ready');
  assert.deepEqual(result.table.rows.map(r=>r.id),Array.from({length:count},(_,n)=>'R'+n));
  assert.equal(position,90);
});

test('reads named and empty board groups, empty titles and the numbered load-more control', async () => {
  const row = (id, title) => `<div class="database-row-wrapper" data-view-type="board" data-area="page-block" data-block-id="dbRow-${id}-X"><div class="text-break">${title}</div></div>`;
  const doc = parseHTML(`<article data-block-id="Board"><div data-area="database"><div class="database-board-area">
    <div data-rbd-draggable-id="column-undefined"><div class="board-column-header" data-area="board-column" data-column-value="">未分组 2</div>
    ${row('A','未命名')}${row('B','<span data-section-index="0">加载更多8条内容</span>')}</div>
    <div data-rbd-draggable-id="column-id"><div class="board-column-header" data-area="board-column" data-column-id="id" data-column-value="已选">已选 1</div>
    <div id="more">加载更多1条内容<div><svg></svg></div></div></div>
    <div class="board-column-header">添加分组</div></div></div></article>`);
  let clicked = 0;
  const more = doc.querySelector('#more');
  more.onclick = () => { clicked++; more.insertAdjacentHTML('beforebegin', row('C','<span></span>').replace('</span></div>',
    '</span></div><div class="align-items-center d-none"><span></span><div>金额</div></div><div>52</div><div class="board-card-menu"></div>')); more.remove(); };
  const url = 'https://www.wolai.com/Board';
  const capture = await captureWolaiWebTable(doc, url);
  assert.equal(capture.status, 'ready');
  assert.equal(clicked, 1);
  assert.deepEqual(capture.table.layouts.views[0].groups, [{ name: '', members: ['A','B'] }, { name: '已选', members: ['C'] }]);
  assert.deepEqual(capture.table.rows.map(r => r.cells[0]), ['', '加载更多8条内容', '']);
  assert.deepEqual(capture.table.headers, ['名称','金额']);
  assert.deepEqual(capture.table.rows.find(r => r.id === 'C').cells, ['', '52']);
  const ref = { id: 'Board', url, pageTitle: '测试' };
  const { assignments } = readWebTableBatch(JSON.stringify(capture.table), [ref]);
  const s = createTabularSupplement(assignments, [ref], JSON.parse, JSON.stringify);
  const db = s.databases.get('Board'), v = JSON.parse(strFromU8(s.files['vault/' + db.path])).views[0];
  assert.deepEqual(v.groupOrder, [null, '已选']);
  assert(!strFromU8(s.files['vault/' + db.records[0].path]).includes('_wolai_group_'));
  doc.querySelector('[data-column-id="id"]').textContent = '已选 2';
  assert.equal((await captureWolaiWebTable(doc, url)).status, 'partial');
});

test('deduplicates legacy gallery column aliases while rejecting an out-of-range column', () => {
  const ref = {id:'Gallery',url:'https://www.wolai.com/Gallery',pageTitle:'画廊'};
  const table = {format:'wolai-migration-web-table-v2',sourceUrl:ref.url,title:'画廊',headers:['名称','颜色'],
    rows:[{id:'Card',cells:['甲','红']}],layouts:{types:['primary','text'],skipped:[],
      views:[{name:'画廊',kind:'cards',order:[0,0,1],members:['Card']}]}};
  assert.deepEqual(readWebTableBatch(JSON.stringify(table),[ref]).assignments[0].layouts.views[0].order,[0,1]);
  table.layouts.views[0].order.push(2);
  assert.throws(()=>readWebTableBatch(JSON.stringify(table),[ref]),/Gallery/);
});

test('writes a framed result, checks integrity and reads record notes on demand with rollback', async () => {
  const refs = ['First','Second'].map(id => ({id, url:'https://www.wolai.com/'+id, pageTitle:id}));
  const [first,second] = refs, chunks = [];
  let committed = false;
  const writer = await WebResultWriter.open({ write: async b=>chunks.push(b), close:async()=>{committed=true}, abort:async()=>{} },refs.map(r=>r.url));
  const cells = ['跨块😀'.repeat(31000), '第二条'];
  const table = { format:'wolai-migration-web-table-v1',sourceUrl:first.url,title:'行笔记',headers:['名称','正文'],
    rows:cells.map((v,i)=>({id:'Card'+i,cells:['记录 '+i,v]})) };
  await writer.append(table);
  assert.equal(chunks.length,2);
  assert.equal(committed,false);
  await assert.rejects(writer.finish(),/未读取/);
  await assert.rejects(writer.append(table),/来源/);
  await writer.append({sourceUrl:second.url,status:'partial'});
  assert.deepEqual(await writer.finish(),{tables:1,failures:1,records:2});
  assert(committed);
  const file = (parts=chunks) => new File(parts,'读取测试.wolai.jsonl');
  const progress = [];
  const result = await indexWebResultFile(file(),refs,undefined,(n,total)=>progress.push([n,total]));
  assert.deepEqual(progress,[[0,2],[1,2],[2,2]]);
  assert.deepEqual(result.failures,[{source:second,status:'partial'}]);
  const [source] = result.fileTables;
  let loads = 0;
  const eager = readWebTableBatch(JSON.stringify(table),refs).assignments[0];
  assert.deepEqual((await source.load()).rows,eager.rows);
  const dbs = createTabularSupplement([],refs,JSON.parse,JSON.stringify);
  await addFileTables(dbs,[{...source,load:()=>{loads++;return source.load()}}],refs,()=>{},()=>{});
  assert.equal(loads,1);
  assert.equal(Object.keys(dbs.files).length,1);
  const raw = {'Root/测试.html':strToU8(`<article><div class="wolai-text"><a href="${first.url}">无标题数据表格</a></div></article>`)};
  const converted = convertPreparedArchive(prepareArchive(raw,{parseHTML}),{databaseSupplement:dbs});
  const deferred = converted.files.filter(f=>typeof f.data==='function');
  assert.equal(deferred.length,2);
  assert.equal(loads,1);
  const vault = memoryVault();
  await writeConverted(vault,converted.files,{exclusiveRoot:converted.rootPath.split('/')[0]});
  assert.equal(loads,2);
  const reference = createTabularSupplement([eager],refs,JSON.parse,JSON.stringify);
  reference.databases.get(first.id).records.forEach((r,i)=>assert.equal(vault.entries.get(deferred[i].path).data,strFromU8(reference.files['vault/'+r.path])));
  const badVault = memoryVault();
  deferred[1].data = async()=>{throw new Error('文件已不可读')};
  await assert.rejects(writeConverted(badVault,converted.files,{exclusiveRoot:converted.rootPath.split('/')[0]}),/文件已不可读/);
  assert.equal(badVault.entries.size,0);
  await assert.rejects(indexWebResultFile(file(chunks.slice(0,-1)),refs),/缺少结束标记/);
  await assert.rejects(indexWebResultFile(file([chunks[0],chunks[1],chunks[1],chunks[3]]),refs),/重复/);
  await assert.rejects(indexWebResultFile(file([...chunks,chunks[2]]),refs),/额外/);
  await assert.rejects(indexWebResultFile(file([...chunks.slice(0,-1),strFromU8(chunks.at(-1)).replace('"records":2','"records":3')]),refs),/不一致/);
  await assert.rejects(indexWebResultFile(file(),[second]),/不匹配/);
  await assert.rejects(indexWebResultFile(file([chunks[0],'{bad json}\n']),refs),/JSON/);
  const stop = new AbortController();
  await assert.rejects(indexWebResultFile(file(),refs,stop.signal,n=>{if(n===1)stop.abort()}),/取消/);
});

test('defers ZIP media during table selection and preserves the files for the final import', async () => {
  const zip = zipSync({'Export/A.html':strToU8('<article>示例</article>'),'Export/css/main.css':strToU8('body{}'),'Export/media/data.bin':new Uint8Array([40,82])});
  const preview = n=>/\.html$/i.test(n)||n.includes('/css/');
  const signal = new AbortController().signal;
  const metadata = await readZip(zip,signal,preview);
  assert.deepEqual(Object.keys(metadata).sort(),['Export/A.html','Export/css/main.css']);
  assert.deepEqual({...metadata,...await readZip(zip,signal,n=>!preview(n))},await readZip(zip,signal));
});

test('imports a disk-backed batch above 32 MiB and 10,000 records with bounded reads', async () => {
  const dir = await mkdtemp(join(tmpdir(),'wolai-stream-test-'));
  const path = join(dir,'large.wolai.jsonl'), handle = await open(path,'wx');
  try {
    const refs = Array.from({length:12},(_,i)=>({id:'Table'+i,url:'https://www.wolai.com/Table'+i,pageTitle:'批量测试'}));
    const writer = await WebResultWriter.open({ write:chunk=>handle.writeFile(chunk), close:()=>handle.close(), abort:()=>handle.close() },refs.map(r=>r.url));
    const content = '字'.repeat(1000);
    for (const r of refs) {
      const rows = Array.from({length:1000},(_,i)=>({id:r.id+'R'+i,cells:['行 '+i,content]}));
      await writer.append({format:'wolai-migration-web-table-v2',sourceUrl:r.url,title:r.id,headers:['名称','内容'],rows,
        layouts:{types:['primary','text'],skipped:[],views:[{name:'表格',kind:'table',order:[0,1],members:rows.map(row=>row.id)}]}});
    }
    assert.deepEqual(await writer.finish(),{tables:12,failures:0,records:12000});
    const disk = await openAsBlob(path);
    assert(disk.size>32*1024*1024);
    let largest = 0;
    const source = {name:'large.wolai.jsonl',size:disk.size,slice(start,end) {
      const part=disk.slice(start,end);
      return {arrayBuffer:()=>{largest=Math.max(largest,part.size);return part.arrayBuffer()}};
    }}; // No whole-file text() or arrayBuffer() is available to the importer.
    const {fileTables} = await indexWebResultFile(source,refs);
    assert.equal(fileTables.reduce((sum,f)=>sum+f.recordCount,0),12000);
    const supplement = createTabularSupplement([],refs,JSON.parse,JSON.stringify);
    await addFileTables(supplement,fileTables,refs,()=>{},()=>{});
    assert.equal(Object.keys(supplement.files).length,refs.length);
    const html = '<article>'+refs.map(r=>`<div class="wolai-text"><a href="${r.url}">无标题数据表格</a></div>`).join('')+'</article>';
    const result = convertPreparedArchive(prepareArchive({'Root/压力测试.html':strToU8(html)},{parseHTML}),{databaseSupplement:supplement});
    const vault=memoryVault(), create=vault.create.bind(vault);
    let notes=0;
    vault.create=async(path,text)=>{
      if (path.endsWith('.md') && text.includes('"_wolai_database"')) {
        assert(text.includes(content)); notes++;
      }
      return create(path,'');
    };
    await writeConverted(vault,result.files,{exclusiveRoot:result.rootPath.split('/')[0]});
    assert.equal(notes,12000);
    assert(largest<4*1024*1024);
    console.log(`Streamed result: ${disk.size} bytes, ${notes} notes, largest read ${largest} bytes`);
  } finally {
    await handle.close();
    await rm(dir,{recursive:true,force:true});
  }
});

test('waits for relation titles after Wolai has already rendered every row', async () => {
  const doc = parseHTML(`<html><body><div data-view-type="table">
    <div data-rbd-droppable-id="Rel-database-header-list"><div data-rbd-draggable-id="draggable-Title">名称</div><div data-rbd-draggable-id="draggable-Link">相关</div></div>
    <div data-database-block-id="Rel"><div data-test-id="virtuoso-item-list">
    <div data-block-id="dbRow-RowA-X"><div class="database-row-wrapper"><div class="database-cell" data-property-id="Title" data-property-type="primary">记录</div>
    <div class="database-cell" data-property-id="Link" data-property-type="relation"></div></div></div></div></div></div></body></html>`);
  const cell = doc.querySelector('[data-property-type="relation"]');
  const capture = captureWolaiWebTable(doc, 'https://www.wolai.com/Rel');
  setTimeout(() => {cell.innerHTML='<div class="d-flex align-items-center"><span></span></div>'},80);
  setTimeout(() => {cell.firstElementChild.lastElementChild.textContent='关联记录'},230);
  const captured = await capture;
  assert.equal(captured.status,'ready');
  assert.deepEqual(captured.table.rows[0].cells,['记录','关联记录']);
});

test('maps gallery captions on both sides of the title and takes the raw value from the grid', async () => {
  const doc=parseHTML(`<html><body><div data-rbd-droppable-id="Cards-table-view-tabs">
    <div role="button" data-rbd-draggable-id="draggable-Cards-C" aria-selected="true"><div>画廊</div></div>
    <div role="button" data-rbd-draggable-id="draggable-Cards-T"><div>原表</div></div></div>
    <div data-block-id="Cards"><div data-area="database"></div></div></body></html>`);
  const area=doc.querySelector('[data-area=database]');
  const label=name=>`<div class="align-items-center d-none"><span></span><div>${name}</div></div>`;
  const gallery=()=>{area.innerHTML=`<div class="database-gallery-area"><div data-view-id="C"><div class="database-row-wrapper" data-area="page-block" data-block-id="dbRow-Row1-X">
    <div>${label('金额')}<div>约二十元</div>${label('名称')}<div><div class="text-break"><span data-section-index="0">项目</span></div></div>
    ${label('备注')}<div>卡片备注</div></div></div></div></div>`};
  const grid=()=>{area.innerHTML=`<div data-view-type="table" data-view-id="T"><div data-rbd-droppable-id="Cards-database-header-list">
    <div data-rbd-draggable-id="draggable-Title">名称</div><div data-rbd-draggable-id="draggable-Amount">金额</div><div data-rbd-draggable-id="draggable-Note">备注</div></div>
    <div data-database-block-id="Cards"><div data-test-id="virtuoso-item-list"><div data-block-id="dbRow-Row1-X"><div class="database-row-wrapper">
    <div class="database-cell" data-property-id="Title" data-property-type="primary">项目</div><div class="database-cell" data-property-id="Amount" data-property-type="number">19.6</div>
    <div class="database-cell" data-property-id="Note" data-property-type="text">原始备注</div></div></div></div></div></div>`};
  const tabs=doc.querySelectorAll('[role=button]');
  tabs[0].firstElementChild.onclick=gallery;tabs[1].firstElementChild.onclick=grid;gallery();
  const captured=await captureWolaiWebTable(doc,'https://www.wolai.com/Cards');
  assert.equal(captured.status,'ready');
  assert.deepEqual(captured.table.headers,['名称','金额','备注']);
  assert.deepEqual(captured.table.rows[0].cells,['项目','19.6','原始备注']);
  assert.deepEqual(captured.table.layouts.views.map(v=>v.kind),['cards','table']);
  assert.deepEqual(captured.table.layouts.views[0].order,[0,1,2]);
});
