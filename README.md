# Wolai Migration

**把 wolai 整个搬进 Obsidian。页面、附件、多维表格一次导完，打开还是熟悉的样子。**

[安装](#安装) · [迁移步骤](#迁移步骤) · [能迁移什么](#能迁移什么) · [Obsidian 社区插件页](https://community.obsidian.md/plugins/wolai-migration) · [English](#english)

![迁移后的 Obsidian 界面，左侧按原有层级浏览子页面，正文可新建子页面、查看表格和展开折叠内容](./docs/images/import-result.jpg)

## 为什么需要两个插件

wolai 只能导出 HTML，多维表格在导出包里只剩一个链接，记录和视图都拿不到。这个项目用两个插件配合，把缺的那块补齐：

- **Obsidian 插件**读 wolai 导出的 ZIP，还原页面层级、排版和附件，把页面引用、块引用转成 Obsidian 双链。
- **浏览器插件**（Chrome / Edge）在 wolai 原表里批量读出多维表格的记录和视图，存成一个文件交回 Obsidian。

两边的数据在同一个导入窗口里汇合，核对完一起写进笔记库。从导出到打开迁移结果，不用手动整理任何一个文件。

## 导进来以后，还是 wolai 的用法

很多迁移工具只把文字倒过去，排版、层级和表格都散了。Wolai Migration 给导入的内容加了一层 wolai 风格的界面，平时在 wolai 里怎么用，到 Obsidian 里基本照旧：

- **「我的页面」侧栏**：左侧按原来的父子层级展开，点哪页开哪页。
- **子页面照常建**：在正文里点「+ 子页面」新建，拖动就能调整顺序。
- **排版不走样**：分栏、折叠块、页面卡片、带合并单元格的表格和图片位置，在阅读视图里都保留。
- **多维表格接着用**：每张表变成 Obsidian Bases，每条记录是一篇能编辑的笔记。表格、列表、画廊、看板视图一一对应，时间轴和表单也能用，表单可以继续添加新记录。
- **模板按钮**：在页面里放一个按钮，点一下按模板生成新页面。
- **附件就在本地**：图片、视频、文档都存进笔记库，Excel 附件可以直接预览。

## 安装

需要 **Obsidian 桌面版 1.15.1 或更高**。先打开你要导入到的笔记库。

1. 打开「设置 → 第三方插件 → 浏览」。看到「退出受限模式」就先点它。
2. 搜索 **Wolai Migration**，点 **「安装」**，再点 **「启用」**。

![在 Obsidian 社区插件市场搜索 Wolai Migration，安装后点击紫色的启用按钮](./docs/images/enable-plugin.jpg)

浏览器插件不用提前装。导入时如果用到，窗口里会给出下载按钮和安装步骤。

<details>
<summary>从 GitHub 手动安装</summary>

1. 在 [GitHub Releases](../../releases/latest) 下载 `wolai-migration-版本号.zip`。
2. 把解压出来的 `wolai-migration` 文件夹放到笔记库的 `.obsidian/plugins/` 目录。
3. 重新打开 Obsidian，在「设置 → 第三方插件」的已安装列表中启用 **Wolai Migration**。

也可以只下载 `main.js`、`manifest.json` 和 `styles.css`，放进 `.obsidian/plugins/wolai-migration/`。

</details>

## 迁移步骤

### 1. 从 wolai 导出

在 wolai 里选「导出 → HTML」，勾上「包含子页面」，下载 ZIP，不用解压。

### 2. 拖进 Obsidian

回到笔记库主界面，按 **`⌘P`**（macOS）或 **`Ctrl+P`**（Windows、Linux），搜索 **「一键导入」**，回车打开「一键导入 wolai 笔记」。左侧功能区的下载图标、「我的页面」右上角的「导入」也能打开同一个窗口。

![在命令面板搜索并选中「一键导入 wolai 笔记」](./docs/images/open-import-command.jpg)

把 ZIP 拖进虚线框，或者点虚线框选文件。没有多维表格的话，到这一步就导完了。

![一键导入 wolai 笔记窗口，中间的虚线框可接收 ZIP，也可以点击选择文件](./docs/images/import-zip.jpg)

### 3. 用浏览器插件补上多维表格

导出包里有多维表格时，窗口会显示还有几张表要解析。

1. 第一次用，点 **「下载并安装浏览器插件」**，按窗口里的步骤加载到 Chrome 或 Edge。

   ![展开下载并安装浏览器插件，保存 ZIP 并按窗口中的步骤加载扩展](./docs/images/browser-helper-install.png)

2. 点 **「复制表格清单」**，再点 **「打开 wolai 原表」**。
3. 在原表页面打开浏览器插件，点 **「批量解析表格」**，粘贴清单，开始解析。

   ![浏览器插件弹窗里的批量解析表格按钮](./docs/images/browser-helper-popup.png)

   ![粘贴清单后核对待解析表数，再点开始解析表格](./docs/images/browser-parse-start.png)

4. 解析完点 **「下载表格文件」**，把得到的 `.wolai.jsonl` 拖回刚才的 Obsidian 窗口。

   ![解析完成后核对表格和记录数，再点下载表格文件](./docs/images/browser-download-result.png)

   ![回到同一个 Obsidian 窗口，把文件拖到导入表格文件区域](./docs/images/import-table-file.png)

表格核对通过后，会和页面、附件一起写入。

### 4. 打开就能用

导入完成后，Obsidian 自动打开迁移后的根页面，左侧「我的页面」里能看到全部子页面。

每次导入都会按根页面名称新建一个目录，重名自动编号。完成提示里可以点 **「查看迁移报告」**，报告也存在该目录的 `_wolai/迁移报告.md`，写明导入了多少内容、哪些引用没能转换。

![导入完成提示显示页面、附件、Bases 表格和记录数，下面可以点查看迁移报告](./docs/images/import-complete.png)

## 能迁移什么

| wolai 里的内容 | 到 Obsidian 以后 |
| --- | --- |
| 页面、标题、列表、待办、引用 | Markdown 笔记，保留顺序和层级 |
| 页面卡片、分栏、折叠、普通表格 | 阅读视图里按原样呈现，包括合并单元格和图片位置 |
| 图片、视频、文档、Excel | 存为本地附件，Excel 可在阅读视图预览 |
| 页面引用、块引用 | 目标在导出包里时转成 Obsidian 内链；找不到的保留 wolai 原地址，并列进迁移报告 |
| 多维表格 | 生成 Bases，每条记录一篇笔记；表格、列表、画廊、看板、时间轴、表单视图都能用 |

<details>
<summary>多维表格解析的细节</summary>

浏览器插件也可以在 [GitHub Releases](../../releases/latest) 下载 `wolai-migration-browser-helper-版本号.zip`。解压后在 Chrome 或 Edge 的扩展管理页打开「开发者模式」，用「加载已解压的扩展程序」选中 `browser-helper` 文件夹。参考 [Chrome 说明](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)、[Edge 说明](https://learn.microsoft.com/en-us/microsoft-edge/extensions/getting-started/extension-sideloading#locally-installing-and-running-an-extension)。

查看生成的表格需要在 Obsidian 里启用 **Bases** 核心插件。

浏览器插件在已登录的原表标签页里逐张解析，可以暂停、继续，结果页开着时可以重新下载。每批最多 1,000 张表，每张最多 10,000 条记录、500,000 个单元格和 32 MiB。表多的话分几批解析，Obsidian 会记住已核对的表，文件可以陆续拖进去。

日期范围会呈现为时间轴，表单保留字段、必填标记和选项，这两种视图由本插件渲染。记录正文和附件以导出包里实际提供的为准。

有表或视图解析失败时，窗口会列出原因，可以复制剩下的清单重试。如果表都解析好了、只缺部分视图，也可以点「按已解析的视图完成导入」。

以前用 wolai-local 做过[数据库补充包](CONTRIBUTING.md#制作可选的-bases-补充包)的，可以把补充包 ZIP 和 HTML ZIP 一起拖进去。手上已经有 `.wolai.jsonl` 的，同样可以和 ZIP 一起拖入。

</details>

<details>
<summary>大文件、取消与重试</summary>

ZIP 上限 768 MiB，解压后总量上限 1 GiB，单个文件上限 256 MiB，最多 20,000 个文件。超了就在 wolai 里按子页面分批导出。

取消或写入失败时，插件会尽量清理本次创建的文件，并提示还要检查哪些。重新选择 ZIP 就能重试。

</details>

## 隐私

ZIP 和表格文件都在本机处理，结果只写进当前笔记库。wolai 风格的导航和阅读样式只作用于插件导入的目录，不影响你其他的笔记。

浏览器插件用你当前的 wolai 登录状态读取清单里的原表，结果先存在浏览器里，你选好保存位置后才写成文件。外链图片和封面会向导出文件里记录的地址请求。

## 反馈

遇到问题请提 [Issue](../../issues/new/choose)，附上插件版本、Obsidian 版本、操作步骤和脱敏后的小样例。安全问题请走[私密报告渠道](SECURITY.md)。

想参与开发可以看 [贡献指南](CONTRIBUTING.md)，版本变化见 [更新日志](CHANGELOG.md)。

## English

Wolai Migration moves your whole Wolai workspace into Obsidian: pages, attachments, and databases.

Wolai's HTML export leaves databases as bare links. This project pairs an Obsidian plugin with a Chrome / Edge extension to fill that gap. The Obsidian plugin imports the HTML ZIP, keeping the page tree, layout, and attachments, and turns page and block references into Obsidian links. The browser extension reads database records and views straight from Wolai and hands them back to the same import dialog, which writes everything to your vault in one go.

After import, things still work the Wolai way. A **My Pages** sidebar shows the original hierarchy. You can add child pages from inside a note and drag to reorder them. Columns, toggles, page cards, and merged-cell tables render in reading view. Databases become Obsidian Bases with one editable note per record, including table, list, gallery, board, timeline, and form views. Template buttons create new pages from a template.

**Install:** On Obsidian Desktop 1.15.1+, open **Settings → Community plugins → Browse**, search **Wolai Migration**, then **Install** and **Enable**.

**Use:**

1. In Wolai, export as HTML with child pages included.
2. In Obsidian, press **Cmd/Ctrl+P** and run **Wolai Migration: 一键导入 wolai 笔记**. Drop the ZIP into the dialog.
3. If the export has databases, follow the dialog to install the browser extension, copy the table list, parse it on the Wolai page, and drop the resulting `.wolai.jsonl` back into the dialog.
4. Obsidian opens the migrated root page. The migration report is saved at `_wolai/迁移报告.md`.

Develop with `npm ci`, `npm test`, and `npm run build`. See [Contributing](CONTRIBUTING.md).

## 许可证

[MIT](LICENSE)。第三方组件见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
