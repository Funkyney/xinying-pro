# 心影Pro 导演任务清单

使用 UTF-8 JSON。相对素材路径以清单文件所在目录为基准；推荐写绝对路径。

```json
{
  "version": 1,
  "projectId": "心影Pro本地项目ID",
  "prompt": "@图1 中的人物参考 @音频1 说话，场景参考 @图2。",
  "count": 3,
  "replaceMaterials": true,
  "settings": {
    "name": "镜头 07",
    "description": "可选说明",
    "modelName": "Seedance 2.5 全能参考",
    "mode": "reference-to-video",
    "aspectRatio": "16:9",
    "duration": 8,
    "resolution": "1080p",
    "audioEnabled": true,
    "videoFormat": "mp4",
    "networkEnabled": false,
    "autoPortraitAudit": true,
    "promptOptimizer": false,
    "draftMode": false,
    "smartBalance": true,
    "inspiration": {}
  },
  "materials": [
    {
      "kind": "file",
      "path": "C:\\shots\\07\\actor.png",
      "role": "character"
    },
    {
      "kind": "file",
      "path": "C:\\shots\\07\\dialogue.wav",
      "role": "other"
    },
    {
      "kind": "file",
      "path": "C:\\shots\\07\\empty-room.mp4",
      "personCheck": {
        "verdict": "no-person",
        "confidence": 0.9,
        "summary": "覆盖全片的关键帧只包含空房间和家具",
        "inspectedFrames": 18,
        "inspectionComplete": true
      },
      "role": "motion"
    },
    {
      "kind": "platform-portrait",
      "portraitId": "已同步的心影Pro虚拟人像ID"
    }
  ]
}
```

以上布尔值是需按当前账号、精确模型及模式核验的示例，不是通用默认值。新方案先用一次 `generation_options({mode})`（CLI：`generation-options --mode <mode>`）核对；不要复制示例覆盖已有项目或用户指定设置。`optionTransmission` 仅说明字段级传递依据，不代表完整请求已获提交许可。

## 字段

- `version`：固定为 `1`。
- `projectId`：心影Pro本地项目 ID，不是网页 URL 中的 remote projectId。
- `prompt`：Seedance 最终提示词，不能为空。
- `count`：1–20，默认 1。
- `replaceMaterials`：默认 true；true 表示最终素材和顺序完全以本清单为准。
- `settings`：可选。`mode` 为 `text-to-video`、`image-to-video`、`reference-to-video` 或 `first-last-frame`；其余值须符合当前模型及官方 MCP 契约。已有项目省略字段时会保留项目设置，不表示采用官网默认；必须先核对已有值。新方案应明确填写已核验的实际值。
- `materials`：数组顺序就是 APP 的最终创作顺序。Seedance 2.5 最多 30 图 / 10 视频 / 10 音频、合计 50 项；Seedance 2.0 最多 9 图 / 3 视频 / 3 音频、合计 15 项。虚拟人像计入对应的图片或视频数量。
- `kind: file`：本地图片、视频或音频。`role` 可为 `first-frame`、`last-frame`、`character`、`scene`、`product`、`style`、`motion`、`other`。
- `autoPortraitAudit`：Seedance 2.0 / 2.5 默认 true。图片由官网自动分析、审核并辅助录入角色库，不再单独创建授权任务；提交前必须确认官网开关生效。官网注明为实验功能，请勿传入真人形象 IP；满 300 项时官网会自动删除最旧角色。含人物视频不在该功能范围内。
- `resolution` / `videoFormat`：目录列出的 `4k`、`mp4`、`mov` 不代表每个模型和 MCP 入口都能等效传递；APP 会逐项校验，不静默降规格。
- `networkEnabled`：联网搜索布尔值；不固定开启。`optionTransmission.networkEnabled.on/off` 为 `unconfirmed` 时保持原设置并停止，不能因目录工具名是 `web_search` 就猜测顶层或 `tools[]` 参数。`declared-default` 只是与官方声明默认值一致，不是发出了独立开关。
- `promptOptimizer`：官网提示词优化，默认 false，避免改变定稿提示词。
- `draftMode`：样片模式，选择它须明确使用 480P + MP4 并关闭智能均衡。后续高清渲染属于独立付费操作，不在本次提交范围内。
- `smartBalance`：官网“智能均衡模式”，可能更慢但省积分。必须核对当前值的 `optionTransmission.smartBalance.on/off`；不固定关闭，也不为成功提交静默开启。
- `inspiration`：分类到选项名称的映射，每个分类最多一项；没有官方有效请求映射时保持空对象，不能根据网页预设名猜接口。
- `containsPerson`：启用官方自动图片审核时图片可省略。视频、或未启用该功能的图片，需要人物检查：任意帧有人为 true，确认整项无人为 false；不能只检查视频封面。音频不填。
- `personCheck`：仅用于已经完成视觉检查但结论仍需置信度路由的图片/视频。`verdict` 为 `person`、`no-person` 或 `uncertain`，`confidence` 为 0-1，`summary` 写可见证据，视频可写 `inspectedFrames`，完整覆盖检查时写 `inspectionComplete: true`。使用该字段时可省略 `containsPerson`；APP 会先复用文件缓存，再将全部歧义项批量交给 TypeSafe JEV。JEV 不接收原图/视频，不能凭空完成视觉识别；证据不足时仍会停止。
- `authorizeAsPortrait`：独立授权路径的图片/视频使用。开启官方自动图片审核时，图片忽略旧清单中的此字段，不重复授权；含人物视频仍强制独立授权。
- `kind: platform-portrait`：直接复用已同步到当前心影空间的虚拟人像。

自动审核图片示例故意不填 `containsPerson`、`personCheck` 和 `authorizeAsPortrait`，无需在 Codex 侧逐图识别；APP 会验证官网开关再交付原始路径。图片审核不会创建独立授权任务。含人物视频仍填 `containsPerson: true`，由一次 `generate` 在后台自动完成角色库授权，不需要用户再点击；APP 同时保留视频手动授权入口。

同一内容不能重复加入；提示词引用必须能在最终 `preview.orderedLabels` 中找到。图片、视频、音频独立编号，可以混排。开启官方自动图片审核时，图片保留非空 `referenceId` 和 `authorizationState: not-needed`，这是正确路径，不表示已通过审核；实际由官网处理。需要独立授权的含人物视频（及关闭自动审核时的含人图片）审核完成后必须替换为非空 `platformPortraitId`。官网审核失败时停止，不能降级绕过。
