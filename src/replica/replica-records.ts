import {
  exactProductionPath,
  isReplicaScriptQuote,
} from "../../shared/commerce.ts";
import type { JsonObject, RequestRecord } from "../../shared/types.ts";
import { asObject } from "../api-test.ts";
import { mediaUrl } from "../commerce-workflow.ts";
import {
  audioNoticeText,
  deliveredUrl,
  nameOfRecord,
  statusText,
} from "./replica-media.ts";

// 回到分析单时先恢复该分析下已有的制作请求，连报价回执丢失也沿用原号。
// 平台给出的上一笔全退制作截断旧轮次，之后的新报价仍属于本次恢复范围。
export function productionForAnalysis(
  requests: RequestRecord[],
  analysisId: string,
  refunded?: string,
) {
  const orders = requests
    .filter(
      (r) =>
        r.operation === `viral-replication:POST:${exactProductionPath}` &&
        r.body.id === analysisId,
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const last = orders[0];
  if (!last || (refunded && asObject(last.response).id === refunded)) return;
  return last;
}

export function replicaRecords(
  localRecords: RequestRecord[],
  history: JsonObject[],
) {
  const items = new Map<
    string,
    {
      id: string;
      key: string;
      operationId: string;
      name: string;
      state: string;
      url: string;
      audioNotice: string;
      source: string;
      local?: RequestRecord;
      date: string;
      settings: string;
      draftId: string;
      analysisId?: string;
      retryOf?: string;
    }
  >();
  function add(row: JsonObject, rec?: RequestRecord) {
    const creation = row.recordType === "CREATION";
    const copy = row.recordType === "SCRIPT_COPY";
    const operationId = String(row.operationId ?? row.id ?? rec?.id ?? "");
    const id = String(
      creation ? (row.creationId ?? row.id) : copy ? row.id : operationId,
    );
    if (!id) return;
    const key = `${creation ? "creation" : copy ? "copy" : "operation"}:${id}`;
    const executionId = creation
      ? (row.renderOperationId ?? row.latestPlanningOperationId)
      : copy
        ? undefined
        : operationId;
    const prev =
      items.get(key) ??
      (typeof executionId === "string"
        ? items.get(`operation:${executionId}`)
        : undefined);
    if (creation) {
      // 副本共享来源规划，却不拥有原作的执行；只按自身计划/成片阶段归并本机记录。
      for (const value of [
        row.latestPlanningOperationId,
        row.renderOperationId,
      ])
        if (typeof value === "string") items.delete(`operation:${value}`);
    }
    const path = rec?.operation.slice("viral-replication:POST:".length);
    const parent =
      typeof row.analysisOperationId === "string"
        ? row.analysisOperationId
        : undefined;
    const input = asObject(row.input ?? rec?.body);
    const delivery = asObject(input.delivery ?? input);
    const audio = asObject(delivery.audio);
    const hasInputs = Object.keys(input).length > 0;
    const settings = [
      input.resolution,
      delivery.aspectRatio,
      creation || (path && isReplicaScriptQuote(path))
        ? "按剧本生成声画"
        : hasInputs && ("audio" in delivery || input.mode === "EXACT")
          ? audio.replaceSpeech === false ||
            (row.exactStage && audio.replaceSpeech !== true)
            ? "保留原声"
            : "替换口播"
          : "",
      audio.replaceSpeech === false ? "" : audio.script,
    ]
      .filter((v) => typeof v === "string" && v)
      .join(" · ");
    const timestamp = String(
      row.submittedAt ?? row.createdAt ?? rec?.createdAt ?? "",
    );
    const creationAsset = asObject(row.asset);
    const creationUrl =
      creation &&
      row.state === "COMPLETED" &&
      row.assetUnavailable !== true &&
      creationAsset.expired !== true
        ? mediaUrl(creationAsset.url)
        : "";
    items.set(key, {
      id,
      key,
      operationId,
      name: nameOfRecord(
        { ...row, body: rec?.body },
        row.exactStage === "ANALYSIS"
          ? "1:1 · 原片分析"
          : row.exactStage === "PRODUCTION"
            ? "1:1 · 视频制作"
            : prev?.name || "复刻作品",
      ),
      analysisId:
        row.exactStage === "ANALYSIS" && row.state === "COMPLETED"
          ? operationId
          : parent,
      retryOf:
        typeof row.retryProductionId === "string" &&
        (row.retryProductionId === operationId || row.exactStage === "ANALYSIS")
          ? row.retryProductionId
          : undefined,
      state:
        row.refundCompleted === true
          ? "已退款"
          : row.recordType === "CREATION" && row.state === "COMPLETED"
            ? creationUrl
              ? "成片已就绪"
              : "成片地址已失效或待核实"
            : row.state === "DRAFT"
              ? "待确认剧本"
              : statusText(row),
      url: creation ? creationUrl : deliveredUrl(row),
      audioNotice: audioNoticeText(row),
      source:
        asObject(row.source).expired === true
          ? ""
          : mediaUrl(asObject(row.source).url) || prev?.source || "",
      local: rec ?? prev?.local,
      date: timestamp || prev?.date || "",
      settings: settings || prev?.settings || "",
      draftId:
        typeof row.currentDraftId === "string"
          ? row.currentDraftId
          : typeof asObject(row.scriptDraft).id === "string"
            ? String(asObject(row.scriptDraft).id)
            : copy
              ? id
              : (prev?.draftId ?? ""),
    });
  }
  for (const rec of localRecords) add(asObject(rec.response), rec);
  for (const row of history) add(row);
  // 平台已列出受理的制作单，原分析的本机报价快照不能再次提示用户确认。
  for (const row of history)
    if (
      row.exactStage === "PRODUCTION" &&
      typeof row.analysisOperationId === "string"
    )
      items.delete(`operation:${row.analysisOperationId}`);
  return [...items.values()].sort((a, b) => b.date.localeCompare(a.date));
}
