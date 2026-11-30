import { buildBaseLayouts } from "./base-layouts";
import { webProperty, type WebLayouts } from "./web-layouts";
import { strToU8 } from "fflate";
import { databaseSourceIds, type DatabaseReference, type DatabaseSource, type DatabaseSupplement } from "./database-supplement";
import { cleanFileName } from "./file-name";
import { columnLabel, openWorkbook } from "./xlsx-preview";

const maxTableFileSize = 16 * 1024 * 1024;
const maxColumns = 256;
const maxRecords = 10_000;
const maxCells = 500_000;
const rowLinkHeader = "wolai 原记录链接";

export interface TabularFile {
  name: string;
  sheets: string[];
  readSheet: (index: number) => string[][];
}

export interface TabularAssignment {
  source: DatabaseReference;
  title: string;
  fileName: string;
  layouts?: WebLayouts;
  rows: string[][];
}

export interface FileTable {
  source: DatabaseReference;
  title: string;
  fileName: string;
  recordCount: number;
  skipped: string[];
  load(): Promise<TabularAssignment>;
}

export function checkTabularFileSize(size: number) {
  if (!size || size > maxTableFileSize) throw new Error("表格文件为空或超过 16 MiB");
}

function validateRowLimits(rows: string[][], formOnly = false) {
  if (rows.length < (formOnly ? 1 : 2)) throw new Error("表格需要一行表头和至少一行记录");
  if (rows.length > maxRecords + 1) throw new Error(`每张表最多导入 ${maxRecords} 行记录`);
  if (rows.reduce((total, row) => total + row.length, 0) > maxCells) throw new Error("表格单元格过多，请分批导入");
}

function decodeCsv(bytes: Uint8Array): string {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le"
    : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new Error("无法读取 CSV 编码，请另存为 UTF-8 CSV");
  }
}

