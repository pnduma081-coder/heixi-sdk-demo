import { commerceActions } from "../shared/commerce.ts";
import { examples } from "../shared/examples.ts";
import { studioFeature } from "../shared/studio.ts";
import type { JsonObject, User } from "../shared/types.ts";
import {
  commerceInput,
  confirmCommerce,
  frozenOperation,
  verifyReplicaStage,
} from "./commerce.ts";
import { AppError, BusinessError, object, string, uuid } from "./errors.ts";
import type { MerchantClient } from "./merchant.ts";
import { saleQuote } from "./sale-ledger.ts";
import type { Store } from "./store.ts";
import { studioCall } from "./studio.ts";

// 生成类使用带功能编码的批准入口；辅助操作（包括三个电商视频）使用操作编号。
const generationFeatures = new Set([
  "CHARACTER_SHEET_IMAGE",
  "PROP_SHEET_IMAGE",
  "VIDEO_PROPOSAL_IMAGE",
  "COMIC_STORYBOARD",
  "STORYBOARD_IMAGE",
]);
function featureApproval(input: JsonObject, user: User) {
  const feature = object(input.featureConfirmation);
  if (input.externalUserId !== user.externalUserId)
    throw new AppError(403, "报价不属于当前用户");
  const featureCode = string(feature.featureCode, 64);
  if (
    !/^[A-Z][A-Z0-9_]*$/.test(featureCode) ||
    !Number.isSafeInteger(feature.quoteVersion) ||
    Number(feature.quoteVersion) < 1 ||
    typeof feature.inputDigest !== "string" ||
    !/^[a-f0-9]{64}$/.test(feature.inputDigest) ||
    !Number.isSafeInteger(input.estimatedCredits) ||
    Number(input.estimatedCredits) < 0
  )
    throw new AppError(400, "功能报价的版本、摘要或售价无效");
  return {
    quoteId: uuid(feature.quoteId),
    featureCode,
    quoteVersion: Number(feature.quoteVersion),
    inputDigest: feature.inputDigest,
  };
}

