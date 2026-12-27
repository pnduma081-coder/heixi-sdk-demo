import { audioExtension, audioFormats } from "../shared/studio.ts";
import type { JsonObject, MerchantAccount } from "../shared/types.ts";
import { AppError, object, uuid } from "./errors.ts";
import { type MerchantAuth, merchantHeaders } from "./merchant-auth.ts";

export class MerchantClient {
  apiOrigin: string;
  key: string;
  transport: typeof fetch;
  auth: MerchantAuth;
  constructor(
    origin: string,
    key: string,
    transport: typeof fetch = fetch,
    auth: MerchantAuth = {},
  ) {
    this.apiOrigin = origin;
    this.key = key;
    this.transport = transport;
    this.auth = auth;
  }
  // 此接口属于 AK/SK 对应商户，不传用户身份、请求体或任何查询参数。
  async account(): Promise<MerchantAccount> {
    const value = await this.send(
      new URL("/api/v1/open/account", this.apiOrigin),
    );
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new AppError(502, "黑犀商户账户返回了非预期响应");
    const data = value as JsonObject;
    if (
      !Number.isSafeInteger(data.credit) ||
      Number(data.credit) < 0 ||
      typeof data.membershipActive !== "boolean" ||
      ![
        null,
        "TRIAL",
        "STANDARD",
        "PROFESSIONAL",
        "ADVANCED",
        "FLAGSHIP",
      ].includes(data.membershipLevel as MerchantAccount["membershipLevel"]) ||
      !(
        data.membershipName === null || typeof data.membershipName === "string"
      ) ||
      !(
        data.membershipExpireTime === null ||
        (typeof data.membershipExpireTime === "string" &&
          Number.isFinite(Date.parse(data.membershipExpireTime)))
      )
    )
      throw new AppError(502, "黑犀商户账户返回了非预期响应");
    return {
      credit: data.credit as number,
      membershipActive: data.membershipActive,
      membershipLevel:
        data.membershipLevel as MerchantAccount["membershipLevel"],
      membershipName: data.membershipName,
      membershipExpireTime: data.membershipExpireTime,
    };
  }
  async request(
    path: string,
    userId: string,
    options: {
      body?: JsonObject;
      query?: JsonObject;
      file?: File;
      timeoutMs?: number;
      expectedStatus?: number;
    } = {},
  ): Promise<unknown> {
    if (!path.startsWith("/open/") || /[?#\\]/.test(path))
      throw new AppError(400, "接口路径不允许");
    if (path === "/open/account")
      throw new AppError(400, "商户账户须使用无用户参数的 account() 查询");
    const url = new URL(`/api/v1${path}`, this.apiOrigin);
    const headers: Record<string, string> = {
      ...merchantHeaders(this.key, this.auth),
      Accept: "application/json",
    };
    let body: string | FormData | undefined;
    if (options.file) {
      url.searchParams.set("externalUserId", userId);
      body = new FormData();
      body.set("file", options.file);
    } else if (options.body) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify({ ...options.body, externalUserId: userId });
    } else {
      for (const [key, value] of Object.entries(options.query || {})) {
        if (
          typeof value !== "string" &&
          typeof value !== "number" &&
          typeof value !== "boolean"
        )
          throw new AppError(400, "查询参数只能是字符串、数字或布尔值");
        url.searchParams.set(key, String(value));
      }
      url.searchParams.set("externalUserId", userId);
    }
    return this.send(url, {
      headers,
      body,
      timeoutMs: options.timeoutMs,
      expectedStatus: options.expectedStatus,
    });
  }
  // 电商视频工具在 query 绑定用户，包括 JSON 写入及无请求体的 POST。
  // 通用素材上传和 feature-operations 批准继续使用各自的原合同。
  async videoWorkflow(
    workflow: "viral-replication" | "short-drama" | "digital-human",
    path: string,
    userId: string,
    method: "GET" | "POST" | "PUT" = "GET",
    payload?: JsonObject,
    mediaFormat: "blob" | "stream" = "blob",
  ) {
    if (
      this.auth.version !== "0.6.0" ||
      !/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(path) ||
      (payload && ("externalUserId" in payload || method === "GET"))
    )
      throw new AppError(400, "电商视频请求的版本、路径或用户参数错误");
    const url = new URL(
      `/api/v1/open/video-workflows/${workflow}/${path}`,
      this.apiOrigin,
    );
    url.searchParams.set("externalUserId", userId);
    const media =
      workflow === "digital-human" &&
      method === "GET" &&
      /^video\/[a-f0-9-]+\/media$/.test(path);
    return this.send(url, {
      method,
      headers: {
        ...merchantHeaders(this.key, this.auth),
        Accept: media
          ? "video/mp4, application/octet-stream"
          : "application/json",
        ...(payload && { "Content-Type": "application/json" }),
      },
      body: payload && JSON.stringify(payload),
      media: media ? mediaFormat : undefined,
    });
  }
  // 配乐写入也在 query 绑定身份。路径只从原操作编号生成。
  async musicWrite(userId: string, payload: JsonObject, operationId?: string) {
    if (this.auth.version !== "0.6.0" || "externalUserId" in payload)
      throw new AppError(400, "配乐请求的版本或身份错误");
    const path =
      operationId === undefined
        ? "quote"
        : `operations/${uuid(operationId)}/confirm`;
    const url = new URL(`/api/v1/open/music-studio/${path}`, this.apiOrigin);
    url.searchParams.set("externalUserId", userId);
    return this.send(url, {
      headers: {
        ...merchantHeaders(this.key, this.auth),
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      expectedStatus: operationId === undefined ? 200 : 202,
    });
  }
  async musicTrack(userId: string, id: string, position: number) {
    if (
      this.auth.version !== "0.6.0" ||
      !Number.isInteger(position) ||
      position < 1 ||
      position > 16
    )
      throw new AppError(400, "无效的配乐协议或曲目编号");
    const url = new URL(
      `/api/v1/open/music-studio/${uuid(id)}/tracks/${position}`,
      this.apiOrigin,
    );
    url.searchParams.set("externalUserId", userId);
    const response = await this.send(url, {
      headers: {
        ...merchantHeaders(this.key, this.auth),
        Accept: Object.keys(audioFormats).join(", "),
      },
      media: "audio",
    });
    if (!(response instanceof Response) || !response.body)
      throw new AppError(502, "未取得音频");
    const type =
      response.headers
        .get("content-type")
        ?.split(";")[0]
        .trim()
        .toLowerCase() ?? "";
    const extension = audioExtension(type);
    const limit = 200 * 1024 * 1024;
    if (
      !extension ||
      response.status !== 200 ||
      Number(response.headers.get("content-length")) > limit
    ) {
      await response.body.cancel();
      throw new AppError(502, "配乐音频类型或大小不符");
    }
    let bytes = 0;
    const stream = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          bytes += chunk.length;
          if (bytes > limit) throw new AppError(413, "曲目超过 200 MiB");
          controller.enqueue(chunk);
        },
        flush() {
          if (!bytes) throw new AppError(502, "曲目为空");
        },
      }),
    );
    return { type, extension, stream };
  }
  private async send(
    url: URL,
    options: {
      headers?: Record<string, string>;
      body?: string | FormData;
      timeoutMs?: number;
      expectedStatus?: number;
      method?: "GET" | "POST" | "PUT";
      media?: "blob" | "stream" | "audio";
    } = {},
  ): Promise<unknown> {
    const { body } = options;
    const headers = options.headers ?? {
      ...merchantHeaders(this.key, this.auth),
      Accept: "application/json",
    };
    let response: Response;
    try {
      response = await this.transport(url, {
        method: options.method ?? (body === undefined ? "GET" : "POST"),
        headers,
        body,
        redirect: "error",
        signal: AbortSignal.timeout(options.timeoutMs ?? 60_000),
      });
    } catch {
      throw new AppError(
        502,
        url.pathname === "/api/v1/open/account"
          ? "商户账户查询无响应，请稍后重新查询"
          : "黑犀 API 无响应；生成结果可能未确定，请先用原请求号查状态，再恢复原请求",
      );
    }
    if (options.media && response.ok) {
      if (options.media === "audio") return response;
      if (
        !/^(video\/mp4|application\/octet-stream)(;|$)/i.test(
          response.headers.get("content-type") ?? "",
        )
      )
        throw new AppError(502, "成片接口未返回视频");
      return options.media === "stream" ? response : response.blob();
    }
    let envelope: JsonObject;
    try {
      envelope = object(await response.json());
    } catch {
      throw new AppError(502, "黑犀 API 返回了非预期响应");
    }
    if (!response.ok || envelope.code !== 0) {
      const details = Object.fromEntries(
        ["code", "messageKey", "message", "traceId"]
          .filter((k) => ["string", "number"].includes(typeof envelope[k]))
          .map((k) => [
            k,
            typeof envelope[k] === "string"
              ? String(envelope[k]).replaceAll(this.key, "[REDACTED]")
              : envelope[k],
          ]),
      );
      throw new AppError(
        response.ok
          ? envelope.code === 40100
            ? 401
            : envelope.code === 40300
              ? 403
              : 400
          : response.status,
        response.status === 401 || (response.ok && envelope.code === 40100)
          ? this.auth.version === "0.4.0" || this.auth.version === "0.6.0"
            ? "商户凭据失效或 AK/SK 不匹配，请检查接入配置与商户状态"
            : "旧版 API 拒绝请求（401），请结合安全详情检查商户凭证、externalUserId、功能授权或 SDK 来源"
          : response.status === 403 || (response.ok && envelope.code === 40300)
            ? "功能或 SDK 来源未授权，请检查商户功能权限与登记的 HTTPS 来源；无需重新登录"
            : response.status === 400 || response.ok
              ? "请求未被接受，请核对参数或业务条件，并查看安全错误详情与 traceId"
              : response.status === 404 && envelope.code === 47001
                ? "AI 模型暂不可用，请重新查询已启用模型；旧报价不能绕过模型停用限制"
                : "黑犀 API 调用失败",
        details,
        // A timeout/rate-limit or contradictory/malformed envelope is not proof
        // that the platform did not accept the operation.
        [400, 401, 403, 404, 409, 422].includes(response.status) &&
          Number.isSafeInteger(envelope.code) &&
          Number(envelope.code) > 0
          ? "UPSTREAM_REJECTED"
          : undefined,
      );
    }
    if (
      options.expectedStatus !== undefined &&
      response.status !== options.expectedStatus
    )
      throw new AppError(502, "平台响应状态与接口合同不符，请核对原请求", {
        expected: options.expectedStatus,
        received: response.status,
      });
    return envelope.data;
  }
}