// Preserve quoted delimiters, escaped quotes, and multiline cells.
function parseCsv(input: string): string[][] {
  const directive = /^sep=([,;\t])\r?\n/i.exec(input);
  const separator = directive?.[1] ?? ",";
  const text = directive ? input.slice(directive[0].length) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let state: "start" | "plain" | "quoted" | "closed" = "start";
  let cells = 0;
  const finishField = () => {
    row.push(field);
    if (row.length > maxColumns) throw new Error(`每张表最多导入 ${maxColumns} 列`);
    field = "";
    state = "start";
  };
  const finishRow = () => {
    finishField();
    if (row.some((value) => value.trim())) {
      cells += row.length;
      if (rows.length > maxRecords || cells > maxCells) throw new Error("CSV 行数或单元格数超过上限，请分批导入");
      rows.push(row);
    }
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (state === "quoted") {
      if (char === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') state = "closed";
      else field += char;
    } else if (char === separator) {
      finishField();
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      finishRow();
    } else if (state === "start" && char === '"') {
      state = "quoted";
    } else {
      if (char === '"' || state === "closed") throw new Error("CSV 引号格式有误，请检查原文件");
      state = "plain";
      field += char;
    }
  }
  if (state === "quoted") throw new Error("CSV 有未闭合的引号");
  if (row.length || state !== "start") finishRow();
  validateRowLimits(rows);
  return rows;
}

export function openTabularFile(name: string, bytes: Uint8Array, parseXml: (xml: string) => Document): TabularFile {
  checkTabularFileSize(bytes.length);
  if (/\.csv$/i.test(name)) {
    const rows = parseCsv(decodeCsv(bytes));
    return { name, sheets: [], readSheet: () => rows };
  }
  if (!/\.xlsx$/i.test(name)) throw new Error("请选择 CSV 或 Excel（.xlsx）文件");
  const workbook = openWorkbook(bytes, parseXml);
  return {
    name,
    sheets: workbook.sheets,
    readSheet: (index) => {
      const sheet = workbook.readSheet(index, maxColumns);
      if (sheet.truncatedColumns) throw new Error(`每张表最多导入 ${maxColumns} 列`);
      if (sheet.rows.length > maxRecords + 1 || sheet.rows.length * sheet.columns > maxCells) {
        throw new Error("工作表行数或单元格数超过上限，请分批导入");
      }
      const rows = sheet.rows.map(({ cells }) =>
        Array.from({ length: sheet.columns }, (_, column) => cells.get(column + 1) ?? ""));
      validateRowLimits(rows);
      return rows;
    },
  };
}

function headersFor(rows: string[][]): string[] {
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const used = new Set(["tags", "aliases", "cssclasses", "__proto__", "constructor", "prototype"]);
  return Array.from({ length: width }, (_, index) => {
    const header = rows[0][index]?.replace(/\s+/g, " ").trim();
    const name = !header || header.toLowerCase().startsWith("_wolai_") ? `列 ${columnLabel(index + 1)}` : header;
    let key = name;
    for (let suffix = 2; used.has(key.toLowerCase()); suffix++) key = `${name} ${suffix}`;
    used.add(key.toLowerCase());
    return key;
  });
}

function recordId(link: string | undefined, tableId: string): string | undefined {
  const [id, fragment] = databaseSourceIds(link ?? "");
  if (id === tableId) return fragment && fragment !== tableId ? fragment : undefined;
  if (id && (!fragment || fragment === id)) return id;
}

export function checkTabularBatch(assignments: TabularAssignment[]) {
  let records = 0;
  let cells = 0;
  for (const { rows, layouts } of assignments) {
    validateRowLimits(rows, layouts?.views.some(v => v.kind === "form"));
    records += rows.length - 1;
    cells += rows.reduce((total, row) => total + row.length, 0);
  }
  if (records > maxRecords || cells > maxCells) throw new Error(`一批最多导入 ${maxRecords} 行记录和 ${maxCells} 个表格单元格，请拆分批次`);
}

function planTable(assignment: TabularAssignment, sources: Set<string>, stringifyYaml: DatabaseSupplement["stringifyYaml"]) {
  const { source, title, fileName, rows, layouts } = assignment;
  if (!sources.has(source.id)) throw new Error("表格来源与所选 ZIP 不匹配");
  const headers = headersFor(rows);
  const isLinkHeader = (name: string) => name.trim().toLowerCase() === rowLinkHeader;
  const linkIndex = rows[0].findIndex(isLinkHeader);
  const uniqueLinkColumn = linkIndex !== -1 && !rows[0].slice(linkIndex + 1).some(isLinkHeader);
  const directory = `table/${source.id}`;
  const path = `${directory}/table.base`;
  const ids = rows.slice(1).map(row => recordId(row[linkIndex], source.id) ?? "");
  const base = layouts ? buildBaseLayouts(layouts, headers, ids) : undefined;
  const primary = Math.max(0, layouts?.types.indexOf("primary") ?? 0);
  const baseFile = strToU8(stringifyYaml({
    views: base?.views ?? [{ type: "table", name: "表格", order: ["file.name", ...headers.map(header => "note." + header)],
      sort: [{ property: "note._wolai_order", direction: "ASC" }] }],
  }));
  const usedPaths = new Set<string>();
  const nextSuffix = new Map<string, number>();
  const records: DatabaseSource["records"] = [];
  for (let i = 1; i < rows.length; i++) {
    const title = rows[i][primary]?.replace(/\s+/g, " ").trim() || `记录 ${i}`;
    const stem = Array.from(cleanFileName(title)).slice(0, 60).join("").replace(/^\.+|[ .]+$/g, "") || `记录 ${i}`;
    const stemKey = stem.normalize("NFC").toLowerCase();
    let name = stem;
    let suffix = nextSuffix.get(stemKey) ?? 2;
    while (usedPaths.has(name.normalize("NFC").toLowerCase())) name = `${stem} ${suffix++}`;
    nextSuffix.set(stemKey, suffix);
    usedPaths.add(name.normalize("NFC").toLowerCase());
    const sourceId = uniqueLinkColumn ? ids[i - 1] : undefined;
    records.push({ path: `${directory}/records/${name}.md`, title, sourceId: sourceId && !sources.has(sourceId) ? sourceId : undefined });
  }
  const database: DatabaseSource = {
    id: source.id, title: Array.from(title.trim()).slice(0, 60).join("") || "数据表格",
    path, records, attachments: [], tableFile: fileName,
    webViews: layouts ? { names: layouts.views.map(v => v.name), skipped: layouts.skipped,
      formOnly: records.length === 0 && layouts.views.some(v => v.kind === "form") } : undefined,
    schema: headers.map((name, index) => ({ name, type: layouts?.types[index] ?? (index === primary ? "primary" : "text") })),
  };
  function markdown(index: number) {
    const row = rows[index + 1];
    const data = Object.fromEntries(headers.map((key, column) =>
      [key, layouts ? webProperty(row[column] ?? "", layouts.types[column] ?? "text") : row[column] ?? ""]));
    const properties = { ...data, ...base?.extra.get(ids[index]), _wolai_database: source.id, _wolai_order: index + 1 };
    return `---\n${stringifyYaml(properties).trimEnd()}\n---\n`;
  }
  return { database, baseFile, markdown };
}

export function createTabularSupplement(
  assignments: TabularAssignment[], references: DatabaseReference[],
  parseYaml: DatabaseSupplement["parseYaml"], stringifyYaml: DatabaseSupplement["stringifyYaml"],
): DatabaseSupplement {
  checkTabularBatch(assignments);
  const sources = new Set(references.map(({ id }) => id));
  const supplement: DatabaseSupplement = { databases: new Map(), covers: new Map(), files: {}, parseYaml, stringifyYaml };
  for (const assignment of assignments) {
    const plan = planTable(assignment, sources, stringifyYaml);
    const db = plan.database;
    if (supplement.databases.has(db.id)) throw new Error("已重复选择同一张表格");
    supplement.databases.set(db.id, db);
    supplement.files["vault/" + db.path] = plan.baseFile;
    db.records.forEach((r, i) => { supplement.files["vault/" + r.path] = strToU8(plan.markdown(i)); });
  }
  return supplement;
}

export async function addFileTables(
  supplement: DatabaseSupplement, files: FileTable[], references: DatabaseReference[],
  checkCancelled: () => void, onProgress: (completed: number) => void,
) {
  const sources = new Set(references.map(r => r.id));
  const loadPlan = async (file: FileTable) => {
    checkCancelled();
    const table = await file.load();
    checkCancelled();
    if (table.source.id !== file.source.id || table.rows.length - 1 !== file.recordCount) throw new Error("结果文件的表格已变化，请重新选择");
    return planTable({ ...table, fileName: file.fileName }, sources, supplement.stringifyYaml);
  };

  // Keep only link/index metadata for every table. While writing the vault, reuse the
  // current table's cells and render each note on demand within the existing transaction.
  let cachedFile: FileTable | undefined;
  let render: ((row: number) => string) | undefined;
  const readRecord = async (file: FileTable, index: number) => {
    if (file !== cachedFile || !render) {
      render = undefined;
      render = (await loadPlan(file)).markdown;
      cachedFile = file;
    }
    const text = render(index);
    if (index === file.recordCount - 1) { render = undefined; cachedFile = undefined; }
    return text;
  };
  for (const [index, file] of files.entries()) {
    if (supplement.databases.has(file.source.id)) throw new Error("已重复选择同一张表格");
    const { database, baseFile } = await loadPlan(file);
    database.readRecord = row => readRecord(file, row);
    supplement.databases.set(database.id, database);
    supplement.files["vault/" + database.path] = baseFile;
    onProgress(index + 1);
  }
}
