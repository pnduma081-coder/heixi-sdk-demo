import type { JsonObject } from "../../shared/types.ts";
import { asObject } from "../api-test.ts";
import { readyReplicaUrl as deliveredUrl } from "../commerce-workflow.ts";

export { deliveredUrl };

export const modes = {
  SIMILAR: {
    title: "爆款视频复刻",
    description: "免费解析，编辑剧本后制作",
    recipe: "first-frame",
    sample: "knit",
    name: "燕麦色针织衫",
    caption: "针织衫 · 商品展示",
    tip: "对照两段视频，观察商品替换前后的展示节奏。",
    script: "这件燕麦色针织衫，搭配牛仔裤就很好看。",
  },
  EXACT: {
    title: "1:1 视频复刻",
    description: "先分析原片，再确认制作",
    recipe: "direct-edit",
    sample: "dress",
    name: "夏日连衣裙",
    caption: "连衣裙 · 同场景试穿",
    tip: "对照人物位置与画面构图，查看同一场景中的款式变化。",
    script: "轻盈的裙摆，走动时也有自然的线条。",
  },
} as const;
export type Mode = keyof typeof modes;
export const modeKeys: Mode[] = ["SIMILAR", "EXACT"];
export const slotNames = ["主图 1", "主图 2", "细节图 1", "细节图 2", "模特图"];
export function sampleUrl(mode: Mode, suffix: string) {
  return `/replica-cases/${modes[mode].sample}-${suffix}`;
}
export type Media = {
  url: string;
  name: string;
  file?: File;
  assetId?: string;
  assetUrl?: string;
  digest?: string;
};
export type Reference = Media & {
  seconds: number;
  ratio?: string;
  sample?: Mode;
  poster?: string;
};
const sourceRatios = [
  { value: 16 / 9, label: "16:9" },
  { value: 9 / 16, label: "9:16" },
  { value: 1, label: "1:1" },
  { value: 4 / 3, label: "4:3" },
  { value: 3 / 4, label: "3:4" },
];
export const sourceVideoHint =
  "4–60 秒 MP4/MOV，最大 50 MB，至少 16 fps；支持 16:9、9:16、1:1、4:3、3:4。";
