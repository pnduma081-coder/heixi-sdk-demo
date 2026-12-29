import {
  exactAnalysisPath,
  exactProductionPath,
  isReplicaScriptQuote,
  isReplicaVideoQuote,
} from "../shared/commerce.ts";
import type { JsonObject, RequestRecord } from "../shared/types.ts";
import { ApiError, api } from "./api.ts";
import { asObject } from "./api-test.ts";
import { GenerationPoller } from "./generation-poller.ts";

type Tool = "viral-replication" | "short-drama";
export type CommerceQuote = {
  path: string;
  id: string;
  clientRequestId: string;
  merchantQuoteId: string;
  credits: number;
  quoteVersion: number;
  inputDigest: string;
  state: string;
  charged: boolean;
  expiresAt: string;
  pricingBreakdown?: JsonObject;
  creationId?: string;
  analysisOperationId?: string;
};

export function mediaUrl(value: unknown): string {
  if (typeof value !== "string" || !URL.canParse(value)) return "";
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password
    ? url.href
    : "";
}

export function readyReplicaUrl(row: JsonObject): string {
  const asset = asObject(row.asset);
  return row.status === "READY" &&
    typeof row.operationId === "string" &&
    row.operationId &&
    asset.expired !== true
    ? mediaUrl(asset.url)
    : "";
}
export function parseCommerceQuote(
  value: unknown,
  path: string,
  clientRequestId: string,
): CommerceQuote {
  const q = asObject(value);
  if (
    !clientRequestId ||
    q.clientRequestId !== clientRequestId ||
    typeof q.id !== "string" ||
    !q.id ||
    typeof q.merchantQuoteId !== "string" ||
    !q.merchantQuoteId ||
    typeof q.credits !== "number" ||
    !Number.isSafeInteger(q.credits) ||
    q.credits < 0 ||
    typeof q.quoteVersion !== "number" ||
    !Number.isSafeInteger(q.quoteVersion) ||
    q.quoteVersion < 1 ||
    typeof q.inputDigest !== "string" ||
    !/^[a-f0-9]{64}$/.test(q.inputDigest) ||
    typeof q.charged !== "boolean" ||
    typeof q.state !== "string" ||
    typeof q.expiresAt !== "string" ||
    !Number.isFinite(Date.parse(q.expiresAt))
  ) {
    throw new Error("平台未返回本次请求的完整报价，请在作品记录中核对原请求。");
  }
  return {
    path,
    id: q.id,
    clientRequestId,
    merchantQuoteId: q.merchantQuoteId,
    credits: q.credits,
    quoteVersion: q.quoteVersion,
    inputDigest: q.inputDigest,
    state: q.state,
    charged: q.charged,
    expiresAt: q.expiresAt,
    ...(typeof q.creationId === "string" ? { creationId: q.creationId } : {}),
    ...(typeof q.analysisOperationId === "string"
      ? { analysisOperationId: q.analysisOperationId }
      : {}),
    ...(q.pricingBreakdown
      ? { pricingBreakdown: asObject(q.pricingBreakdown) }
      : {}),
  };
}

function checkIdentity(
  current: JsonObject,
  q: Pick<CommerceQuote, "id" | "clientRequestId">,
) {
  if (
    current.id !== q.id ||
    (current.clientRequestId !== undefined &&
      current.clientRequestId !== q.clientRequestId)
  ) {
    throw new Error("平台返回的操作与本次请求不一致。");
  }
  return current;
}

function failure(row: JsonObject): string | undefined {
  const refund = asObject(row.refund);
  if (refund.state === "COMPLETED")
    return typeof refund.refundedCredits === "number"
      ? `生成失败，已退回 ${refund.refundedCredits} 算力。`
      : "生成失败，平台已完成退款。";
  if (
    row.state === "RECONCILIATION_REQUIRED" &&
    row.verificationPending === true
  )
    return;
  const states = [row.state, row.phase, row.status, refund.state];
  if (states.includes("RECONCILIATION_REQUIRED"))
    return "该订单需要平台对账，请保留原单。";
  if (states.includes("REFUND_PENDING") || refund.state === "PENDING")
    return "生成失败，平台正在处理原单退款。";
  if (
    states.includes("FAILED") ||
    states.includes("EXPIRED") ||
    states.includes("CANCELLED")
  )
    return `生成未完成（${row.failureCode || row.errorCode || row.phase || row.status || row.state}），请查看原单。`;
}

