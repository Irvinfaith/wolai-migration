import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { build } from "esbuild";
import { zipSync } from "fflate";

export async function buildBrowserHelper() {
  const options = { bundle: true, platform: "browser", target: "es2022", legalComments: "none", write: false };
  const assets = ["popup.html", "batch.html", "manifest.json", "ui.css"];
  const [pages, reader, staticFiles] = await Promise.all([
    build({
      ...options,
      entryPoints: { popup: "src/browser-helper.ts", batch: "src/browser-batch.ts" },
      outdir: "browser-helper",
    }),
    build({
      ...options,
      stdin: { contents: 'export { captureWolaiWebTable } from "./src/core/wolai-web-views"', resolveDir: process.cwd() },
      format: "iife",
      globalName: "wolaiWebReader",
      outfile: "reader.js",
      // chrome.scripting.executeScript returns the last expression of the injected script.
      footer: { js: "wolaiWebReader.captureWolaiWebTable();" },
    }),
    Promise.all(assets.map(async name => [name, await readFile("browser-helper/" + name)])),
  ]);
  const scripts = [...pages.outputFiles, ...reader.outputFiles].map(file => [basename(file.path), file.contents]);
  return Object.fromEntries([...staticFiles, ...scripts]);
}

export async function packBrowserHelper(files) {
  const archive = Object.fromEntries(Object.entries(files).map(([name, data]) => ["browser-helper/" + name, data]));
  for (const license of ["LICENSE", "THIRD_PARTY_NOTICES.md"]) {
    archive["browser-helper/" + license] = await readFile(license);
  }
  return zipSync(archive, { mtime: new Date(2020, 0, 1) });
}

export async function browserHelperDefine() {
  // Obsidian community installs load main.js, so ship the companion ZIP as a build asset.
  const archive = await packBrowserHelper(await buildBrowserHelper());
  return { WOLAI_BROWSER_HELPER_ZIP: JSON.stringify(Buffer.from(archive).toString("base64")) };
}
