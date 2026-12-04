import { stageTableExport, type TableExport } from "./browser-export";
import { WebResultWriter } from "./core/web-result-file";
import { readWebTableRequest, webTableStatusText, wolaiTableUrl, type WebTableCapture } from "./core/wolai-web-table";

declare const chrome: {
  tabs: {
    get(tabId: number): Promise<{ url?: string; status?: string }>;
    getCurrent(): Promise<{ id?: number }>;
    update(tabId: number, options: { url?: string; active?: boolean }): Promise<unknown>;
  };
  scripting: {
    executeScript(options: { target: { tabId: number }; files: string[] }): Promise<{ result?: WebTableCapture }[]>;
  };
};

const request = document.querySelector<HTMLTextAreaElement>("#request")!;
const start = document.querySelector<HTMLButtonElement>("#start")!;
const download = document.querySelector<HTMLButtonElement>("#download")!;
const status = document.querySelector<HTMLElement>("#status")!;
const title = document.querySelector<HTMLElement>("#title")!;
const setup = document.querySelector<HTMLElement>("#setup")!;
const editor = document.querySelector<HTMLElement>("#editor")!;
const selection = document.querySelector<HTMLElement>("#selection")!;
const requestCount = document.querySelector<HTMLElement>("#request-count")!;
const edit = document.querySelector<HTMLButtonElement>("#edit")!;
const work = document.querySelector<HTMLElement>("#work")!;
const progress = document.querySelector<HTMLProgressElement>("#progress")!;
const counter = document.querySelector<HTMLElement>("#counter")!;
const resultBox = document.querySelector<HTMLElement>("#result")!;
const totalsLabel = document.querySelector<HTMLElement>("#totals")!;
const resultHint = document.querySelector<HTMLElement>("#result-hint")!;
const exportedFile = document.querySelector<HTMLElement>("#exported-file")!;
const savedName = document.querySelector<HTMLElement>("#file-name")!;
const issues = document.querySelector<HTMLDetailsElement>("#issues")!;
const issuesLabel = document.querySelector<HTMLElement>("#issue-count")!;
const errors = document.querySelector<HTMLUListElement>("#failures")!;
const pause = document.querySelector<HTMLButtonElement>("#pause")!;
const source = document.querySelector<HTMLButtonElement>("#source")!;
const back = document.querySelector<HTMLButtonElement>("#back")!;
const actions = document.querySelector<HTMLElement>("#actions")!;
const discardConfirmation = document.querySelector<HTMLElement>("#discard-confirmation")!;
const discardMessage = document.querySelector<HTMLElement>("#discard-message")!;
const keepResults = document.querySelector<HTMLButtonElement>("#keep-results")!;
const discardResults = document.querySelector<HTMLButtonElement>("#discard-results")!;
const issueTemplate = document.querySelector<HTMLTemplateElement>("#issue-template")!;
const tabId = /^#\d+$/.test(location.hash) ? Number(location.hash.slice(1)) : -1;

type Phase = "setup" | "reading" | "paused" | "login" | "ready" | "exporting";
const headings: Record<Exclude<Phase, "ready" | "exporting">, string> = {
  setup: "批量解析表格",
  reading: "正在解析表格",
  paused: "已暂停解析",
  login: "请先登录 wolai",
};
let phase: Phase = "setup";
let next = 0;
let urls: string[] = [];
let staged: TableExport | undefined;
let writer: WebResultWriter | undefined;
let resultHeading = "";
let exportAction = "下载表格文件";
let lastSavedName = "";
let pauseRequested = false;

function feedback(text: string, tone = "") {
  status.textContent = text;
  status.dataset.tone = tone;
}

function setPhase(value: Phase) {
  phase = value;
  discardConfirmation.hidden = true;
  const preparing = value === "setup";
  const resumable = value === "paused" || value === "login";
  const showingResult = value === "ready" || value === "exporting";
  title.textContent = showingResult ? (lastSavedName ? "表格文件已导出" : resultHeading) : headings[value];
  setup.hidden = !preparing;
  work.hidden = value !== "reading" && !resumable;
  resultBox.hidden = !showingResult;
  exportedFile.hidden = !lastSavedName;
  savedName.textContent = lastSavedName;
  resultHint.textContent = (lastSavedName ? "" : "下载后，") + "回到刚才的 Obsidian 窗口，点「导入表格文件」或直接拖入。";
  start.hidden = !preparing && !resumable;
  start.disabled = start.hidden || !urls.length || tabId < 0;
  start.textContent = value === "login" ? "登录后继续解析" : value === "paused" ? "继续解析" : "开始解析表格";
  download.hidden = !showingResult;
  download.textContent = (lastSavedName ? "重新" : "") + exportAction;
  download.disabled = value === "exporting";
  pause.hidden = value !== "reading";
  pause.disabled = false;
  source.hidden = value !== "login";
  source.disabled = back.disabled = false;
  back.hidden = !resumable;
  issues.hidden = preparing || !errors.childElementCount;
  actions.hidden = [start, download, pause, source, back].every(button => button.hidden);
}

