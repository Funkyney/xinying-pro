# 心影 PRO：已选开源 UI 的真实接入台账

日期：2026-12-13。范围为当前 Electron 真实产品代码，不是独立原型。以下六行对应用户确认的七个项目；Base UI 是 Liqui registry 的基础依赖，不是另加一套菜单／视觉框架。

## 六行选型与真实调用

| 已选项目／根依赖版本 | 当前真实调用点 | 接入边界与验证 |
| --- | --- | --- |
| [Liqui Design](https://github.com/leefanv/liqui-design) `@liqui-design/glass 0.8.0`，registry 基础 `@base-ui/react 1.9.0` | `liqui/ProductControls.tsx` 的真实 Button/Input/LiquiGlass；`ProductSelect.tsx`、`ProductSwitch.tsx`；App、SuiteSidebar、Dashboard、AiSettings、AppNavigation；StudioParameters、AdvancedGenerationControls、AiGenerationModelPicker；AppNavigation 的 Popover；AiDirectorDock 的 Tabs；ImageDetailViewer 的 Dialog | 控件保持原回调、disabled、字段 value／checked；侧栏／输入框装饰玻璃用选定 Liqui 内核。Dialog、Tabs、Popover 是实际组件调用，不只是 import。未接入的 registry 文件不计完成。 |
| [Motion](https://github.com/motiondivision/motion) `15.0.2` | `main.tsx` 的 `MotionConfig`；`liquid-presentation.tsx/useLiquidStage` 的 `animate(stage)` 和 `animate(surface)` | 页面／检查器过渡；尊重减少动态效果；不会接管业务 mount／unmount、会话保存或分栏拖动。 |
| [assistant-ui](https://github.com/assistant-ui/assistant-ui) `@assistant-ui/react 0.15.40` | `AiAssistantThread.tsx` 的 `useExternalStoreRuntime`、`AssistantRuntimeProvider`、`Thread.Root`／`Viewport`／`Messages`、`Message.Root`、`Composer.Input asChild`；由 AiDirectorPage 使用 | 受控投影真实消息；原发送、流式事件、附件、历史定位／滚动与草稿仍由现有 Director store 负责。禁止框架自行新建发送链路。 |
| [react-resizable-panels](https://github.com/bvaughn/react-resizable-panels) `4.27.3` | `DirectorResizableWorkspace.tsx` 的真实 `Group`／两个 `Panel`／`Separator`；AiDirectorPage 包住完整 AiAssistantThread 和原 AiDirectorDock | 只处理 chat／dock 尺寸；沿用 `xinying:director-column-widths:v1`，保存值优先于 suite 30%／34% 默认。真实库键盘 resize、Home 38%、关闭／重开、700px overlay 与同一草稿 DOM 已离线测试；不叠加 Motion resize。 |
| [dnd-kit](https://github.com/clauderic/dnd-kit) core `6.3.1`／sortable `10.0.0`／utilities `3.2.2`（原声明保留） | `AiChatAttachments.tsx`、`AiGenerationPlanPanel.tsx`＋`AiPlanSortableMaterial.tsx`、`components/ReferenceBoard.tsx`、`HistoryMaterialEditor.tsx`、`ImageResultEditor.tsx` | 沿用真实 DndContext／SortableContext／useSortable、Pointer／Keyboard sensors、素材 ID 和原 reorder 回调。对基线的排序契约 AST 比较通过；外部系统文件拖入仍走原生 Electron／浏览器文件桥，不冒充 dnd-kit。 |
| [react-zoom-pan-pinch](https://github.com/BetterTyped/react-zoom-pan-pinch) `4.4.0` ＋ [ReactPlayer](https://github.com/cookpete/react-player) `3.4.0` | `components/ImageZoomCanvas.tsx` 的 `TransformWrapper`／`TransformComponent`，由 ImageDetailViewer 使用；`components/ProductMediaPlayer.tsx` 的真实 `createReactPlayer`，由 AiLocalMediaPlayer 和 HistoryResultPreview 的详情播放器使用 | 图片真实滚轮／缩放／平移引擎；详情媒体采用 ReactPlayer 的 HTML-only entries，保留精确原片／opaque lease URL 与 native media ref，不载远程 provider SDK。结果卡 hover／缩略图仍为原生 video，避免 N 个完整播放器。 |

`tests/opensource-ui-integration.test.ts` 从真实 `main.tsx` 递归解析本地运行时 import 图，确认以上消费者实际可达；不存在从 prototype 的 node_modules 借用运行时依赖，也未把未使用的 registry 文件计入接入。旧 `renderer/vendor/liquid-glass` 比较引擎不再位于此运行时 import 图，源码／旧许可保留不等于仍作产品玻璃引擎。

## 业务与依赖审计

基线：`artifacts/opensource-ui-integration-20261213/baseline.json`，只含源码／依赖证据，不含用户档案或凭证。

- `src/core`、`src/main`、`src/shared` 的 **307 个文件、清单及 SHA-256 全部不变**。
- 原有直接 dependency／devDependency／optionalDependency 声明一个未更改或移除；package 的版本、脚本、打包配置与其他元数据保留。
- 只允许新增以下 exact 声明：

  - runtime：`@assistant-ui/react 0.15.40`、`@base-ui/react 1.9.0`、`@liqui-design/glass 0.8.0`、`class-variance-authority 0.7.1`、`clsx 2.1.1`、`motion 15.0.2`、`react-player 3.4.0`、`react-resizable-panels 4.27.3`、`react-zoom-pan-pinch 4.4.0`、`tailwind-merge 3.5.0`。
  - dev：`@tailwindcss/vite 4.3.5`、`tailwindcss 4.3.5`。Tailwind 是原 registry 的样式构建工具；CVA／clsx／tailwind-merge 为其样式辅助。

- lock 条目 **635 → 814**：新增 179，无移除；所有新增条目均能从上述新 UI 根依赖的 dependency／optional／peer 闭包归因。
- 179 中有 6 个是 `@tailwindcss/oxide-wasm32-wasi 4.3.5` 的 `inBundle` 子包，无独立 tarball 字段是正常锁格式：`@emnapi/core 1.11.3`、`@emnapi/runtime 1.11.3`、`@emnapi/wasi-threads 1.2.3`、`@napi-rs/wasm-runtime 1.2.2`、`@tybys/wasm-util 0.10.3`、`tslib 2.8.1`；完整性随已锁 SHA-512 的父 tarball。其余新增项均为 npm registry HTTPS＋SHA-512。

唯一既有传递版本变化：

```text
@tailwindcss/vite 4.3.5
  → @tailwindcss/node 4.3.5
    → 其私有 magic-string 1.4.5
      → 要求 @jridgewell/sourcemap-codec ^1.6.0
        → 根去重节点从 1.5.5 更新至 1.6.0
```

既有 `gen-mapping ^1.5.0`、`trace-mapping ^1.4.14`、`magic-string 0.30.21` 的 `^1.5.5` 均容许 1.6.0，没有顺带批量升级旧依赖。

另三项**版本、resolved、integrity 不变**，仅因新 UI runtime／peer 可达而改变锁分类：

| lock 节点 | 版本 | 元数据变化 |
| --- | --- | --- |
| `@standard-schema/spec` | 1.1.0 | 移除 dev-only 标记；新 assistant-stream 等 runtime 路径可达 |
| `@types/react-dom` | 19.2.4 | `dev` → `devOptional`；新 assistant-ui／其传递 peers 可达 |
| `js-tokens` | 4.0.0 | 移除 dev-only 标记；新 runtime 的 loose-envify 路径可达 |

审计入口：`node scripts/qa/opensource-ui-audit.mjs`。审计是只读的，既不安装依赖，也不启动 GUI／联网／生成。旧 `suite-ui-preservation.test.ts` 的“整个 package 文件旧 hash 不许变”已改为调用 exact 增量审计；原 307 业务哈希、renderer API inventory 和全部 callback／组件唯一性断言继续保留。

## Liqui registry 来源、当前 hash 与许可

来源：`prototypes/opensource-suite-20261213/src/components/ui` 的 10 个 UI 文件及 `src/lib` 的 2 个文件；对应已审计上游 commit **`27fea1b66069fcb8dcce133486c6fe5f49744db9`**。

本地仅作 `@/lib/` → `../lib/` import 路径调整和换行／末尾 LF 规范化。归一后逐文件与缓存原型一致；不是重新手写外观替代 registry。当前原始字节 SHA-256：

| `src/renderer/liqui/` 文件 | SHA-256 | 真实调用 |
| --- | --- | --- |
| `ui/button.tsx` | `4f5891f337e2525f42d968e037066eb2915c887b9b0694109758d89876dcd8db` | 已调用 |
| `ui/dialog.tsx` | `7c718cd680cadb7f71b9a2cd33b4bbe678985401d3064f60e88badae1d08863b` | 大图详情 Dialog 已调用 |
| `ui/input.tsx` | `1a9da956a4a30f42950be9aae5bac0b4420f569695cb6a05cf94cd75178a8e6a` | 已调用 |
| `ui/popover.tsx` | `e043f69108dc1fb51a7449333addf64f674cacf5f8be3001a5ad00c5ef6cefc2` | AppNavigation 更多菜单已调用 |
| `ui/progress.tsx` | `fb14200f1177a462ad7d8a8360fe86e1a61f005b7ccd752efd62fbd4e63203bc` | 仅归档，未计入接入 |
| `ui/scroll-area.tsx` | `24e790e97620287b0cce2cb8f5b5aac2af64ebfe4205fbb971022cb61406ac15` | 仅归档，未计入接入 |
| `ui/select.tsx` | `3b217fef17559057a7def4cabd8b7828cce041fc5a562f7f0bc1a922386152fa` | 已调用 |
| `ui/switch.tsx` | `3697318e4c3c8d9fa297c06c34b60bdc9564992f605304604596743271ee1717` | 已调用 |
| `ui/tabs.tsx` | `a59ed6ae65220909cff32c11e85f511eb17a7ad33fc0b6c812ba45d4cfe9cf27` | WorkspaceSwitcher／AiDirectorDock 已调用 |
| `ui/tooltip.tsx` | `745493301ee9900a40271d7a67b0132965966fa511e9f1103431806217b9d71e` | 仅归档，未计入接入 |
| `lib/lens.tsx` | `a9b8cd011bb9fc3bace88d4cf512c89d223e30fecba683ea7e7b9532a560b4a3` | registry 控件间接调用 |
| `lib/utils.ts` | `bfc5b067949c8efe6fb72ab006a04297cf3dce0a437f618437b5aa845d766621` | registry 控件间接调用 |

许可：`src/renderer/liqui/LICENSE` 与 `public/third-party/liqui-design-LICENSE.txt` 均保留 MIT 原文、Copyright (c) 2026 Fan Li 及完整授权／免责条款，SHA-256 同为：

```text
cca808024a02e9297faaec9c0755f0be71814210a4320a93d161d0ff96131977
```

新 Open Source 验收包的静态 verifier 必须继续核对源码、public、当前 dist 与 asar 内该许可字节一致；不能把此台账当作已构建或已原生验收的证据。

## 已运行的离线回归

- 审计脚本 exit 0：307 业务哈希、exact 依赖增量、179 新 lock 闭包、12 registry hash／来源及 MIT 原文均通过。
- `opensource-ui-integration`＋`suite-ui-preservation`＋`history-material-editing`＋`image-result-editor`：4 文件、55 项通过。
- 分栏已另通过真实 react-resizable-panels 键盘／草稿保持测试；媒体、Liqui 表单、消息投影及全部产品回归由各自专项和主代理最终汇总记录。

这些是离线结构／交互测试，不冒充 Windows／Mac 像素、GPU 光学、原生模块 ABI、账号 MCP 或生成验收。没有新增 Sonner、Motion Primitives 或其他菜单框架；没有发布、替换正式版或运行付费生成。
