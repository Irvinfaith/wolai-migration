export {};

declare const chrome: {
  tabs: {
    query(options: { active: boolean; currentWindow: boolean }): Promise<{ id?: number; url?: string }[]>;
    create(options: { url: string }): Promise<unknown>;
  };
  runtime: { getURL(path: string): string };
};

const batch = document.querySelector<HTMLButtonElement>("#batch")!;
const status = document.querySelector<HTMLElement>("#status")!;
const needSource = "请先在 Obsidian 的导入窗口打开 wolai 原表。";

function feedback(text: string, tone = "") {
  status.textContent = text;
  status.dataset.tone = tone;
}

async function activeSource() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id !== undefined && tab.url?.startsWith("https://www.wolai.com/") ? tab : undefined;
}

async function enableActions() {
  try {
    const tab = await activeSource();
    batch.disabled = !tab;
    if (!tab) feedback(needSource);
  } catch {
    feedback(needSource, "error");
  }
}

batch.onclick = async () => {
  if (batch.disabled) return;
  batch.disabled = true;
  try {
    const tab = await activeSource();
    if (!tab) { feedback(needSource); return; }
    await chrome.tabs.create({ url: chrome.runtime.getURL(`batch.html#${tab.id}`) });
    window.close();
  } catch {
    feedback("批量解析页未能打开，请重试。", "error");
    batch.disabled = false;
  }
};

void enableActions();
