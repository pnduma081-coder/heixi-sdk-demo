import type { JsonObject } from "./types.ts";

// 可选目录价仅用于展示，不作为生成输入或额外的审批金额。
export type ReplacementModel = JsonObject & {
  publicModelCode: string;
  parameterSchemaVersion: string;
  analysisCredit?: number;
};
export const replacementModels = {
  capability: "video:COMMERCE_REPLACEMENT",
  configKey: "video_tool_commerce_replacement",
};
export function studioFeature(value: unknown) {
  return (
    value === "COMMERCE_REPLACEMENT" ||
    value === replacementModels.capability ||
    value === "MUSIC_STUDIO" ||
    value === "music_studio"
  );
}
export const videoDefaults = {
  workflowType: "COMMERCE_REPLACEMENT",
  platform: "DOUYIN_SHOP",
  contentLanguage: "zh-CN",
  language: "zh-CN",
};
export const musicFields = {
  title: ["歌曲标题", 120],
  brief: ["创作描述", 2000],
  genre: ["曲风", 120],
  use: ["用途", 80],
  mood: ["情绪", 80],
  tempo: ["速度", 40],
  drums: ["打击乐", 60],
  structure: ["段落走向", 100],
  negative: ["排除要求", 300],
} as const;
export const sampleRates = [44100, 48000];
export const bitrates = [128, 192, 256];
export function instruments(values: string[]) {
  return [
    ...new Set(
      values
        .flatMap((v) => v.split(/[,，、]/))
        .map((v) => v.trim())
        .filter(Boolean),
    ),
  ];
}
export function musicError(input: JsonObject) {
  const song = input.mode === "song";
  const keys = new Set([
    ...Object.keys(musicFields),
    "mode",
    "version",
    "sampleRate",
    "bitrate",
    "seconds",
    "instruments",
    ...(song ? ["voice", "lyrics"] : []),
  ]);
  if (
    Object.keys(input).some((k) => !keys.has(k)) ||
    (!song && input.mode !== "instrumental") ||
    !["v6", "v6-mini"].includes(input.version as string) ||
    !sampleRates.includes(input.sampleRate as number) ||
    !bitrates.includes(input.bitrate as number)
  )
    return "请核对配乐模式、版本、采样率、码率和输入字段";
  for (const [key, [label, max]] of Object.entries(musicFields)) {
    const text = input[key];
    if (typeof text !== "string" || text.length > max)
      return `${label}须为不超过 ${max} 字的文本`;
  }
  const list = input.instruments;
  if (
    !Array.isArray(list) ||
    list.some((v) => typeof v !== "string") ||
    instruments(list).length > 32 ||
    instruments(list).join("、").length > 100
  )
    return "主奏乐器最多 32 项，含分隔符共 100 字";
  const { lyrics, seconds } = input;
  if (
    song &&
    (!["auto", "m", "f"].includes(input.voice as string) ||
      (lyrics === null
        ? seconds !== null
        : typeof lyrics !== "string" || !lyrics.trim() || lyrics.length > 4000))
  )
    return "请核对人声和歌词，自动作词须使用自动时长，自填歌词为 1–4000 字";
  if (
    seconds !== null &&
    (!Number.isInteger(seconds) ||
      Number(seconds) < 10 ||
      Number(seconds) > 360)
  )
    return "目标时长应为 10–360 的整数秒或自动";
  if (
    !instruments(list).length &&
    !["brief", "genre", "use", "mood", "lyrics"].some((k) =>
      String(input[k] ?? "").trim(),
    )
  )
    return "请填写创作描述、曲风、用途、情绪、主奏乐器或自填歌词中的至少一项";
  return "";
}
export const audioFormats = {
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/wav": "wav",
};
export function audioExtension(type: string) {
  return Object.hasOwn(audioFormats, type)
    ? audioFormats[type as keyof typeof audioFormats]
    : undefined;
}
export type VideoSubmission = JsonObject & {
  kind: "VIDEO_WORKFLOW";
  contextKey: "COMMERCE_REPLACEMENT";
  clientRequestId: string;
  submissionNo: string;
  status: "ACCEPTED" | "PREPARING" | "HANDED_OFF" | "FAILED";
  stage: string;
  createdAt: string;
  updatedAt: string;
  failure?: { code: string; message: string; failureStage?: string };
  generationTiming?: {
    status: "UNKNOWN" | "IN_PROGRESS" | "COMPLETE";
    version: string | null;
    acceptedAt: string | null;
    firstTerminalAt: string | null;
    durationMs: number | null;
    outcome: string | null;
    reason: string | null;
  };
};
export type VideoAcceptance = {
  existing: boolean;
  submission: VideoSubmission;
};
export type VideoGeneration = JsonObject & {
  submissionNo: string;
  clientRequestId: string;
  kind: "VIDEO_WORKFLOW";
  status: string;
  terminal: boolean;
  failure: VideoSubmission["failure"] | null;
  submission: Pick<VideoSubmission, "stage" | "status">;
  tasks: {
    role: "OUTPUT" | "PLANNING" | "UNLINKED";
    results: {
      type: "VIDEO" | "IMAGE";
      url: string | null;
      available: boolean;
    }[];
  }[];
};
export type MusicOperation = JsonObject & {
  id: string;
  merchantQuoteId: string;
  clientRequestId: string;
  featureCode: "MUSIC_STUDIO";
  quoteVersion: number;
  inputDigest: string;
  credits: number;
  expiresAt: string;
  charged: boolean;
  state:
    | "QUOTED"
    | "ACCEPTED"
    | "RUNNING"
    | "COMPLETED"
    | "FAILED"
    | "REFUND_PENDING"
    | "RECONCILIATION_REQUIRED";
  result: { total: number; delivered: number } | null;
  refund: {
    state: "NONE" | "PENDING" | "COMPLETED" | "RECONCILIATION_REQUIRED";
    chargedCredits: number;
    refundedCredits: number;
  };
};
export type MusicWork = {
  id: string;
  clientRequestId: string;
  state: Exclude<MusicOperation["state"], "QUOTED">;
  time: string;
  input: JsonObject;
  transferring: boolean;
  expired: boolean;
  partial: boolean;
  refunded: boolean;
  credits: number;
  tracks: {
    position: number;
    format: "mp3" | "m4a" | "wav";
    expired: boolean;
    durationMs: number;
  }[];
};
