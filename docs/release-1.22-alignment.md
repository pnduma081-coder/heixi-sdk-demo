# 平台 1.22 与商户 SDK/API 0.6.0 接入对照

核对日期：2026-12-08。平台公开合同基准为 `8474179c0a758bea2157a5d9d27674ba03104bf4`；本示例仍使用 SDK/API 0.6.0。平台发布版本与商户协议版本不是同一个版本号。本说明只描述商户可调用的合同及示例接法，不把会员端功能视为商户授权。

## 能力范围

| 能力 | 商户 Open API / SDK | 会员端差异 |
| --- | --- | --- |
| 1:1 复刻 `EXACT` | 整片报价、批准、确认；保留原声或替换口播 | 会员登录与扣费入口不同，不能直接复用会员路由 |
| 新版爆款 `SIMILAR` | 免费解析、稿件编辑、制作报价、批准确认、免费复制、统一创作记录 | 商户已开放对应工作流，仍以外部用户归属和商户冻结售价结算 |
| 短剧常规 | 生成或自填剧本、编辑、成片报价与制作；速度为 `standard` | 会员页采用会员报价和提交入口 |
| 短剧极速 | 当前不开放；不能提交 `speed: fast` | 会员端按实时开放情况提供 `standard` / `fast`，不是 `normal` / `fast` |
| 成片模型选择 | 平台按已发布功能绑定和原单快照执行 | 会员极速的供应商绑定、价格不构成商户配置 |

API 根路径为 `https://api.heixi.com/api/v1`。商户后端使用 `/open/video-workflows/{tool}`，SDK 内嵌页使用 `/sdk/client/video-workflows/{tool}`。素材、稿件、操作和结果均按同一商户外部用户隔离。浏览器只与自己的商户后端或 SDK 会话交互，SK 不进入前端。

通用设计/服装/视频任务 API 可直接受理生成；这不适用于电商视频工作流。复刻、短剧和数字人的收费阶段都按“报价 → 商户批准 → 原操作确认 → 查询”受理，0 算力报价同样需要批准和确认。

## 爆款复刻

新版爆款使用 `SIMILAR / first-frame`，流程为：

```text
免费解析报价 → 批准/确认 → 读取稿件 → 修改并保存
  → 取得当前稿制作报价 → 批准/确认 → 图片 → 视频 → 导出
```

新增公开入口包括 `scripts/quote`、`drafts/{id}` 的读取/保存、`drafts/{id}/videos/quote`、`drafts/{id}/copy`、`creations` 的列表/详情，以及符合状态条件后按当前创作版本重新请求解析的 `creations/{id}/scripts/quote`。完整请求与恢复步骤见 [商户复刻对接](OPS197-0.6.0-爆款复刻接入与交付.md)。

接入时需保留三类 ID：稳定创作 ID、稿件 ID、每个执行阶段的操作 ID。保存稿件带 `version` 和 `digest`，制作报价带最新稿件引用；批准与确认使用对应操作的 `quoteVersion` 和 `inputDigest`。关闭页面、刷新或素材相同都不能代替用户确认。

解析阶段售价为 0；制作确认统一收取规划、图片和视频费用，金额及分项取本次报价。免费复制只建立可编辑稿件，未来制作并不免费；同一原稿及副本的规划费是否保留，由既有成片扣退款状态决定，客户端不自行判断免收。制作失败按本单冻结金额全退，旧订单保持原合同。

新版爆款不提交 `audio` 或 `requirements`：编辑确认稿中的画面、动作和对白，由视频模型生成声画。`EXACT` 仍使用整片报价与原音频设置。不要把旧 `script/quote`（口播帮写，单数）当作新 `scripts/quote`（完整剧本解析，复数）。

## 短剧常规的公开旅程

以下相对路径位于 `/open/video-workflows/short-drama`，SDK 渠道有对应路径。

