import type { JsonObject } from "../../shared/types.ts";

export const dramaGenders = { 不限: "ANY", 男: "MALE", 女: "FEMALE" } as const;
export const dramaAgeGroups = ["18-23", "24-30", "31-40", "41-49", "50+"];
export const dramaTagPresets = [
  "Z 世代",
  "精致妈妈",
  "新锐白领",
  "资深中产",
  "都市蓝领",
  "都市银发",
  "小镇青年",
  "小镇中老年",
];
export const dramaStyleFields = [
  {
    key: "storyStyle",
    label: "剧情风格",
    required: true,
    presets: [
      "逆袭爽剧",
      "甜宠心动",
      "反转悬疑",
      "家庭温情",
      "职场搞笑",
      "闺蜜种草",
    ],
  },
  {
    key: "visualStyle",
    label: "画面风格",
    required: false,
    presets: ["随机", "真人", "仿真人", "2D 漫画", "3D 漫画", "国风"],
  },
  {
    key: "characterStyle",
    label: "人物风格",
    required: false,
    presets: ["古代", "宫廷", "农村", "都市", "民国", "不限"],
  },
] as const;
export type DramaBrief = {
  productName: string;
  sellingPoints: string;
  audience: {
    gender: "ANY" | "MALE" | "FEMALE";
    ageGroup: string;
    tags: string[];
  };
  storyStyle: string;
  visualStyle: string;
  characterStyle: string;
  durationSeconds: number;
};
export function emptyDramaBrief(): DramaBrief {
  return {
    productName: "",
    sellingPoints: "",
    audience: { gender: "ANY", ageGroup: "", tags: [] },
    storyStyle: "",
    visualStyle: "",
    characterStyle: "",
    durationSeconds: 20,
  };
}
export function wireDramaBrief(input: DramaBrief) {
  return {
    productName: input.productName.trim(),
    sellingPoints: input.sellingPoints.trim(),
    audience: {
      ...input.audience,
      tags: input.audience.tags.map((tag) => tag.trim()),
    },
    storyStyle: input.storyStyle.trim(),
    ...(input.visualStyle.trim()
      ? { visualStyle: input.visualStyle.trim() }
      : {}),
    ...(input.characterStyle.trim()
      ? { characterStyle: input.characterStyle.trim() }
      : {}),
    durationSeconds: input.durationSeconds,
  };
}
export function dramaBriefProblems(input: DramaBrief, imageCount: number) {
  const problems: string[] = [];
  const length = (value: string) => Array.from(value.trim()).length;
  if (imageCount < 1 || imageCount > 4) problems.push("商品图须为 1–4 张");
  if (!length(input.productName) || length(input.productName) > 40)
    problems.push("商品名称须为 1–40 字");
  if (!length(input.sellingPoints) || length(input.sellingPoints) > 50)
    problems.push("商品卖点须为 1–50 字");
  if (!dramaAgeGroups.includes(input.audience.ageGroup))
    problems.push("请选择年龄段");
  for (const field of dramaStyleFields) {
    const size = length(input[field.key]);
    if ((field.required && !size) || size > 20)
      problems.push(
        `${field.label}${field.required ? "须为 1–20 字" : "最多 20 字"}`,
      );
  }
  const tags = input.audience.tags.map((tag) => tag.trim());
  if (
    tags.length > 3 ||
    new Set(tags).size !== tags.length ||
    tags.some((tag) => !length(tag) || length(tag) > 10)
  )
    problems.push("人群标签最多 3 个，每个 1–10 字且不重复");
  if (
    !Number.isInteger(input.durationSeconds) ||
    input.durationSeconds < 15 ||
    input.durationSeconds > 60
  )
    problems.push("时长须为 15–60 的整数秒");
  return problems;
}
export function restoreDramaBrief(value: JsonObject): DramaBrief {
  const audience = value.audience as JsonObject | undefined;
  return {
    productName: String(value.productName ?? ""),
    sellingPoints: String(value.sellingPoints ?? ""),
    audience: {
      gender:
        audience?.gender === "MALE" || audience?.gender === "FEMALE"
          ? audience.gender
          : "ANY",
      ageGroup: String(audience?.ageGroup ?? ""),
      tags: Array.isArray(audience?.tags)
        ? audience.tags.filter((tag): tag is string => typeof tag === "string")
        : [],
    },
    storyStyle: String(value.storyStyle ?? ""),
    visualStyle: typeof value.visualStyle === "string" ? value.visualStyle : "",
    characterStyle:
      typeof value.characterStyle === "string" ? value.characterStyle : "",
    durationSeconds:
      typeof value.durationSeconds === "number"
        ? value.durationSeconds
        : Number.NaN,
  };
}