function checkRequest(compact: boolean) {
  if (phase !== "setup") return;
  urls = [];
  let message = "";
  if (request.value.trim()) {
    try { urls = readWebTableRequest(request.value); }
    catch (error) { message = error instanceof SyntaxError ? "清单格式有误，请重新复制 Obsidian 中的表格清单。" : (error as Error).message; }
  }
  const valid = urls.length > 0;
  request.setAttribute("aria-invalid", String(!!message));
  start.disabled = !valid || tabId < 0;
  if (tabId < 0) message = "请从 wolai 原表打开浏览器插件，再点「批量解析表格」。";
  feedback(message, message ? "error" : "");
  if (compact && valid) {
    requestCount.textContent = `待解析 ${urls.length} 张表格`;
    editor.hidden = true;
    selection.hidden = false;
    if (!start.disabled) start.focus();
  }
}

request.oninput = () => checkRequest(true);
edit.onclick = () => {
  selection.hidden = true;
  editor.hidden = false;
  request.focus();
  request.select();
};

async function openAndRead(url: string): Promise<WebTableCapture> {
  const tab = await chrome.tabs.get(tabId);
  // Wolai defers rendering some table views while their tab is hidden.
  await chrome.tabs.update(tabId, { active: true, url: tab.url === url ? undefined : url });
  let emptySince: number | undefined;
  for (let attempt = 0; attempt < 40; attempt++) {
    const current = await chrome.tabs.get(tabId);
    // The activeTab grant stays on the original tab as it navigates within wolai.com.
    if (current.status === "complete" && current.url?.startsWith("https://www.wolai.com/") && wolaiTableUrl(current.url) === url) {
      const [{ result } = {}] = await chrome.scripting.executeScript({ target: { tabId }, files: ["reader.js"] });
      if (result?.status === "ready" && new URL(result.table.sourceUrl).href === url) return result;
      if (result?.status === "empty") {
        // The table shell can render before its records arrive.
        emptySince ??= Date.now();
        if (Date.now() - emptySince >= 4000) return result;
      } else {
        emptySince = undefined;
        if (result && result.status !== "ready" && result.status !== "not-a-table") return result;
      }
    }
    await new Promise<void>((resolve) => window.setTimeout(resolve, 450));
  }
  const latest = await chrome.tabs.get(tabId);
  if (emptySince !== undefined) return { status: "empty" };
  return { status: latest.url && wolaiTableUrl(latest.url) === url ? "not-a-table" : "unavailable" };
}

declare function showSaveFilePicker(options: {
  id: string; startIn: string; suggestedName: string; types: { description: string; accept: Record<string, string[]> }[];
}): Promise<FileSystemFileHandle>;

function showIssue(sourceUrl: string, reason: string) {
  // This page runs in the browser extension, where Obsidian's DOM helpers are not available.
  const item = document.importNode(issueTemplate.content, true);
  const link = item.querySelector<HTMLAnchorElement>("a")!;
  link.href = sourceUrl;
  link.textContent = `第 ${next + 1} 张原表`;
  link.title = sourceUrl;
  const detail = item.querySelector("span")!;
  detail.textContent = reason;
  errors.append(item);
  issuesLabel.textContent = `${errors.childElementCount} 张表格需检查`;
  issues.hidden = false;
}

function showProgress() {
  progress.max = urls.length;
  progress.value = next;
  counter.textContent = `${next} / ${urls.length}`;
}

pause.onclick = () => {
  if (phase !== "reading") return;
  pauseRequested = true;
  pause.disabled = true;
  feedback("正在解析当前表格，随后暂停。");
};
source.onclick = async () => {
  try { await chrome.tabs.update(tabId, { active: true }); }
  catch { feedback("原表标签页已关闭。请从 wolai 原表重新打开浏览器插件。", "error"); }
};

async function discardExport() {
  const currentWriter = writer;
  const currentStage = staged;
  writer = staged = undefined;
  await currentWriter?.abort().catch(() => undefined);
  await currentStage?.discard().catch(() => undefined);
}

function resetBatch() {
  next = 0;
  lastSavedName = "";
  errors.replaceChildren();
  issues.open = false;
  setPhase("setup");
}

async function returnToSetup() {
  if ((phase !== "login" && phase !== "paused") || !writer) return;
  discardResults.disabled = keepResults.disabled = true;
  start.disabled = source.disabled = back.disabled = true;
  await discardExport();
  resetBatch();
  feedback("");
  start.focus();
}

