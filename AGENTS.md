## ⛔ 每次会话必须加载 karpathy-guidelines skill（硬性规则）

**任何一次会话开始时，在动代码之前，必须先读取并遵守 `karpathy-guidelines` skill。**

- skill 文件：全局 `karpathy-guidelines` skill，也可用 `/skill:karpathy-guidelines` 强制加载
- 触发条件：本仓库内**所有**写代码、改代码、审阅/重构代码的任务，包括看起来“只是改一行”的小改动
- 加载后按其四条准则执行：先想再写（显式说明假设、有歧义就问）、最简单方案（不做投机性设计）、外科手术式改动（只碰必须碰的行）、给出可验证的成功标准
- 例外：纯问答、纯信息查询、纯命令执行（如 `ls`、`git status`）可不加载；但只要涉及产出或修改代码就必须加载

## Architecture Overview

Koodo Reader 是一个跨平台电子书阅读器（Electron + Vite + React 19 + Zustand）。

### 四层架构

| 层              | 位置                                  | 职责                                                    |
| --------------- | ------------------------------------- | ------------------------------------------------------- |
| Electron 主进程 | `main.js`                             | IPC handlers, SQLite (better-sqlite3), 云同步, 原生集成 |
| React 渲染进程  | `src/`                                | UI, Zustand 状态管理, 书籍渲染                          |
| 阅读引擎        | `src/assets/lib/kookit-extra.min.mjs` | 预构建 ESM（源码仓库 `kookit-extra`，本地路径由开发环境决定） — 书籍解析、SQL、同步工具 |
| Go HTTP 服务    | `httpserver/`                         | 可选的 KOReader / OPDS 集成                             |

## 修改 `src/assets/lib/` 中的库

这些文件是**混淆/压缩后的构建产物，不要直接阅读或手改**，源码在本地仓库：

