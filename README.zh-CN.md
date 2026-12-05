<p align="center">
  <img src="integrations/plugins/folio/assets/icon.png" width="80" alt="Folio">
</p>

<h1 align="center">Folio</h1>

<p align="center"><strong>让人和 Agent 围绕同一份文档工作</strong></p>

<p align="center">本地 Markdown 工作台 · 跨项目查找 · 公式、图与表 · 可审阅的 Agent 修改</p>

<p align="center">
  <a href="#开始使用">开始使用</a> ·
  <a href="#文档工作台">文档工作台</a> ·
  <a href="#文档旁的-agent">Agent</a> ·
  <a href="#分享同步与项目记忆">分享与同步</a> ·
  <a href="#文档与开发">文档</a> ·
  <a href="README.md">English</a>
</p>

![Folio 文档工作台：项目文档、公式与表格](docs/images/workspace.png)

计划、实验记录、技术方案和项目笔记，可能由你写下，也可能来自 Claude Code、Codex，或双方持续协作。Folio 帮你找到这些散落在项目文件夹中的文档，读懂它们，继续编辑，并确认每一次重要修改。

**原文始终是普通 Markdown 文件。** 沿用现有目录、相对资源路径和 Git；基础阅读、编辑和本地搜索无需模型账号，也可离线使用。

## 开始使用