back.onclick = async () => {
  if ((phase !== "login" && phase !== "paused") || !writer || back.disabled) return;
  if (!next) return returnToSetup();
  discardMessage.textContent = `返回清单会清除已解析的 ${next} 张表格。是否清除并返回？`;
  discardConfirmation.hidden = false;
  actions.hidden = true;
  discardResults.disabled = keepResults.disabled = false;
  start.disabled = source.disabled = back.disabled = true;
  keepResults.focus();
};
keepResults.onclick = () => {
  if (discardConfirmation.hidden || keepResults.disabled) return;
  setPhase(phase);
  back.focus();
};
discardResults.onclick = async () => {
  if (discardConfirmation.hidden || discardResults.disabled) return;
  await returnToSetup();
};
discardConfirmation.onkeydown = event => {
  if (event.key === "Escape" && !keepResults.disabled) {
    event.preventDefault();
    keepResults.click();
  }
};

start.onclick = async () => {
  if (start.disabled || !["setup", "paused", "login"].includes(phase)) return;
  setPhase("reading");
  pauseRequested = false;
  showProgress();
  feedback("解析时请让批量解析页和 wolai 原表标签页保持打开。");
  let controlTabId: number | undefined;
  try {
    if (!writer) {
      if (typeof showSaveFilePicker !== "function" || !navigator.storage?.getDirectory || !navigator.locks) {
        throw new Error("请在桌面版 Chrome 或 Edge 中打开浏览器插件。");
      }
      staged = await stageTableExport(tabId);
      writer = await WebResultWriter.open(await staged.file.createWritable(), urls);
    }
    controlTabId = (await chrome.tabs.getCurrent()).id;
    while (next < urls.length) {
      const sourceUrl = urls[next];
      let result: WebTableCapture;
      try { result = await openAndRead(sourceUrl); }
      catch {
        // Losing the source tab invalidates the activeTab grant for the entire batch.
        try { await chrome.tabs.get(tabId); }
        catch { throw new Error("原表标签页已关闭。请从 wolai 原表重新打开浏览器插件。"); }
        result = { status: "unavailable" };
      }
      if (result.status === "login") {
        setPhase("login");
        feedback("登录后回到这里继续，已解析的表格会保留。");
        return;
      }
      const failed = await writer.append(result.status === "ready" ? result.table : { sourceUrl, status: result.status });
      if (failed) showIssue(sourceUrl, webTableStatusText(failed.status));
      else if (result.status === "ready" && result.table.layouts?.skipped.length) {
        showIssue(sourceUrl, "未解析的视图：" + result.table.layouts.skipped.join("、"));
      }
      next++;
      showProgress();
      if (pauseRequested && next < urls.length) {
        setPhase("paused");
        feedback("继续后会从下一张表格开始。");
        return;
      }
    }
    pause.disabled = true;
    feedback("正在整理表格文件…");
    const totals = await writer.finish();
    writer = undefined;
    totalsLabel.textContent = totals.failures
      ? `已解析 ${totals.tables} / ${urls.length} 张表格 · ${totals.records} 条记录`
      : `${totals.tables} 张表格 · ${totals.records} 条记录`;
    resultHeading = totals.tables === 0 ? "本批表格未能解析" : errors.childElementCount ? "本批解析结束" : "表格解析完成";
    exportAction = totals.tables ? "下载表格文件" : "下载检查结果";
    setPhase("ready");
    feedback("");
  } catch (error) {
    await discardExport();
    resetBatch();
    const message = error instanceof Error && error.name === "QuotaExceededError" ? "浏览器暂存空间不足。请释放空间后重新解析。"
      : error instanceof Error ? error.message : "表格解析中断。请重试。";
    feedback(message, "error");
  } finally {
    if (controlTabId !== undefined) await chrome.tabs.update(controlTabId, { active: true }).catch(() => undefined);
    if (!writer) staged?.finishReading();
    if (!download.hidden) download.focus();
    else if (!start.hidden && !start.disabled) start.focus();
  }
};

download.onclick = async () => {
  if (phase !== "ready" || !staged) return;
  setPhase("exporting");
  feedback("");
  let destination: FileSystemFileHandle | undefined;
  try {
    const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
    destination = await showSaveFilePicker({
      id: "wolai-web-results", startIn: "downloads", suggestedName: `wolai-表格-${stamp}.wolai.jsonl`,
      types: [{ description: "wolai 表格文件", accept: { "application/x-ndjson": [".jsonl"] } }],
    });
    feedback("正在导出表格文件…");
    const file = await staged.file.getFile();
    await file.stream().pipeTo(await destination.createWritable());
    lastSavedName = destination.name;
    setPhase("ready");
    feedback("");
    title.focus();
  } catch (error) {
    if (error instanceof Error && error.name === "NotFoundError") {
      try { await staged?.file.getFile(); }
      catch {
        await discardExport();
        resetBatch();
        feedback("暂存的表格文件已失效。请重新解析。", "error");
        start.focus();
        return;
      }
    }
    setPhase("ready");
    if (!destination && error instanceof Error && error.name === "AbortError") feedback("已取消保存。解析结果已保留，可以再次下载。");
    else feedback("表格文件导出失败。解析结果已保留，请换一个保存位置重试。", "error");
    download.focus();
  }
};

checkRequest(false);
