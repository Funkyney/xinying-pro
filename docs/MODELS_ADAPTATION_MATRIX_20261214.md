# 生成模型适配矩阵 · 2026-12-14

## 范围与结论

使用仓库内保存的官方声明快照，离线调用当前 `inspectGenerationModelCatalog`：共 **48** 个型号，**47 个通过只读契约兼容检查**，**1 个待适配**。本次未读取正式用户资料、未联网、未上传素材、未提交测试生成，所有条目的 `verifiedGeneration` 均为 `false`。

“兼容”只表示现有规划器能按声明映射已公开的模式与参数，并通过完整 CREATE 请求结构检查；不代表真实生成成功、人物素材可直接使用、当前账号有权限或任务一定能完成。提交前仍以当前目标的官方声明、实际素材规格及审核结果为准。

证据输入：

- `tests/fixtures/official-generation-models-20261214.json`：15 个图像条目、26 个视频条目、7 个处理条目。
- `tests/fixtures/official-generation-create-20261214.json`：完整 CREATE 请求契约。
- 检查入口：`src/main/official-mcp/generation-model-adapter.ts`。
- 对应离线回归：`tests/official-generation-catalog-20261214.test.ts`、`tests/official-image-catalog-20261214.test.ts`、`tests/generation-model-adapter.test.ts`。

## 模式说明

| 本地模式 | 含义 |
| --- | --- |
| `image-generation` | 图像生成或已映射的图像处理；并非都支持无参考图输入 |
| `text-to-video` | 纯提示词生视频 |
| `reference-to-video` | 已映射的普通参考生视频、数字人或专用视频处理入口；具体素材必填条件仍按该型号声明执行 |
| `image-to-video` | 首帧生视频 |
| `first-last-frame` | 首尾帧生视频 |

表中“类别”为当前目录对官方任务类型的投影；官方 `variant` 保留原值，不根据展示名称猜测或替换。

## 逐型号清单

