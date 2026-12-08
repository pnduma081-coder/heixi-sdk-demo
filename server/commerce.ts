import type { CommerceAction } from "../shared/commerce.ts";
import type { JsonObject, User } from "../shared/types.ts";
import { AppError, BusinessError, object, string, uuid } from "./errors.ts";
import type { MerchantClient } from "./merchant.ts";
import { saleQuote } from "./sale-ledger.ts";
import type { Store } from "./store.ts";

export function commerceInput(action: CommerceAction, params: JsonObject) {
  const body = { ...params };
  if ("externalUserId" in body)
    throw new AppError(400, "用户身份由宿主会话确定");
  if (
    action.tool === "viral-replication" &&
    action.path === "quote" &&
    body.audio !== undefined
  ) {
    const audio = object(body.audio);
    const { replaceSpeech } = audio;
    if (
      audio.voiceId !== undefined &&
      (typeof audio.voiceId !== "string" || !audio.voiceId.trim())
    )
      throw new AppError(400, "请选择具体配音音色；恢复旧请求时保持原字段。");
    if (replaceSpeech !== undefined && typeof replaceSpeech !== "boolean")
      throw new AppError(400, "替换口播字段须为布尔值");
    if (replaceSpeech === false && Object.hasOwn(audio, "script"))
      throw new AppError(
        400,
        "关闭替换口播时请移除 audio.script；使用替换稿请开启替换口播",
      );
    if (
      replaceSpeech === false &&
      body.subtitles !== undefined &&
      object(body.subtitles).generateNew === true
    )
      throw new AppError(400, "关闭替换口播时不能生成新口播字幕");
  }
  let path = action.path;
  if (path.includes("{id}")) {
    const id = action.path.startsWith("presets/")
      ? string(body.id, 128)
      : uuid(body.id);
    if (!/^[A-Za-z0-9_-]+$/.test(id))
      throw new AppError(400, "无效的操作或音色编号");
    path = path.replace("{id}", id);
    delete body.id;
  }
  return { path, body };
}

export function frozenOperation(value: unknown, requestId: string) {
  const q = object(value);
  if (
    q.clientRequestId !== requestId ||
    !Number.isSafeInteger(q.credits) ||
    Number(q.credits) < 0 ||
    !Number.isSafeInteger(q.quoteVersion) ||
    Number(q.quoteVersion) < 1 ||
    typeof q.inputDigest !== "string" ||
    !/^[a-f0-9]{64}$/.test(q.inputDigest)
  )
    throw new BusinessError("QUOTE_MISMATCH", "平台未返回完整的原单和冻结售价");
  return {
    id: uuid(q.id),
    merchantQuoteId: uuid(q.merchantQuoteId),
    quoteVersion: Number(q.quoteVersion),
    inputDigest: q.inputDigest,
    credits: Number(q.credits),
  };
}

export async function confirmCommerce(
  api: MerchantClient,
  store: Store,
  user: User,
  action: CommerceAction,
  displayed: JsonObject,
  saved: unknown,
) {
  const requestId = string(displayed.clientRequestId, 64);
  const q = frozenOperation(saved, requestId);
  if (
    !action.operationPath ||
    !action.confirmPath ||
    displayed.id !== q.id ||
    displayed.credits !== q.credits ||
    displayed.quoteVersion !== q.quoteVersion ||
    displayed.inputDigest !== q.inputDigest
  )
    throw new BusinessError(
      "QUOTE_MISMATCH",
      "所确认的操作、版本或售价与原报价不符",
    );
  // 网络中断或重开页面先查原单。已扣费/已受理的单只返回状态。
  const current = object(
    await api.videoWorkflow(
      action.tool,
      action.operationPath.replace("{id}", q.id),
      user.externalUserId,
    ),
  );
  if (current.id !== q.id || current.clientRequestId !== requestId)
    throw new BusinessError("QUOTE_MISMATCH", "平台原单不匹配");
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
  const now = frozenOperation(current, requestId);
  if (
    current.state !== "QUOTED" ||
    current.charged !== false ||
    now.merchantQuoteId !== q.merchantQuoteId ||
    now.credits !== q.credits ||
    now.quoteVersion !== q.quoteVersion ||
    now.inputDigest !== q.inputDigest ||
    !(Date.parse(String(current.expiresAt)) > Date.now())
  )
    throw new BusinessError("QUOTE_MISMATCH", "报价已变化或过期，请重新报价");
  const sale = saleQuote(
    await api.request(
      `/open/sdk/generation-quotes/${q.merchantQuoteId}`,
      user.externalUserId,
    ),
    user,
    requestId,
  );
  if (sale.quoteId !== q.merchantQuoteId || sale.estimatedCredits !== q.credits)
    throw new BusinessError("QUOTE_MISMATCH", "售价分项与当前原单不符");
  store.sales.freezeAudit(user, sale);
  const frozen = { quoteVersion: q.quoteVersion, inputDigest: q.inputDigest };
  const approval = object(
    await api.request(
      `/open/feature-operations/${q.id}/approve`,
      user.externalUserId,
      {
        body: {
          ...frozen,
          merchantQuoteId: q.merchantQuoteId,
          estimatedCredits: q.credits,
        },
      },
    ),
  );
  if (approval.approvalId !== q.merchantQuoteId)
    throw new AppError(502, "批准结果与原单不符");
  return api.videoWorkflow(
    action.tool,
    action.confirmPath.replace("{id}", q.id),
    user.externalUserId,
    "POST",
    frozen,
  );
}
