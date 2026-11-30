import { setIcon } from "obsidian";
import { addBrowserInstallGuide } from "./browser-install-guide";
import { ImportCancelledError } from "./core/archive";
import { databaseReferenceName, type DatabaseReference } from "./core/database-supplement";
import { checkTabularBatch, type FileTable, type TabularAssignment } from "./core/tabular-supplement";
import { indexWebResultFile } from "./core/web-result-file";
import { isDomNode } from "./core/validation";
import { createWebTableRequest, maxWebBatchTables, readWebTableBatch, webTableStatusText, wolaiTableUrl, type TableSelection } from "./core/wolai-web-table";

declare function require(name: "electron"): { shell: { openExternal(url: string): Promise<void> } };

type Choice = TabularAssignment | FileTable;
const eager = (choice: Choice): choice is TabularAssignment => "rows" in choice;
const recordCount = (choice: Choice) => eager(choice) ? choice.rows.length - 1 : choice.recordCount;
const skippedViews = (choice: Choice) => eager(choice) ? choice.layouts?.skipped ?? [] : choice.skipped;

export function pickTables(panel: HTMLElement, actions: HTMLElement, references: DatabaseReference[], signal: AbortSignal, initialResult?: File): Promise<TableSelection> {
  if (signal.aborted) return Promise.reject(new ImportCancelledError());
  return new Promise((resolve, reject) => {
    const dropEvents = new AbortController();
    const cancel = () => { dropEvents.abort(); reject(new ImportCancelledError()); };
    signal.addEventListener("abort", cancel, { once: true });
    const assignments = new Map<string, Choice>();
    const failures = new Map<string, TableSelection["failures"][number]>();
    let busy = false;
    let sending = false;
    let settled = false;

    const summary = panel.createDiv({ cls: "wolai-picker-summary", attr: { role: "status", "aria-atomic": "true" } });
    const remainder = panel.createDiv({ cls: "wolai-picker-hint" });
    const fields = panel.createDiv({ cls: "wolai-table-picker-fields" });
    const status = panel.createDiv({ cls: "wolai-import-status", attr: { role: "status", "aria-atomic": "true" } });
    const progress = panel.createEl("progress", { cls: "wolai-import-progress", attr: { "aria-label": "核对表格进度" } });
    progress.hidden = true;

    const issues = panel.createEl("details", { cls: "wolai-disclosure wolai-picker-issues" });
    const issueLabel = issues.createEl("summary");
    const issueList = issues.createEl("ul", { cls: "wolai-review-list" });
    issues.hidden = true;
    const details = panel.createEl("details", { cls: "wolai-disclosure" });
    details.createEl("summary", { text: "已核对的表格" });
    const list = details.createEl("ul", { cls: "wolai-table-picker-list wolai-review-list" });
    details.hidden = true;

    const start = actions.createEl("button", { type: "button", text: "按已解析的视图完成导入", cls: "mod-cta" });
    start.hidden = true;
    start.onclick = finish;

    const web = setupWeb();
    details.ontoggle = renderList;
    render();
    if (initialResult) void web.receive(initialResult);
    else web.copy.focus();

    function finish() {
      if (busy || settled || signal.aborted) return;
      settled = true;
      dropEvents.abort();
      signal.removeEventListener("abort", cancel);
      const items = [...assignments.values()];
      resolve({ assignments: items.filter(eager), fileTables: items.filter((item): item is FileTable => !eager(item)), failures: [...failures.values()] });
    }

    function advance() {
      render();
      if (assignments.size === references.length && issues.hidden) finish();
      else if (!start.hidden) start.focus();
      else web.copy.focus();
    }

    function feedback(text: string, tone = "") {
      status.dataset.tone = tone;
      status.setText(text);
    }

    function setupWeb() {
      const handoff = fields.createDiv({ cls: "wolai-browser-handoff" });
      const handoffActions = handoff.createDiv({ cls: "wolai-inline-actions" });
      const copy = handoffActions.createEl("button", { type: "button", cls: "mod-cta wolai-copy-table-list" });
      const original = handoffActions.createEl("a", { cls: "wolai-source-link", text: "打开 wolai 原表", attr: { target: "_blank", rel: "noopener noreferrer" } });
      setIcon(original.createSpan({ cls: "wolai-ui-icon", attr: { "aria-hidden": "true" } }), "external-link");
      const copyStatus = handoff.createDiv({ cls: "wolai-picker-hint", attr: { role: "status", "aria-atomic": "true" } });
      addBrowserInstallGuide(handoff);
      const instructions = "在原表打开浏览器插件，点「批量解析表格」并粘贴清单。";

      function copyFeedback(message: string, tone = "") {
        copyStatus.setText(message);
        copyStatus.dataset.tone = tone;
      }
      function pending() {
        const missing = references.filter(ref => !assignments.has(ref.id));
        return [...missing.filter(ref => !failures.has(ref.id)), ...missing.filter(ref => failures.has(ref.id)),
          ...references.filter(ref => assignments.has(ref.id) && skippedViews(assignments.get(ref.id)!).length)];
      }
      copy.onclick = async () => {
        const batch = pending().slice(0, maxWebBatchTables);
        if (busy || sending || settled || signal.aborted || !batch.length) return;
        sending = true;
        try {
          await navigator.clipboard.writeText(createWebTableRequest(batch));
          if (!signal.aborted && !settled && !busy) copyFeedback(`已复制 ${batch.length} 张表的清单。${instructions}`);
        } catch {
          if (!signal.aborted && !settled && !busy) copyFeedback("复制失败，请让 Obsidian 保持在前台后重试。", "error");
        } finally { sending = false; }
      };
      original.onclick = event => {
        event.preventDefault();
        const url = original.getAttribute("href");
        if (!url || busy || settled || signal.aborted) return;
        void require("electron").shell.openExternal(url).catch(() => {
          if (!signal.aborted && !settled) copyFeedback("原表未能打开。可以复制链接后在 Chrome 或 Edge 中打开。", "error");
        });
      };

      const input = fields.createEl("input", { type: "file", cls: "wolai-file-input", attr: { "aria-label": "表格文件" } });
      input.accept = ".jsonl,.json";
      const choose = fields.createEl("button", { type: "button", cls: "wolai-result-drop", attr: { "aria-label": "导入表格文件" } });
      const icon = choose.createSpan({ cls: "wolai-ui-icon", attr: { "aria-hidden": "true" } });
      setIcon(icon, "file-input");
      const words = choose.createSpan({ cls: "wolai-result-label" });
      words.createSpan({ text: "导入表格文件" });
      words.createSpan({ cls: "wolai-picker-hint", text: "选择或拖入浏览器导出的 .wolai.jsonl 文件" });
      choose.onclick = () => input.click();

      input.onchange = () => {
        const file = input.files?.[0];
        input.value = "";
        if (file) void receive(file);
      };
      const dropTarget = panel.closest<HTMLElement>(".modal") ?? panel;
      const options = { signal: dropEvents.signal, capture: true };
      dropTarget.addEventListener("dragover", event => {
        if (!event.dataTransfer?.types.includes("Files")) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        event.dataTransfer.dropEffect = busy ? "none" : "copy";
        choose.toggleClass("is-over", !busy);
      }, options);
      dropTarget.addEventListener("dragleave", event => {
        if (!isDomNode(event.relatedTarget) || !dropTarget.contains(event.relatedTarget)) choose.removeClass("is-over");
      }, options);
      dropTarget.addEventListener("drop", event => {
        if (!event.dataTransfer?.types.includes("Files")) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        choose.removeClass("is-over");
        if (busy) return;
        if (event.dataTransfer.files.length !== 1) { feedback("请每次导入一个表格文件。", "error"); return; }
        void receive(event.dataTransfer.files[0]);
      }, options);
      function refresh() {
        const first = pending()[0];
        handoff.hidden = !first;
        if (first) original.href = wolaiTableUrl(first.url)!;
        copy.setText(assignments.size || failures.size ? "复制待解析表格清单" : "复制表格清单");
        copyFeedback(instructions);
      }
      return { copy, refresh, receive };

      async function receive(file: File) {
        if (busy || settled || signal.aborted) return;
        if (!/\.(jsonl|json)$/i.test(file.name)) { feedback("请选择浏览器导出的 .wolai.jsonl 文件或旧版 .json 文件。", "error"); return; }
        const unlock = lockControls();
        feedback(`正在核对 ${file.name}…`);
        let accepted = false;
        try {
          let batch: TableSelection;
          if (/\.json$/i.test(file.name)) {
            if (file.size > 32 * 1024 * 1024) throw new Error("旧版 JSON 超过 32 MiB，请用浏览器扩展重新保存结果文件。");
            batch = readWebTableBatch(await file.text(), references);
          } else {
            batch = await indexWebResultFile(file, references, signal, (done, total) => {
              if (signal.aborted) return;
              progress.max = total;
              progress.value = done;
              progress.hidden = false;
              feedback(`正在核对 ${done} / ${total} 张表格…`);
            });
          }
          if (signal.aborted) return;
          const incoming: Choice[] = [...batch.assignments, ...(batch.fileTables ?? [])];
          const merged = new Map(assignments);
          for (const item of incoming) merged.set(item.source.id, item);
          checkTabularBatch([...merged.values()].filter(eager));
          for (const item of incoming) {
            assignments.set(item.source.id, item);
            failures.delete(item.source.id);
          }
          for (const failure of batch.failures) if (!assignments.has(failure.source.id)) failures.set(failure.source.id, failure);
          accepted = true;
          feedback("");
        } catch (error) {
          if (!signal.aborted) feedback(error instanceof Error ? error.message : String(error), "error");
        } finally {
          unlock();
          if (!signal.aborted) {
            if (accepted) advance();
            else { render(); choose.focus(); }
          }
        }
      }
    }

    function lockControls() {
      busy = true;
      const controls = [...panel.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input,button"), start]
        .filter(control => !control.disabled);
      for (const control of controls) control.disabled = true;
      return () => {
        busy = false;
        for (const control of controls) control.disabled = false;
        for (const button of list.querySelectorAll("button")) button.disabled = false;
        progress.hidden = true;
      };
    }

    function renderList() {
      list.empty();
      if (!details.open) return;
      for (const [id, item] of assignments) {
        const row = list.createEl("li");
        const name = row.createDiv({ cls: "wolai-review-name" });
        name.createSpan({ text: item.title });
        if (item.source.pageTitle !== item.title) name.createEl("small", { text: item.source.pageTitle });
        row.createSpan({ cls: "wolai-row-count", text: `${recordCount(item)} 条` });
        const remove = row.createEl("button", { type: "button", cls: "wolai-quiet-button", text: "移除", attr: { "aria-label": `移除 ${item.title}` } });
        remove.disabled = busy;
        remove.onclick = () => {
          if (busy) return;
          assignments.delete(id);
          feedback("");
          render();
          if (assignments.size) details.querySelector("summary")?.focus();
          else web.copy.focus();
        };
      }
    }

    function render() {
      const count = assignments.size;
      const remaining = references.length - count;
      const records = [...assignments.values()].reduce((sum, choice) => sum + recordCount(choice), 0);
      summary.setText(count ? `已核对 ${count} / ${references.length} 张表格 · ${records} 条记录` : `检测到 ${references.length} 张多维表格`);
      remainder.setText(remaining && count ? `还需解析 ${remaining} 张表格。齐全后会与笔记一起导入。` : "");
      details.hidden = !count;
      if (!count) details.open = false;
      renderList();
      const wasHidden = issues.hidden;
      issueList.empty();
      function issue(ref: DatabaseReference, reason: string) {
        const row = issueList.createEl("li");
        const text = databaseReferenceName(ref);
        const href = wolaiTableUrl(ref.url);
        if (href) row.createEl("a", { text, href, attr: { target: "_blank", rel: "noopener noreferrer" } });
        else row.createSpan({ text });
        row.createEl("small", { text: reason });
      }
      for (const { source, status } of failures.values()) issue(source, webTableStatusText(status));
      for (const item of assignments.values()) {
        const skipped = skippedViews(item);
        if (skipped.length) issue(item.source, "未导入的视图：" + skipped.join("、"));
      }
      const n = issueList.childElementCount;
      issues.hidden = !n;
      start.hidden = remaining > 0 || !n;
      if (wasHidden && n) issues.open = true;
      issueLabel.setText(`${n} 张表格需检查`);
      web.refresh();
    }
  });
}
