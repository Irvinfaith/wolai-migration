export interface TableExport {
  file: FileSystemFileHandle;
  finishReading(): void;
  discard(): Promise<void>;
}

const stagePrefix = "wolai-table-export:";

function holdLock(name: string): Promise<(() => void) | undefined> {
  return new Promise((resolve, reject) => {
    void navigator.locks.request(name, { ifAvailable: true }, lock => {
      if (!lock) {
        resolve(undefined);
        return;
      }
      return new Promise<void>(release => { resolve(release); });
    }).catch(reject);
  });
}

/** Keep each result available to its own page after releasing the shared source tab. */
export async function stageTableExport(tabId: number): Promise<TableExport> {
  const finishReading = await holdLock("wolai-table-source:" + tabId);
  if (!finishReading) throw new Error("这个原表标签页已有解析任务。请回到对应的批量解析页面。");
  let releaseFile: (() => void) | undefined;
  try {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle("table-exports", { create: true });
    // Closing a result page releases its lock so a later batch can clean up that file.
    for await (const entry of directory.keys()) {
      if (!/^(?:\d+|batch-[0-9a-f-]{36})\.jsonl$/.test(entry)) continue;
      await navigator.locks.request(stagePrefix + entry, { ifAvailable: true }, async lock => {
        if (lock) await directory.removeEntry(entry).catch(() => undefined);
      });
    }
    const name = "batch-" + crypto.randomUUID() + ".jsonl";
    const release = await holdLock(stagePrefix + name);
    if (!release) throw new Error("未能暂存表格文件，请重试。");
    releaseFile = release;
    const file = await directory.getFileHandle(name, { create: true });
    return {
      file,
      finishReading,
      async discard() {
        try { await directory.removeEntry(name); }
        finally { release(); finishReading(); }
      },
    };
  } catch (error) {
    releaseFile?.();
    finishReading();
    throw error;
  }
}
