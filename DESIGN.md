---
name: 心影 PRO Floating Studio
description: 内容为主舞台，控制层轻盈悬浮。
colors:
  system-blue: "#0879ec"
  action-blue: "#0867ce"
  silver-ground: "#edf1f5"
  paper-white: "#fff"
  graphite-ground: "#13191f"
  graphite-paper: "#25323e"
  daylight-ink: "#202a35"
  night-ink: "#edf3fa"
typography:
  body:
    fontFamily: '-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI","PingFang SC","Microsoft YaHei",sans-serif'
    fontSize: "14px"
  page-title:
    fontSize: "26px"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-.025em"
  panel-title:
    fontSize: "16px"
    fontWeight: 550
  results-page-title:
    fontSize: "32px"
    fontWeight: 600
    letterSpacing: "-.025em"
  results-media-title:
    fontSize: "16px"
    fontWeight: 450
    lineHeight: 1.6
  metadata:
    fontSize: "12px"
    lineHeight: 1.6
rounded:
  input: "12px"
  control: "16px"
  pill: "20px"
  island: "24px"
  canvas: "26px"
  rail: "30px"
spacing:
  shell-margin: "46px 24px 42px 22px"
  shell-gap: "18px"
  compact-shell-margin: "46px 12px 24px"
  compact-shell-gap: "12px"
  page-padding: "24px 28px 32px"
components:
  button-primary:
    backgroundColor: "{colors.action-blue}"
    textColor: "{colors.paper-white}"
    rounded: "{rounded.pill}"
    padding: "7px 13px"
  button-primary-hover:
    backgroundColor: "#075bb8"
  rail-button:
    textColor: "#536275"
    rounded: "50%"
    width: "48px"
    height: "48px"
  project-capsule:
    rounded: "{rounded.island}"
    padding: "9px 16px"
    height: "43px"
  home-input-island:
    backgroundColor: "rgba(255,255,255,.8)"
    textColor: "{colors.daylight-ink}"
    rounded: "28px"
    padding: "22px 24px 16px"
    width: "min(832px,82%)"
  home-input-island-night:
    backgroundColor: "rgba(29,39,50,.84)"
    textColor: "{colors.night-ink}"
  director-composer:
    backgroundColor: "rgba(250,253,255,.72)"
    textColor: "{colors.daylight-ink}"
    rounded: "26px"
    padding: "14px 18px 10px"
  director-composer-night:
    backgroundColor: "rgba(34,46,59,.76)"
    textColor: "{colors.night-ink}"
  result-filter:
    rounded: "17px"
    padding: "6px 9px"
  result-filter-active:
    backgroundColor: "rgba(8,121,236,.09)"
    textColor: "{colors.system-blue}"
  studio-primary:
    backgroundColor: "{colors.action-blue}"
    textColor: "{colors.paper-white}"
    rounded: "21px"
    padding: "10px 24px"
    width: "204px"
  studio-prompt:
    textColor: "{colors.daylight-ink}"
    rounded: "14px"
    padding: "12px"
    minHeight: "280px"
    compactMinHeight: "240px"
---

# Design System: 心影 PRO Floating Studio

## Overview

2026-12-13 结果库操作对齐：标题区操作按顶部对齐，“同步我的生成”与“生成进度”固定同为34px高；同步说明占独立第二行，不再参与两颗按钮的垂直居中。仅修改显示样式，不改变同步、连接或进度状态。

2026-12-13 素材缩略图后续定稿：工作台本地素材和历史复用素材统一为104×104方形缩略图横排，图内只保留 `@图1`、`@视频1`、`@音频1` 等原阿拉伯数字标签及原拖动把手；文件名在图外下方。悬停或键盘焦点显示替换／移除，触屏直接显示。用途与必要的手动操作收进文件名旁的更多设置，自动授权／审核状态不在缩略图上显示，后台流程不改。取代上轮280px横向大素材卡；下文早期尺寸保留为历史。

2026-12-13 手动工作台／防重叠修订（用户明确授权，以本段覆盖下文旧舞台和三标签尺寸）：工作台改为顶部单份横向结果，进度读取区、参考素材、提示词与参数同页；取消主舞台压边与编辑分类切换。宽窗提示词为主、参数为320px辅列，内容区800px以下改上下排列；素材使用横向滚动的紧凑预览与完整操作，素材库按需展开。提示词最小280px（紧凑240px），可拉伸并滚动，不截长文。生成回调和参数规则保留。工作台与结果库使用同一个原有进度IPC的引用计数读取；只显示官方真实百分比，未知时为不定进度，不新增轮询或自动生成。

