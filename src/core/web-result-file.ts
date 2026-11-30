import { ImportCancelledError } from "./archive";
import type { DatabaseReference } from "./database-supplement";
import type { FileTable } from "./tabular-supplement";
import { isRecord } from "./validation";
import { maxWebBatchTables, webResultDecoder, type TableSelection, type WebTable, type WebTableFailure } from "./wolai-web-table";

const fileFormat = "wolai-migration-web-file-v1";
const endFormat = "wolai-migration-web-end-v1";
const maxEntryBytes = 32 * 1024 * 1024;
const chunkBytes = 256 * 1024;
const encoder = new TextEncoder();

export interface ResultSink {
  write(data: Uint8Array<ArrayBuffer>): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

function encodedLine(value: unknown) {
  const line = JSON.stringify(value);
  if (line.length > maxEntryBytes) return;
  const bytes = encoder.encode(line + "\n");
  return bytes.length - 1 <= maxEntryBytes ? bytes : undefined;
}

/** Commit the output stream after writing the complete batch and its footer. */
export class WebResultWriter {
  private tables = 0;
  private failures = 0;
  private records = 0;
  private constructor(private sink: ResultSink, private pending: Set<string>) {}

  static async open(sink: ResultSink, urls: string[]) {
    const pending = new Set(urls);
    if (!urls.length || urls.length > maxWebBatchTables || pending.size !== urls.length) throw new Error("表格清单的数量或来源无效");
    try {
      await sink.write(encoder.encode(JSON.stringify({ format: fileFormat, count: urls.length }) + "\n"));
    } catch (error) {
      await sink.abort().catch(() => undefined);
      throw error;
    }
    return new WebResultWriter(sink, pending);
  }

  async append(result: WebTable | WebTableFailure): Promise<WebTableFailure | undefined> {
    if (!this.pending.has(result.sourceUrl)) throw new Error("读取结果的来源不在待处理清单中");
    let entry = result;
    let bytes = encodedLine(entry);
    if (!bytes) {
      entry = { sourceUrl: result.sourceUrl, status: "too-large" };
      bytes = encodedLine(entry)!;
    }
    await this.sink.write(bytes);
    this.pending.delete(entry.sourceUrl);
    if ("status" in entry) {
      this.failures++;
      return entry;
    }
    this.tables++;
    this.records += entry.rows.length;
  }

  async finish() {
    if (this.pending.size) throw new Error("还有表格未读取，无法完成结果文件");
    const totals = { tables: this.tables, failures: this.failures, records: this.records };
    await this.sink.write(encodedLine({ format: endFormat, ...totals })!);
    await this.sink.close();
    return totals;
  }

  abort() { return this.sink.abort(); }
}

function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw new ImportCancelledError();
}

function parseLine(bytes: Uint8Array): unknown {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

/** Scan byte offsets; UTF-8 characters and JSON lines may cross a read boundary. */
async function* readLines(file: Blob, signal?: AbortSignal) {
  let start = 0;
  for (let offset = 0; offset < file.size; offset += chunkBytes) {
    checkAbort(signal);
    const chunk = new Uint8Array(await file.slice(offset, offset + chunkBytes).arrayBuffer());
    let pos = 0;
    while (pos < chunk.length) {
      const lf = chunk.indexOf(10, pos);
      const end = lf < 0 ? offset + chunk.length : offset + lf;
      if (end - start > maxEntryBytes) throw new Error("单张表的结果超过 32 MiB");
      if (lf < 0 && end < file.size) break;
      const bytes = start >= offset ? chunk.subarray(start - offset, end - offset)
        : new Uint8Array(await file.slice(start, end).arrayBuffer());
      checkAbort(signal);
      yield { start, end, value: parseLine(bytes) };
      start = end + 1;
      if (lf < 0) break;
      pos = lf + 1;
    }
  }
}

export async function indexWebResultFile(
  file: File, references: DatabaseReference[], signal?: AbortSignal,
  onProgress?: (done: number, total: number) => void,
): Promise<TableSelection> {
  const decoder = webResultDecoder(references);
  const seen = new Set<string>();
  const fileTables: FileTable[] = [];
  const failures: TableSelection["failures"] = [];
  let total = 0, records = 0, ended = false;
  try {
    for await (const { start, end, value } of readLines(file, signal)) {
      if (!isRecord(value) || ended) throw new Error("文件包含额外或无法识别的内容");
      if (!total) {
        if (value.format !== fileFormat || typeof value.count !== "number" || !Number.isInteger(value.count)
          || value.count < 1 || value.count > maxWebBatchTables) throw new Error("请选择浏览器插件导出的 .wolai.jsonl 表格文件");
        total = value.count;
        onProgress?.(0, total);
        continue;
      }
      if (value.format === endFormat) {
        if (seen.size !== total || value.tables !== fileTables.length || value.failures !== failures.length || value.records !== records) {
          throw new Error("结束标记的表数或记录数与文件内容不一致");
        }
        ended = true;
        continue;
      }
      let id: string;
      if ("status" in value) {
        const failure = decoder.failure(value);
        failures.push(failure);
        id = failure.source.id;
      } else {
        const table = decoder.table(value);
        id = table.source.id;
        const count = table.rows.length - 1;
        records += count;
        // Capture only the byte range, never the parsed table, in the picker.
        const range = file.slice(start, end);
        fileTables.push({ source: table.source, title: table.title, fileName: file.name, recordCount: count,
          skipped: table.layouts?.skipped ?? [],
          load: async () => decoder.table(parseLine(new Uint8Array(await range.arrayBuffer()))) });
      }
      if (seen.has(id) || seen.size >= total) throw new Error("表格来源重复或多于文件声明的数量");
      seen.add(id);
      onProgress?.(seen.size, total);
    }
    checkAbort(signal);
    if (!ended) throw new Error("结果文件不完整，缺少结束标记");
  } catch (error) {
    if (signal?.aborted) throw new ImportCancelledError();
    const message = error instanceof SyntaxError ? "JSON 数据不完整或格式有误" : error instanceof Error ? error.message : "读取出错";
    throw new Error(file.name + "（已核对 " + seen.size + " 张）：" + message);
  }
  return { assignments: [], fileTables, failures };
}
