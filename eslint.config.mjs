import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";

export default defineConfig([
  globalIgnores(["node_modules/**", "dist/**", "release/**", "main.js", "**/*.mjs", "tests/**", "tools/**"]),
  ...obsidianmd.configs.recommended,
  {
    files: ["src/**/*.ts"],
    languageOptions: {
      parserOptions: { projectService: true },
    },
  },
  {
    // These entry points execute in Chrome/Edge or are injected into Wolai.
    // Obsidian's activeDocument does not exist there; keep the page's document.
    files: ["src/browser-batch.ts", "src/browser-helper.ts", "src/core/wolai-web-views.ts"],
    rules: { "obsidianmd/prefer-active-doc": "off" },
  },
  {
    files: ["package.json"],
    rules: {
      // Only Moment's types are imported. The runtime comes from Obsidian,
      // preserving its date formats without bundling another date library.
      "depend/ban-dependencies": ["error", {
        presets: ["native", "microutilities", "preferred"], allowed: ["moment"],
      }],
    },
  },
]);