导航名称使用原Liqui Tooltip portal逃离rail层叠上下文，纯图标强制可见，保留键盘焦点。首页已绑定目标时提供“新建导演对话”，仅创建当前项目下的本地导演对话，不新建MCP会话。导演分组／会话标题和操作固定分槽，展开操作在正常流下行；折叠不再把当前子会话重复提升到列表顶。结果库分类、批量、标记和画质标识分区，通知进入同一正常流stack；长模型ID可收缩省略而协议与删除仍可操作。本次构建／回归／原生验收记录见 `artifacts/ui-overlap-manual-20261213/RESULT.md`；未替换正式安装版、未推送发布。

2026-12-13 首页快捷创作后续修订（用户明确授权的新交互）：首页输入岛现在停靠同一个 AI 导演 composer，不再仅交接文字。上方小标签调用原全局项目／MCP 对话选择器；只有目标与当前共享项目及 MCP session 精确一致且同步完成时才可使用。模型、附件、@、粘贴拖拽、Skill、完全访问和发送通道均由原导演控制器拥有。点击发送后进入同一导演会话，不新增第二个生成通道，也不靠切页 effect 自动发送。首次没有本地导演会话时提供显式新建入口，不自动创建 MCP 会话。输入岛采用正常流增长，避免附件或长提示词遮挡下方内容。下文“首页仅交接文字”的描述保留为旧版历史，以本补记为准。

2026-12-13 页面修复补记：上轮已按用户明确请求替换本机运行版，凭据见`artifacts/local-ui-replacement-20261213/RESULT.md`；下文早期“未替换”的句子只描述当时的历史包，不撤销该后续事实。本轮按“修复这些问题”修复键盘/焦点、浮层退出与边界、默认分栏和封面容错，保留原业务基线。新候选尚未替换正式版，记录见`artifacts/floating-ui-fixes-20261213/RESULT.md`。

本轮用户另明确要求首页LOGO融入湖景正中央并有水面倒影。采用原`xinying-logo.svg`的真实轮廓与透明通道，改为冷银材质，与原`suite-landscape.jpg`本地摄影合成，输出`floating-logo-lake.webp`（2400×1000，非AI生成，来源及参数记录在同名JSON）。标志与距离淡出/水波扰动反射作为同一静态照片资源载入，不在页面额外运行水面动画或叠加引擎。文案保留在照片左侧，避免遮挡中央标志；832px输入岛仍居中，底偏移由-12px变为-112px、后文上边距136px，露出倒影。760px以下照片、说明和输入岛顺序排版，避免窄屏叠压。该用户授权主视觉变化不回改旧设计板；主标题及品牌短句仍居中。当前构建为`dist/assets/index-D49TEX_u.css`、`dist/assets/index-BT6umfy2.js`，之前哈希保留为历史证据。

**Creative North Star: "Floating Studio"**

内容为主舞台，控制层轻盈悬浮。日间银白、夜间石墨，系统蓝只强调操作与选择；界面通过留白、细边缘高光和低对比度层次组织复杂的创作能力，不用装饰替代信息。

导航、输入岛、菜单和右侧检查器呈现清透材质；聊天正文、提示词和长文档使用稳定阅读面。媒体优先，次要工具按需展开，原有业务控件保持真实、可达和单实例。

记录依据是本轮真实 renderer 源码及其构建产物，而不是用静态设计板或示例原型替代产品。2026-12-13 按用户批准“合并更新，保留原有说明”同步逐页按稿校准与独立初审修正后的实际值，继续采用原批准设计板与 Floating Studio 方向，不新建视觉 identity。主要来源为 `src/renderer/floating-{foundation,shell,navigation,home,director,workbench,results,secondary}.css`、`liqui/ProductControls.tsx`、`liquid-presentation.tsx`、`SuiteSidebar.tsx`、`DirectorResizableWorkspace.tsx`、`FloatingStudioDock.tsx` 及其保留的原组件；当前构建资源为 `dist/assets/index-3mHiwt2o.css` 与 `dist/assets/index-DhrQZt0P.js`。原生窗口仅记录 `src/main/main.ts` 已批准的三个外观选项。