| 平台 | 下载 | 安装方式 |
| --- | --- | --- |
| Windows x64 · 实验测试版 beta.25 | [下载安装程序（.exe）](https://github.com/MemTensor/Folio/releases/download/v0.5.0-beta.25/Folio-0.5.0-beta.25-windows-x64-setup.exe) | 运行安装程序，选择目录并完成安装向导。 |
| macOS Apple Silicon · beta.26 | [下载应用（.zip）](https://github.com/MemTensor/Folio/releases/download/v0.5.0-beta.26/Folio-0.5.0-beta.26-arm64-mac.zip) | 解压后将 `Folio.app` 放入“应用程序”文件夹。 |

[更新记录](CHANGELOG.md) · [下载最新版本](https://github.com/MemTensor/Folio/releases/latest)

**Windows 版处于早期测试阶段。** 尚未完成完整兼容性验证，安装时 Windows 可能提示未知发布者。macOS beta.26 新增结构化数据与轻量 LaTeX 预览、ChatGPT 直接授权，并修复模型列表加载和外部文档打开。

1. **打开文档或项目**：直接打开 `.md` 文件，或选择项目文件夹；常用项目可以置顶。
2. **阅读并继续写作**：在写作、源码和阅读模式之间切换，按需编辑公式、图表和表格。
3. **与 Agent 协作**：连接模型后，在文档旁提问或描述修改要求，审阅后再应用。

界面支持简体中文与英语，点击设置按钮可打开分类设置。macOS 支持 **⌘ ,**，可从 **Folio → 检查更新** 或 **设置 → 关于与更新** 获取新版。Windows 暂未启用应用内自动更新，通过运行新版安装包升级。

> Windows 代码签名、macOS Developer ID 签名与 Apple 公证尚未完成。安装与许可范围见 [更新说明](docs/更新说明.md) 和 [分发说明](docs/开源与分发说明.md)。

## 文档工作台

| 你想做什么 | Folio 如何帮助你 |
| --- | --- |
| 找回某篇文档 | 最近文档、置顶项目、跨项目搜索；同名文件显示所属项目和路径 |
| 浏览一个项目 | 默认展示文档列表，支持名称筛选和排序；需要目录结构时切换文件夹视图 |
| 阅读与写作 | 同一区域切换写作、源码、阅读；支持大纲、主题、专注与打字机模式 |
| 查看文本数据 | 浏览 JSON 结构、JSONL／NDJSON 记录与 CSV／TSV 表格，搜索字段和值，展开记录详情并编辑原文 |
| 处理技术内容 | 预览和编辑 LaTeX 公式、Mermaid 图表、图片与 Markdown 表格；导出 PDF、HTML、Word |
| 接着上次工作 | 启动时恢复标签顺序和当前文档；也可选择全部关闭，或每次退出时询问 |
| 与外部工具共同编辑 | 接收文件变化，保留未保存草稿，比较双方内容并审阅、合并修改 |
| 复制与整理 | 阅读复制可选 Markdown 源码或带格式文本；右键提供格式、路径、重命名与标签操作 |

### 公式、图与表

行内与块级 LaTeX、矩阵、多行对齐、化学式，以及 Mermaid 图表，都可在文档中预览并打开专用编辑器。表格支持增删行列、列对齐和从电子表格粘贴；本地图片沿用相对路径。完整语法见 [公式、图与表样例](examples/公式、图与表.md)。

### JSON 与文本数据

JSON、JSONL／NDJSON、CSV／TSV 和 TXT／LOG 可以与 Markdown 一起打开。JSON 支持折叠结构，JSONL 默认按对话、问答和步骤展开阅读卡片，来源等字段按需查看；记录支持分页、搜索和可选表格展示；点击单元格可查看完整记录。JSONL 中有错误行时，其余记录仍可阅读。CSV／TSV 默认使用首行作为表头，单元格按文本保留。

选择“规整源码”，可按缩进和行号阅读 JSON 源码，并折叠单个对象、数组或全部层级。JSONL 按原始记录分开展示，左侧行号对应原文记录；数字、重复字段和字符串转义保持原样。此视图只读，不会格式化磁盘文件。切换“源码”编辑，再回到“预览”查看结果。预览保留大整数、重复字段和原文件，保存沿用版本检查与历史备份。结构预览上限为 400 万字符、10 万节点和 64 层嵌套，JSONL 最多预览 1 万条记录；表格每页 50 条、最多展示 20 列，其余字段可在详情中查看。16 MB 以内可编辑；更大的数据与文本文件使用按需只读浏览。每页最多读取 256 KiB、50 个物理行，支持字节位置跳转；完整 JSONL 片段保留结构展示，不完整记录和其他大文本格式按原文片段展示。搜索为区分大小写的字面匹配，由用户启动后按 8 MiB 分段推进，可随时取消，五分钟后暂停并可继续。打开时不加载、哈希或索引全文，行号只对应当前片段。导出、发布和项目 iCloud 同步目前适用于 Markdown。

### LaTeX 文档

打开 `.tex`、`.ltx`，可在源码编辑和轻量阅读预览之间切换。预览支持常见标题、段落、加粗与强调、列表、公式和简单 `tabular` 表格；使用段落旁的源码按钮定位编辑，正文仍可选择和复制。不支持的语法保留为源码；引用显示原始键名，不解析参考文献。

预览不编译 PDF、不执行 TeX、不加载宏包或展开文档宏，也不跟随 `\input`／`\include` 读取文件。本地图片沿用项目边界，网络图片遵循现有设置。解析在可取消的线程中进行，并限制内容长度和复杂度；保存继续保留编码、换行和版本校验。

### 保存、审阅与恢复

自动保存、恢复草稿和历史版本共同保护写作过程。外部工具修改同一份文件时，Folio 会检查版本；有本地未保存内容时保留双方修改，交由你审阅。历史版本可恢复到编辑区，确认后再保存。

在 **设置 → 通用 → 启动时恢复标签** 中选择“开启”“关闭”或“每次询问”。退出时可以记住本次选择；关闭标签会保留文档和恢复草稿。

项目保留在原位置。可选的 Codex／Claude Code 项目发现只读取本机项目记录；从文档库移除项目不会删除原文。详细范围见 [使用指南](docs/使用指南.md) 与 [项目与同步](docs/项目与同步.md)。

## 文档旁的 Agent

![Folio Agent：围绕文档对话，审阅修改后再应用](docs/images/agent.png)

在同一个输入框中提问或描述修改。上下文可以是当前草稿、选中文字，或你添加的参考文档。

- **理解文档**：总结、解释、检查结构和论证；空白对话中的建议围绕当前文档生成。
- **找到依据**：按需查找和读取同项目的 Markdown／文本，展开来源并打开原文。
- **核对排版**：支持图片输入的模型可请求当前可见区域的只读预览，检查公式、图表与表格。
- **审阅修改**：先对照原文，再选择接受；接受前保留历史，并可撤销。
- **继续处理**：回复格式或原文定位有误时反馈给模型修正；中断后保留指令，供你重试。

模型与思考强度可在面板中选择。Agent 工具限于文档查找、读取和可见预览；修改经审阅进入编辑器。

### 连接你使用的模型

| 接入方式 | 如何配置 |
| --- | --- |
| ChatGPT 订阅 | 在 Agent 设置中选择“使用 ChatGPT 登录”，通过浏览器授权 Folio；符合条件的账号可通过官方 Responses API 使用订阅额度，无需 CLI 或 API Key |
| OpenAI 兼容 API | 填写服务地址、自己的 API Key 和模型名称；支持图片的模型可另行启用图片输入 |

“使用兼容 API”直接打开 API 配置；已知授权或地址错误可定位到相应输入项。从文档进入设置后，保存或登录完成会返回原对话，保留尚未发送的指令与光标选区。从应用设置进入则返回原分类。

登录页未自动打开时，可以重新打开或复制登录链接。接入、上下文范围和操作说明见 [Agent 文档助手](docs/Agent文档助手.md)。

> 截图使用虚构文档与演示对话。文档建议和对话会将所需上下文发送给你配置的模型服务；可见预览仅在模型调用工具时提供。具体数据范围见 [架构与数据边界](docs/架构与数据边界.md)。

### 与 Claude Code、Codex 协作

独立的 **CLI、skill 和 plugin** 为外部 Agent 提供文档入口：查找文件、读取版本与章节、提交带版本检查的修改。CLI 在桌面窗口关闭后仍可使用。

在源码目录中试用：

```bash
./bin/folio search "公式" --workspace ./examples --json
./bin/folio read "公式、图与表.md" --workspace ./examples --json
./bin/folio library add ./examples --json
./bin/folio library search "实验" --json
```

写入须提供读取时的版本；原文变化后需要重新读取。`read`、`search` 不会自动登记项目，需要长期检索时使用 `library add`。应用随包提供 CLI 运行时，安装方式与协议见 [Agent 接入指南](integrations/README.md)。

## 分享、同步与项目记忆

| 功能 | 使用范围 |
| --- | --- |
| 钉钉在线文档（实验性） | 通过本机已登录的 `dws` 发布或更新，并核对云端版本；正文、表格可编辑，公式与 Mermaid 以图片呈现 |
| iCloud Drive | 按项目开启，包含 Markdown 与引用的本地图片／附件，单文件小于 100 MB；双侧修改冲突由你选择 |
| MemOS（可选） | 配置 API Key 并选择或创建项目知识库，由 Agent 经 CLI／skill 维护文档导航与检索线索 |

这些能力分别启用。MemOS 帮助后续任务找到原文，本地 Markdown 始终是文档来源，日常记忆维护由 Agent 完成。详见 [钉钉集成](docs/钉钉集成说明.md)、[项目与同步](docs/项目与同步.md) 与 [Agent 接入](integrations/README.md)。

## 文档与开发

| 文档 | 内容 |
| --- | --- |
| [使用指南](docs/使用指南.md) | 文档管理、写作、标签恢复、复制、审阅、导出与快捷键 |
| [Agent 文档助手](docs/Agent文档助手.md) | 模型接入、上下文、思考强度、预览与修改审阅 |
| [Agent 接入指南](integrations/README.md) | 独立 CLI、Codex／Claude Code skill 与 plugin |
| [架构与数据边界](docs/架构与数据边界.md) | 代码入口、存储位置与数据传输范围 |
| [开发指南](docs/开发指南.md) | 环境、检查、构建与发布 |
| [第三方组件](THIRD_PARTY_NOTICES.md) | 依赖与授权说明 |

从源码运行需要 macOS Apple Silicon 或 Windows x64、Node.js 22.13+、npm 和仓库访问权限：

```bash
git clone https://github.com/MemTensor/Folio.git
cd Folio
npm ci
node node_modules/electron/install.js
npm run desktop
```

运行 `npm run check` 验证代码与桌面流程，`npm run pack` 构建应用，`npm run dist` 生成 macOS ZIP 或 Windows 安装程序。提交约定见 [参与开发](CONTRIBUTING.md)，安全问题见 [安全说明](SECURITY.md)。

反馈问题时，可从 **设置 → 关于与更新** 或 Agent 设置复制、导出诊断信息。本地日志最多约 1 MB，保留运行事件和错误类别，不记录正文、对话、凭据或登录链接；导出不会自动发送。

## 许可与署名

[Apache-2.0](LICENSE) · © 2026 MemTensor · 作者：Zehao Lin。

[署名说明](NOTICE) · [引用格式](CITATION.cff)

## 路线图

- 多窗口与跨会话阅读位置恢复。
- 跨文件引用、反向链接和相关文档导航。
- 代码签名、Apple 公证、Windows 更新支持及更多平台验证。
