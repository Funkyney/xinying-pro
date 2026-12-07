# AI 导演方案素材：横向缩略图

## 交互

- 参考素材使用等大的 112 × 112 缩略图，从左到右排列，超出宽度仅在素材托盘内横向滚动。
- 图片显示适屏缩略图，视频显示第一张解码画面，音频使用统一音频封面；不自动播放音视频。平台人像沿用引用身份，以人像占位符显示，不自动下载。
- 点击本地素材缩略图在既有右侧标签页查看；拖动缩略图本身排序。左右方向键也可排序，保持焦点跟随同一项。拖动、取消拖动都不会误开预览。
- 左上角替换、右上角移除仅在悬停或键盘聚焦时显示；触屏始终显示。移除只移出方案，不删除源文件。
- 主视图保留素材编号和短文件名；点击文件名可展开路径和备用移位按钮。移除“用途”选择器，但不篡改已有创作用途数据。
- 视频人物检查与独立授权保留，使用短标签显示；不将缩略图当作全片人物检查证据。

## 一致性与权限

- 编辑器仍使用与路径无关的稳定素材键。改序、替换、移除、添加以及重新加载后的真实提交顺序继续受原有方案版本和目标校验约束。
- 改序不会自动改写提示词；继续使用现有“预览同步引用编号”流程。
- 新增本机草稿预览输入：仅可信主窗口 IPC 可调用，受已有工作区权限、当前方案版本、生成目标和源文件身份校验约束；不是模型工具，也不授予上传或生成权限。
- 保存过的同名文件仍核对来源指纹；不以草稿路径别名绕过旧来源校验。新增素材只在当前已授权工作区内解析。
- 缩略图最长边 240 像素，按视口可见性加载且串行解码。预览与旧回执均核对计划、版本、位置、路径与编号；替换后不显示上一项的像素。
- 替换不继承旧素材的人物检查或人像授权。提交前仍必须保存有效方案；预览不会隐式保存、上传、调用模型或收费。

## 验证与交付

- `npm run typecheck`、`npm run build`。
- 完整 Vitest：7,147 通过、7 跳过、0 失败，367 个测试文件。
- `node scripts/verify-ai-plan-thumbnails.mjs`：隔离 Electron 中使用真实图片解码、FFmpeg/FFprobe 和 SQLite，检查浅色/深色/窄窗口、悬停/聚焦、右侧预览、新素材即时预览、添加/移除/改序、重复素材校验、重开持久化及原件不变。
- `node scripts/verify-pure-mcp-plan-replacement.mjs --package test-results/pure-mcp-preview-20261204-plan-thumbnails/win-unpacked`：实际打包宿主和业务模块，验证鼠标拖拽、键盘排序、取消、替换、持久化，以及模拟官方提交的文件字节、编号顺序和任务快照一致；不是线上付费生成验收。
- `node scripts/verify-pure-mcp-package.mjs test-results/pure-mcp-preview-20261204-plan-thumbnails/win-unpacked`：524 个编译文件、3 个内置技能文件与当前构建逐字节一致。
- ASAR SHA-256：`a1313cad7c053931e980b7ca46a4143b2947528390f04f2e8d474cb2adbe5c3c`。
- 本地体验包：`test-results/pure-mcp-preview-20261204-plan-thumbnails/win-unpacked`。独立体验版身份和更新策略不变；本轮未替换正在运行的程序、未访问实际用户授权资料、未推送或发布。

报告：`test-results/plan-materials-regression-20261204-final.json`、`test-results/ai-plan-thumbnails.json`、`test-results/pure-mcp-plan-replacement-ui.json`、`test-results/pure-mcp-preview-20261204-plan-thumbnails/pure-mcp-package-audit.json`。