早期阶段说明（保留，不作为当前几何）：浏览器 origin 授权曾失败；后续按用户要求通过 Windows Computer Use 读取独立校准包的真实空态：1442×921 工具画面下，日间首页／导演／工作台／结果库，夜间首页／导演／工作台。当时截图由工具展示、未另存文件，未采集 computed styles 或量化 comp-diff，未配置 API、选择项目、创建会话或提交生成；详见 `docs/FLOATING_STUDIO_REFINEMENT_20261213.md`。旧壳尺寸、工作台常驻会话列与早期图库字号已经由下文当前实现取代。

本轮阶段另有 `artifacts/floating-ui-fidelity-20261213/captures/` 的 Windows 真实窗口 JPG，来源、隔离档案、断网模式及 `[UI合成]` 数据标识见该目录 `README.md`。它们用于按八张1600×1000批准板对照；`*-before-correction.jpg` 仅是修正前历史，不能仅凭文件存在判为最终通过。`independent-review.md` 初审为 `fix`；后续 `verdict-pass.md` 重新读取八张主图及三张1120×720紧凑图，在五项定向修正中确认四项resolved、一项工作台几何partial，当时仍为 `disposition: fix`：40px输入高度裁掉第二行。源码恢复50px默认高度后，`final-verdict.md` 重新读取工作台日夜图，确认第二行、草稿说明、引用说明与提交按钮完整，关闭裁字回归并给出 `disposition: ship`。这个局部ship严格只覆盖本次五项修正及已记录的Windows静态受审状态，不是全产品或全部功能／状态验收，不将裁字写成紧凑风格。

最终完整回归见 `artifacts/floating-ui-fidelity-20261213/final-readable-regression.json`：36个测试文件、704/704通过；早期699项修正前回归保留为历史，自动测试不替代视觉复验。Impeccable launcher/engine 缺失，按官方 fallback 作人工测量与截图复核，没有运行 comp-diff、detector 或 build-phase 门禁。Windows独立可读性修正包已另存 `test-results/ui-floating-readable-20261213`（appId尾缀`.readable`），`floating-windows-manifest.json` 记录634个编译资源静态校验通过；保留此前reviewed／candidate包，未安装、未替换正式、未推送发布。manifest中的 `executableLaunched:false` 与 `runtimeAndVisualAcceptance:false` 保持原值：运行截图来自独立断网dev host中的真实产品renderer，不是该打包可执行文件的启动验收。局部ship不表示像素100%一致、macOS实测、真实授权／生成／上传／同步成功，也不构成安装或发布批准。

**Key Characteristics:**

- 内容主舞台与悬浮控制层分离。
- 银白／石墨双主题，克制使用系统蓝。
- 玻璃材质承载导航与工具，不干扰持续阅读。
- 可中断动效与可见键盘焦点，支持低动态、低透明度回退。

## Colors

冷中性底色承托真实媒体，操作色与业务状态色分开。

### Primary

- **System Blue** (`#0879ec`)：日间选择态、焦点、插入光标；夜间对应 `#70b8ff`。
- **Action Blue** (`#0867ce`)：全局主按钮底色，文字为白色；hover 为 `#075bb8`。

### Neutral

- **Silver Ground** (`#edf1f5`) 与 **Graphite Ground** (`#13191f`)：日夜背景。
- **Paper White** (`#fff`) 与 **Graphite Paper** (`#25323e`)：弹窗、不透明回退和浮层底。
- **Daylight Ink** (`#202a35`) 与 **Night Ink** (`#edf3fa`)：主要内容文字。
- 次要文字使用 `#536275`／`#b4c1d2`，更弱层级为 `#617084`／`#9aabbe`。
- 主阅读面为 `rgba(250,252,254,.95)`／`rgba(25,33,42,.96)`；导演正文另用稳定色 `#fbfcfd`／`#1b242d`。
- 共享玻璃层为 `rgba(248,251,255,.56)`／`rgba(37,49,61,.68)`，边缘高光为 `rgba(255,255,255,.86)`／`rgba(226,243,255,.28)`。首页输入岛另用前述组件表中的阅读覆层；文字与占位符不依赖风景的亮暗维持层级。
- 环境底使用本地同源摄影 `src/renderer/assets/floating-ambient.jpg`，叠低透明度主题渐变并作75px模糊、.7饱和度；其来源与哈希记录在同名 `.jpg.json`，上游素材说明见批准板资产集 `sources.json`。这是纯摄影区域的复用，不是产品UI截图裁切或把设计板当产品背景。

