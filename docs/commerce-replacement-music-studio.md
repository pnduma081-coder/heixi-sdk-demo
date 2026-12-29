# 0.6.0 带货替换与配乐工作室

运行 `pnpm dev:060`，在 [本机工作台](http://127.0.0.1:3443/) 打开 API 表单。SDK 路径使用登记过的 HTTPS 工作台域名。协议版本仍为 0.6.0，`pnpm dev:040` 保留旧菜单和旧接口。

| 功能 | API 表单 | SDK 路径 | page 与授权 |
| --- | --- | --- | --- |
| 带货替换 | `/local-api/commerce-replacement` | `/create/video/commerce-replacement` | `video:COMMERCE_REPLACEMENT` |
| 配乐工作室 | `/local-api/music-studio` | `/create/music-studio` | `music_studio` |

正式文档见 [SDK 指南](https://cdn.heixi.com/online/merchant-sdk/docs/0.6.0/sdk.html)、[API 指南](https://cdn.heixi.com/online/merchant-sdk/docs/0.6.0/api.html) 和 [OpenAPI](https://cdn.heixi.com/online/merchant-sdk/docs/0.6.0/openapi.json)。功能可用性和报价以本项目实际配置商户的授权及售价为准。

## 在页面上核对设置

- 带货替换先放原片，再放模特或商品图。两类都上传默认同时替换。想保留原人物时，在「补充要求」明确写“保留原人物，只替换手中的商品”。“其他内容不变”只保护没有要求替换的部分。点「报价试算」核对总价，再决定是否「同意报价并生成」。「直接生成」会提交收费任务，同一单只选一种方式。
- 配乐工作室点「刷新版本与价格」，按当前商户实际可选的 `v6` 或 `v6-mini` 核对每次算力。填好创作要求点「获取报价」，确认后再点「同意报价并生成」。完成后可逐首试听和下载。一次创作至少交付一首按次计费，全部失败时点「刷新原单」核对退款。

## 免费核价

在本机用 `node server/index.ts --sdk-060 --quote-only` 启动独立核价模式。商户后端按原方式加载项目配置。打开[接入设置](http://127.0.0.1:3443/integration)，点击「核对商户编号」。后端用当前会话和已配置的 HTTPS 来源调用 `POST /open/sdk/bootstrap`，只返回 merchantId，不兑换或转发一次性凭据。请先核对编号，再读取带货替换模型及配乐版本。

此模式仅允许上述身份检查、模型目录、配乐版本查询和配乐报价。自动事件轮询暂停，禁止批准、确认、提交与生成。正式嵌入、完整工作流和回调需使用正常启动模式。若返回 `40300 / errors.merchant.capabilityUnavailable`，请按当前商户的功能授权排查，保留 traceId。

## 合同基线

本分支在平台 1.26.2 候选的 `0.6.0` 文件上验证。候选 OpenAPI 共 155 条路径、166 个操作。新增两条复刻逐句剧本报价路径。本文件涉及的带货及配乐 12 组校验规则与上版一致。脚本校验的 OpenAPI SHA-256 更新为 `b0613b557981e6ccdfc01a9b9db642a31be1d1f3200ca57da03607d91b88cabd`。SDK 脚本内容未变。候选文件尚未分发。

### 上一正式源码修订的记录

SDK 和商户协议均为 0.6.0，OpenAPI 格式版本为 3.0.3。与 1.26 的 `7c81334c5` 分发包相比，本次[正式清单](https://cdn.heixi.com/online/merchant-sdk/manifest.json)中的 SDK 脚本未变。OpenAPI 的 153 条路径定义未变，变更集中在视频模型能力及其引用的音频结构。

- 正式清单 SHA-256 为 `dfa7a1d27bf3a280e7a7ceb5667dfc807520a65adde3b1314b69e04b38465c29`。
- OpenAPI SHA-256 为 `4aff2bde6659565e0de8a2520425fed6b3e783709b1a6405cd8dce6ed5365e1a`。

统一报价提交的 202 响应已包含 `DESIGN_JOB`、`APPAREL_WORKFLOW`、`VIDEO_WORKFLOW` 与 `AIGC_CANVAS` 四种受理类型。带货替换直接生成和报价提交都要求 `submission.kind === "VIDEO_WORKFLOW"` 和 `submission.contextKey === "COMMERCE_REPLACEMENT"`。服务端还核对 `existing`、原请求号、受理号、阶段和时间等字段。若返回 `generationTiming` 或 `failure.failureStage`，同样按合同校验。

示例使用手写商户客户端。`scripts/studio-schemas.mjs` 从指定文件提取这两项功能所需的校验规则，`server/studio-contract.ts` 使用 Ajv 严格校验。普通启动直接加载 `server/studio-schemas.json`，无需下载合同。对接新合同前先核对清单、文件摘要和差异，更新脚本中的固定摘要后使用 `node scripts/studio-schemas.mjs "$D/openapi.json" --write` 更新规则，再执行 `pnpm exec biome format --write server/studio-schemas.json`。省略 `--write` 时只比较规则。

## 宿主接入

`src/navigation.ts` 和 `src/router.ts` 登记四个入口。SDK 复用 `SdkPanel.vue` 的初始化、签名续期、用户切换及 `SdkWorkspace` 导航。已初始化的宿主可以按用户选择切换页面。

```ts
const openSdk = window.BlackRhinoSDK.init(createSdkOptions(actorId, handlers))
const instance = await openSdk({
  container, page: "video:COMMERCE_REPLACEMENT", credits: 0,
  profile: { displayName }, context: { demoUserId: actorId },
  showHeader: false, signal,
})
// 用户切换到配乐工作室时
await instance.navigate({ page: "music_studio" })
```

`handlers.sdkVersion` 传 `"0.6.0"`。后端从当前登录会话取得 externalUserId，浏览器提供的身份仅供比对。AK/SK、商户版本头由后端管理。以下路径的商户 API 前缀均为 `/api/v1`。

- `onBeforeGenerate` 的顶层 quoteId 是商户报价编号。后端通过 `GET /open/sdk/generation-quotes/{quoteId}` 核实用户、请求号、有效期、分项和总算力。零价也保留分项并批准。
- 带货替换走 `POST /open/sdk/generation-quotes/{quoteId}/approve`。配乐附带 featureConfirmation 时走 `POST /open/feature-operations/{id}/approve`，其中 id 取 featureConfirmation.quoteId。统一批准和功能批准二选一。仅把平台 approvalId 返回 SDK，嵌入页完成确认和历史交付。
- 保留 `sale-ledger.ts` 的售价事件与幂等结算。配乐用 auxiliaryOperationId，按 settlementId 去重，退款关联 originalDebitId。没有本地钱包前置条件，也不等待 onResult。

## 带货替换 API

`src/studio/ReplacementPage.vue` 的“报价试算”和“直接生成”共享参数。以下示例在商户后端调用，`user` 来自登录会话。上传原片与图片时，`MerchantClient.request` 将 externalUserId 放入 query，multipart 仅放 file。

```ts
const actor = user.externalUserId
const models = await api.request("/open/models", actor, {
  query: { capability: "video:COMMERCE_REPLACEMENT", configKey: "video_tool_commerce_replacement" },
})
// selected 为用户所选目录项，比例、清晰度、时长来自该项 capabilities.video。
const video = await api.request("/open/materials/videos", actor, { file: sourceFile })
const image = await api.request("/open/materials/images", actor, { file: productFile })
const input = {
  clientRequestId: crypto.randomUUID(), workflowType: "COMMERCE_REPLACEMENT",
  modelId: selected.publicModelCode, parameterSchemaVersion: selected.parameterSchemaVersion,
  platform: "DOUYIN_SHOP", contentLanguage: "zh-CN", language: "zh-CN",
  prompt: "", ratio, resolution, duration: String(duration),
  materials: [
    { role: "REFERENCE_VIDEO", assetId: video.assetId, url: video.url },
    { role: "PRODUCT_1", assetId: image.assetId, url: image.url },
  ],
}
const quote = await operations.call(user, "replacementQuote", input)
```

发起新报价或直接生成时，后端复查授权目录与当前参数版本、比例、清晰度、时长和图片数量，并用同一登录用户请求 `GET /open/materials/{assetId}`，核对资产编号、类型、原地址和有效期。图片、视频均由平台按用户授权。若素材已过期或不匹配，请重新上传。

只换人时将商品图换成一张 MODEL，同时替换时把 MODEL 放在原片和商品图之间。商品图最多三张，按当前顺序从 PRODUCT_1 连续编号。目录中生成单价及参考输入单价只用于展示，实际参考时长由平台测量。

`MerchantAiModel` 和 `PublicAiModel` 新增可选字段 `analysisCredit`。带货替换素材分析费按单计入平台总额，字段缺省或为 0 时免费。非零时每单只收一次，不受商户自设视频转售价覆盖。重试不重复收取，分析失败且没有创建视频时不单独扣费。生成请求不传该字段，宿主按平台冻结分项核对总额，不自行加价或另行批准分析。

| 选择 | 平台调用 | 受理与恢复 |
| --- | --- | --- |
| 直接生成 | `replacementDirect` 调用 `POST /open/video-workflows` | 保存 clientRequestId 与 submission.submissionNo |
| 报价试算 | `POST /open/generation-quotes`，正文为 externalUserId、path 和 input | 用户同意后 `replacementSubmit` 才按 quoteId 调用 approve 和 submit。重复读取已受理的原单返回相同受理号和 `existing=true` |
| 查询 | `GET /open/generations/{submissionNo}` | terminal 为 true 后核对扣退及 OUTPUT 视频。已受理、准备中、已移交均非成功 |
| 丢包与历史 | `GET /open/history/submissions/recoverable` 和 `GET /open/video-workflows?workflowType=COMMERCE_REPLACEMENT` | 先核对原请求号，活动列表查不到时继续查历史，不自动换号重提 |

### 带货替换模型目录

读取 `GET /open/models` 的 `data[].capabilities.video` 时，按 `PublicAiModelVideoCapabilities` 和它引用的两层音频结构校验。未声明音频能力的旧目录项仍可使用。

- `supportsAudio`、`supportsReferenceAudio` 可省略，出现时只能为 `true`。`maxInputAudios` 为 1–100 的整数。
- `audioCapabilities` 出现时版本须为 1，至少提供 `generatedAudio` 或 `referenceAudio` 之一，也可同时提供。生成音频须声明 `supported: true`，可选的 `defaultValue` 为布尔值。
- 参考音频按合同校验格式、模式、数量、文件大小和时长等限制。`allowedModes` 包含 `extend` 等合法选项，`audioOnly` 支持 `UNCONFIRMED`。视频的 `generationModes` 为字符串数组，按合同保留新模式。
- `maxInputVideos` 为非负整数，`referenceVideoMinSeconds` 和 `referenceVideoMaxSeconds` 支持非负小数。

上述字段只描述模型能力，不会自动写入带货替换的报价或生成请求。未知字段、越界值和缺失必填项仍会被拒绝。生成参数、审批和收费规则保持不变。

## 配乐 API

`src/studio/MusicPage.vue` 按 `GET /open/music-studio/options` 的 available 和 prices.variants 列出已定价的 v6 与 v6-mini。以下为自动作词示例。

```ts
const q = await operations.call(user, "musicQuote", {
  clientRequestId: crypto.randomUUID(),
  input: {
    version, mode: "song", title: "晨光", brief: "明快的开场歌曲",
    genre: "", use: "", mood: "", tempo: "", drums: "", structure: "", negative: "",
    instruments: ["钢琴"], voice: "auto", lyrics: null, seconds: null,
    sampleRate: 44100, bitrate: 192,
  },
})
```

自填歌词输入 1–4000 字，voice 可为 auto、m、f。纯音乐使用 instrumental 并省略 voice、lyrics。这两种模式的 seconds 可填 null 或 10–360 的整数。采样率可选 44100、48000，码率可选 128、192、256。其他长度及乐器去重规则见 `shared/studio.ts`。

1. `POST /open/music-studio/quote` 返回 id、merchantQuoteId、credits、quoteVersion、inputDigest、expiresAt、charged、state。该组配乐接口均在 query 绑定当前用户。
2. 用户同意后，`musicConfirm` 核对本地快照、原操作和当前版本售价，按 merchantQuoteId 只读获取商户售价分项。通过 `POST /open/feature-operations/{id}/approve` 批准，路径中的 id 为配乐操作编号。批准请求在 JSON 正文携带 externalUserId、merchantQuoteId、estimatedCredits、quoteVersion、inputDigest。纯 API 再调用 `POST /open/music-studio/operations/{id}/confirm`，正文仅含原版本和摘要。过期、改价或修改输入须重新报价。
3. 用 `GET /open/music-studio/operations/{id}` 查进度和退款，完成后用 `GET /open/music-studio/{id}` 读取作品。分页历史 `GET /open/music-studio` 支持 clientRequestId、cursor 和 completed=1。结果不明、退款中、待核对均先查原操作。
4. `TrackPlayer.vue` 按每条 tracks.position 请求 `GET /open/music-studio/{id}/tracks/{position}`。后端只代理当前用户的指定曲目，拒绝重定向、非音频和超限文件，按实际 audio/mpeg、audio/mp4、audio/wav 保存。至少交付一首按次计费，全失败核对原单退款，无视频回调依赖。作品或当前曲目过期时会暂停播放并释放本地音频。

## 隔离验证与上线核对

安装本项目依赖后，单元回归用 `pnpm test`，旧版专项用 `pnpm test:compat:040`。浏览器回归使用本机 Chrome、FFmpeg 和本项目的静态测试文件。将获准使用的候选 `0.6.0` 文件放入本项目忽略目录 `.local/verification/contracts`，包括 `openapi.json` 及 `black-rhino-sdk.iife.js`。下列入口校验文件摘要，在浏览器中拦截外部请求。文件更新后须先核对合同差异。

```sh
set -e
D="$PWD/.local/verification/contracts"
node scripts/studio-schemas.mjs "$D/openapi.json"
F072_OPENAPI="$D/openapi.json" \
F072_SDK_IIFE="$D/black-rhino-sdk.iife.js" SDK_UI_EVIDENCE_DIR="$PWD/.local/verification/pages" \
node --test --test-concurrency=1 tests/f067/local-api-pages.mjs tests/f067/parameter-pages.mjs tests/f067/sdk-browser.mjs tests/f067/public-host.mjs tests/f072/pages.mjs tests/sdk-creation-guide.mjs
```

- 合成验证覆盖真实 SDK 脚本与宿主之间的握手、页面导航、报价回调、商户 HTTP 服务、SQLite、请求及响应校验、视频和多曲目播放下载。会员页、平台接口、供应商和扣退均使用替身。验签测试使用独立密钥，在本机回环地址投递合成回调，核对重复投递与退款乱序。
- 在已确认的联调环境核对真实授权、目录、素材、两项报价及 HTTPS 嵌入。未经另行确认，不执行真实批准、确认、提交、直接生成、实际扣费或外部回调测试。