| 类别 | 名称 | 官方 variant | 可选本地 mode | 状态 |
| --- | --- | --- | --- | --- |
| 参考生视频 | 可灵4.0 全能参考 | `kling-v4:reference2video` | `reference-to-video` | 兼容（只读） |
| 视频处理 | 可灵4.0 视频编辑 | `kling-v4:video-edit` | `reference-to-video` | 兼容（只读） |
| 首/尾帧生视频 | 可灵4.0 首尾帧 | `kling-v4:img2video` | `text-to-video`、`image-to-video`、`first-last-frame` | 兼容（只读） |
| 视频处理 | 视频编辑 Happy Horse | `happyhorse-1.0-video-edit:video-edit` | `reference-to-video` | 兼容（只读） |
| 视频处理 | 视频高清处理 | `vlc_enhance_video_hd:img2video` | `reference-to-video` | 兼容（只读） |
| 视频处理 | 视频生音效 可灵 | `kling-v2-1:video-to-audio` | — | 待适配 |
| 视频处理 | 视频延长 PixverseV6 | `pixverseV6.0:videoextend` | `reference-to-video` | 兼容（只读） |
| 图像处理 | Adobe 去背景 | `adobe_remove_bg:remove_bg` | `image-generation` | 兼容（只读） |
| 图像生成 | GPT Image 2 实验版 | `gpt-image-2_is_bmc:txt2img` | `image-generation` | 兼容（只读） |
| 图像生成 | GPT Image 2 稳定版 | `gpt-image-2:txt2img` | `image-generation` | 兼容（只读） |
| 图像生成 | GPT Image 2.5 Flare | `gpt-image-2.5-flare:txt2img` | `image-generation` | 兼容（只读） |
| 图像生成 | GPT Image 2.5 Sunburst | `gpt-image-2.5-sunburst:txt2img` | `image-generation` | 兼容（只读） |
| 首/尾帧生视频 | Happy Horse | `happyhorse-1.1:img2video` | `text-to-video`、`image-to-video` | 兼容（只读） |
| 参考生视频 | Happy Horse 参考生视频 | `happyhorse-1.1-r2v:reference2video` | `reference-to-video` | 兼容（只读） |
| 图像生成 | MidJourney V7 | `v70:txt2img` | `image-generation` | 兼容（只读） |
| 图像生成 | MidJourney V8.1 | `v81:txt2img` | `image-generation` | 兼容（只读） |
| 参考生视频 | MiniMax H3 全能参考 | `MiniMax-H3:reference2video` | `reference-to-video` | 兼容（只读） |
| 首/尾帧生视频 | MiniMax H3 首尾帧 | `MiniMax-H3:img2video` | `text-to-video`、`image-to-video`、`first-last-frame` | 兼容（只读） |
| 图像生成 | MiniMax H3 Image | `MiniMax-H3-Image:txt2img` | `image-generation` | 兼容（只读） |
| 图像生成 | Nanobanana 2.1 实验版 | `gemini-nano-banana-2.1_is_ai_studio:txt2img` | `image-generation` | 兼容（只读） |
| 图像生成 | Nanobanana 2.1 稳定版 | `gemini-nano-banana-2.1:txt2img` | `image-generation` | 兼容（只读） |
| 图像生成 | Nanobanana Pro 实验版 | `gemini-3-pro-image_is_ai_studio:txt2img` | `image-generation` | 兼容（只读） |
| 图像生成 | Nanobanana Pro 稳定版 | `gemini-3-pro-image:txt2img` | `image-generation` | 兼容（只读） |
| 数字人 | OmniHuman 2.0 数字人 | `omnihuman-2.0:img2video` | `reference-to-video` | 兼容（只读） |
| 首/尾帧生视频 | Pixverse V6 Max | `pixverseV6-max:img2video` | `text-to-video`、`image-to-video` | 兼容（只读） |
| 参考生视频 | Seedance 2.0 全能参考 | `doubao-seedance-2-0-260128:reference2video` | `reference-to-video` | 兼容（只读） |
| 参考生视频 | Seedance 2.0 全能参考(海外版) | `dreamina-seedance-2-0-260128:reference2video` | `reference-to-video` | 兼容（只读） |
| 首/尾帧生视频 | Seedance 2.0 首尾帧 | `doubao-seedance-2-0-260128:img2video` | `text-to-video`、`image-to-video`、`first-last-frame` | 兼容（只读） |
| 首/尾帧生视频 | Seedance 2.0 首尾帧(海外版) | `dreamina-seedance-2-0-260128:img2video` | `text-to-video`、`image-to-video`、`first-last-frame` | 兼容（只读） |
| 参考生视频 | Seedance 2.5 全能参考 | `doubao-seedance-2-5-260628:reference2video` | `text-to-video`、`reference-to-video` | 兼容（只读） |
| 参考生视频 | Seedance 2.5 全能参考(海外版) | `dreamina-seedance-2-5-260628:reference2video` | `text-to-video`、`reference-to-video` | 兼容（只读） |
| 首/尾帧生视频 | Seedance 2.5 首尾帧 | `doubao-seedance-2-5-260628:img2video` | `image-to-video`、`first-last-frame` | 兼容（只读） |
| 首/尾帧生视频 | Seedance 2.5 首尾帧(海外版) | `dreamina-seedance-2-5-260628:img2video` | `image-to-video`、`first-last-frame` | 兼容（只读） |
| 参考生视频 | Seedance 2.5 Flash 全能参考 | `doubao-seedance-2-5-flash-261115:reference2video` | `text-to-video`、`reference-to-video` | 兼容（只读） |
| 首/尾帧生视频 | Seedance 2.5 Flash 首尾帧 | `doubao-seedance-2-5-flash-261115:img2video` | `image-to-video`、`first-last-frame` | 兼容（只读） |
| 图像生成 | Seedream 5.0 Pro | `doubao-seedream-5-0-pro-260628:txt2img` | `image-generation` | 兼容（只读） |
| 图像处理 | Seedream 5.0 Pro 图层拆分 | `doubao-seedream-5-0-pro-260628:img2layer` | `image-generation` | 兼容（只读） |
| 图像生成 | Seedream 5.0 Pro(海外版) | `dola-seedream-5-0-pro-260628:txt2img` | `image-generation` | 兼容（只读） |
| 图像生成 | Seedream 5.5 | `doubao-seedream-5-5-261028:txt2img` | `image-generation` | 兼容（只读） |
| 图像生成 | Seedream 5.5(海外版) | `dola-seedream-5-5-261028:txt2img` | `image-generation` | 兼容（只读） |
| 参考生视频 | Veo3.1 参考生视频 稳定版 | `veo-3.1-generate-001:reference2video` | `reference-to-video` | 兼容（只读） |
| 首/尾帧生视频 | Veo3.1 稳定版 | `veo-3.1-generate-001:img2video` | `text-to-video`、`image-to-video`、`first-last-frame` | 兼容（只读） |
| 参考生视频 | Vidu Q3 参考生视频 | `viduq3:reference2video` | `reference-to-video` | 兼容（只读） |
| 首/尾帧生视频 | Vidu Q3 Pro | `viduq3-pro:img2video` | `text-to-video`、`image-to-video`、`first-last-frame` | 兼容（只读） |
| 首/尾帧生视频 | Vidu Q4 Preview | `viduq4-preview:img2video` | `image-to-video` | 兼容（只读） |
| 参考生视频 | Vidu Q4 Preview 参考生视频 | `viduq4-preview:reference2video` | `reference-to-video` | 兼容（只读） |
| 参考生视频 | Wan 3.0 全能参考 | `wan3.0-video:reference2video` | `text-to-video`、`reference-to-video` | 兼容（只读） |
| 首/尾帧生视频 | Wan 3.0 首尾帧 | `wan3.0-video:img2video` | `image-to-video`、`first-last-frame` | 兼容（只读） |