**The One Accent Rule.** 系统蓝指示操作与当前选择；错误、审核和任务状态沿用真实业务语义，不改造成装饰色。

## Typography

**Body / Label Fonts:** 使用平台 UI 字体栈（`-apple-system`、`BlinkMacSystemFont`、`SF Pro Text`、`Segoe UI`、`PingFang SC`、`Microsoft YaHei`、`sans-serif`）。这是当前桌面操作界面的源码事实，不将首页系统字体大标题推广为独立品牌展示字体规范。

### Hierarchy

- **Page Title**：共享基准26px、600、1.25行高、-.025em；工作台为24px，结果库为32px；次级路由标题为 `clamp(26px,2.15vw,32px)`，连接设置分节标题23px。
- **Panel Title**：共享基准16px、550；次级路由面板标题18px、550。
- **Body**：14px；说明正文常用13px、1.65行高，持续阅读区域保留其原组件字号。
- **Result Media Title / Metadata**：媒体下标题16px、450、1.6行高；元信息12px、1.6行高，子 `span` 显式继承字号与颜色，不能回落到旧9px规则。
- **Label**：主要控制13px，辅助元信息12px；局部密集工具栏存在10–11px标签，不将其设为新增正文默认值。首页品牌仍为平台字体，`clamp(42px,6vh,58px)`，仅记录现状，不推广为品牌展示字规范。
- 任务编号、状态与参数数字使用 tabular-nums；长标题允许换行或在有完整替代入口时省略。

## Layout

桌面壳在宽度901px起采用64px窄轨与18px轨间距，壳外边距为 `46px 24px 42px 22px`，宽 `calc(100% - 46px)`、高 `calc(100dvh - 88px)`。窄轨自身左移6px、上移26px，因此宽屏下位于x16/y20；主四页内容从y106开始。导演单独保留220px会话列（x104）与中央工作区（x342）；工作台不占常驻会话轨，项目与会话通过持续挂载的原生 `details` 抽屉按需展开，宽260px、定位在x104/y106至底部42px。打开态 `::details-content`、context与portal宿主形成完整flex／height／min-height链，使项目footer随列高到底，不用空白占位填高。

901–1250px区间的紧凑 `.app-shell` 规则使用190px导演会话列、`46px 12px 24px` 外边距、12px间距、高 `calc(100dvh - 70px)`，标题与工具相应收敛；不把宽屏绝对坐标推广到所有窗口。右侧导演检查器沿用原可调分栏与持久宽度；无保存偏好时，Floating宽屏默认28%、紧凑30%，用户已保存的25–60%偏好优先。1190px以上可拖动调宽，780px及以下改覆盖面板；不是固定像素业务尺寸。

桌面顶部36px为原生窗口拖拽区，内容避让系统窗口控制。主窗口源码初始值为1440×920、下限1120×720；这些是 Electron 配置值，不等同于工具画面的内容像素或所有系统缩放均已通过。原生菜单自动收起，Windows 使用透明36px按钮覆盖层，macOS 使用 `hiddenInset`；不绘制替代最小化／最大化／关闭按钮。原生按钮动作、Alt 菜单和 macOS 窗口体验仍须实测。

普通页面保留24px 28px 32px的阅读容器基准、26px圆角；首页、导演、工作台、结果库按各自内容结构撤去重复外壳。项目、人像、任务、设置和集成路由使用透明页面背景、`4px 2px 32px`内边距，内容区再分出22px圆角玻璃工具面与稳定阅读面。900px及以下隐藏桌面窄轨和portal会话岛，使用既有窄窗导航与会话回退；600px以下继续压缩导演标题与输入工具。结果库在1250px折行筛选，在800px调整批量浮条；次级页在1100px折叠双列信息、700px使用单列主要表单。

