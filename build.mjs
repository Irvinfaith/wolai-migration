import { build } from "esbuild";
import { browserHelperDefine } from "./scripts/browser-helper-build.mjs";

await build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian", "electron"],
  format: "cjs",
  platform: "browser",
  target: "es2022",
  outfile: "main.js",
  define: await browserHelperDefine(),
  legalComments: "none",
  logLevel: "info",
});
