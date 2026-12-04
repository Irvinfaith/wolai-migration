# 贡献指南

欢迎提交能用最小导出样例复现的导入问题，以及对解析、显示和跨平台体验的改进。

## 本地开发

开发和 CI 使用 Node.js 22。

```sh
npm ci
npm run lint
npm run check
npm test
npm run build
```

`npm run build` 生成 `main.js`。把它和 `manifest.json`、`styles.css` 一起复制到独立的 Obsidian 测试库，在阅读视图核对导入结果。

`npm run lint` 使用 Obsidian 官方 ESLint 规则，CI 要求零警告。浏览器扩展和注入到 wolai 的代码使用浏览器的 `document`，不能使用仅在 Obsidian 中存在的 `activeDocument`，所以该规则只在对应文件中按运行环境限定。Moment 只提供类型，实际日期 API 由 Obsidian 提供。开发依赖中的 `eslint-plugin-n` 固定使用已移除存在漏洞的旧版 minimatch 的兼容版本。

- `src/main.ts` 协调解压、转换、写入和结果展示。
- `src/import-modal.ts` 提供文件选择、拖放、进度和取消操作。
- `src/core/` 处理 ZIP 校验、页面转换、索引和 Excel 预览，可在 Node.js 环境运行测试。
- `src/renderer.js` 在 Obsidian 中呈现迁移后的页面和交互。

## 复现和测试

测试默认使用代码生成的小型 ZIP。Git 默认忽略 ZIP 文件。真实导出请放在 `tests/local/` 或仓库之外，再显式指定文件。

```sh
WOLAI_ZIP="tests/local/example.zip" npm test
```

提交 Issue 前，请用非敏感内容重建问题。贴出小段原始 HTML、生成内容和预期结果，比整份笔记导出更容易核对。在解析改动的测试里描述输入和预期输出，并注明验证过的系统和 Obsidian 版本。

## 验证浏览器插件的解析流程

运行 `npm run build:browser-helper`，在 Chrome 或 Edge 的扩展管理页加载 `dist/browser-helper`。在测试库启用本地构建的 Obsidian 插件。从「一键导入 wolai 笔记」拖入含多维表格链接的 ZIP。核对窗口给出的表数，点「复制表格清单」和「打开 wolai 原表」。在原表启动浏览器插件的「批量解析表格」，粘贴清单并开始解析。解析结果页显示「下载表格文件」，点击后选择保存位置。取消保存后可从同一页重新下载。将导出的 `.wolai.jsonl` 文件拖回原来的导入窗口，核对同一目录中的笔记、表格和记录数。截断文件应显示错误并保留本次已核对的表格。对照网页表头、原始行 ID 和生成的 Bases。对于滚动加载行的长表，比较网页记录数和迁移报告。使用未登录的浏览器配置打开私有表，可以验证登录后继续解析。

## 制作可选的 Bases 补充包

本地已经有 wolai-local 旧库时，可以用 Python 3.9 或更新版本创建补充包。

```sh
python3 tools/package_bases.py "/path/to/export.zip" "/path/to/old-vault" "/path/to/bases.zip"
```

## 发布

本地开发和测试沿用当前版本号。Obsidian 插件与浏览器插件共用表格清单和结果文件协议，维护在同一仓库。正式发布更新时，同步两个 `manifest.json`、`versions.json`、`package.json`、锁文件和更新日志。发布前运行 `npm run check:release`、`npm run check`、`npm test` 和 `npm run package`。`check:release` 会拦截插件简介包含 `Obsidian`、版本不一致和兼容性映射缺失等配置错误。CI 在 Linux、macOS 和 Windows 运行构建与测试。

初始化 GitHub 仓库后，开启私密漏洞报告，以便 `SECURITY.md` 指向的渠道可以接收报告。 [GitHub 配置说明](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/configure-vulnerability-reporting/configure-for-a-repository)

推送与 `manifest.json` 版本**完全一致**的标签会触发 Release 工作流。标签注释用作发布说明。工作流核对版本和兼容表，运行测试，发布 Obsidian 的三个独立安装文件和便携 ZIP，以及同版本的浏览器插件 ZIP。首次上架在 Obsidian Community 提交仓库。[官方发布文档](https://docs.obsidian.md/plugins/releasing/submit-plugin)

每次发布后，打开 [插件管理页](https://community.obsidian.md/account/plugins/wolai-migration)，点击「Check for new releases」，确认新版本的自动审核完成且没有 Error。再重新打开桌面客户端的社区插件市场，搜索 Wolai Migration，核对版本和安装按钮。GitHub Release 上传成功、社区网页显示新版本，都不能单独作为客户端已可安装的验收结果。[官方审核说明](https://docs.obsidian.md/community-directory/manage-entry)

Release 工作流为三个安装文件和两个 ZIP 生成 GitHub 构建来源证明。下载后可运行 `gh attestation verify main.js --repo Irvinfaith/wolai-migration` 核验。社区客户端只下载三个安装文件；额外 ZIP 分别用于手动安装和浏览器辅助扩展，目录将其列为额外资产属于预期提示。
