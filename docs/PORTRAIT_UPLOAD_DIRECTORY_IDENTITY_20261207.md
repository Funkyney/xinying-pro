# 人像上传副本目录映射修复

## 原因

`preparePortraitImageUpload` 原先要求 `fs.promises.realpath(directory)` 与传入目录的路径文字完全相等。
Windows 打包应用的文件系统虚拟化会把逻辑 AppData 路径返回为对应的 LocalCache 实际路径。
本机只读核对证实：目录本身不是链接，两条路径的设备号、目录编号一致，但字符串不同，因此误报 `OFFICIAL_PORTRAIT_IMAGE_INVALID`。

这是 Pro 在本地准备上传副本时的错误，不是官方人像审核拒绝。此失败点尚未执行素材上传或生成提交。

## 修复

- 使用 BigInt 设备号及目录编号验证实际目录身份，不再仅以路径文字决定目录是否相同。
- 逐级检查逻辑路径与实际路径，仍拒绝符号链接、junction、非目录、无法取得稳定身份的目录。
- 独占写入上传副本前后校验同一目录身份，目录被替换时停止，不接受副本或继续上传。
- 原图、等比缩小规则、素材顺序、提示词、审核参数、上传 SHA-256 和缓存机制不变；不覆盖损坏的已有副本。
- 目录查询异常统一为本地错误提示，不回显系统内部路径。
- 不自动重提此前失败任务，不关闭审核，不切换网页通道。

## 验证

- `npm run typecheck`、`npm run build` 通过。
- 18 个相关测试文件、890 项测试通过；包括虚拟化同一目录、不同目录、真实 junction／父目录链接、目录替换、目录编号缺失和错误信息脱敏。
- 同时将上一轮“未知回执重启后新批次”的合成测试改为确定性中断，避免 5ms 超时在模拟 worker 运行前触发；生产新批次逻辑未修改。
- 编译后的 Electron 43.4.1 / Node 24.18.1 验收 8 个场景通过。特意在全新、隔离的逻辑 Roaming 子目录运行，实际观察到逻辑路径与真实路径不同、设备号及目录编号相同；6336 × 2688 原图成功制作 6000 × 2545 副本，原图字节不变，第二次复用相同副本。
- 证据：`test-results/official-upload-content-6e60e4f8-d93e-426b-a571-b1a233d2dba9/report.json`。网络、真实上传、真实生成、模型调用和外部进程启动均为零。
- 隔离验收仅创建自己的合成原图与副本，未读取或修改现有账号、浏览器配置或运行版数据。

本轮未替换正在运行的体验版，未发布或推送；真实官方生成仍待用户切换新版后测试。

## 待切换本地包

- 配置：`scripts/packaging/local-portrait-directory-identity.cjs`，继承当前运行版的新批次重试和此前全部体验版能力。
- 入口：`test-results/pure-mcp-preview-20261207-portrait-directory-identity/win-unpacked/心影Pro MCP 体验版.exe`。包已准备，不直接启动以免抢占正在使用的配置目录。
- 包内 560 个编译文件与 3 个随包 Skill 文件核对一致；独立合成配置下的实际包主进程、renderer、preload、IPC、SQLite、CLI/MCP、正常退出和重启检查通过。
- 静态包检查：同包输出目录的 `pure-mcp-package-audit.json`。启动检查：`test-results/pure-mcp-preview-startup.json`（对应 ASAR 身份如下）。
- ASAR SHA-256：`7c90fd17c9abb5ff136e270536557090efbd898e9b2a4de0a9f453cdf7a0a788`。
- EXE SHA-256：`c90f1a5b4fd20757f85dd8efa5048fbdd007a815f308ef6c2347072c1e04004a`。
