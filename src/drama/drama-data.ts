import type { JsonObject } from "../../shared/types.ts";

export const products = [
  { name: "自然浓密假睫毛", image: "/drama/catalog-lashes.jpg" },
  { name: "三簇仙子毛假睫毛", image: "/drama/catalog-clusters.jpg" },
  { name: "便携式睫毛夹", image: "/drama/catalog-curler.jpg" },
];
export const cases = [
  ["美妆职场局", "/drama/urban-reversal.jpg"],
  ["闺蜜反转局", "/drama/bestie-twist.jpg"],
  ["古风逆袭局", "/drama/costume-romance.jpg"],
  ["轻盈睫毛局", products[1].image],
  ["精致通勤局", products[2].image],
];
export type Shot = {
  start: number;
  end: number;
  beat: string;
  camera: string;
  productExposure: string;
  visual: string;
  line: string;
  tone: string;
  speaker?: string;
};
export type DramaScript = {
  title: string;
  douyinTitle: string;
  synopsis: string;
  commentGuide: string;
  characters: { name: string; appearance: string }[];
  shots: Shot[];
  closingLine: string;
};
export type Draft = {
  id: string;
  version: number;
  status?: "DRAFT" | "SUBMITTED";
  source?: "AI" | "CUSTOM";
  script?: DramaScript;
  scriptText?: string;
  brief?: JsonObject;
  images?: { assetId: string; url?: string }[];
};
export type DraftSummary = {
  id: string;
  source: "AI" | "CUSTOM";
  status: "DRAFT";
  title: string;
  productName: string;
  durationSeconds: number;
  version: number;
  updatedAt: string;
};
export type VideoRecord = {
  id: string;
  phase?: string;
  draftId?: string;
  speed?: "standard";
  progress?: {
    stage: "split" | "key_image" | "segments" | "export" | "done";
    keyImage?: string;
    segments?: { start: number; end: number; state: string }[];
    characters?: { name: string; state: string }[];
    scenes?: { name: string; state: string }[];
  };
  title?: string;
  productName?: string;
  durationSeconds?: number;
  resolution?: string;
  ratio?: string;
  images?: { assetId: string; url?: string }[];
  segments?: { done?: number; total?: number };
  result?: { url?: string; expired?: boolean };
  failureCode?: string;
  refund?: { state?: string; refundedCredits?: number };
};
export function phaseLabel(phase?: string) {
  const labels: Record<string, string> = {
    PLANNING: "拆分剧本中",
    EXPORTING: "拼接成片中",
    CONFIRMING: "待核对",
    GENERATING: "视频生成中",
    STITCHING: "合片中",
    MERGING: "合片中",
    READY: "已完成",
    FAILED: "生成失败",
    ACCEPTED: "已受理",
    RUNNING: "处理中",
    QUOTED: "待确认",
    REFUND_PENDING: "退款处理中",
    RECONCILIATION_REQUIRED: "待核对",
    COMPLETED: "已完成",
  };
  return phase ? (labels[phase] ?? phase) : "待查询";
}

export function videoPhaseLabel(video: VideoRecord) {
  if (video.phase !== "GENERATING" || !video.progress)
    return phaseLabel(video.phase);
  const labels: Record<string, string> = {
    split: "拆分剧本中",
    key_image: "生成角色与场景参考图",
    segments: "分段视频生成中",
    export: "拼接成片中",
    done: "已完成",
  };
  return labels[video.progress.stage] ?? phaseLabel(video.phase);
}

export function dramaRefundText(refund?: VideoRecord["refund"]) {
  if (!refund || refund.state === "NONE") return "";
  if (refund.state === "COMPLETED")
    return typeof refund.refundedCredits === "number"
      ? `已退款 ${refund.refundedCredits} 算力`
      : "已退款";
  return refund.state === "PENDING"
    ? "退款处理中，请继续查询原单。"
    : "退款状态待核对，请保留原单。";
}
export function settledDramaFailure(row: VideoRecord) {
  return row.phase === "FAILED" && row.refund?.state === "COMPLETED";
}