## 必须一并理解的限制

- **待适配项**：`kling-v2-1:video-to-audio` 的音频输出及专用处理流程尚未接入，不能冒充普通视频生成，也不提供可提交的本地模式。
- **固定默认不是自由开关**：目录对每个控制项分别记录官方默认值与能否切换。只能使用固定默认的型号，须由用户明确采用该值；不能为“兼容”静默改掉旧方案、用户当前开关或模型选择。当前快照中 MiniMax H3 视频与 Wan 3.0 的提示词优化固定为开；Seedance 2.0 与 Seedance 2.5 首尾帧的智能均衡固定为开。其他固定关项及输出格式限制以目录该条目的说明为准。
- **Wan 文档**：`Wan 3.0 全能参考` 声明了可选文档槽，但生成参考的文档上传路径尚未接入。PDF、Word 等可继续用于聊天分析和形成提示词，暂不作为文档原件传入生成参考；不会把文档伪装成图片或静默丢弃必填文档。
- **角色库范围**：当前带 `portrait_id` 的生成核验范围仅明确接入 `doubao-seedance-2-5-260628:reference2video` 与 `dreamina-seedance-2-5-260628:reference2video`。其余型号的“兼容”不代表角色库编号可用，也不代表可复用其他型号的授权范围。图像模型不把未支持的角色库编号替换成普通图片。
- **视频人物授权**：自动图片审核不适用于视频。视频仍走既有全片人物检查及独立官方人像授权；授权范围未核实、审核未完成或失败时停止，不能将人物标为无人绕过。新型号的普通参考探针不能证明人像授权可用。
- **实际素材校验**：本地素材需通过真实格式、尺寸、数量、时长、帧率等校验；新型号的云端素材需取得经官方身份核验的可信规格。缺失规格时在上传或生成前停止，不从缩略图、文件名或 URL 猜测。
- **专用处理**：Adobe 去背景当前仅映射 `trim=false` 的保留原图尺寸及默认透明背景路径，不将字符串背景选项冒充 RGBA；视频编辑、延长、高清和图层拆分仍执行各自原始必填素材规则。
- **目录作用域**：型号可见性、声明和可用性属于当前官方账号、项目与 MCP 对话。更换作用域、模型规则变化或下架不意味着清除历史参数；执行时仍重新核对目标，不自动替换为其他模型。

## 本次离线核对记录

2026-12-14，在纯内存 TypeScript 加载器中读取上述两个 fixture，并对 `model_config_list` 全部条目执行当前适配器，得到：

```json
{
  "count": 48,
  "counts": {
    "compatible": 47,
    "needs-adaptation": 1
  },
  "onlyNeedsAdaptationVariant": "kling-v2-1:video-to-audio",
  "verifiedGeneration": false
}
```

此矩阵是上述声明快照与当前代码的离线结果，不是实时账号权限清单，也不是 Windows／Mac 实机生成或性能验收报告。
