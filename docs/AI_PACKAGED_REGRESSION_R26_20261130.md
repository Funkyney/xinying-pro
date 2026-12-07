# .26 原包业务与大上传回归

2026-11-30 12:51（北京时间）。两项验证均通过，宿主正常退出0。没有改产品源码、构建、重装、提交、推送或发布；生产心影Pro保持原状。

## 包身份与隔离边界

与实际安装的 `0.5.0-local.ai-client.26` 相同：

| 制品 | SHA-256 |
| --- | --- |
| 安装器 | `c2cc24fc4af1ce2f1ba0d8d9d894b24b4005b710f265e2ffa811dadd60980551` |
| EXE | `ab972217c78ef416d9fa99b44e7fc730d699019b4196a44426734c88ae1834f3` |
| ASAR | `d494688b4d537bd27a02852058f1d2ca8ae3fe816e71386509e6a9848362efc0` |

验证采用字节一致的独立 Chromium 宿主副本、原 ASAR 模块和新建 SQLite。未启动生产 main、未读取安装版 profile/凭据，没有真实网络业务、授权、上传、删除或生成。媒体、账号、人像记录、远端响应和文件对话框结果均为测试夹具。不是 Mac 实机、官网结果闭环或安装验收。

## 业务 UI 回归

执行：`node test-results/verify-preview-r26-business.mjs`，退出0。

原始报告：`test-results/ai-client-preview-20261130-r26/business-regression-660819f2-dbe1-42b3-a9a5-d925689696bb/report.json`。

报告 SHA-256：`a37824be2063b712f7ca2ad33bc2e52a7e8ee9df060d1277d956a09d0fe3416d`。

原 renderer、sandbox preload、可信 IPC、core 和 SQLite 实际执行并验证：

- 官网收藏与本地标记独立保存。
- 两个本地视频原件通过实际批量导出链路，导出 SHA-256 与源文件一致；一张图片从受控原图响应导出，不使用与其不同的缩略图。
- 鼠标拖选/取消选择不会误开查看器。
- 重新编辑提示词、数量可改；取消后工作台和任务不变。
- 从已滚动结果库打开竖屏图/视频：BODY 固定 portal、contain，在1440×1000和1120×760、明暗主题中均处于视口内；8张截图已留存，其中四张明暗竖屏截图实际查看过。
- 默认隐藏公共人像，时间排序和删除对话框取消通过，没有真正删除人像。
- 本地图与已授权合成人像混合排序；提示词空格、换行、尾部、素材顺序和项目/会话 URL 在 renderer 重载后保持。
- 实际 SQLite 完整性和重开核对通过；任务0、意外网络0、外部动作0。

本次夹具是对已审阅 .17 夹具的 .26 适配，另加宿主复制所需空间、64MiB余量及4GiB保留空间检查。验证器 SHA-256 `a1db33ee1a5049a6b142a67f5e2b48e903ba5f3e796b0e1addf87e5f78058eb9`；宿主夹具 `185c03765e54e82f3132d112310058f1311ccdb8ef7d30ed0124582f226d88f8`。

## 大批量上传交接

执行：`node scripts/verify-ai-packaged-upload.mjs test-results/ai-client-preview-20261130-r26`，退出0。

原始报告：`test-results/ai-client-preview-20261130-r26/upload-bb9c18eb-a0fd-43fe-abf0-663050f21d9e/report.json`。

报告 SHA-256：`c02325eb0279969f474edc252110d71323c1331db9e80e115a24337646543ff2`。

- 原包 local-file-upload、reference-upload、playwright-adapter、core 等模块，通过真实本地路径 CDP 文件交接，不传文件大载荷。
- 18张合成图片，总计134MiB、每张小于19MiB，一次交接后18张卡及顺序、源字节和提示词保持，继续至一次模拟已接受回执。
- 单个51MiB合成视频的本地路径交接通过。
- 丢失选择确认时只派发一次、change一次，不自动重放；原生输入不可用时没有大载荷兜底或额外派发。
- 通用/隐藏输入选择0，payload fallback0；真实上传0、真实生成0、意外网络0。
- 模型、参数、审核、检查点、DOM及回执是夹具，不是官方接口验证。实际重开SQLite、宿主退出0、包哈希复核通过。

临时夹具保留于 `C:\Users\liam\AppData\Local\Temp\xinying-packaged-upload-GplJwT`；未擅自清理。原始报告保留具体源文件和模块摘要。

## 结论

当前 .26 包不再只有旧包的业务/大上传证据。上述局部回归通过，但不扩大此前单条付费测试许可，也不改变官方 MCP 缺少等效传参时的网页兼容边界。全量4,113项测试来自此前实际报告，本轮没有声称再次执行。