// 同一次查询链只服务这一笔原单。原单决定售价和退款，成片地址来自该单的导出列表。
export function createReplicaReader(
  q: Pick<CommerceQuote, "id" | "clientRequestId">,
  read: (
    path: string,
    params: JsonObject,
    signal?: AbortSignal,
  ) => Promise<unknown>,
) {
  const id = q.id;
  let lastExport: JsonObject | undefined;
  let failed: JsonObject | undefined;
  return async (signal?: AbortSignal): Promise<JsonObject> => {
    const operation = checkIdentity(
      asObject(await read("operations/{id}", { id }, signal)),
      q,
    );
    const refund = asObject(operation.refund);
    const pending =
      refund.state === "PENDING" || operation.state === "REFUND_PENDING";
    const failedOrder = () => ({
      ...operation,
      ...(failed && {
        status: "FAILED",
        failureCode:
          failed.failureCode ?? failed.errorCode ?? operation.failureCode,
      }),
      refundUnresolved:
        pending ||
        ((failed !== undefined || operation.state === "FAILED") &&
          operation.charged === true &&
          refund.state !== "COMPLETED" &&
          refund.state !== "RECONCILIATION_REQUIRED" &&
          operation.state !== "RECONCILIATION_REQUIRED"),
    });
    if (failed || failure(operation)) return failedOrder();
    if (operation.verificationPending === true) return operation;
    if (operation.state !== "COMPLETED") return lastExport ?? operation;

    let generation: JsonObject = {};
    try {
      generation = asObject(await read("{id}/generation", { id }, signal));
    } catch (e) {
      // 规划已完成、制作子单尚未建好时可能短暂收到 404。导出和原单仍能独立核对。
      if (!(e instanceof ApiError && e.status === 404)) throw e;
    }
    if (
      (generation.operationId !== undefined && generation.operationId !== id) ||
      (generation.id !== undefined && generation.id !== id)
    )
      throw new Error("平台制作进度与原单不一致。");
    if (generation.status === "FAILED") {
      failed = generation;
      return failedOrder();
    }

    const list = await read("{id}/exports", { id }, signal);
    if (!Array.isArray(list)) throw new Error("平台未返回原单导出列表。");
    const rows = list.map((item): JsonObject => {
      const row = asObject(item);
      if (
        typeof row.status !== "string" ||
        (row.operationId !== undefined && row.operationId !== id)
      )
        throw new Error("平台导出记录与原单不一致。");
      return { ...row, operationId: id };
    });
    const delivered = rows.find((row) => readyReplicaUrl(row));
    if (delivered) return delivered;
    // 导出按创建时间倒序；同一原单其他旧尝试不覆盖当前的进行中状态。
    const current = rows[0];
    if (current?.status === "FAILED") {
      failed = current;
      return failedOrder();
    }
    if (current?.status === "EXPIRED") return current;
    if (
      current?.status === "READY" ||
      (current?.status === "PROCESSING" && lastExport?.status !== "READY")
    )
      lastExport = current;
    if (lastExport)
      return {
        ...lastExport,
        recovery: generation.recovery ?? operation.recovery,
      };
    return {
      ...operation,
      recovery: generation.recovery ?? operation.recovery,
      status: generation.status ?? "PROCESSING",
    };
  };
}

export function replicaTrackingComplete(row: JsonObject) {
  return (
    row.refundUnresolved !== true &&
    row.state !== "REFUND_PENDING" &&
    asObject(row.refund).state !== "PENDING" &&
    (!!failure(row) || row.state === "QUOTED" || !!readyReplicaUrl(row))
  );
}

export class ReplicaPollingPaused extends Error {
  constructor(cause?: unknown) {
    super("页面自动刷新已暂停。", { cause });
  }
}