| 产物                         | 源码仓库                 | 入口                                               |
| ---------------------------- | ------------------------ | -------------------------------------------------- |
| `kookit.min.js`              | [`koodo-reader/kookit`](https://github.com/koodo-reader/kookit) | `src/index.ts`                                     |
| `kookit-extra.min.mjs`       | `kookit-extra` 源码仓库（本地路径由开发环境决定） | `src/index.ts`（Electron 主进程）                  |
| `kookit-extra-browser.min.js` | `kookit-extra` 源码仓库（本地路径由开发环境决定） | `src/browser.ts`（渲染进程/网页）                  |

- 需要改库的行为（解析、MIME、SQL、同步等通用能力）时，**改源码仓库 → `yarn build` → 产物自动写回本仓库**，不要在调用方另写一份逻辑兜底。
- 动手前先读 `kookit-extra` 仓库中 `AGENTS.md` 的 "Build output — important"：`yarn build` 会写三个仓库（含 `koodo-reader-expo` / `koodo-reader-hmos`）。只想重建单个 bundle 时，临时把 rollup 输出路径改到临时目录再拷贝。
- 重建前先校验源码与仓内产物同步：把 HEAD 源码构建到临时目录，与现有文件**逐字节比对**；不一致就停下确认，别把漂移一起带进来。
- 产物是压缩文件，diff 不可评审：提交说明里写清源码侧改动（最好附带源码仓库的 commit）。
- 只有调用方特有、不影响其他平台的行为，才允许在 `koodo-reader` 侧处理。

## 关键 IPC 通道

- `open-book` / `new-tab` / `exit-tab` — 窗口生命周期
- `database-command` — 数据库操作（所有数据库操作必须通过此通道）
- `cloud-upload` / `cloud-download` — 云同步
- `before-reader-close` → `reader-close-ready` — 阅读器两阶段关闭

### 新增 IPC 通道

`window.electronAPI.invoke` **不是透传**。`preload.js` 顶部有 `INVOKE_CHANNELS` / `SEND_CHANNELS` / `SEND_SYNC_CHANNELS` / `EVENT_CHANNELS` 白名单，未登记的通道会被 `assertChannel` 拦截并抛出 `IPC channel is not allowed`。

新增通道必须同时改：

- `main.js` 中对应的 `ipcMain.handle` / `ipcMain.on`
- `preload.js` 中对应的白名单
- `src/react-app-env.d.ts` 中的类型（如需要）

不要因为“`preload.js` 已暴露通用 `invoke`”就认为无需修改，也不要只凭历史总结判断现有实现；动手前必须读取 `preload.js` 顶部的白名单确认。

### Zustand Store

唯一状态源是 `src/store/useAppStore.ts`，保留 8 个命名空间：

`manager`, `book`, `reader`, `progressPanel`, `viewArea`, `sidebar`, `backupPage`, `collection`

组件使用字段级 selector，禁止整 store 订阅：

```ts
const books = useAppStore((s) => s.manager.books);
const handleFetchBooks = useAppStore((s) => s.handleFetchBooks);
```

非组件代码使用 `useAppStore.getState().handleXxx()`。不再使用 `connect` / `mapStateToProps` / `src/store/actions` / `src/store/reducers`。

### State 类型

`AppState` 定义在 `src/store/useAppStore.ts`。不要新增 CRA / Redux 时代的 `stateType` 导入。

### Container 模式

`index.tsx` 仅做 `export { default } from "./component";`；`component.tsx` 是函数组件，使用 hooks 读取状态、翻译和路由；组件自身 Props / State 直接定义在 `component.tsx`，跨文件共享的类型放在同目录 `types.ts`。新增组件一律使用函数组件 + hooks，不要新增 `connect` / `withRouter` / `withTranslation`。

### 页面路由

使用 `react-router-dom` v7（`HashRouter` + `Routes` + `Route element`）。

- `/manager/*` — 主界面（书库、笔记、回收站等）
- `/epub/*`, `/pdf/*`, `/mobi/*`, `/txt/*`, `/md/*` 等格式路径 — 阅读器
- `/login`, `/stats`
- `/` — 重定向入口

注意：v7 默认精确匹配，带子路径的路由必须使用 `/*` 通配符。

### 支持的电子书格式

EPUB, PDF, MOBI, AZW3, AZW, TXT, FB2, UMD, CBR/CBZ/CBT/CB7, PPTX/PPT, XPS/OXPS, DJVU/DJV, OFD, MD, DOCX/DOC, RTF, CAJ, HTML/XML/XHTML/MHTML/HTM

## 常用命令

```bash
# 安装依赖（初次）
yarn

# 桌面开发模式（Electron + React 热重载）
yarn dev

# Web 开发模式（仅浏览器）
yarn start

# 构建生产版本
yarn build

# 类型检查
yarn typecheck

# 单元测试（Vitest）
yarn test

# 监听模式
yarn test:watch

# 分析产物体积
yarn analyze

# 打包分发
yarn release

# 重新编译原生模块
yarn rebuild
```

## 漫画书架

- 左侧“我的漫画”使用 `manga` 路由，只筛选漫画书，不改变全部图书、收藏和书架的数据。
- 漫画不根据书名、路径或文件格式自动归类，避免把小说误收进漫画书架。
- 书籍右键菜单和批量选择工具栏支持手动加入或移出漫画列表。
- 漫画分类配置保存在 `mangaBooks` 列表中。后续增加可靠的 EPUB 元数据识别时，仍要保留手动分类入口。
- 目录切换时刷新共享书籍列表。`BookList` 在路由切换期间保持挂载，不能依赖重新挂载触发查询。

## 漫画分镜任务

- 分镜切分状态由 `useComicTaskStore` 按书籍 key 管理，与 `books` 主记录分离。
- 书卡、列表、右键菜单、批量选择工具栏和任务抽屉共享同一份任务状态。任务入口位于“我的漫画”页面的列表头部，进行中的排队和切分任务会显示数量标记。
- 任务界面支持排队、切分中、完成、失败和取消状态。`comicTaskRunner` 在渲染进程提取本地漫画页面，通过 `comic-segment-page` IPC 发送给 Electron 主进程，主进程调用 Windows 的 `koma-layout-worker.exe` 或 macOS 的 `koma-layout-worker`，渲染进程根据 IPC 结果更新页数进度和错误信息。
- 切分结果保存在 Electron 应用数据目录的 `comic-segmentation/<bookKey>/manifest.json` 中，页面图片只在 worker 处理期间写入临时目录。
- `assets/koma-core/` 为本地缓存，不提交到 Git。开发时用 `yarn setup:koma` 准备资源。打包时由 `beforePack` 按目标平台和架构下载并校验，按 `win.extraResources` 或 `mac.extraResources` 的文件清单提取和打包。升级时更新 `scripts/setup-koma.js` 中对应平台的版本和 SHA-256，并核对压缩包目录和文件清单。
- Windows x64 使用 `koma-core` v0.1.6（DirectML），macOS ARM64 使用 v0.1.5（macOS 13.4 起，Core ML，缓存于 `assets/koma-core/darwin-arm64/`）。两者均支持 CPU 回退，通过 JSON Lines 协议复用 worker 进程。Intel Mac 和 Linux 不打包分镜内核。
- 切分期间 manifest 由 Electron 主进程按书籍保存在内存中，页面结果按索引合并并防抖写回磁盘，完成或取消时强制刷盘。
- 每次执行和重试都会生成新的 `runId`，主进程只接受当前 `runId` 的页面、完成和取消消息，旧任务的迟到 IPC 会被丢弃。
- 切分启动前逐页检查原始 rendition，每页必须恰好提供一张图片；检查失败时不启动 worker，也不写入部分 manifest。
- 切分任务在页面完成后再次检查取消状态，失败时释放主进程 worker；切分 rendition 使用独立的隐藏 iframe，可与原书阅读器同时运行。按分镜阅读仍只在任务完成后启用。
- 不同书籍任务仍按队列串行执行；单本任务在独立的隐藏 iframe 容器中按顺序提取图片，再让 `koma-core` worker 按总显存每约 2GB 分配 1 路并发，无法检测时使用 2 路，最多 8 路；`KOODO_COMIC_CONCURRENCY` 可覆盖自动值。

## 漫画分镜阅读

- 切分完成的漫画默认启用按分镜阅读，开关状态按书籍保存在 `comicPanelReadingDisabledBooks`。
- `ComicPanelReader` 通过本地 IPC 读取分镜 manifest，并通过原始 EPUB/MOBI 的 rendition 按页读取页面图片，按当前页逐步叠加渲染分镜。
- 分镜云端同步只上传每本书的 `manifest.json`，页面图片是切分期间的临时文件，不参与云端同步。
- manifest 通过 `updated_at` 时间戳比较本地与云端版本，较新的已完成版本覆盖较旧版本，旧 manifest 没有时间戳时使用本地文件修改时间兼容。
- 分镜阅读顺序由 `koma-core` 提供。主进程将原始 `panels` 和 `body.reading_order` 一起保存到 manifest 的对应页。阅读器校验并应用从零开始的索引数组，不自行推算顺序。默认使用 `rtl`，按书籍保存在 `comicPanelReadingLTRBooks` 中的书使用 `ltr`。
- 旧分镜缺少阅读顺序时不自动补算。可在 Windows 上使用 v0.1.6 重新切分，生成并保存双向索引。macOS v0.1.5 不能生成顺序，可以读取同步来的索引。索引不可用或无效时保留原数组顺序。
- `next` / `prev` 先在当前页面追加或收回分镜，当前页完成后才进入上一页或下一页；分镜阅读按原书页索引写入整体百分比，重新打开页面时从当前页第一个分镜开始；未完成切分的漫画点击开关会提示先切分。
- 分镜阅读翻页时，页面图片必须与当前页索引匹配；新页图片加载期间保持分镜阅读层覆盖，避免旧页或底层阅读页闪现。

## Koodo-koma 品牌与共享数据

- Electron 显示名称为 `Koodo-koma Reader`，应用 ID 使用 `xyz.960960.koodo.koma`，与官方 Koodo 的 Windows 安装身份分开。
- `main.js` 在创建 `electron-store` 前将 `userData` 固定到 `%APPDATA%/koodo-koma-reader`，自定义构建与官方版本分开保存数据库、设置、缓存和漫画切分结果。
- Windows NSIS 安装器允许用户选择程序安装目录；程序数据仍保存到独立的 `%APPDATA%/koodo-koma-reader`，不写入安装目录。
- Windows 图标使用 `assets/icons/icon.ico`，对应 PNG 资源位于 `assets/icons/` 和 `public/`。侧栏左上角使用原版 Koodo 手写字标，保留深浅色和 Pro 版本。
- `kookit-extra-browser.min.js` 当前内置的是测试云地址。由于 `kookit-extra` 源码不在本仓库，`src/utils/request/user.ts`、`reader.ts` 和 `thirdparty.ts` 在创建请求对象后将其 `baseUrl` 切换到正式云端，以保持登录、会员、阅读服务和第三方请求使用正式环境。

## Windows 自动更新与发布

- Koodo-koma 独立使用 `package.json` 的 `version`，从 0.1.0 起。登录接口使用 `koodoVersion` 表示上游兼容版本。旧 2.5.1 测试包需要手动安装一次新版。
- 仅 Windows x64 NSIS 安装版启用 `electron-updater`，更新来源固定为 `KNICEX/koodo-koma` 的 GitHub Releases。启动时按通知设置检查，也可以从「设置 → 关于」手动检查。默认正式版，开发频道同时接受 beta 预发布。下载和重启安装分别确认，普通退出不安装。
- 主进程处理 `check-app-update`、`update-win-app`、`cancel-download-app`、`install-app-update`，只接受主窗口顶层页面请求。下载目标由更新元数据决定，渲染进程不能传入下载地址或可执行路径。安装包文件名必须为 `Koodo-koma-Reader-<version>-x64.exe`。
- `.github/workflows/release-windows.yml` 仅手动触发。选择分支时只上传 Windows x64 测试安装包到 Actions Artifacts。发布须经用户授权，先推送与 `version` 匹配的 `vX.Y.Z` 或 `vX.Y.Z-beta.N` 标签，再以该标签手动运行工作流，例如 `gh workflow run release-windows.yml --ref v0.1.1`。建议用附注标签写更新日志。工作流运行测试并验证安装包、内核和更新源，然后一起发布 exe、blockmap 和 `latest.yml` 或 `beta.yml`。本地用 `yarn release --win nsis --x64 --publish never` 构建，用 `node scripts/verify-windows-release.js dist` 校验。

## 开发规范

- **不要主动提交代码**：修改完代码后，只展示改动内容和说明，由用户自行决定是否提交。除非用户明确要求提交，否则不要执行 `git commit`、`git push` 等操作。
- **写新代码前先查现有实现**：动手前先在当前文件和代码库中搜索同类逻辑（事件监听、工具函数、ref 模式等），优先复用而不是新增。例如已有节流的 window `mousemove` 监听时，不要为同一事件再挂第二个监听器，而是把新逻辑合并进现有 handler。
- **不要随意新建工具文件**：除非这个功能需要至少 3 个函数，否则不要在 `src/utils/` 文件夹下单独创建一个工具类文件，一律写到 `src/utils/common.ts` 中。
- **高频事件必须节流**：`mousemove` / `scroll` / `resize` 等事件统一使用 `src/utils/common.ts` 的 `throttle`（leading + trailing，鼠标停下后最后位置仍会处理）；handler 内避免每次触发都重置定时器或 setState，重复的状态更新应先用 ref 判断值是否变化。
- 用户可见文本必须使用 `react-i18next` 的 `useTranslation()` + `t("key")`，不得硬编码
- TypeScript 避免 `any`；组件局部 Props / State 定义在 `component.tsx`，跨文件共享类型放在同目录 `types.ts`
- 状态统一使用 `useAppStore` 字段级 selector；禁止新增 Redux / connect 相关代码
- 翻译统一使用 `useTranslation`；路由统一使用 `useNavigate` / `useLocation`，禁止新增 `withTranslation` / `withRouter` HOC
- 组件 CSS 必须在 `component.tsx` 或 `index.tsx` 中显式导入，不要依赖其他路由文件的副作用导入
- 不要从渲染进程直接操作 SQLite，所有数据库操作通过 `database-command` IPC
- 新增 i18n key 需在 `src/assets/locales/en.json` 中添加
- Reader 工具函数（`src/utils/reader/`）会影响 iframe 中书籍渲染，修改后需手动回归测试
- 添加窗口打开通道时需遵循 `new-tab` → `WebContentsView` / `open-book` → `BrowserWindow` 模式
- 所有 IPC 参数需校验后再执行文件系统/数据库/Shell 操作
- 不要将令牌、密码或完整书籍路径记录到 info 级别日志
- 单元测试使用 Vitest（`src/**/*.test.ts`）；E2E 后续使用 Playwright

## 项目结构

```
.
├── main.js                 # Electron 主进程
├── httpserver/             # Go HTTP 服务 (KOReader/OPDS)
├── public/                 # 静态资源 + WASM 库 (7z, unrar, pdfjs)
├── index.html              # Vite HTML 入口
├── vite.config.mts         # Vite 配置
├── vitest.config.ts        # Vitest 配置
├── src/
│   ├── assets/
│   │   ├── lib/            # 阅读引擎 (kookit-extra.min.mjs) + 类型定义
│   │   ├── locales/        # 多语言翻译 JSON (40+ 语言)
│   │   ├── styles/         # 全局 CSS
│   │   └── images/         # 图片资源
│   ├── components/         # 可复用 UI 组件 (函数组件)
│   ├── constants/          # 常量定义
│   ├── containers/         # 容器组件 (函数组件 + hooks)
│   │   ├── lists/          # 列表 (bookList, cardList, noteList, navList, contentList)
│   │   ├── panels/         # 面板 (navigationPanel, operationPanel, progressPanel, settingPanel)
│   │   ├── settings/       # 设置页面各选项卡
│   │   ├── sidebar/        # 侧边栏
│   │   └── viewer/         # 书籍阅读视图
│   ├── models/             # 数据模型 (Book, Bookmark, Note, HtmlBook, Plugin)
│   ├── pages/              # 页面级组件 (manager, reader, login, redirect, stats)
│   ├── router/             # React Router v7 路由配置
│   ├── store/              # Zustand (useAppStore.ts)
│   └── utils/              # 工具函数
│       ├── file/           # 文件操作 (bookUtil, coverUtil, fontUtil, sqlUtil, export, backup, restore)
│       ├── reader/         # 阅读器逻辑 (highlightUtil, noteUtil, styleUtil, ttsUtil, themeUtil, etc.)
│       ├── request/        # HTTP 请求
│       └── storage/        # 存储服务 (databaseService, syncService)
├── scripts/                # 构建脚本
└── assets/                 # 构建资源 (图标、安装配置)
```
