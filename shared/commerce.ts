import type { JsonObject } from "./types.ts";

export type CommerceTool =
  | "viral-replication"
  | "short-drama"
  | "digital-human";
export const commerceTools: Record<CommerceTool, string> = {
  "viral-replication": "爆款复刻",
  "short-drama": "短剧带货",
  "digital-human": "AI 数字人",
};
export type CommerceAction = {
  id: string;
  tool: CommerceTool;
  label: string;
  method: "GET" | "POST" | "PUT";
  path: string;
  params: JsonObject;
  operationPath?: string;
  confirmPath?: string;
};
const replica = "viral-replication",
  drama = "short-drama",
  human = "digital-human";
const brief = {
  productName: "",
  sellingPoints: "",
  audience: { gender: "ANY", ageGroup: "24-30", tags: [] },
  storyStyle: "家庭温情",
  visualStyle: "",
  characterStyle: "",
  durationSeconds: 20,
};
function action(
  tool: CommerceTool,
  method: CommerceAction["method"],
  path: string,
  label: string,
  params: JsonObject = {},
): CommerceAction {
  return {
    id: `${tool}:${method}:${path}`,
    tool,
    method,
    path,
    label,
    params: { ...(path.includes("{id}") && { id: "" }), ...params },
  };
}
function quote(
  tool: CommerceTool,
  path: string,
  label: string,
  params: JsonObject,
  operationPath = "operations/{id}",
): CommerceAction {
  return {
    ...action(tool, "POST", path, label, { clientRequestId: "", ...params }),
    operationPath,
    confirmPath: `${operationPath}/confirm`,
  };
}
export const exactAnalysisPath = "analyses/quote";
export const exactProductionPath = "analyses/{id}/videos/quote";
export const timedScriptPath = "v2/scripts/quote";
export const timedRegeneratePath = "v2/creations/{id}/scripts/quote";
export const draftVideoPath = "drafts/{id}/videos/quote";
export function isReplicaScriptQuote(path: string) {
  return (
    path === "scripts/quote" ||
    path === timedScriptPath ||
    path === "creations/{id}/scripts/quote" ||
    path === timedRegeneratePath
  );
}
export function isReplicaVideoQuote(path: string) {
  return (
    path === "quote" || path === exactProductionPath || path === draftVideoPath
  );
}
const exactExample = {
  mode: "EXACT",
  recipe: "direct-edit",
  sourceAssetId: "",
  replacements: [
    {
      kind: "PRODUCT",
      imageAssetId: "",
      from: "原片中的商品",
      to: "目标商品",
    },
  ],
  requirements: "",
  resolution: "720p",
  audio: { replaceSpeech: false },
  subtitles: { removeOriginal: true, generateNew: false },
  aspectRatio: "9:16",
};
const similarExample = {
  mode: "SIMILAR",
  recipe: "first-frame",
  sourceAssetId: "",
  replacements: [
    {
      kind: "PRODUCT",
      imageAssetId: "",
      from: "原片中的商品",
      to: "目标商品",
    },
  ],
  resolution: "720p",
  aspectRatio: "9:16",
  subtitles: { removeOriginal: true, generateNew: false },
};
// 只有这里列出的工具入口能由调试页面访问。批准及确认不作为可编辑的任意请求。
export const commerceActions = [
  action(replica, "GET", "options", "查询可用模式与单价"),
  quote(replica, exactAnalysisPath, "1:1 · 分析原片报价", exactExample),
  quote(replica, exactProductionPath, "1:1 · 按分析编号获取制作报价", {}),
  quote(replica, "quote", "1:1 整片报价（旧直连）", exactExample),
  action(replica, "GET", "voices", "查询1:1配音音色"),
  action(replica, "POST", "source-speech", "识别1:1原片口播", {
    sourceAssetId: "",
  }),
  quote(replica, "script/quote", "1:1口播改写报价", {
    productName: "",
    source: "",
  }),
  action(replica, "GET", "script/{id}", "查询口播改写原单"),
  action(replica, "GET", "{id}/inputs", "读取已受理原单素材与字幕位置"),
  quote(replica, timedScriptPath, "同款 · 逐句剧本报价", similarExample),
  quote(replica, timedRegeneratePath, "同款 · 在原创作重新生成逐句剧本", {
    revision: 1,
  }),
  quote(replica, "scripts/quote", "同款剧本报价（整镜）", similarExample),
  quote(replica, "creations/{id}/scripts/quote", "重新生成同款剧本（整镜）", {
    revision: 1,
  }),
  action(replica, "GET", "drafts/{id}", "读取爆款剧本稿"),
  action(replica, "PUT", "drafts/{id}", "保存爆款剧本", {
    version: 1,
    digest: "",
    script: { narration: "", shots: [] },
  }),
  quote(replica, draftVideoPath, "爆款成片报价", {
    version: 1,
    digest: "",
  }),
  action(replica, "POST", "drafts/{id}/copy", "免费复制已确认剧本", {
    copyId: "",
    version: 1,
    digest: "",
  }),
  action(replica, "GET", "draft-copies", "查询剧本副本"),
  action(replica, "GET", "creations", "查询创作记录"),
  action(replica, "GET", "creations/{id}", "读取创作与当前剧本"),
  action(replica, "GET", "{id}/generation", "查询原单制作详情"),
  action(replica, "GET", "operations/{id}", "查询原单"),
  action(replica, "GET", "{id}/exports", "查询原单导出"),
  action(replica, "GET", "generation-progress", "查询原单制作进度", {
    ids: "",
  }),
  action(replica, "GET", "history", "查询历史"),
  action(replica, "GET", "finished", "查询成片"),
  action(drama, "GET", "video/options", "查询成片规格与单价"),
  quote(drama, "scripts/quote", "剧本报价", { assetIds: [""], brief }),
  action(drama, "GET", "scripts/{id}", "查询剧本操作"),
  action(drama, "GET", "drafts", "查询待确认短剧稿"),
  action(drama, "POST", "drafts", "免费保存自填短剧稿", {
    assetIds: [""],
    brief,
    scriptText: "",
  }),
  action(drama, "GET", "drafts/{id}", "读取剧本稿"),
  action(drama, "POST", "drafts/{id}/copy", "免费复制已确认短剧稿", {
    clientRequestId: "",
  }),
  action(drama, "PUT", "drafts/{id}", "保存剧本修改", {
    version: 1,
    scriptText: "",
  }),
  quote(drama, "drafts/{id}/videos/quote", "成片报价", {
    draftVersion: 1,
    resolution: "720p",
    ratio: "9:16",
  }),
  action(drama, "GET", "videos/{id}", "查询成片"),
  action(drama, "GET", "videos", "查询视频历史"),
  action(human, "GET", "presets", "查询系统音色"),
  action(human, "POST", "presets/{id}/prepare", "准备系统音色"),
  action(human, "POST", "presets/{id}/refresh", "刷新系统音色"),
  action(human, "GET", "script/templates", "查询口播模板"),
  quote(
    human,
    "portrait-review/quote",
    "人物图审核报价",
    { assetId: "" },
    "portrait-review/{id}",
  ),
  action(human, "GET", "portrait-review/{id}", "查询人物审核"),
  action(human, "POST", "portrait-consents", "登记有权使用的人物形象", {
    assetId: "",
    reviewId: "",
    subjectKind: "SYNTHETIC",
    statementVersion: "synthetic-v1",
    accepted: false,
  }),
  quote(
    human,
    "script/quote",
    "口播帮写报价",
    { styleId: "", prompt: "" },
    "script/{id}",
  ),
  action(human, "GET", "script/{id}", "查询口播文案"),
  quote(
    human,
    "speech/quote",
    "配音报价",
    { text: "", voiceId: "" },
    "speech/{id}",
  ),
  action(human, "GET", "speech/{id}", "查询配音"),
  quote(
    human,
    "video/quote",
    "成片报价",
    { consentId: "", speechId: "", prompt: "自然口播" },
    "video/{id}",
  ),
  action(human, "GET", "video/{id}", "查询成片"),
  action(human, "GET", "video/history", "查询视频历史"),
];