export function createCommerceWorkflow(
  tool: Tool,
  userId: string,
  lifetime: AbortSignal,
) {
  const linked = (signal?: AbortSignal) =>
    signal ? AbortSignal.any([signal, lifetime]) : lifetime;
  const call = <T = JsonObject>(
    operation: string,
    params: JsonObject,
    signal?: AbortSignal,
  ) =>
    api<T>("/api/commerce", {
      userId,
      body: { operation, params },
      signal: linked(signal),
    });
  const read = <T = JsonObject>(
    path: string,
    params: JsonObject = {},
    signal?: AbortSignal,
  ) => call<T>(`${tool}:GET:${path}`, params, signal);
  const write = (path: string, params: JsonObject, signal?: AbortSignal) =>
    call(`${tool}:POST:${path}`, params, signal);
  const update = (path: string, params: JsonObject, signal?: AbortSignal) =>
    call(`${tool}:PUT:${path}`, params, signal);

  async function uploadAsset(
    file: File,
    kind: "video" | "image",
    signal?: AbortSignal,
  ) {
    const target =
      kind === "video"
        ? "video"
        : tool === "viral-replication"
          ? "replica-image"
          : "image";
    const form = new FormData();
    form.set("file", file);
    const response = await api<JsonObject>(`/api/materials/${target}`, {
      userId,
      form,
      signal: linked(signal),
    });
    const id = target === "replica-image" ? response.id : response.assetId;
    if (typeof id !== "string" || !id) throw new Error("素材上传未返回编号。");
    const url = mediaUrl(response.url);
    return { id, ...(url && { url }) };
  }

  async function upload(
    file: File,
    kind: "video" | "image",
    signal?: AbortSignal,
  ) {
    return (await uploadAsset(file, kind, signal)).id;
  }

  async function quote(
    path: string,
    params: JsonObject,
    clientRequestId: string,
    signal?: AbortSignal,
  ) {
    const result = await call(
      `${tool}:POST:${path}`,
      { ...params, clientRequestId },
      signal,
    );
    const quote = parseCommerceQuote(result, path, clientRequestId);
    if (
      tool === "viral-replication" &&
      ((path === exactAnalysisPath && result.exactStage !== "ANALYSIS") ||
        (path === exactProductionPath &&
          (result.exactStage !== "PRODUCTION" ||
            quote.analysisOperationId !== params.id ||
            params.id === quote.id)))
    )
      throw new Error("平台返回的阶段或分析编号与本次报价不一致。");
    return quote;
  }

  const status = async (q: CommerceQuote, signal?: AbortSignal) =>
    checkIdentity(
      await call("status", { clientRequestId: q.clientRequestId }, signal),
      q,
    );

  async function recover(record: RequestRecord, signal?: AbortSignal) {
    const prefix = `${tool}:POST:`;
    if (
      !record.operation.startsWith(prefix) ||
      !record.operation.endsWith("quote") ||
      record.body.clientRequestId !== record.id
    )
      throw new Error("这条记录不属于当前工作流的报价。");
    if (!record.response)
      throw new Error("该报价尚未取得回执，请使用原参数和原请求号重试报价。");
    const q = parseCommerceQuote(
      record.response,
      record.operation.slice(prefix.length),
      record.id,
    );
    const current = await status(q, signal);
    return { quote: q, current };
  }

  async function confirm(q: CommerceQuote, signal?: AbortSignal) {
    let confirmed: JsonObject;
    try {
      confirmed = await call(
        "confirm",
        {
          clientRequestId: q.clientRequestId,
          id: q.id,
          credits: q.credits,
          quoteVersion: q.quoteVersion,
          inputDigest: q.inputDigest,
        },
        signal,
      );
    } catch (error) {
      linked(signal).throwIfAborted();
      if (error instanceof ApiError && error.status < 500) throw error;
      // 确认可能已在平台受理，只补查原单；重新批准须再次由页面明确确认。
      const current = await status(q, signal);
      if (
        current.charged === true ||
        [
          "ACCEPTED",
          "RUNNING",
          "COMPLETED",
          "FAILED",
          "REFUND_PENDING",
          "RECONCILIATION_REQUIRED",
        ].includes(String(current.state))
      )
        return current;
      throw error;
    }
    return checkIdentity(confirmed, q);
  }

  async function follow(
    q: CommerceQuote,
    onStatus?: (record: JsonObject) => void,
    signal?: AbortSignal,
  ) {
    const active = linked(signal);
    active.throwIfAborted();
    const script = tool === "short-drama" && q.path === "scripts/quote";
    const replicaScript =
      tool === "viral-replication" && isReplicaScriptQuote(q.path);
    const analysis =
      tool === "viral-replication" && q.path === exactAnalysisPath;
    const rewrite = tool === "viral-replication" && q.path === "script/quote";
    const replica =
      tool === "viral-replication" && isReplicaVideoQuote(q.path)
        ? createReplicaReader(q, read)
        : undefined;
    const readNext = async (_: string, pollingSignal: AbortSignal) => {
      const attempt = AbortSignal.any([active, pollingSignal]);
      if (replica) return replica(attempt);
      return checkIdentity(
        await read(
          rewrite
            ? "script/{id}"
            : replicaScript || analysis
              ? "operations/{id}"
              : script
                ? "scripts/{id}"
                : "videos/{id}",
          { id: q.id },
          attempt,
        ),
        q,
      );
    };
    let lastError: unknown;
    let resolveResult: (row: JsonObject) => void;
    let rejectResult: (error: unknown) => void;
    const promise = new Promise<JsonObject>((resolve, reject) => {
      resolveResult = resolve;
      rejectResult = reject;
    });
    const poller = new GenerationPoller<JsonObject>({
      read: readNext,
      apply(row) {
        lastError = undefined;
        onStatus?.(row);
        if (replica && !replicaTrackingComplete(row)) return false;
        const failed = failure(row);
        if (failed || row.state === "QUOTED") {
          rejectResult(new Error(failed ?? "原单尚未确认。"));
          return true;
        }
        if (analysis && row.state === "COMPLETED") {
          if (row.exactStage !== "ANALYSIS" || row.charged !== true)
            rejectResult(new Error("原片分析状态与原单不符，请核对分析编号。"));
          else resolveResult(row);
          return true;
        }
        if (rewrite && row.state === "COMPLETED") {
          if (typeof row.script === "string" && row.script.trim())
            resolveResult(row);
          else rejectResult(new Error("原单未返回可用口播，请核对原操作。"));
          return true;
        }
        if (replicaScript && row.state === "COMPLETED") {
          if (row.scriptReview !== true || row.charged !== true)
            rejectResult(new Error("剧本解析状态与原单不符，请核对解析编号。"));
          else resolveResult(row);
          return true;
        }
        if (
          script &&
          typeof row.draftId === "string" &&
          row.state === "COMPLETED"
        ) {
          resolveResult(row);
          return true;
        }
        if (
          tool === "short-drama"
            ? row.phase === "READY"
            : row.operationId === q.id && row.status === "READY"
        ) {
          const asset = asObject(
            tool === "short-drama" ? row.result : row.asset,
          );
          if (asset.expired === true || !mediaUrl(asset.url))
            rejectResult(new Error("平台成片地址已失效或暂不可用。"));
          else resolveResult(row);
          return true;
        }
        return false;
      },
      error(error) {
        lastError = error;
      },
      state(state) {
        if (state === "paused")
          rejectResult(
            tool === "viral-replication"
              ? new ReplicaPollingPaused(lastError)
              : (lastError ??
                  new Error("轮询已暂停，请在作品记录中继续查询原单。")),
          );
      },
      hidden: () => typeof document !== "undefined" && document.hidden,
    });
    const abort = () => {
      rejectResult(active.reason);
    };
    const visibility = () => poller.visibilityChanged();
    active.addEventListener("abort", abort, { once: true });
    if (typeof document !== "undefined")
      document.addEventListener("visibilitychange", visibility);
    try {
      poller.start(q.id);
      return await promise;
    } finally {
      poller.dispose();
      active.removeEventListener("abort", abort);
      if (typeof document !== "undefined")
        document.removeEventListener("visibilitychange", visibility);
    }
  }
  return {
    read,
    write,
    update,
    upload,
    uploadAsset,
    quote,
    confirm,
    status,
    follow,
    recover,
  };
}
