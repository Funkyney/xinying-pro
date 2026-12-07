# AI 导演附件缩略图与 @ 引用

## 本地改动

- 聊天输入区不再常驻显示附件分析范围、归档／授权长说明和排序说明。实际操作失败、发送失败仍正常显示；附件分析权限未开启时，发送按钮悬停提示原因。
- 待发图片、视频、音频使用 80 × 80 方形素材卡，标记 `@图N`、`@视频N`、`@音频N`。图片为本机预览、视频为本机首帧、音频为方形音乐图标。办公文档、文本、压缩包和文件夹保留名称。
- 媒体卡的移除和排序控件只在鼠标悬停或键盘聚焦时出现；触屏保留操作入口。点击素材仍在右侧打开完整预览，不改变既有发送和分析流程。
- 输入 `@` 或 `＠` 时显示当前已添加素材的紧凑菜单，可按类型编号或文件名筛选。↑↓ 循环选择，Enter 填入，Escape 关闭；也可点击。菜单内 Enter（含 Ctrl / Cmd + Enter）只完成引用，不发送消息。
- 按当前光标位置替换正在输入的引用，保留前后文，完成后焦点留在输入框。中文输入法组词期间不截获方向键、Enter 或发送快捷键。
- 素材列表更新后，菜单按当前附件 ID 和编号更新；清空附件、离开输入框时关闭。办公文件／目录使用 `@文件名称` 插入。

## 身份与权限

编号复用发送端的 `attachmentReferenceLabels`，各媒体类型独立编号；视频抽帧不占用图片编号。排序后编号按新顺序显示，与发送快照一致。既有提示词不因附件排序被静默改写，发送前可再次使用 @ 菜单选择当前编号。

缩略图只调用现有本机 `fileInfo`、`viewImage`、`videoFrame` 通道，不调用模型、不上传、不授权、不提交生成。图片和视频预览前后均核对 `sourceVersion`；权限变化立即隐藏旧预览。只解码可见素材，串行排队，移除／切换后不回填过时像素。失败使用小标记和悬停原因，不展开常驻说明。

## 验证

以下 10 个测试文件合计 387 项通过：

```powershell
npx vitest run tests/ai-attachment-mentions.test.ts tests/ai-director-ui.test.ts tests/ai-chat-image-reference.test.ts tests/ai-attachment-order-ipc.test.ts tests/ai-attachments.test.ts tests/ai-director-dock.test.ts tests/ai-director-lifecycle.test.ts tests/project-conversations.test.ts tests/ai-attachment-archive.test.ts tests/ai-attachment-storage-ui.test.ts
```

`npm run typecheck`、`npm run build` 通过。最终样式微调后再次执行 renderer 构建。构建仍有既有的单 JS 包超过 500 kB 提示。

隔离窗口验收：

```powershell
node scripts/verify-ai-attachment-order.mjs
```

证据汇总在 `test-results/ai-attachment-order.json`，每轮独立目录保存截图和 SHA-256。使用合成图片、脚本、文件夹与隔离 SQLite，检查真实编译 renderer、preload、可信 IPC、键盘引用、鼠标和键盘排序、草稿持久化、浅深色及 1440 × 1000／1120 × 760 布局；不连接真实 API，不访问官方服务、不生成、不改变现运行版。

最终轮 `12be9bab-95a1-459c-98d8-74ebb4aa7ffc` 通过，包括未悬停时隐藏全部媒体排序／移除按钮的检查。jobs、network、subprocesses、confirmations 均为 0；源文件、已发送历史、方案、工作台保持不变，SQLite 重开检查通过。浅色大窗口和深色小窗口截图已人工查看。

## 交付边界

版本保持 1.0.0。根据用户后续“替换”指令，已打包并切换本地 MCP 体验版，未提交、推送或发布，正式安装版未改动。之前已完成的官网历史折叠与侧栏密度改动一并包含。`docs/USER_GUIDE.md` 未修改。

包目录为 `test-results/pure-mcp-preview-20261207-chat-attachment-mentions/win-unpacked`。静态包核对通过（554 个编译文件与当前构建一致），隔离实际 EXE／ASAR 启动、CLI／MCP、草稿重启与任务去重验收通过，无官方网络请求或真实生成。

通过应用保存／退出流程正常关闭旧体验版，离线备份 SQLite 后启动新包；未强退。切换前后官方连接、API 配置状态、Seedance20 技能（202 文件）、9 个项目和 31 条任务 ID 均一致。备份和切换回执保存在该输出目录下的 `saved-preview-sqlite` 与 `authorized-switch.json`。
