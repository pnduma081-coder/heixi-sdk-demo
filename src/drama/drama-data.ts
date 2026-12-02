import type { JsonObject } from "../../shared/types.ts";

export const genders = { 不限: "ANY", 男: "MALE", 女: "FEMALE" } as const;
export const ageGroups = ["18-23", "24-30", "31-40", "41-49", "50+"];
export const audienceTags = [
  "Z世代",
  "精致妈妈",
  "新锐白领",
  "资深中产",
  "都市蓝领",
  "小镇青年",
];
export const storyStyles = [
  ["都市逆袭", "爽点密集"],
  ["闺蜜反转", "轻喜种草"],
  ["古风情缘", "氛围感强"],
  ["家庭温情", "共鸣真实"],
];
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
  script?: DramaScript;
  scriptText?: string;
  brief?: JsonObject;
  images?: { assetId: string; url?: string }[];
};
export type VideoRecord = {
  id: string;
  phase?: string;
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
    PLANNING: "生成方案中",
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