export class Operations {
  api: MerchantClient;
  store: Store;
  pending = new Map<string, Promise<unknown>>();
  constructor(api: MerchantClient, store: Store) {
    this.api = api;
    this.store = store;
  }
  // 【SDK 对接点 3】读取权威报价、核对归属并批准。新请求不经营本地用户钱包。
  async approve(user: User, input: JsonObject) {
    const quoteId = uuid(input.quoteId),
      clientRequestId = string(input.clientRequestId, 64);
    if (
      input.featureConfirmation !== undefined &&
      this.api.auth.version !== "0.6.0"
    )
      throw new AppError(400, "功能报价需要 0.6.0 协议");
    const modern = this.api.auth.version === "0.6.0";
    if (
      modern &&
      input.externalUserId !== undefined &&
      input.externalUserId !== user.externalUserId
    )
      throw new AppError(403, "报价不属于当前用户");
    const feature =
      input.featureConfirmation !== undefined
        ? featureApproval(input, user)
        : undefined;
    if (feature?.featureCode === "COMMERCE_REPLACEMENT")
      throw new BusinessError("QUOTE_MISMATCH", "带货替换仅按视频整单批准");
    const prior = modern
      ? this.store.requestForUser(user.id, clientRequestId)
      : undefined;
    const same =
      prior?.operation === "sdkApproval" && prior.body.quoteId === quoteId;
    const legacyRetry = Boolean(
      feature && same && !prior.body.featureConfirmation,
    );
    if (
      same &&
      prior.response &&
      input.estimatedCredits !== undefined &&
      !feature &&
      this.store.sales.quote(user.id, clientRequestId)?.estimatedCredits !==
        input.estimatedCredits
    )
      throw new BusinessError("QUOTE_MISMATCH", "与已批准的报价金额不符");
    // 同一配乐报价只选一条批准路径。另一种回调只能复用已完成的批准。
    const alternateMusic =
      same &&
      ((legacyRetry && feature?.featureCode === "MUSIC_STUDIO") ||
        (!feature &&
          prior.body.featureConfirmation &&
          object(prior.body.featureConfirmation).featureCode ===
            "MUSIC_STUDIO"));
    if (alternateMusic && prior) {
      const frozen = this.store.sales.quote(user.id, clientRequestId);
      if (
        !prior.response ||
        frozen?.quoteId !== quoteId ||
        frozen.estimatedCredits !== input.estimatedCredits
      )
        throw new BusinessError("QUOTE_MISMATCH", "请核对配乐原报价和批准状态");
      return prior.response;
    }
    const policy = this.store.sales.approvalPolicy(user.id, clientRequestId);
    return this.saved(
      user,
      clientRequestId,
      "sdkApproval",
      {
        quoteId,
        clientRequestId,
        // 并发回调也须绑定同一售价。既有请求沿用已持久化的参数集合。
        ...(modern &&
          !feature &&
          input.estimatedCredits !== undefined &&
          (!prior || "estimatedCredits" in prior.body) && {
            estimatedCredits: input.estimatedCredits,
          }),
        ...(feature &&
          !legacyRetry && {
            featureConfirmation: feature,
            estimatedCredits: input.estimatedCredits,
          }),
      },
      async (send) => {
        const snapshot = object(
          await this.api.request(
            `/open/sdk/generation-quotes/${quoteId}`,
            user.externalUserId,
          ),
        );
        const quote = this.confirmQuote(
          user,
          snapshot,
          clientRequestId,
          quoteId,
        );
        if (
          (feature && snapshot.feature !== feature.featureCode) ||
          (feature && quote.estimatedCredits !== input.estimatedCredits) ||
          (modern &&
            studioFeature(snapshot.feature) &&
            (quote.estimatedCredits !== input.estimatedCredits ||
              Date.parse(quote.expiresAt) <= Date.now() ||
              snapshot.submitted === true))
        )
          throw new BusinessError(
            "QUOTE_MISMATCH",
            "功能或售价已变化，请重新确认",
          );
        const approve = () =>
          send(async () => {
            const path = !feature
              ? `/open/sdk/generation-quotes/${quoteId}/approve`
              : generationFeatures.has(feature.featureCode)
                ? `/open/ai-features/${feature.featureCode}/quotes/${feature.quoteId}/approve`
                : `/open/feature-operations/${feature.quoteId}/approve`;
            const result = object(
              await this.api.request(path, user.externalUserId, {
                body: {
                  estimatedCredits: quote.estimatedCredits,
                  ...(feature
                    ? {
                        merchantQuoteId: quoteId,
                        quoteVersion: feature.quoteVersion,
                        inputDigest: feature.inputDigest,
                      }
                    : { clientRequestId }),
                },
              }),
            );
            if (modern && studioFeature(snapshot.feature))
              return { approvalId: uuid(result.approvalId) };
            if (feature && result.approvalId !== quoteId)
              throw new AppError(502, "平台批准编号与原报价不匹配");
            return feature ? { approvalId: quoteId } : result;
          });
        if (policy === "AUDIT_ONLY") {
          this.store.sales.freezeAudit(user, quote);
          return approve();
        }
        return this.store.sales.withReservation(user, quote, approve);
      },
      "APPROVED",
      // 历史请求只冻结了外层报价 ID；首次收到原生版本/摘要时必须由平台重新核验。
      legacyRetry
        ? JSON.stringify([feature, input.estimatedCredits])
        : undefined,
    );
  }
  async commerce(user: User, operation: string, params: JsonObject) {
    if (this.api.auth.version !== "0.6.0")
      throw new AppError(400, "电商视频接口需要 0.6.0 协议");
    if (operation === "confirm" || operation === "status") {
      const record = this.store.requestForUser(
        user.id,
        string(params.clientRequestId, 64),
      );
      const action = commerceActions.find(
        (item) => item.id === record?.operation && item.confirmPath,
      );
      if (!action?.operationPath || !record?.response)
        throw new AppError(404, "未找到当前用户的 API 报价");
      if (operation === "status") {
        const { id } = frozenOperation(
          record.response,
          string(params.clientRequestId, 64),
        );
        const current = object(
          await this.api.videoWorkflow(
            action.tool,
            action.operationPath.replace("{id}", id),
            user.externalUserId,
          ),
        );
        if (
          current.id !== id ||
          current.clientRequestId !== params.clientRequestId
        )
          throw new BusinessError(
            "QUOTE_MISMATCH",
            "平台返回的原单与当前报价不符",
          );
        verifyReplicaStage(action, record.body, current);
        return current;
      }
      // 同一商户用户的同一份冻结报价可以从多个标签页恢复。
      const key = JSON.stringify([
        user.id,
        params.clientRequestId,
        "commerce-confirm",
        params.id,
        params.credits,
        params.quoteVersion,
        params.inputDigest,
      ]);
      const pending = this.pending.get(key);
      if (pending) return pending;
      const confirmation = confirmCommerce(
        this.api,
        this.store,
        user,
        action,
        params,
        record.response,
        record.body,
      ).finally(() => this.pending.delete(key));
      this.pending.set(key, confirmation);
      return confirmation;
    }
    const action = commerceActions.find((item) => item.id === operation);
    if (!action) throw new AppError(400, "未登记的电商视频操作");
    const { path, body } = commerceInput(action, params);
    if (action.method === "GET")
      return this.api.request(
        `/open/video-workflows/${action.tool}/${path}`,
        user.externalUserId,
        { query: body },
      );
    const write = () =>
      this.api.videoWorkflow(
        action.tool,
        path,
        user.externalUserId,
        action.method,
        Object.keys(body).length ? body : undefined,
      );
    if (!action.confirmPath) return write();
    const requestId = string(body.clientRequestId, 64);
    return this.saved(
      user,
      requestId,
      operation,
      params,
      (send) =>
        send(async () => {
          const q = await write();
          frozenOperation(q, requestId);
          verifyReplicaStage(action, params, q);
          return q;
        }),
      "QUOTED",
    );
  }
  async call(user: User, operation: string, params: JsonObject) {
    if (operation.startsWith("music") || operation.startsWith("replacement"))
      return studioCall(this, user, operation, params);
    if (operation === "video" && params.workflowType === "COMMERCE_REPLACEMENT")
      return studioCall(this, user, "replacementDirect", params);
    if (
      this.api.auth.version !== "0.6.0" &&
      (operation === "videoModels" || operation === "models") &&
      studioFeature(params.capability)
    )
      throw new AppError(400, "带货替换需要 0.6.0 协议");
    const example = examples.find((item) => item.id === operation);
    if (!example) throw new AppError(400, "不支持的示例操作");
    const body = { ...params };
    if (operation === "account") {
      if (Object.keys(body).length)
        throw new AppError(400, "商户账户查询不接受任何参数");
      return this.api.account();
    }
    if ("externalUserId" in body)
      throw new AppError(400, "身份由后端会话确定，请删除 externalUserId 字段");
    let path: string = example.path;
    if (path.includes("{submissionNo}")) {
      const no = string(body.submissionNo, 64);
      if (!/^GS[A-Za-z0-9-]{1,62}$/.test(no))
        throw new AppError(400, "请填写真实 GS 受理号");
      path = path.replace("{submissionNo}", no);
      delete body.submissionNo;
    }
    if (example.method === "GET")
      return this.api.request(path, user.externalUserId, { query: body });
    const id = string(body.clientRequestId, 64);
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(id))
      throw new AppError(400, "clientRequestId 格式错误");
    const mode = this.store.apiRequestMode(user.id, id);
    if (mode === "direct") {
      if (
        this.api.auth.version !== "0.4.0" &&
        this.api.auth.version !== "0.6.0"
      )
        throw new AppError(
          400,
          "直接生成示例要求显式 0.4.0 或 0.6.0 协议与 AK/SK",
        );
      return this.saved(user, id, operation, body, async (send) => {
        // 已受理旧请求由 saved 返回原响应；不改写同一请求号的原参数。
        if (operation === "design" && body.contentLanguage === "NONE")
          throw new AppError(
            400,
            "设计接口须填写实际内容语言（如 zh-CN）；请核对原请求状态后用新请求号提交，不能使用 NONE",
          );
        return send(() =>
          this.api.request(path, user.externalUserId, { body }),
        );
      });
    }
    // 仅恢复历史已记录的报价请求，不为新 API 请求创建报价或充值流程。
    return this.saved(user, id, operation, body, async (send) => {
      const quote = this.store.sales.quote(user.id, id);
      if (!quote)
        throw new AppError(
          409,
          "旧报价请求缺少冻结快照，请先核对原受理状态，不能改用直接生成重提",
        );
      await this.store.sales.withReservation(user, quote, () =>
        send(() =>
          this.api.request(
            `/open/generation-quotes/${quote.quoteId}/approve`,
            user.externalUserId,
            {
              body: {
                clientRequestId: id,
                estimatedCredits: quote.estimatedCredits,
              },
            },
          ),
        ),
      );
      // The approval is already durable. A later submit failure must never
      // rewrite it as a rejected approval or release its reservation.
      return send(() =>
        this.api.request(
          `/open/generation-quotes/${quote.quoteId}/submit`,
          user.externalUserId,
          { body: {} },
        ),
      );
    });
  }
  private confirmQuote(
    user: User,
    value: unknown,
    requestId: string,
    quoteId?: string,
  ) {
    const quote = saleQuote(value, user, requestId);
    if (quoteId && quote.quoteId !== quoteId)
      throw new BusinessError("QUOTE_MISMATCH", "报价与当前请求不匹配");
    return quote;
  }

  saved(
    user: User,
    id: string,
    operation: string,
    body: JsonObject,
    work: (
      send: (work: () => Promise<unknown>) => Promise<unknown>,
    ) => Promise<unknown>,
    successStatus = operation === "sdkApproval" ? "APPROVED" : "ACCEPTED",
    revalidate?: string,
  ) {
    const old = this.store.startRequest(user.id, id, operation, body);
    if (old !== undefined) {
      if (operation === "sdkApproval" && !this.store.sales.quote(user.id, id))
        throw new BusinessError(
          "QUOTE_MISMATCH",
          "旧批准缺少商户售价快照，请核对原请求状态后重新发起",
        );
      if (!revalidate) return Promise.resolve(old);
    }
    const key = JSON.stringify([user.id, id, revalidate]);
    const pending = this.pending.get(key);
    if (pending) return pending;
    const attempt = this.store.attempts.begin(user.id, id);
    const promise = work(attempt.send)
      .then((result) => {
        this.store.finishRequest(user.id, id, result, successStatus);
        attempt.complete();
        return result;
      })
      .catch((error) => {
        attempt.failed();
        throw error;
      })
      .finally(() => this.pending.delete(key));
    this.pending.set(key, promise);
    return promise;
  }
}