顶部项目胶囊固定在视口水平中心、top30px，而不是仅在剩余内容列居中。首页使用居中品牌、本地宽幅媒体、宽度 `min(832px,82%)` 的输入岛和真实项目胶片带。工作台标题下留20px节奏，当前历史主舞台高 `clamp(300px,54vh,580px)`，编辑Dock宽 `min(1080px,86%)`、向上压边46px，下接横向版本胶片；Dock随当前内容、错误和输入高度扩展，不规定固定165px高。结果库去卡片外壳，媒体1.9比例、28px行间距／24px列间距，保留原密度控制及全部操作。Floating滚动表面统一6px细条、透明轨和随主题变化的thumb，保留实际滚动。

**The Stable Reading Plane Rule.** 中央正文保留不透明或近不透明阅读面，玻璃只用于导航、工具、输入和检查器，不把长对话文字叠在变化的媒体上。

## Elevation & Depth

层次依靠透光、柔和环境阴影和细边缘，而非厚重卡片边框。源码使用 Liqui 的实际 `ProductGlassBackdrop`，并为普通菜单／批量条保留 CSS blur 回退。

**Shadow Vocabulary**

- 日间环境层：`0 16px 44px rgba(26,44,65,.065)`；夜间为 `0 16px 48px rgba(0,0,0,.21)`。
- 菜单层：`0 14px 36px rgba(20,36,58,.15)`。
- 模态层：`0 24px 80px rgba(17,31,45,.22)`。
- 工作台Dock：`0 18px 42px #152e4b1c`，配合 `blur(22px) saturate(125%)`；日间底为 `rgba(255,255,255,.86)`，夜间为 `rgba(32,42,54,.9)`，另有同主题轻覆层。

Floating 的真实 `ProductGlassBackdrop` 使用 blur 9、refraction 46、bezel 20、edgeShade .08、hairline .2、brightness 1、saturation 1；这组材质只负责装饰，不拥有表单或可编辑 DOM。减少透明度或高对比度偏好下不渲染该装饰层，CSS 纸面回退继续承载内容。首页品牌标题明确撤去继承的白色文字光晕，不把标题光晕设为材质语言。

**The Quiet Motion Rule.** 页面只做180ms透明度进入，避免整页transform改变固定弹窗包含块；检查器使用280ms、bounce 0弹簧，取消／清理时恢复原内联样式。键盘输入、低动态、低透明度或高对比度偏好会静默相关展示动效。

## Shapes

圆角按体量分层：输入12px、普通控制16px、胶囊20px、独立岛24px、页面26px、窄轨30px。导航主按钮为48×48px正圆触控目标，选中镜片向内1px成为46px正圆；顶部项目胶囊43px高、24px圆角；头像类与发送操作使用正圆。工作台Dock为25px圆角，主按钮21px圆角；次级路由主要内容岛22px圆角。

缩略图圆角按媒体体量收敛在13–20px。结果卡不另包圆角实底壳；媒体预览16px圆角。焦点默认2px系统蓝外轮廓、3px偏移，首页输入与按钮保留4px偏移，不让阴影成为唯一选中提示。

## Components

**Buttons — 轻量而明确。** 全局按钮最小34px高、7px 13px内边距；主按钮使用实蓝与白字，hover变深，无厚阴影。普通按钮hover使用低对比raised背景。危险按钮保留业务危险色与边缘；原disabled语义、忙态和提交回调不变。

**Navigation — 窄轨定位，菜单补全。** 64px玻璃轨容纳48px正圆主按钮与46px圆形共享高光镜片，当前入口显示蓝色图标；Floating局部映射为Home／Sparkle／CalendarDays／LayoutGrid，保留相同路由与业务名称。hover或键盘焦点显示文字标签。更多菜单使用真实页面回调，状态数值保留。900px以下回退原窄窗导航，不以隐藏功能换取简洁。

**Project Capsule — 当前目标常驻。** 顶部视口中央胶囊承载真实项目选择，43px高、9px 16px内边距，宽屏最小224px、最大240px，长名省略；原绑定与同步行为不由展示层重新实现。

**Inputs — 输入优先。** 普通输入12px圆角，焦点可见、占位符不透明。首页输入岛只把文本交给导演真实草稿，不自动发送；导演输入保留附件、@、粘贴、模型、访问和Skill入口。

