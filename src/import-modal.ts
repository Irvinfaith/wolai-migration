import { App, Modal, Notice, setIcon } from "obsidian";
import { checkZipSize, ImportCancelledError, readZip } from "./core/archive";
import { databaseManifestPath, type DatabaseReference } from "./core/database-supplement";
import type { TableSelection } from "./core/wolai-web-table";
import { isDomNode } from "./core/validation";
import { pickTables } from "./table-picker";

export const importTitle = "一键导入 wolai 笔记";

export interface ImportRequest {
  archive: File;
  supplement?: File;
  selectTableFiles: (references: DatabaseReference[]) => Promise<TableSelection>;
  signal: AbortSignal;
}

export interface ImportProgress {
  label: string;
  value: number;
  committing?: boolean;
}

export class ImportModal extends Modal {
  private operation?: AbortController;
  private committing = false;
  private dropListeners?: AbortController;
  private fileRow!: HTMLDivElement;
  private fileName!: HTMLSpanElement;
  private fileSize!: HTMLSpanElement;
  private pickButton!: HTMLButtonElement;
  private pickLabel!: HTMLSpanElement;
  private hint!: HTMLSpanElement;
  private status!: HTMLDivElement;
  private progress!: HTMLProgressElement;
  private cancelButton!: HTMLButtonElement;
  private cancelActions!: HTMLDivElement;

  constructor(
    app: App,
    private readonly importZip: (request: ImportRequest, update: (progress: ImportProgress) => void) => Promise<void>,
    private readonly onDismiss: () => void,
  ) {
    super(app);
  }

  onOpen() {
    const content = this.contentEl;
    content.addClass("wolai-import-modal");
    this.modalEl.addClass("wolai-import-dialog");
    const input = content.createEl("input", { type: "file", cls: "wolai-file-input" });
    input.multiple = true;
    input.accept = ".zip,.jsonl";
    this.fileRow = content.createDiv({ cls: "wolai-import-source" });
    setIcon(this.fileRow.createSpan({ cls: "wolai-ui-icon", attr: { "aria-hidden": "true" } }), "file-archive");
    this.fileName = this.fileRow.createSpan({ cls: "wolai-import-source-name" });
    this.fileSize = this.fileRow.createSpan({ cls: "wolai-import-source-size" });
    this.pickButton = content.createEl("button", { type: "button", cls: "wolai-dropzone" });
    setIcon(this.pickButton.createSpan({ cls: "wolai-drop-icon", attr: { "aria-hidden": "true" } }), "upload");
    this.pickLabel = this.pickButton.createSpan({ cls: "wolai-dropzone-title" });
    this.hint = this.pickButton.createSpan({ cls: "wolai-dropzone-sub" });
    this.pickButton.onclick = () => input.click();
    input.onchange = () => {
      const files = Array.from(input.files ?? []);
      input.value = "";
      if (files.length) void this.accept(files);
    };

    this.status = content.createDiv({ cls: "wolai-import-status", attr: { role: "status" } });
    this.progress = content.createEl("progress", { cls: "wolai-import-progress", attr: { "aria-label": "导入进度" } });
    this.progress.max = 100;
    this.cancelActions = content.createDiv({ cls: "wolai-import-buttons" });
    this.cancelButton = this.cancelActions.createEl("button", { text: "取消导入", type: "button", cls: "wolai-quiet-button" });
    this.cancelButton.onclick = () => {
      if (this.committing) return;
      this.operation?.abort();
      this.cancelButton.disabled = true;
      this.status.setText("正在取消…");
    };
    this.resetPicker();
    this.registerDrop();
    this.pickButton.focus();
  }

  onClose() {
    if (!this.committing) this.operation?.abort();
    this.dropListeners?.abort();
    this.contentEl.empty();
    this.onDismiss();
  }

  private resetPicker() {
    this.setTitle(importTitle);
    this.fileRow.hidden = true;
    this.pickButton.hidden = false;
    this.pickLabel.setText("选择或拖入 wolai 导出包");
    this.hint.setText("HTML ZIP 格式，会一起导入页面、附件和表格。");
    this.pickButton.disabled = false;
    this.progress.hidden = true;
    this.cancelActions.hidden = true;
  }

