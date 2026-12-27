import { approvalRejectionMessage } from "../shared/approval.ts";
import type { OnlineSdkVersion } from "../shared/sdk-release.ts";
import { studioFeature } from "../shared/studio.ts";
import { ApiError, api } from "./api.ts";
import type { GenerationDecision } from "./sdk.ts";

export async function approveGeneration(
  userId: string,
  request: Record<string, unknown>,
  signal: AbortSignal,
  version?: OnlineSdkVersion,
): Promise<GenerationDecision> {
  try {
    const approval = await api<{ approvalId: string }>("/api/sdk/approve", {
      body: {
        quoteId: request.quoteId,
        clientRequestId: request.clientRequestId,
        ...(version === "0.6.0" &&
          (request.featureConfirmation !== undefined ||
            studioFeature(request.feature)) && {
            featureConfirmation: request.featureConfirmation,
            estimatedCredits: request.estimatedCredits,
            externalUserId: request.externalUserId,
          }),
      },
      userId,
      signal,
    });
    signal.throwIfAborted();
    return approval;
  } catch (error) {
    signal.throwIfAborted();
    if (
      error instanceof ApiError &&
      error.status === 404 &&
      error.details !== null &&
      typeof error.details === "object" &&
      "code" in error.details &&
      error.details.code === 47001
    )
      return { approved: false, message: "AI 模型暂不可用，请重新选择模型" };
    const message =
      error instanceof ApiError && error.status === 409
        ? approvalRejectionMessage(error.businessCode)
        : undefined;
    if (message) return { approved: false, message };
    // 未知失败仍走 SDK 的安全异常处理，内部详情不进入跨窗口响应。
    throw new Error("生成失败，请稍后重试");
  }
}
