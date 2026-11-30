import { mkdir, writeFile } from "node:fs/promises";
import { buildBrowserHelper, packBrowserHelper } from "./browser-helper-build.mjs";

const files = await buildBrowserHelper();
await mkdir("dist/browser-helper", { recursive: true });
await Promise.all(Object.entries(files).map(([name, data]) => writeFile("dist/browser-helper/" + name, data)));
await writeFile("dist/wolai-migration-browser-helper.zip", await packBrowserHelper(files));