1. `GET video/options` 读取可用清晰度、比例、商户每秒售价和分段上限。商户响应不返回会员 `speeds` 菜单。
2. 生成剧本：`POST scripts/quote` 报价，批准后 `POST operations/{id}/confirm`；通过 `GET scripts/{id}` 读取结果和稿件引用。已有自己的剧本时可用 `POST drafts` 新建自填稿，不需要伪造生成操作。
3. `GET drafts/{draftId}` 读取稿件，`PUT drafts/{draftId}` 按稿件版本保存结构化修改或 `scriptText`；保存后使用服务器返回的最新版本。`GET drafts` 读取待确认稿。
4. `POST drafts/{draftId}/videos/quote` 发送 `clientRequestId`、`draftVersion`、`resolution`、`ratio`；省略 `speed` 即常规，也可显式传 `standard`。展示报价，再批准和确认原操作。
5. `GET videos/{operationId}` 读取制作、交付及退款状态，`GET videos` 查询历史。稿件提交后只读；重新编辑已提交稿通过 `POST drafts/{draftId}/copy` 建立副本，不覆盖原稿。

成片报价示例：

```json
{
  "clientRequestId": "short_drama_video_20261208_01",
  "draftVersion": 2,
  "resolution": "720p",
  "ratio": "9:16",
  "speed": "standard"
}
```

清晰度与比例取实时 `video/options`，版本取刚读取或保存的稿件。不要复制会员的极速价格、固定写入未开放规格，或把原请求号用于不同稿件/速度。报价后稿件或价格变化须重新核对，受理超时则先查原单。

短剧剧本与成片是各自独立的报价操作；这与新版爆款“解析免费、制作统一收费”的规则不同。最终费用读取商户冻结报价与扣退款回执，内部参考图、分段生成不由商户另外收费。

## 短剧模型阶段与进度

平台当前成片发布包含三个阶段：

| 阶段 | 作用 | 商户职责 |
| --- | --- | --- |
| `ASSIST` | 将确认剧本改写并拆成视频段落 | 读取原单状态，不另发规划模型请求 |
| `KEY_IMAGE` | 按单需要生成角色定妆图、场景参考图 | 展示服务端返回的实际进度；不是每笔都有同样的参考图 |
| `DRAMA_VIDEO` | 按冻结模型生成各段视频，之后交付或拼接 | 查询同一成片单，不单独重提失败分段 |

模型由平台功能发布绑定并在受理时冻结，商户请求无需传这些阶段或供应商模型 ID。会员 `fast` 对应独立功能 `SHORT_DRAMA_VIDEO_FAST`，与常规 `SHORT_DRAMA_VIDEO` 共用这套流程；当前商户报价入口仅允许常规，不因模型服务已配置极速而自动开放。

成片改写规划的 2 分钟超时不是整片完成时限；`VIDEO_PLAN_TIMEOUT` 表示该规划阶段未按时建立成片单，按原单核对失败与退款，不据此承诺全部视频两分钟完成。制作阶段完成不等于文件已可交付。根据原单状态、实际结果地址和退款状态展示，网络中断后恢复同一笔，不凭固定等待时间或前端模拟进度宣告完成。

专用短剧页已接入自填、待确认稿读取、编辑和已提交稿免费复制；通用调试面板保留公开请求示例，页面不会自动调用会员极速或供应商接口。

## 历史与兼容

旧整片订单、旧稿件和原扣退款均按其冻结合同恢复；新解析/制作只作用于新请求。新爆款记录从 `creations` 读取，旧 `history`、`finished`、`draft-copies` 保留兼容，不把免费分析与收费制作重复显示为两次创作。

本地作品库只自动保存已接入的 API 结果及旧归档结果。当前 SDK 新结果在内嵌页展示、通过其历史恢复；不重新要求宿主 `onResult`，也不把工作流状态字段当作通用 API 的 `submissionNo`。售价事件按 `eventId`、`settlementId` 幂等记录，退款关联 `originalDebitId`。

## 核对来源与验收边界

上述合同直接核对同一平台提交的下列源码，旧说明与当前实现不一致时按当前路由和校验处理：

- `apps/backend/api/src/modules/video-workflows/merchant-viral-replication.controller.ts`：双渠道复刻公开端点。
- `apps/backend/api/src/modules/video-workflows/viral-replication-drafts.service.ts`、`viral-replication-creations.service.ts`：版本保存、免费复制、创作与操作的关联。
- `apps/backend/api/src/modules/ai-design-charging/viral-replication-reviewed-script.ts`：规划费保留与退款后的重收。
- `apps/backend/api/src/modules/video-workflows/merchant-short-drama.controller.ts`、`merchant-short-drama.service.ts`：商户短剧端点与仅常规选项。
- `apps/backend/api/src/modules/ai-design-charging/short-drama-video.service.ts`、`packages/ai-model-contracts/src/short-drama-video.ts`：商户速度限制及三阶段常量。