  private showFile(file: File) {
    this.fileRow.hidden = false;
    this.fileName.setText(file.name);
    this.fileSize.setText(file.size < 1024 * 1024 ? Math.max(1, Math.round(file.size / 1024)) + " KiB"
      : Math.round(file.size / (1024 * 1024) * 10) / 10 + " MiB");
  }

  private registerDrop() {
    const controller = new AbortController();
    this.dropListeners = controller;
    const options = { signal: controller.signal };
    this.modalEl.addEventListener("dragover", (event) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = this.operation ? "none" : "copy";
      if (!this.operation) this.pickButton.addClass("is-over");
    }, options);
    this.modalEl.addEventListener("dragleave", (event) => {
      if (!isDomNode(event.relatedTarget) || !this.modalEl.contains(event.relatedTarget)) {
        this.pickButton.removeClass("is-over");
      }
    }, options);
    this.modalEl.addEventListener("drop", (event) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      event.stopPropagation();
      this.pickButton.removeClass("is-over");
      void this.accept(Array.from(event.dataTransfer.files));
    }, options);
  }

  private async accept(files: File[]) {
    if (this.operation) return;
    const zips = files.filter(item => /\.zip$/i.test(item.name));
    const webResult = files.find(item => /\.jsonl$/i.test(item.name));
    if (!zips.length || files.length > 2 || files.length !== zips.length + (webResult ? 1 : 0)) {
      this.status.dataset.tone = "error";
      this.status.setText(webResult && !zips.length ? "请把浏览器导出的表格文件和原始 HTML ZIP 一起拖入。" : "请选择一份 wolai HTML ZIP。");
      return;
    }
    const controller = new AbortController();
    this.operation = controller;
    this.showFile(zips[0]);
    this.pickButton.hidden = true;
    this.pickButton.disabled = true;
    this.status.setText("正在检查导出包…");
    this.status.dataset.tone = "";
    this.cancelButton.setText("取消导入");
    this.hint.empty();
    this.cancelActions.hidden = false;
    this.cancelButton.disabled = false;
    this.progress.hidden = false;
    this.progress.value = 0;

    try {
      let [archive, supplement] = zips;
      if (supplement) {
        // Identify the two ZIPs by the supplement manifest, regardless of drop order.
        if (archive.size < supplement.size) [archive, supplement] = [supplement, archive];
        checkZipSize(supplement.size);
        const marker = await readZip(new Uint8Array(await supplement.arrayBuffer()), controller.signal, name => name === databaseManifestPath);
        if (!Object.hasOwn(marker, databaseManifestPath)) [archive, supplement] = [supplement, archive];
        this.showFile(archive);
      }
      const request: ImportRequest = { archive, supplement, signal: controller.signal,
        selectTableFiles: references => this.selectTables(references, controller.signal, webResult) };
      await this.importZip(request, (progress) => {
        this.progress.value = progress.value;
        if (!controller.signal.aborted) this.status.setText(progress.label);
        if (progress.committing) {
          this.committing = true;
          this.cancelButton.disabled = true;
        }
      });
      this.close();
    } catch (error) {
      const cancelled = error instanceof ImportCancelledError;
      const message = cancelled ? error.message : `导入失败：${error instanceof Error ? error.message : String(error)}`;
      if (this.contentEl.isConnected) {
        this.status.dataset.tone = cancelled ? "" : "error";
        this.status.setText(message);
      }
      else if (!cancelled) new Notice(message, 8000);
    } finally {
      this.operation = undefined;
      this.committing = false;
      if (this.contentEl.isConnected) this.resetPicker();
    }
  }

  private async selectTables(references: DatabaseReference[], signal: AbortSignal, webResult?: File): Promise<TableSelection> {
    if (signal.aborted) throw new ImportCancelledError();
    if (!references.length) {
      if (webResult) throw new Error("请选择与这份导出包匹配的表格文件。");
      return { assignments: [], failures: [] };
    }
    this.progress.hidden = true;
    this.pickButton.hidden = true;
    this.status.empty();
    this.cancelButton.setText("取消");
    const panel = this.contentEl.createDiv({ cls: "wolai-table-picker" });
    const actions = this.cancelActions.createDiv({ cls: "wolai-picker-actions" });
    this.cancelActions.before(panel);
    try {
      return await pickTables(panel, actions, references, signal, webResult);
    } finally {
      actions.remove();
      panel.remove();
      this.cancelButton.setText("取消导入");
      this.progress.hidden = false;
    }
  }
}