次级表单维持38px最小高度、13px文字、12px圆角与单层填色／细线。Liqui装饰性的backdrop、refract和copy直接子层只保留.08光学强度，specular为.12，tint透明、shine撤去内阴影；真实content与native input不受影响，避免长设置输入呈现金属凹槽。日间填色 `rgba(255,255,255,.74)`，夜间 `rgba(44,59,74,.68)`。

**Input Islands — 单一阅读底。** 首页输入岛保留28px圆角，使用日夜专属近不透明覆层、17px输入文字与42px圆形进入按钮；不能让折射后的风景直接承担输入文字背景。导演输入岛为26px圆角，原输入包装与 textarea 撤去重复白框，15px文字直接置于输入岛上，收起态最小34px并由原自动高度逻辑管理；模型区域可换行，整体弹性基准360px、选择器上限150px，使用12px文字。容器680px及以下转为分行，不能靠扩大选择器挤掉发送控件。

**Tabs and Filters — 在原内容上切换。** 工作台Dock使用 Liqui Tabs，28px标签带内含22px标签；提示词、参考素材、参数均保持原编辑器DOM，以hidden切换避免丢草稿。提示词textarea初始及最小高度50px、14px文字、1.7行高，容纳完整两行并可垂直拉伸至260px；正文可读性和用户resize优先于固定Dock高度，不通过裁字压缩面板。主生成按钮204px宽、最小42px高。右侧导演检查器保留方案、本地文件、素材、备忘四个真实入口及动态预览，不为模拟设计板的示例标签数删除备忘。结果筛选用17px胶囊，选中以蓝色软底及文字表达；密度、批量、标记、真实高级入口按需展开。

**Media — 主角不加壳。** 工作台历史主舞台与胶片、结果卡使用cover缩略图，完整媒体及缩放由原预览入口负责；原始尺寸、下载、升级和重新编辑仍由原组件负责。宫格选中同时用外轮廓与勾选控件，不仅改变透明度。真实项目名、模型、聊天、封面与素材可能不同于批准板示例；QA合成内容必须有标识，未授权官方历史继续显示原真实错误／空态。这些差异只记录产品事实，不豁免字号、对齐、边距与材质缺陷。

**Dialogs and Menus — 边界清晰。** 模态24px圆角、纸色底、6px模糊遮罩；菜单20px或导演17px圆角，保留键盘和原关闭行为。减少透明度或高对比度时改为不透明纸面，撤去背景模糊。

## Do's and Don'ts

### Do:

- **Do** 使用银白／石墨双主题与系统蓝焦点，维持2px轮廓和3px偏移。
- **Do** 保持64px桌面窄轨、导演独立会话列、工作台按需抽屉、中央阅读面与原可调检查器的职责区分。
- **Do** 将新控件接在原真实状态和回调上，保留键盘、disabled、忙态和用户草稿。
- **Do** 尊重减少动态、减少透明度和高对比度偏好，提供不透明阅读与操作回退。

### Don't:

- **Don't** 用金色强调、重卡片外壳或整块透明正文取代已确认的克制层次。
- **Don't** 为动画复制编辑器、重建业务会话、阻塞点击或给整页添加会裁切固定弹窗的transform。
- **Don't** 用假记录、示例媒体或无动作按钮填充真实产品空态。
- **Don't** 把源码门禁、设计板或sidecar预览称为运行视觉或跨平台验收证据。

## 2026-12-14 局部扩展：生成模型与首页封面

此轮保留现有 Floating 轨道、会话/创作/检查器布局和日夜封面构图，仅扩展设置与共享模型选项。设置分类使用原 Liqui Tabs，连接/API 表单切换时保持挂载；模型管理明确区分发现、只读兼容、待适配及当前账号不可用，不把兼容写成实测成功。

封面日间/夜间/共用目标及默认/自定义来源的选中态使用系统蓝软底、完整细边与较重字重，在 Floating ghost 按钮上有局部明确优先级，不能仅依赖 hover/focus 表达目标。首页只替换原媒体盒，不移动文字和输入岛。

轻动态采用本地预渲染 8 秒静音视频，固定镜头与 LOGO 轮廓，水面和倒影低幅周期变化；无新增动画引擎。离开/隐藏/最小化/离屏暂停，减少动态、关闭动态或播放失败显示静态。导入图片可能含动画时，隐藏/低动态也使用解码静态首帧。全动态连续播放体感与设备性能不从静帧或编码帧率推断。