本示例的合成接口、临时 SQLite 与隔离浏览器回归可验证请求体、操作关联、编辑冲突、批准确认、恢复与页面行为；不能据此声称真实供应商、正式扣费、真实成片质量或 CDN 文档已验收。历史真实验收保留在 `docs/production-acceptance/`，不作为本次新增工作流的真实收费证据。

## 首轮流程验证（2026-12-08）

任务分支 `codex/align-release-122`，比较基线 `cbafc6bb10140d26bcf4b551c20579a9c5cae8c5`。本次共改动 19 个文件，其中 16 个受支持的代码/测试文件、3 份 Markdown 文档；没有替换 SDK 二进制。

| 检查 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过 |
| 16 个变动支持文件的 Biome | 通过 |
| `git diff --check` | 通过 |
| 0.6.0 / 电商工作流定向回归 | 17 项通过 |
| `pnpm test:compat:040` | 23 项通过 |
| 独立 Chrome 完整页面旅程 | 1 项通过，平台与供应商使用合成响应 |

浏览器验证覆盖 1:1 具体音色与原单成片；新版爆款 0 算力解析、字幕设置、稿件版本/摘要保存、编辑后旧报价失效、重复确认只受理一次、`READY` 暂缺地址时不交付，以及原作和同源两个副本各自打开。复刻与短剧复制遇到响应丢失后均复用同一幂等键；短剧新副本以新稿 ID、版本 1 取得成片报价，请求不带极速参数，复制本身不收费。另核对退款待核对、过期成片无地址的展示边界。

桌面宽 1500 像素、手机视口 390×844 已验证。手机布局回执确认文档宽 390 像素、只有一个全局页头；未以全页长截图代替手机视口检查。最终本地证据目录为 `.local/output/playwright/release122/`：

- `validation.json`：验证结果、命令与文件摘要。
- `replica-desktop.png`：复刻桌面。
- `replica-mobile-viewport.png`、`replica-mobile-layout.json`：复刻手机视口及布局数据。
- `short-drama-desktop.png`：短剧桌面。

本轮验证未使用真实商户凭据、未读取真实环境文件或生产数据，真实收费生成 0 次；临时浏览器、服务、数据库和构建产物已由测试清理。证据仅保存在本机忽略目录，示例代码和文档尚未提交、推送或发布；本次没有覆盖数字人及通用 API 的全部业务旅程。


## 参数逐项对照与本轮返工（2026-12-08）

用户指出首轮只对齐流程，遗漏最新页面可设置的参数。本轮沿用 `codex/align-release-122`，保留已完成的报价、恢复、复制和退款处理，先按公开服务校验与实际页面逐项核对，再补表单。以下为本轮实施合同；最终验真完成前不把首轮结果视为完整参数验收。

