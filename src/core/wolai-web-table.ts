import { databaseSourceIds, type DatabaseReference } from "./database-supplement";
import { isArray, isRecord, isString } from "./validation";
import { parseWebLayouts, type WebLayouts } from "./web-layouts";
import type { FileTable, TabularAssignment } from "./tabular-supplement";

export const maxWebBatchTables = 1000;

export interface WebTable {
  format: "wolai-migration-web-table-v2";
  sourceUrl: string;
  title: string;
  headers: string[];
  rows: { id: string; cells: string[] }[];
  layouts?: WebLayouts;
}

export type WebTableCapture =
  | { status: "ready"; table: WebTable }
  | { status: "login" | "unavailable" | "not-a-table" | "partial" | "empty" | "too-large" };

export type WebTableFailure = { sourceUrl: string; status: Exclude<WebTableCapture["status"], "ready"> };
export interface TableSelection {
  assignments: TabularAssignment[];
  fileTables?: FileTable[];
  failures: { source: DatabaseReference; status: WebTableFailure["status"] }[];
}

export function wolaiTableUrl(url: string): string | undefined {
  const [page, block] = databaseSourceIds(url);
  return page ? `https://www.wolai.com/${page}${block ? `#${block}` : ""}` : undefined;
}

export function createWebTableRequest(references: DatabaseReference[]): string {
  return JSON.stringify({ format: "wolai-migration-web-request-v1", urls: references.map(({ url }) => wolaiTableUrl(url)) });
}

export function readWebTableRequest(input: string): string[] {
  const value: unknown = JSON.parse(input);
  if (!isRecord(value) || value.format !== "wolai-migration-web-request-v1" || !isArray(value.urls) || !value.urls.length
    || value.urls.length > maxWebBatchTables || !value.urls.every((url) => isString(url) && url.startsWith("https://") && databaseSourceIds(url).length)) {
    throw new Error("请粘贴 Obsidian 复制的 wolai 表格清单（最多 1,000 张）。");
  }
  return [...new Set((value.urls as string[]).map((url) => wolaiTableUrl(url)!))];
}

export function webTableStatusText(status: WebTableFailure["status"]): string {
  return {
    login: "尚未登录 wolai",
    unavailable: "原表不可访问或读取超时",
    "not-a-table": "未识别到表格视图",
    partial: "未能核对全部行或列",
    empty: "当前视图没有记录",
    "too-large": "超过单表导入上限",
  }[status];
}

export { captureWolaiWebTable } from "./wolai-web-views";

export function webResultDecoder(references: DatabaseReference[]) {
  const byId = new Map(references.map((reference) => [reference.id, reference]));
  const match = (url: string) => {
    const [page, block] = url.startsWith("https://") ? databaseSourceIds(url) : [];
    const source = byId.get(block ?? page);
    if (!source) throw new Error("结果中的原表与所选 HTML ZIP 不匹配。请使用这份 ZIP 的表格清单。");
    return source;
  };
  const statuses = new Set(["login", "unavailable", "not-a-table", "partial", "empty", "too-large"]);
  return {
    table(value: unknown) {
      const name = isRecord(value) && isString(value.sourceUrl) ? value.sourceUrl : "未知来源";
      return readWebTable(value, match, () => new Error("网页表格的字段、视图或记录无效：" + name));
    },
    failure(value: unknown): TableSelection["failures"][number] {
      if (!isRecord(value) || !isString(value.sourceUrl) || !isString(value.status) || !statuses.has(value.status)) {
        throw new Error("结果中的未读取表格条目无效");
      }
      return { source: match(value.sourceUrl), status: value.status as WebTableFailure["status"] };
    },
  };
}

export function readWebTableBatch(input: string, references: DatabaseReference[]): TableSelection {
  const invalid = () => new Error("请使用浏览器辅助扩展生成的网页结果文件或旧版结果 JSON。");
  if (!input) throw invalid();
  if (input.length > 32 * 1024 * 1024) throw new Error("旧版 JSON 超过 32 MiB，请用新版浏览器扩展保存结果文件。");
  let value: unknown;
  try { value = JSON.parse(input); } catch { throw invalid(); }
  const decoder = webResultDecoder(references);
  if (isRecord(value) && value.format === "wolai-migration-web-batch-v1") {
    if (!isArray(value.tables) || !isArray(value.failures) || value.tables.length + value.failures.length > references.length) throw invalid();
    const assignments = value.tables.map(table => decoder.table(table));
    const failures = value.failures.map(failure => decoder.failure(failure));
    const matched = [...assignments, ...failures];
    if (new Set(matched.map(({ source }) => source.id)).size !== matched.length) throw new Error("结果多次列出同一张表");
    return { assignments, failures };
  }
  return { assignments: [decoder.table(value)], failures: [] };
}

function readWebTable(value: unknown, match: (url: string) => DatabaseReference, invalid: () => Error): TabularAssignment {
  if (!isRecord(value) || (value.format !== "wolai-migration-web-table-v1" && value.format !== "wolai-migration-web-table-v2")
    || (value.format === "wolai-migration-web-table-v2" && value.layouts === undefined) || !isString(value.sourceUrl)
    || !value.sourceUrl.startsWith("https://") || !isString(value.title) || !isArray(value.headers)
    || !value.headers.length || value.headers.length > 255 || !value.headers.every(isString)
    || !isArray(value.rows) || value.rows.length > 10_000 || value.rows.length * value.headers.length > 500_000) throw invalid();
  const source = match(value.sourceUrl);
  const headers = value.headers.map((header) => header.trim().toLowerCase() === "wolai 原记录链接" ? `${header}（原字段）` : header);
  const rows = [[...headers, "Wolai 原记录链接"]];
  const ids = new Set<string>();
  for (const row of value.rows) {
    if (!isRecord(row) || !isString(row.id) || !/^[a-z0-9]+$/i.test(row.id) || row.id === source.id
      || ids.has(row.id) || !isArray(row.cells) || row.cells.length !== headers.length || !row.cells.every(isString)) throw invalid();
    ids.add(row.id);
    rows.push([...row.cells, `https://www.wolai.com/${row.id}`]);
  }
  const layouts = value.layouts === undefined ? undefined : parseWebLayouts(value.layouts, headers.length, ids, invalid);
  if (!ids.size && !layouts?.views.some((view) => view.kind === "form")) throw invalid();
  return { source, title: source.tableTitle || value.title.trim() || source.pageTitle, fileName: "wolai 网页", rows, layouts };
}
