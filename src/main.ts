import { Notice, parseYaml, stringifyYaml } from "obsidian";
import { checkZipSize, ImportCancelledError, readZip } from "./core/archive";
import { readDatabaseSupplement } from "./core/database-supplement";
import { convertPreparedArchive, listDatabaseReferences, prepareArchive, writeConverted, type ConvertResult } from "./core/importer";
import type { ConvertedIndex } from "./core/import-index";
import { addFileTables, createTabularSupplement } from "./core/tabular-supplement";
import { ImportModal, importTitle, type ImportRequest, type ImportProgress } from "./import-modal";
import { RendererPlugin } from "./renderer";

const neededForTablePicker = (name: string) => /\.html$/i.test(name) || name.includes("/css/");

async function archiveEntries(file: File, signal: AbortSignal, include?: (name: string) => boolean) {
  return readZip(new Uint8Array(await file.arrayBuffer()), signal, include);
}

export default class WolaiMigrationPlugin extends RendererPlugin {
  importModal?: ImportModal;

  async onload() {
    await super.onload();
    this.addRibbonIcon("download", importTitle, () => this.openImport());
    this.addCommand({
      id: "import-wolai-html",
      name: importTitle,
      callback: () => this.openImport(),
    });
  }

  onunload() {
    this.importModal?.close();
    super.onunload();
  }

  openImport() {
    if (this.activeImport) {
      new Notice("正在导入，请等待本次导入结束");
      return;
    }
    this.importModal?.close();
    const modal = new ImportModal(this.app, (request, update) => this.importZip(request, update), () => {
      if (this.importModal === modal) this.importModal = undefined;
    });
    this.importModal = modal;
    modal.open();
  }

  private async importZip(request: ImportRequest, update: (progress: ImportProgress) => void) {
    if (this.activeImport) throw new Error("已有导入正在进行");
    this.activeImport = request.signal;
    const checkCancelled = () => {
      if (request.signal.aborted) throw new ImportCancelledError();
    };
    try {
      checkZipSize(request.archive.size);
      if (request.supplement) checkZipSize(request.supplement.size);
      update({ label: "正在读取 ZIP…", value: 5 });
      // Keep only pages and the export's root markers while the user reads tables in the browser.
      const archive = await archiveEntries(request.archive, request.signal, neededForTablePicker);
      checkCancelled();
      let databaseSupplement = request.supplement
        ? readDatabaseSupplement(new Uint8Array(await request.supplement.arrayBuffer()), parseYaml, stringifyYaml)
        : undefined;
      checkCancelled();
      update({ label: "正在解析页面…", value: 30 });
      const isCancelled = () => request.signal.aborted;
      const prepared = prepareArchive(archive, {
        parseHTML: (html) => new DOMParser().parseFromString(html, "text/html"),
        isCancelled,
      });
      const references = listDatabaseReferences(prepared, isCancelled);
      const pending = references.filter(ref => !databaseSupplement?.databases.has(ref.id));
      const { assignments, failures, fileTables = [] } = await request.selectTableFiles(pending);
      checkCancelled();
      if (assignments.length || fileTables.length) {
        const tables = createTabularSupplement(assignments, references, parseYaml, stringifyYaml);
        await addFileTables(tables, fileTables, references, checkCancelled, done =>
          update({ label: `正在准备网页表格 ${done} / ${fileTables.length}…`, value: 35 + 2 * done / fileTables.length }));
        if (databaseSupplement) {
          const existingFiles = databaseSupplement.files;
          if (Object.keys(tables.files).some(path => Object.hasOwn(existingFiles, path))) {
            throw new Error("数据库补充包与所选表格包含重名的数据文件，请检查来源。");
          }
          Object.assign(existingFiles, tables.files);
          for (const [id, table] of tables.databases) databaseSupplement.databases.set(id, table);
        } else {
          databaseSupplement = tables;
        }
      }
      update({ label: "正在读取 ZIP 附件…", value: 37 });
      Object.assign(prepared.files, await archiveEntries(request.archive, request.signal, name => !neededForTablePicker(name)));
      checkCancelled();
      update({ label: "正在转换笔记和表格…", value: 38 });
      const vault = this.app.vault;
      const existingNames = new Set(vault.getRoot().children.map((file) => file.name.normalize("NFC").toLowerCase()));
      const result = convertPreparedArchive(prepared, {
        databaseSupplement,
        tableFailures: failures,
        isTargetOccupied: (path) => existingNames.has(path.normalize("NFC").toLowerCase()),
        isCancelled,
      });
      await this.writeImport(result, request.signal, update);
    } finally {
      this.activeImport = undefined;
    }
  }

  private async writeImport(result: ConvertResult, signal: AbortSignal, update: (progress: ImportProgress) => void) {
    const rootFolder = result.rootPath.split("/")[0];
    await writeConverted(this.app.vault, result.files, {
      exclusiveRoot: rootFolder,
      isCancelled: () => signal.aborted,
      yieldToUI: () => new Promise<void>((resolve) => window.setTimeout(resolve, 0)),
      onProgress: (done, total) => {
        if (done === 1 || done === total || done % 10 === 0) {
          update({ label: `正在写入 ${done} / ${total} 个文件…`, value: 40 + done / total * 55 });
        }
      },
      commit: async () => {
        update({ label: "正在保存页面导航…", value: 98, committing: true });
        const previous = this.data;
        const index: ConvertedIndex = {
          ...result.index,
          roots: [...new Set([...(previous?.roots ?? []), ...result.index.roots])],
          nodes: { ...previous?.nodes, ...result.index.nodes },
          blockPaths: { ...previous?.blockPaths, ...result.index.blockPaths },
        };
        await this.saveData(index);
        this.data = index;
      },
    });

    this.error = null;
    try {
      await this.reveal();
      this.expandRoot(result.rootPath);
      await this.open(result.rootPath, undefined);
      this.refreshViews();
    } catch (error) {
      console.error("[wolai-migration] 无法打开导入结果", error);
    }
    this.showImportResult(result, rootFolder);
  }

  private showImportResult(result: ConvertResult, rootFolder: string) {
    const { stats, warnings } = result;
    const summary = createFragment();
    summary.createEl("strong", { text: `已导入到「${rootFolder}」` });
    const imported = [`${stats.pages} 篇页面`, `${stats.assets} 个资源`];
    if (stats.databases) imported.push(`${stats.databases} 张 Bases 表格（${stats.records} 条记录）`);
    summary.createDiv({ text: imported.join(" · ") });

    const otherReferences = stats.unresolvedReferences - stats.dbPlaceholders;
    if (stats.dbPlaceholders) summary.createDiv({ text: `${stats.dbPlaceholders} 处多维表格在导出包中只有链接，已保留原表地址。` });
    if (otherReferences) summary.createDiv({ text: `${otherReferences} 处页面或块引用未转为内链` });
    if (warnings.length) summary.createDiv({ text: `${warnings.length} 条迁移警告` });

    const report = summary.createEl("button", { type: "button", text: "查看迁移报告", cls: "wolai-open-import-report" });
    const notice = new Notice(summary, stats.unresolvedReferences || warnings.length ? 20000 : 8000);
    report.onclick = (event) => {
      event.stopPropagation();
      notice.hide();
      const leaf = this.app.workspace.getLeaf("tab");
      void this.open(result.reportPath, leaf).catch((error: unknown) => {
        console.error("[wolai-migration] 无法打开迁移报告", error);
        new Notice(`无法打开迁移报告：${result.reportPath}`, 8000);
      });
    };
  }
}