| 工作流 / 字段 | 当前公开合同与主页面依据 | SDK 首轮差异 | 本轮处理与验证 |
| --- | --- | --- | --- |
| 短剧商品与素材 | `assetIds` 1–4 张有序图片；商品名≤40、卖点≤50，首图为封面 | 已有上传/长度限制；缺显式主图切换 | 复用素材位，调整首图顺序并核请求与回填 |
| 短剧受众 | `gender` ANY/MALE/FEMALE、5 档 `ageGroup`；标签≤3 个、每个≤10 字，允许自填 | 只有固定标签 | 补自填标签，拒绝重复/超长/超过3个，恢复原稿原值 |
| 剧情风格 | `storyStyle` 必填、≤20 字，主页面有预设与自定义 | 只有4个固定预设 | 补自填风格，并保留平台实际预设文字 |
| 视觉风格 | `visualStyle` 选填、≤20 字，主页面有预设与自定义 | 表单与请求均遗漏 | 补控件；未选择时省略，不给旧稿注入默认值 |
| 人物风格 | `characterStyle` 选填、≤20 字，主页面有预设与自定义 | 表单与请求均遗漏 | 同上，按原稿回填自定义值 |
| 短剧时长 | `durationSeconds` 为15–60整数；主页面15/20/30快捷选项及自填 | UI固定20秒，仅能恢复旧稿时长 | 补完整范围输入，报价、状态、恢复显示使用同一值 |
| 自填短剧 | `POST drafts` 接收 `assetIds/brief/scriptText`，正文≤3000字；不生成剧本模型 | 公开文档有说明，但专用页面/操作目录无入口 | 补免费保存自填稿，成功后按返回id/version报价；未知提交先查待确认稿，不自动重发 |
| 待确认短剧稿 | `GET drafts` 分页查询、`GET drafts/{id}`恢复 | 缺主动恢复入口 | 补列表与原稿回填，覆盖自填/AI/免费副本；不清空或覆盖其他稿件 |
| 结构化短剧编辑 | `speaker`、画面、台词、时间等以合同为准；speaker为稿内角色或旁白 | 漏说话人编辑，缺说话人控件 | 按主页面补角色/旁白选择，保留已有speaker值；角色改名不自动改引用，不擅改镜头时间或缺省旧字段 |
| 短剧成片规格 | `resolution/ratio` 来自实时options，最新draftVersion；商户仅standard | 已对齐 | 保持；不加会员fast，不变价或供应商字段 |
| 1:1音频 | `replaceSpeech`、可选具体voiceId、≤500字script；voiceGender保留旧单合同 | 具体音色已补 | 保留原价/原单，恢复旧请求不按新表单重新组装 |
| 1:1字幕 | removeOriginal/generateNew互斥规则；仅新口播字幕可传 `position`：BOTTOM/LOWER_THIRD/CENTER/TOP；省略时跟随原片 | 漏位置控件及恢复 | 补四档与跟随原片；关字幕/口播或SIMILAR时不发送position，旧请求原body不变 |
| 1:1画面比例 | 实际输出跟随原片；公开aspectRatio枚举只影响SIMILAR | 首轮允许选择，预览可能误导 | 1:1展示实测原片比例，不能把4:3源比例传入输出枚举；SIMILAR继续可选 |
| 1:1口播辅助 | 主页面有原片识别、恢复识别稿与AI改写；商户source-speech、script/quote、script/{id}已公开 | 首轮只支持手填 | 用显式按钮识别；AI改写独立报价批准/原单查询，结果由用户应用，不自动触发Provider |
| 原单字幕识别 | 已受理:id/inputs返回delivery及detectedSubtitlePosition | 缺输入查询及已识别位置回显 | 显式position优先，只有原单已生成新字幕且未显式位置时使用识别位置回显；不改冻结body |
| 0.6复刻视频上传 | 主页面及公开上传支持MP4/MOV，最多50,000,000字节 | 首轮仅MP4并用50MiB | 只扩既有0.6视频上传路径，0.4入口/图片上传不变 |
| 新爆款字幕 | 只传removeOriginal=true与generateNew；不允许position/audio/requirements | 首轮已补需要字幕 | 保持，继续断言无1:1字段串入 |
| 1:1画面要求 | `requirements` 为独立文本≤2000，不是商品名称；商品名称对应replacements[].to | 原先把商品名重复写入requirements | 主页面无该控件，新单沿主页面发送空串，不新增画面要求输入；旧订单原body照旧恢复 |
| 新爆款剧本 | narration声音风格，shots画面/动作/镜头/对白；id/时间不变，version/digest绑定；sceneCuts保留原候选 | 首轮是整段动作输入，未保留切换候选 | 补逐句固定时间、切换保留/去掉与恢复、4000/500字限制、旧原声只读；无效编辑阻止保存/报价 |
| 系统生成字段 | clientRequestId、operationId、稿件version/digest、quoteVersion/inputDigest | 已对齐 | 继续由工作流产生/冻结，不变成用户随意覆盖的默认项 |

主仓只读来源：`packages/ai-model-contracts/src/short-drama-script.ts`、`apps/backend/api/src/modules/video-workflows/merchant-short-drama.service.ts`、`apps/backend/api/src/modules/ai-design-charging/short-drama-script.service.ts`、`viral-replication-source.ts`，以及新版 `DramaProductStep.vue`、`DramaScriptStep.vue`、`ReplicaSetupStep.vue`。只有商户公开合同允许的字段接入本示例；主页面行为用来核对默认、编辑与恢复，不能用于突破商户权限。

