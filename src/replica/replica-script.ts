import type { JsonObject } from "../../shared/types.ts";
import { asObject } from "../api-test.ts";
import { parseTurns } from "./replica-script-text.ts";

export type ReplicaScript = {
  narration: string;
  shots: Array<{
    id: string;
    start: number;
    end: number;
    picture: string;
    action: string;
    camera: string;
    dialogue?: string;
  }>;
};
export type ReplicaDraft = {
  id: string;
  version: number;
  digest: string;
  status: "DRAFT" | "SUBMITTED";
  script: ReplicaScript;
  duration: number;
  sourceOperationId: string;
  creationId?: string;
  creationRevision?: number;
  timedDialogueShotIds?: string[];
  submittedOperationId: string | null;
  modelAudio: boolean;
  replaceSpeech: boolean;
  sceneCuts: { shotId: string; time: number }[];
};
export function parseReplicaDraft(value: unknown): ReplicaDraft {
  const row = asObject(value),
    script = asObject(row.script);
  if (
    typeof row.id !== "string" ||
    !row.id ||
    !Number.isSafeInteger(row.version) ||
    Number(row.version) < 1 ||
    typeof row.digest !== "string" ||
    !/^[a-f0-9]{64}$/.test(row.digest) ||
    !["DRAFT", "SUBMITTED"].includes(String(row.status)) ||
    typeof row.sourceOperationId !== "string" ||
    typeof row.duration !== "number" ||
    row.duration <= 0 ||
    typeof script.narration !== "string" ||
    !Array.isArray(script.shots) ||
    !script.shots.length ||
    script.shots.some((raw) => {
      const shot = asObject(raw);
      return (
        typeof shot.id !== "string" ||
        typeof shot.start !== "number" ||
        typeof shot.end !== "number" ||
        shot.end <= shot.start ||
        [shot.picture, shot.action, shot.camera].some(
          (text) => typeof text !== "string",
        ) ||
        (shot.dialogue !== undefined && typeof shot.dialogue !== "string")
      );
    })
  )
    throw new Error("平台未返回完整的剧本版本，请重新读取原稿。");
  if (row.replaceSpeech !== undefined && typeof row.replaceSpeech !== "boolean")
    throw new Error("平台未返回有效的原声设置，请重新读取原稿。");
  const parsedScript = structuredClone(script) as ReplicaScript;
  const sceneCuts = parseSceneCuts(row.sceneCuts, parsedScript);
  const timed = row.timedDialogueShotIds;
  if (
    timed !== undefined &&
    (!Array.isArray(timed) ||
      new Set(timed).size !== timed.length ||
      timed.some(
        (id) =>
          typeof id !== "string" ||
          !parsedScript.shots.some((shot) => shot.id === id),
      ) ||
      (timed.length > 0 && row.modelAudio !== true))
  )
    throw new Error("逐句镜头与当前稿件不一致，请重新读取原稿。");
  for (const shot of parsedScript.shots)
    if (timed?.includes(shot.id)) parseTurns(shot.dialogue ?? "");
  return {
    id: row.id,
    ...(timed !== undefined ? { timedDialogueShotIds: timed } : {}),
    ...(typeof row.creationId === "string" &&
    Number.isSafeInteger(row.creationRevision) &&
    Number(row.creationRevision) > 0
      ? {
          creationId: row.creationId,
          creationRevision: Number(row.creationRevision),
        }
      : {}),
    version: Number(row.version),
    digest: row.digest,
    status: row.status as ReplicaDraft["status"],
    sourceOperationId: row.sourceOperationId,
    duration: row.duration,
    submittedOperationId:
      typeof row.submittedOperationId === "string"
        ? row.submittedOperationId
        : null,
    modelAudio: row.modelAudio === true,
    replaceSpeech: row.replaceSpeech !== false,
    sceneCuts,
    script: parsedScript,
  };
}
function parseSceneCuts(value: unknown, script: ReplicaScript) {
  if (value === undefined) return [];
  if (!Array.isArray(value))
    throw new Error("平台未返回有效的场景切换点，请重新读取原稿。");
  return value.map((item) => {
    const cut = asObject(item);
    if (
      typeof cut.shotId !== "string" ||
      !script.shots.some((shot) => shot.id === cut.shotId) ||
      typeof cut.time !== "number" ||
      !Number.isFinite(cut.time)
    )
      throw new Error("平台未返回有效的场景切换点，请重新读取原稿。");
    return { shotId: cut.shotId, time: cut.time };
  });
}
export function replicaDraftReference(draft: ReplicaDraft): JsonObject {
  return { id: draft.id, version: draft.version, digest: draft.digest };
}
export function replicaPriceItems(value: unknown) {
  const prices = asObject(value);
  const labels: Record<string, string> = {
    PLANNING: "剧本",
    RENDER: "图片",
    REFERENCE_VIDEO_INPUT: "参考视频输入",
    REPLICATE_VIDEO: "视频",
  };
  return Array.isArray(prices.items)
    ? prices.items
        .map(asObject)
        .filter(
          (row) =>
            typeof row.stageCode === "string" &&
            labels[row.stageCode] &&
            typeof row.credits === "number" &&
            Number.isSafeInteger(row.credits) &&
            row.credits >= 0,
        )
        .map((row) => ({
          label:
            row.stageCode === "REPLICATE_VIDEO" &&
            prices.referenceSeconds !== undefined
              ? "含参考视频输出"
              : labels[String(row.stageCode)],
          quantity: Number.isSafeInteger(row.quantity)
            ? Number(row.quantity)
            : undefined,
          unit:
            row.stageCode === "RENDER"
              ? "张"
              : row.stageCode === "PLANNING"
                ? "次"
                : "秒",
          rate: Number.isSafeInteger(row.unitCredits)
            ? Number(row.unitCredits)
            : undefined,
          credits: Number(row.credits),
        }))
    : [];
}