export function release(item: Media | null) {
  if (item?.url.startsWith("blob:")) URL.revokeObjectURL(item.url);
}
export async function selectedVideo(file: File): Promise<Reference> {
  if (
    !["video/mp4", "video/quicktime"].includes(file.type) ||
    file.size > 50_000_000
  )
    throw new Error("请选择不超过 50 MB 的 MP4/MOV 参考视频。");
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  try {
    const seconds = await new Promise<number>((resolve, reject) => {
      const timer = window.setTimeout(
        () => reject(new Error("视频读取超时，请重新选择。")),
        15000,
      );
      video.onloadedmetadata = () => {
        clearTimeout(timer);
        resolve(video.duration);
      };
      video.onerror = () => {
        clearTimeout(timer);
        reject(new Error("无法读取参考视频，请选择可播放的 MP4/MOV。"));
      };
      video.preload = "metadata";
      video.src = url;
    });
    if (!Number.isFinite(seconds) || seconds < 4 || seconds > 60)
      throw new Error("参考视频时长须为 4–60 秒。");
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (Math.min(width, height) < 300 || Math.max(width, height) > 4096)
      throw new Error(
        `参考视频为 ${width}×${height}，短边须至少 300 像素，长边最多 4096 像素。`,
      );
    if (
      !sourceRatios.some(
        (ratio) => Math.abs(width / height - ratio.value) < 0.025,
      )
    )
      throw new Error(
        `参考视频为 ${width}×${height}，请选择 16:9、9:16、1:1、4:3 或 3:4 的原片。`,
      );
    return {
      url,
      name: file.name,
      file,
      seconds,
      ratio: sourceRatios.find(
        (ratio) => Math.abs(width / height - ratio.value) < 0.025,
      )?.label,
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  } finally {
    video.onloadedmetadata = video.onerror = null;
    video.removeAttribute("src");
    video.load();
  }
}
export async function selectedImage(file: File): Promise<Media> {
  if (file.size > 20 * 1024 * 1024)
    throw new Error("复刻图片不能超过 20 MiB。");
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
    return { url, name: file.name, file, digest: await imageDigest(file) };
  } catch {
    URL.revokeObjectURL(url);
    throw new Error("浏览器无法读取图片，请更换商品图。");
  }
}
export async function imageDigest(file: File) {
  const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
function assetPath(media: Media) {
  // 素材存储可能为同一对象返回不同域名或签名查询串。
  if (media.assetUrl && URL.canParse(media.assetUrl))
    return new URL(media.assetUrl).pathname;
  if (media.url.startsWith("/")) return media.url.split(/[?#]/, 1)[0];
  return "";
}
export function duplicateImage(
  image: Media,
  others: ReadonlyArray<Media | null>,
) {
  const path = assetPath(image);
  return others.some(
    (other) =>
      other &&
      ((image.digest && image.digest === other.digest) ||
        (image.assetId && image.assetId === other.assetId) ||
        (path && path === assetPath(other))),
  );
}
export type ReplicaModeOption = {
  mode: Mode;
  recipe: string;
  resolutionRates: Map<string, number | undefined>;
};
export function replicaModeOptions(value: unknown): ReplicaModeOption[] {
  if (!Array.isArray(value)) throw new Error("平台未返回复刻模式。");
  const available: ReplicaModeOption[] = [];
  for (const key of modeKeys) {
    const row = value.find((option) => option?.mode === key);
    if (!Array.isArray(row?.recipes) || !Array.isArray(row.resolutions))
      continue;
    const recipe = row.recipes.find(
      (item: unknown) => item === modes[key].recipe,
    );
    if (!recipe) continue;
    const resolutionRates = new Map<string, number | undefined>();
    for (const resolution of row.resolutions) {
      if (typeof resolution !== "string" || !/^\d+p$/.test(resolution))
        continue;
      const rate = asObject(row.rates)[resolution];
      resolutionRates.set(
        resolution,
        typeof rate === "number" && Number.isFinite(rate) && rate >= 0
          ? rate
          : undefined,
      );
    }
    if (resolutionRates.size)
      available.push({ mode: key, recipe, resolutionRates });
  }
  return available;
}
export async function uploadFile(media: Media, signal: AbortSignal) {
  if (media.file) return media.file;
  const response = await fetch(media.url, {
    signal,
    credentials: "same-origin",
  });
  if (!response.ok)
    throw new Error("示例素材读取失败，请重新选择或上传自己的素材。");
  return new File([await response.blob()], media.name, {
    type: media.url.endsWith(".mp4") ? "video/mp4" : "image/jpeg",
  });
}
const exportPhases: Readonly<Record<string, string>> = {
  PREPARING: "准备导出",
  SEGMENTS: "处理分镜片段",
  CONCAT: "拼接片段",
  ERASE: "清除原字幕",
  SEPARATE: "分离人声与背景音",
  RECOGNIZE: "识别原片语音",
  VOICEOVER: "生成配音",
  MIX: "混合音轨",
  MUX: "合并音视频",
  SUBTITLE_TIMING: "对齐字幕时间",
  SUBTITLES: "合成字幕",
  VERIFY: "校验成片",
  STORE: "保存成片",
};
export function audioNoticeText(row: JsonObject) {
  return deliveredUrl(row) &&
    row.audioNotice === "BACKGROUND_SEPARATION_TIMEOUT"
    ? "原片背景音分离超时，本次成片仅保留新口播"
    : "";
}
export function statusText(record: JsonObject) {
  const refund = asObject(record.refund);
  if (refund.state === "COMPLETED")
    return typeof refund.refundedCredits === "number"
      ? `生成失败，已退款 ${refund.refundedCredits} 算力`
      : "生成失败，已退款";
  if (refund.state === "PENDING" || record.state === "REFUND_PENDING")
    return "生成失败，退款处理中";
  if (record.refundUnresolved === true) return "生成失败，等待平台核对退款";
  if (record.verificationPending === true) return "正在核实原单，请勿重复提交";
  if (record.exactStage === "ANALYSIS" && record.state === "COMPLETED")
    return record.retryProductionId ? "可重新报价" : "待确认制作";
  const recovery = asObject(record.recovery);
  if (recovery.refundReview === true) return "退款待核对，请保留原单";
  if (recovery.retrying === true)
    return typeof recovery.segment === "number"
      ? `正在恢复第 ${recovery.segment} 段`
      : "正在恢复未完成片段";
  if (record.status === "PROCESSING" && record.operationId) {
    const phase = typeof record.phase === "string" ? record.phase : "";
    if (!phase) return "正在导出成片";
    const label = exportPhases[phase];
    return label
      ? `正在导出成片 · ${label}（${phase}）`
      : `正在导出成片 · ${phase}`;
  }
  if (record.status === "READY")
    return deliveredUrl(record) ? "成片已就绪" : "待核实可用成片";
  const labels: Record<string, string> = {
    QUOTED: "等待确认报价",
    ACCEPTED: "已受理",
    RUNNING: "正在生成",
    COMPLETED: "规划已完成，待查询成片",
    PROCESSING: "正在制作，待查询成片",
    FAILED: "生成失败",
    REFUND_PENDING: "退款处理中",
    REFUNDED: "已退款",
    RECONCILIATION_REQUIRED: "等待对账",
    EXPIRED: "已过期",
  };
  const value = String(record.status ?? record.state ?? "");
  return labels[value] ?? (value || "待查询");
}
export function nameOfRecord(record: JsonObject, fallback: string) {
  const input = asObject(record.input ?? record.body);
  return String(input.requirements || fallback);
}