本轮隔离浏览器使用动态本机端口和临时SQLite，不占用真实商户服务3443；已有真实服务由主执行方管理。没有发起真实或0价Provider生成，没有读取真实环境配置/业务库，不改平台、0.4.0已发布IIFE或版本配置。已完成受影响类型/Biome、两张页面参数与回填旅程，以及0.4.0 `MODEL_SELLING`/`PRODUCT_REPLACEMENT`对应旧消费者回归。


### 参数返工验证结果

最终差异相对同一基线共 **32 个文件（29 个支持文件、3 份文档）**。工作分为短剧表单/稿件、复刻参数/稿件编辑、共享公开操作目录和聚焦验证四部分；新增规则拆在各自功能目录，未改0.4.0已发布IIFE、版本选择或旧任务请求/鉴权实现。

- `pnpm typecheck`、29个变动支持文件Biome、`git diff --check` 通过。
- `pnpm test:compat:040` **25项通过**，含点名的 `MODEL_SELLING`、`PRODUCT_REPLACEMENT` 两条旧0.4.0直接受理、精确素材角色、版本头、重复原请求不重提和最终结果查询；不是新版 `PRODUCT_REPLACE` 的替代测试。
- 0.6工作流、受限上传与分镜编辑专项 **27项通过**。0.6 MP4和MOV按50,000,000字节界限；0.4没有获得新视频上传入口，错误MIME/超限不传上游。
- `pnpm test:local-api-pages` 的完整流程通过；补验场景切换删/恢复、空动作与超长动作不能继续报价。
- `node --disable-warning=ExperimentalWarning --test tests/f067/parameter-pages.mjs` 的参数完整旅程通过：37秒自定义时长、三种自定义风格、标签/封面顺序进入实际请求，15/60可选、越界/小数阻止；空风格省略、旧稿恢复为空；自填保存响应丢失后只从列表恢复，不重复创建。1:1识音/改写显式触发、改写商品名独立、字幕显式位置/关闭省略/识别位置回显、冻结原body不变。

最新参数截图和回执位于 `.local/output/playwright/release122-parameters/`，只证明合成平台下的请求、状态和页面行为；彩条夹具仅用于隔离测试，不作为真实生成质量素材。真实商户验收由主执行方另行使用已核实的杯子素材、真实报价和费用账本进行。本轮代码仍未提交、推送或发布；测试不占用已运行的3443商户服务，临时服务/浏览器/数据库/构建目录由各测试清理。


## 本轮生产付费验收（2026-12-08）

在上述参数返工后，用户批准两项目合计九个用例、总毛扣不超过5000算力，退款不补额度，失败不自动追加新单。最终**7项出片、2项失败**，实际毛扣4758、退款1550、净扣3208，剩余毛扣预算242；没有新增失败重试。SDK仍是32文件未提交、未推送、未发布，0.4/0.6已发布二进制没有替换。

| SDK用例 | 原单 | 毛扣 / 退款 | 实际结果 |
| --- | --- | --- | --- |
| 0.6 EXACT | `1dc4b340-5dd6-4029-90d1-89150fdb3eb5` | 200 / 0 | Brioi标准成功，4秒480×854；具体音色、替换口播及TOP字幕进入真实请求，顶部字幕与完整播放/解码通过 |
| 0.6 SIMILAR | `7304f81d-35b6-4e62-a282-c7315da23479` | 220 / 0 | Brioi首帧别名成功，免费解析及对白修改保存至v2后制作，4秒480×854成片完整播放/解码通过 |
| 0.6 常规短剧 | `154c054d-00f8-4974-943f-8bfb242214dc` | 1550 / 1550 | 31秒稿在split规划阶段 `VIDEO_PLAN_TIMEOUT`，未进入定妆图或视频，已全退 |
| 0.4 MODEL_SELLING | `GS202612080419015999AURHI` | 240 / 0 | 精确旧direct API成功，完整解码通过 |
| 0.4 PRODUCT_REPLACEMENT | `GS2026120804200795973JI08` | 240 / 0 | 精确旧direct API成功，未以新版PRODUCT_REPLACE代替 |

