declare const WOLAI_BROWSER_HELPER_ZIP: string;

declare function showSaveFilePicker(options: {
  suggestedName: string;
  startIn: string;
  types: { description: string; accept: Record<string, string[]> }[];
}): Promise<FileSystemFileHandle>;

const archiveName = "wolai-migration-browser-helper.zip";

export function addBrowserInstallGuide(parent: HTMLElement) {
  const guide = parent.createEl("details", { cls: "wolai-disclosure wolai-browser-install" });
  guide.createEl("summary", { text: "下载并安装浏览器插件" });
  const download = guide.createEl("button", { type: "button", text: "下载浏览器插件 ZIP" });
  const status = guide.createDiv({ cls: "wolai-picker-hint", attr: { role: "status" } });
  const steps = guide.createEl("ol", { cls: "wolai-picker-hint" });
  const unpack = steps.createEl("li", { text: "解压 ZIP，得到 " });
  unpack.createEl("code", { text: "browser-helper" });
  unpack.append(" 文件夹。");
  const extensions = steps.createEl("li", { text: "在 Chrome 打开 " });
  extensions.createEl("code", { text: "chrome://extensions" });
  extensions.append("，或在 Edge 打开 ");
  extensions.createEl("code", { text: "edge://extensions" });
  extensions.append("。");
  steps.createEl("li", { text: "开启「开发者模式」，点「加载已解压的扩展程序」（Edge 为「加载解压缩的扩展」），选择解压后的文件夹。" });
  guide.createDiv({ cls: "wolai-picker-hint", text: "装好后，在 wolai 原表的浏览器扩展菜单里打开 Wolai Migration Browser Helper。" });

  download.onclick = async () => {
    if (download.disabled) return;
    download.disabled = true;
    status.setText("");
    status.dataset.tone = "";
    try {
      const bytes = Uint8Array.from(atob(WOLAI_BROWSER_HELPER_ZIP), character => character.charCodeAt(0));
      const zip = new Blob([bytes], { type: "application/zip" });
      if (typeof showSaveFilePicker === "function") {
        const file = await showSaveFilePicker({
          suggestedName: archiveName, startIn: "downloads",
          types: [{ description: "浏览器插件 ZIP", accept: { "application/zip": [".zip"] } }],
        });
        await zip.stream().pipeTo(await file.createWritable());
        status.setText("安装包已保存。");
      } else {
        const url = URL.createObjectURL(zip);
        const link = guide.createEl("a", { href: url, attr: { download: archiveName, hidden: "" } });
        try { link.click(); }
        finally {
          link.remove();
          window.setTimeout(() => URL.revokeObjectURL(url), 5000);
        }
        status.setText("已开始下载安装包。");
      }
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) {
        status.dataset.tone = "error";
        status.setText("安装包未能保存，请重试或选择其他位置。");
      }
    } finally {
      download.disabled = false;
    }
  };
}
