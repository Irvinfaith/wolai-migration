# Wolai Migration

**把 wolai 的页面、附件和多维表格一起迁入 Obsidian，按熟悉的方式接着用。**

Obsidian 的 **Wolai Migration** 导入 HTML ZIP 里的正文、页面层级和附件，并把能匹配的引用转成 Obsidian 内链。配套的 **Chrome / Edge 浏览器插件** 从 wolai 原表读取记录和视图，补充 ZIP 里只有链接的多维表格。把浏览器导出的文件拖回同一个导入窗口，表格会转成 Obsidian Bases，每条记录保存为可编辑的笔记。

迁移后，可以在左侧 **「我的页面」** 按原有层级找笔记，也可以在正文里新建子页面、拖动子页面调整顺序。阅读视图保留分栏、折叠、页面卡片和普通表格。已迁入的多维表格可继续用画廊、看板和时间轴等视图浏览，也可以用导入的表单添加本地记录。

[从这里打开导入窗口](#1-打开导入窗口) · [Obsidian 社区插件页](https://community.obsidian.md/plugins/wolai-migration) · [查看迁移范围](#会迁移什么) · [English summary](#english-summary)

![迁移后的 Obsidian 界面，左侧按原有层级浏览子页面，正文可新建子页面、查看表格和展开折叠内容](./docs/images/import-result.jpg)

## 安装

当前版本支持 **Obsidian 桌面版 1.15.1 或更高**。先打开你要导入到的笔记库。

1. 打开「设置 → 第三方插件 → 浏览」。如果看到「退出受限模式」，先点击它，再进入「浏览」。
2. 搜索 **Wolai Migration**，打开详情，依次点击 **「安装」** 和 **「启用」**。按钮变成「禁用」即表示插件已启用。

![在 Obsidian 社区插件市场搜索 Wolai Migration，安装后点击紫色的启用按钮](./docs/images/enable-plugin.jpg)

<details>
<summary>从 GitHub 手动安装</summary>

1. 在 [GitHub Releases](../../releases/latest) 下载 `wolai-migration-版本号.zip`。
2. 把解压出来的 `wolai-migration` 文件夹放到笔记库的 `.obsidian/plugins/` 目录。
3. 重新打开 Obsidian，在「设置 → 第三方插件」的已安装列表中启用 **Wolai Migration**。

也可以下载单独的 `main.js`、`manifest.json` 和 `styles.css`，放入 `.obsidian/plugins/wolai-migration/`。

</details>

## 三步迁移

### 1. 打开导入窗口

**关闭插件市场和设置窗口，回到笔记库主界面。** 按 **`⌘P`**（macOS）或 **`Ctrl+P`**（Windows、Linux）打开命令面板，搜索 **「一键导入」**，选中 **「一键导入 wolai 笔记」** 并按回车。

![在命令面板搜索并选中「一键导入 wolai 笔记」](./docs/images/open-import-command.jpg)

也可以点左侧功能区的 **下载图标**，或点「我的页面」右上角的「导入」。

### 2. 拖入从 wolai 导出的 ZIP 包

在 wolai 里选「导出 → HTML」，勾选「包含子页面」，把下载的 ZIP 原样拖到「一键导入 wolai 笔记」窗口的虚线框内。也可以点击虚线框选择文件。插件会检查页面、附件和表格。普通表格会随正文一起导入。

如果导出包里的多维表格只有原表链接，窗口会显示待解析的表数。第一次使用时，点 **「下载并安装浏览器插件」**，保存配套 ZIP，按窗口里的步骤加载到 Chrome 或 Edge。

点 **「复制表格清单」**，再点「打开 wolai 原表」。在原表打开浏览器插件，点 **「批量解析表格」**，粘贴清单后开始解析。看到解析结果后点 **「下载表格文件」** 并选择保存位置。回到同一个 Obsidian 窗口，点 **「导入表格文件」** 或直接把文件拖进去。表格全部核对后会和笔记一起写入。已有对应的 `.wolai.jsonl` 时，可以直接和原 ZIP 一起拖入。

![一键导入 wolai 笔记窗口，中间的虚线框可接收 ZIP，也可以点击选择文件](./docs/images/import-zip.jpg)

### 3. 查看导入结果

导入完成后，Obsidian 会自动打开迁移后的根页面。左侧 **「我的页面」** 可以展开目录并打开子页面。完成提示会列出迁移数量和需要核对的内容，点击 **「查看迁移报告」** 可以直接打开明细。

每次迁移都会在当前笔记库下按根页面名称新建目录，遇到同名会自动编号。可以在阅读视图查看迁移后的布局，并在该目录的 `_wolai/迁移报告.md` 查看导入数量和无法转换的引用。

## 会迁移什么

| 内容 | 导入结果 |
| --- | --- |
| 页面、标题、列表、待办、引用 | Markdown 笔记，保留可识别的顺序和层级 |
| 页面卡片、分栏、折叠、普通表格 | 在阅读视图中呈现，包括表格合并单元格和图片位置 |
| 图片、视频、文档和 Excel | 保存 ZIP 中提供的附件，Excel 可在阅读视图预览 |
| 页面和块引用 | 导出包里有目标时生成 Obsidian 内链。目标缺失时保留 wolai 原地址，并列在迁移报告里 |
| 多维表格 | 自动识别原表，使用浏览器插件读取记录和视图，在对应页面生成 Bases，每条记录保存为一篇笔记 |

<details>
<summary>浏览器插件如何解析多维表格？</summary>

导入窗口提供与当前版本配套的浏览器插件 ZIP，也可以在发布页下载 `wolai-migration-browser-helper-版本号.zip`。[GitHub Releases](../../releases/latest)

解压后，在 Chrome 或 Edge 的扩展管理页开启「开发者模式」，用「加载已解压的扩展程序」选择 `browser-helper` 文件夹。[Chrome 安装说明](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked) · [Edge 安装说明](https://learn.microsoft.com/en-us/microsoft-edge/extensions/getting-started/extension-sideloading#locally-installing-and-running-an-extension)

在 Obsidian 启用 **Bases** 核心插件可查看生成的表格。

扩展在已登录的原表标签页中逐表解析，结果暂存在浏览器。支持暂停和继续。解析结束后可以将本批导出为一个 `.wolai.jsonl` 文件。结果页开着时，可以随时重新下载同一批表格。每批最多 1,000 张表，每张最多 10,000 条记录、500,000 个单元格和 32 MiB。Obsidian 会保留已核对的结果，多批文件可以陆续导入。文件与 ZIP 不匹配或文件截断时，可在原窗口重试。

表格、列表、画廊和看板会生成对应的 Bases 视图。日期范围可呈现为时间轴，表单保留字段、必填标记和可读的选项。时间轴和表单由本插件渲染。只有表单可读时，报告会注明本次取得的字段及历史记录情况。原表记录正文和附件以导出包实际提供的内容为准。

遇到无法解析的表或视图时，导入窗口会列出原因，可复制待解析表格的清单并用浏览器插件重试。如果所有表格都已解析，只有部分视图缺失，也可以点「按已解析的视图完成导入」。导入明细保存在迁移报告中。

</details>

<details>
<summary>已经有数据库补充包？</summary>

以前用 wolai-local 做过[数据库补充包](CONTRIBUTING.md#制作可选的-bases-补充包)时，可以在一开始把补充包 ZIP 和原始 HTML ZIP 一起拖入。匹配的表格、记录、记录附件和封面会随笔记导入，剩余的多维表格在同一个窗口继续读取。

</details>

<details>
<summary>导入大文件、取消与重试</summary>

ZIP 上限为 768 MiB，解压总量上限为 1 GiB，单个条目上限为 256 MiB，最多 20,000 个条目。遇到超限可在 wolai 里按子页面分批导出。

取消或写入失败时，插件会尝试清理本次创建的文件，并提示仍需检查的项目。重新选择 ZIP 即可重试。

</details>

## 隐私与反馈

插件在本机处理选中的 ZIP 和表格文件，结果写入当前笔记库。页面导航和 Wolai 阅读样式只应用于插件管理的导入批次。外链图片与封面可以向导出文件记载的地址发起请求，点击保留的网页链接也会打开对应站点。

从 wolai 原表启动浏览器插件并开始解析后，扩展使用浏览器当前的 wolai 登录状态访问清单中的原表。结果暂存在浏览器，用户选择位置后才写入表格文件。

遇到问题可提交 [Issue](../../issues/new/choose)。请附插件版本、Obsidian 版本、操作步骤和已脱敏的最小样例。安全问题使用[私密报告渠道](SECURITY.md)。

欢迎查看 [贡献指南](CONTRIBUTING.md) 和 [更新日志](CHANGELOG.md)。

## English summary

Move Wolai pages, attachments, and database tables into Obsidian through one import workflow. The Obsidian plugin preserves the page hierarchy and layout from the HTML ZIP and converts resolvable links. The companion Chrome or Edge extension reads records and views from Wolai, which the same import window turns into Bases and editable record notes.

After importing, browse the original hierarchy in the sidebar, create and reorder child pages in reading view, and use familiar layouts such as columns, collapsible sections, and page cards. Supported gallery, board, timeline, and form views carry over into Bases.

### Installation

On Obsidian Desktop 1.15.1 or later, open **Settings → Community plugins → Browse**. Search for **Wolai Migration**, then select **Install** and **Enable**. The [installation screenshot](#安装) also shows where to find the Enable button.

### Usage

Export your notes from Wolai as HTML with child pages included and keep the ZIP. Close the plugin browser and Settings to return to your vault. Press **Cmd+P** on macOS or **Ctrl+P** on Windows and Linux, then run **Wolai Migration: 一键导入 wolai 笔记**. The download icon on the left ribbon opens the same dialog. Drop or select the export ZIP. When it contains links to databases, expand **下载并安装浏览器插件** to download the matching browser extension and view the installation steps. Copy the table list and open the Wolai source. Paste the list into the browser extension and start parsing. Download the table file from the results page, then select or drop it in the waiting Obsidian dialog to import the notes and tables together. Obsidian opens the migrated root note and shows its child pages on the left. Use the button in the completion notice to view the migration report. The report is also saved as `_wolai/迁移报告.md` in the new folder. See the [illustrated walkthrough](#三步迁移).

A Wolai link keeps its original address when there is no verified local target. If you already have a table file (`.wolai.jsonl`), drop it with the HTML ZIP to import the matching database records.

Build and test locally with `npm ci`, `npm test`, and `npm run build`. See [Contributing](CONTRIBUTING.md) for fixtures and releases.

## 许可证

[MIT](LICENSE)。第三方组件归属见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