会员端常规31秒、极速31秒、保留原声1:1均出片；会员爆款零价解析 `f3dfb70b-a915-4d51-9352-24231109ca9c` 因 `REPLICATION_TRANSCRIPTION_FAILED` 失败，0扣费、未提交视频。0.4两单仍用既有mini模型：请求480P，实际496×864、容器4.096秒；旧direct API按真实目录核价后受理，未虚构服务端冻结价。

SDK常规短剧提交发生在模型后台发布之后、总站目录同步之前，仍为旧平台发布3，且未到视频阶段，不能作为Brioi标准常规短剧出片通过。现三项视频绑定已完成Brioi标准改绑及总站同步；极速保留Prime、原售价与0.4旧绑定不变。首轮留下失败和Brioi常规短剧出片的待验边界；下节记录用户另行授权后的重验，未以会员旧渠道成功代替。

本轮真实记录见相邻主仓 `.local/release/8474179c0a758bea2157a5d9d27674ba03104bf4/acceptance/2026-12-08-release122-paid/ledger.json`、`report.md` 和 `results/`，0.4旧调用细证据保留本项目 `.local/acceptance/release122/results/legacy-040-results-summary.json`。图像抽帧、字幕位置及媒体技术检查不等于人耳音色/口型验收。原参数验证回执保留为历史，不用新增付费结果覆盖其合成测试来源。


## 两项获批重验通过（2026-12-08）

用户要求重验，并批准累计毛扣上限6528，仅新增会员爆款220、SDK常规短剧1550各一单。两项均成功，九项用例现都有真实成功出片证据，累计毛扣6528、退款1550、净扣4978，剩余毛扣预算0；首轮失败历史保留，未再追加订单。

- SDK常规新稿 `87e05155-9ca2-59dd-ab42-43429cbfa116` v1来自已确认旧稿的免费复制；新单 `0e2e84ac-a256-4329-a976-70f0567dc367`、请求 `f52dc279-f0a1-4284-8d27-fdfd76b655fd` 按当前平台发布4/执行3使用Brioi标准。规划、2人物/1场景图、16+15秒两段及拼接均完成，READY，1550扣/0退；31秒480×854、30fps、H264/AAC，完整播放和解码通过。
- 会员爆款新单 `3b7094a1-870f-44d2-a095-42c2b5d4fe8f` 使用已验证口播素材与Brioi首帧别名，READY，220扣/0退；4秒480×854、30fps、H264/AAC，完整播放和解码通过。

重验的媒体与回执在相邻主仓 `.local/release/8474179c0a758bea2157a5d9d27674ba03104bf4/acceptance/2026-12-08-release122-paid/results/member-similar-retest1*` 和 `sdk-drama-retest1*`；`ledger.json` 区分首轮与重验费用。重验完成时32文件代码和文档尚未提交、推送或发布；随后用户确认验收成功并授权提交发布，收口见下节。原参数测试回执保持历史来源，未因本次验收改动运行代码。


## 用户确认与0.6.0示例源码发布

用户明确确认“这边验收成功，那边也提交发布”，并要求按0.6.0版本分支组织。本次来源任务为 `codex/align-release-122`，比较基线 `cbafc6bb10140d26bcf4b551c20579a9c5cae8c5`；新增发布说明和开发发布记录后共 **34个文件：29个运行/测试文件、5份文档**。29个运行/测试文件的SHA与原参数验收回执逐一一致，复用已通过的类型、Biome、27项专项、25项0.4兼容及两套隔离浏览器结果；本次只对收口文档和Git差异做必要检查，没有新增付费生成。

声明发布顺序为：任务分支提交并推送 → 快进 `development` → 创建 `release-0.6.0` → 固定 `v0.6.0` 源码标签和GitHub Release → `main` 快进同一提交。具体提交、远端引用和Release地址由Git历史及本机发布回执证明。保护 `release-0.3.0`、`release-0.4.0` 和既有 `v0.4.0`；不移动历史标签，不替换任何0.4/0.6 IIFE，也不变更SDK/API版本选择。

本项目没有npm或CDN发布入口，发布的是商户示例源码和文档，GitHub提供该标签源码归档；正在运行的本机服务不因源码合并而手工停启。主仓平台上线与成功标签由主执行方独立收口，本项目不操作主仓。发布范围与使用方式见 [0.6.0发布说明](releases/0.6.0.md)。
