import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { Writable } from "node:stream";
import type { Config } from "./config.ts";
import {
  checkConnection,
  merchantIdentity,
  sdkSignature,
} from "./connection.ts";
import { AppError, BusinessError, object, string, uuid } from "./errors.ts";
import { sendFile } from "./file-response.ts";
import type { MerchantClient } from "./merchant.ts";
import type { Operations } from "./operations.ts";
import type { ResultService } from "./results.ts";
import {
  merchantWorkspaceControls,
  type SdkWorkbench,
  workbenchEndpoints,
} from "./sdk-workbench.ts";
import type { Store } from "./store.ts";
import { WebhookKeys } from "./webhook-keys.ts";

export async function rawBody(req: IncomingMessage, limit = 2 * 1024 * 1024) {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > limit) throw new AppError(413, "请求体过大");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
export function json(res: ServerResponse, value: unknown, status = 200) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(value));
}
export function errorResponse(res: ServerResponse, error: unknown) {
  json(
    res,
    {
      error:
        error instanceof AppError
          ? error.message
          : "本地处理失败，请检查启动状态或稍后重试",
      ...(error instanceof BusinessError
        ? { businessCode: error.businessCode }
        : {}),
      ...(error instanceof AppError && error.details
        ? { details: error.details }
        : {}),
    },
    error instanceof AppError ? error.status : 500,
  );
}
const operatorCookie = "__Host-merchant_workspace";
function cookieValue(req: IncomingMessage, name: string) {
  return req.headers.cookie
    ?.split(";")
    .map((item) => item.trim())
    .find((item) => item.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}
function bearer(req: IncomingMessage) {
  return /^Bearer ([A-Za-z0-9_-]{43})$/.exec(
    req.headers.authorization ?? "",
  )?.[1];
}
function workspaceCors(
  res: ServerResponse,
  origin: string,
  privateNetwork: boolean,
) {
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, HEAD, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "authorization, content-type, x-demo-user, range",
  );
  res.setHeader(
    "Access-Control-Expose-Headers",
    "content-type, content-length, content-disposition, content-range, accept-ranges",
  );
  if (privateNetwork)
    res.setHeader("Access-Control-Allow-Private-Network", "true");
}

type OperatorAccess = { session: string } | "handled" | undefined;
async function operatorAccess(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  config: Config,
  store: Store,
  workbench: SdkWorkbench,
  directLoopback: boolean,
): Promise<OperatorAccess> {
  const host = config.public.hostOrigin;
  const publicHost = req.headers.host === new URL(host).host;
  const control = merchantWorkspaceControls.has(path);
  const apiRoute = path.startsWith("/api/") || path.startsWith("/files/");
  const localCode = path === "/merchant-workspace/pair-code";
  if (
    apiRoute &&
    req.headers.origin &&
    req.headers.origin !== config.listenOrigin &&
    req.headers.origin !== host
  )
    throw new AppError(403, "工作台来源不匹配");
  if (
    !control &&
    (!apiRoute ||
      (!publicHost &&
        !req.headers.authorization &&
        req.headers.origin !== host))
  )
    return;
  res.setHeader("Cache-Control", "private, no-store");
  // A forwarded request rewritten to a loopback Host must never mint or use a
  // local operator grant. startDemo passes true only for its direct listener.
  if (
    (!directLoopback && !publicHost) ||
    ((localCode || path === "/merchant-workspace/connect") &&
      !directLoopback) ||
    ([
      "/merchant-workspace/pair",
      "/merchant-workspace/activate",
      "/merchant-workspace/resume",
    ].includes(path) &&
      !publicHost)
  ) {
    res.writeHead(404).end();
    return "handled";
  }
  const key =
    req.headers.authorization !== undefined
      ? bearer(req)
      : publicHost
        ? cookieValue(req, operatorCookie)
        : undefined;
  if (
    !control &&
    !key &&
    req.headers.authorization === undefined &&
    req.method !== "OPTIONS"
  ) {
    if (publicHost) {
      res.writeHead(404).end(); // Anonymous public API has no cookie/session bootstrap.
      return "handled";
    }
    throw new AppError(403, "本机接口需要商户工作台授权");
  }
  const expectedOrigin = localCode ? config.listenOrigin : host;
  const sameSiteRead =
    publicHost &&
    ["GET", "HEAD"].includes(req.method ?? "") &&
    !req.headers.origin &&
    (!req.headers["sec-fetch-site"] ||
      ["none", "same-origin"].includes(String(req.headers["sec-fetch-site"])));
  if (!sameSiteRead && req.headers.origin !== expectedOrigin)
    throw new AppError(403, "工作台来源不匹配");
  if (!localCode) workspaceCors(res, host, directLoopback);
  if (req.method === "OPTIONS") {
    res.writeHead(204).end();
    return "handled";
  }
  if (control && req.method !== "POST")
    throw new AppError(405, "工作台连接接口仅支持 POST");
  if (
    localCode ||
    path === "/merchant-workspace/connect" ||
    path === "/merchant-workspace/pair"
  ) {
    if (!config.public.apiReady)
      throw new AppError(503, "商户后端尚未配置有效格式的 AK/SK");
    if (localCode) json(res, workbench.issuePairCode());
    else {
      if (path === "/merchant-workspace/pair") {
        let data: unknown;
        try {
          data = JSON.parse((await rawBody(req, 1024)).toString("utf8"));
        } catch (error) {
          if (error instanceof AppError) throw error;
          throw new AppError(400, "配对码请求格式错误");
        }
        workbench.consumePairCode(object(data).code);
      }
      json(res, workbench.issueOperator(store.newSession(store.users()[0].id)));
    }
    return "handled";
  }
  // A supplied, invalid Bearer must not fall back to another operator's cookie.
  const token = key ?? "";
  const pass = workbench.operator(token);
  if (!store.session(pass.session))
    throw new AppError(401, "商户工作台会话已过期");
  if (path === "/api/sdk/workspace")
    throw new AppError(403, "SDK 接力凭据只在原本机工作台签发");
  if (!control) return { session: pass.session };
  const cookie = (value: string, seconds: number) =>
    `${operatorCookie}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${seconds}`;
  if (path === "/merchant-workspace/activate") {
    if (!bearer(req)) throw new AppError(401, "激活设备需要商户工作台凭据");
    res.setHeader(
      "Set-Cookie",
      cookie(token, Math.max(1, Math.ceil((pass.expires - Date.now()) / 1000))),
    );
    json(res, { activated: true });
  } else if (path === "/merchant-workspace/resume") {
    if (
      !cookieValue(req, operatorCookie) ||
      cookieValue(req, operatorCookie) !== token
    )
      throw new AppError(401, "此设备尚未激活工作台");
    json(res, { token, issuer: workbench.issuer });
  } else if (path === "/merchant-workspace/logout") {
    workbench.disconnect(token);
    if (publicHost && cookieValue(req, operatorCookie) === token)
      res.setHeader("Set-Cookie", cookie("", 0));
    json(res, { disconnected: true });
  }
  return "handled";
}

export function createHandler(
  config: Config,
  store: Store,
  api: MerchantClient,
  operations: Operations,
  results: ResultService,
  workbench?: SdkWorkbench,
) {
  const hostOrigin = config.public.hostOrigin;
  // 页面代理启用时，SDK 宿主页是代理 HTTPS origin；本机回源地址仍可用于管理页面和 API 调试。
  const pageOrigins = [
    ...new Set([hostOrigin, config.listenOrigin || hostOrigin]),
  ];
  const sessionCookieName = "demo_session";
  const webhookKeys = new WebhookKeys(
    config.apiOrigin,
    config.apiKey,
    api.transport,
    api.auth,
  );
  return async (
    req: IncomingMessage,
    res: ServerResponse,
    directLoopback = false,
  ): Promise<boolean> => {
    const url = new URL(req.url || "/", hostOrigin),
      splitHost =
        workbench &&
        config.public.sdkMode !== "f065-local" &&
        config.listenOrigin !== hostOrigin,
      workspace = splitHost && Object.hasOwn(workbenchEndpoints, req.url ?? "");
    const path = workspace ? workbenchEndpoints[url.pathname] : url.pathname;
    const webhook =
      path === "/webhooks/credits" || path === "/webhooks/generation";
    if (
      !workspace &&
      !(splitHost && merchantWorkspaceControls.has(path)) &&
      !path.startsWith("/api/") &&
      !path.startsWith("/files/") &&
      !path.startsWith("/webhooks/")
    )
      return false;
    try {
      // 本地只开放显式credits接收；沿既有验签及SQLite事务完成后才ACK。
      const localCredits =
        config.localCreditsEnabled === true &&
        path === "/webhooks/credits" &&
        req.method === "POST";
      if (
        config.public.sdkMode === "f065-local" &&
        !localCredits &&
        (webhook ||
          (req.method !== "GET" &&
            req.method !== "HEAD" &&
            path !== "/api/sdk/signature"))
      )
        throw new AppError(403, "本地只读验收不允许此操作");
      if (webhook && req.method === "POST") {
        const topic = path.endsWith("credits") ? "credits" : "generation";
        const event = await webhookKeys.verify(
          await rawBody(req),
          req.headers,
          topic,
        );
        if (
          topic === "credits" &&
          ["credits.sale_debited", "credits.sale_refunded"].includes(
            event.eventType,
          )
        ) {
          store.sales.receive(event);
        } else if (topic === "credits") {
          if (
            ![
              "credits.debited",
              "credits.refunded",
              "credits.license_debited",
            ].includes(event.eventType)
          )
            throw new AppError(400, "算力回调事件类型错误");
          store.creditEvent(event);
        } else await results.generation(event);
        json(res, { received: true });
        return true;
      }
      // 按请求 Host 确定当前页面 origin；Host 已在入口限制为上述地址。
      const pageOrigin =
        pageOrigins.find((item) => new URL(item).host === req.headers.host) ||
        hostOrigin;
      const operator =
        splitHost && !workspace
          ? await operatorAccess(
              req,
              res,
              path,
              config,
              store,
              workbench,
              directLoopback,
            )
          : undefined;
      if (operator === "handled") return true;
      const operatorSession = operator ? operator.session : undefined;
      let workspaceUser: ReturnType<Store["session"]> = null;
      if (workspace && workbench) {
        if (req.headers.origin !== hostOrigin)
          throw new AppError(403, "SDK 宿主来源不匹配");
        res.setHeader("Access-Control-Allow-Origin", hostOrigin);
        res.setHeader("Vary", "Origin");
        if (req.method === "OPTIONS") {
          res
            .writeHead(204, {
              "Access-Control-Allow-Methods": "POST",
              "Access-Control-Allow-Headers":
                "authorization, content-type, x-demo-user",
              "Access-Control-Allow-Private-Network": "true",
            })
            .end();
          return true;
        }
        if (req.method !== "POST") throw new AppError(405, "仅支持 POST");
        const key =
          /^Bearer ([A-Za-z0-9_-]{43})$/.exec(
            req.headers.authorization ?? "",
          )?.[1] ?? "";
        const redeem = path === "/merchant-workspace/redeem";
        const pass = workbench.resolve(key, redeem);
        workspaceUser = store.session(pass.session);
        if (!workspaceUser || workspaceUser.id !== pass.user)
          throw new AppError(401, "本机用户已变更，请重新进入工作台");
        if (redeem) {
          json(res, { token: workbench.redeem(key) });
          return true;
        }
        if (path === "/api/config") {
          json(res, {
            sdkVersion: config.public.sdkVersion,
            sdkScriptUrl: config.public.sdkScriptUrl,
            sdkApiOrigin: config.public.sdkApiOrigin,
            hostOrigin,
            sdkReady: true,
            apiReady: config.public.apiReady,
            callbacksReady: false,
            missing: [],
          });
          return true;
        }
        if (path === "/api/session") {
          const user = { id: workspaceUser.id, name: workspaceUser.name };
          json(res, {
            user,
            users: [user],
            ledger: [],
            requests: [],
            results: [],
          });
          return true;
        }
      }
      const fileHead = req.method === "HEAD" && path.startsWith("/files/");
      if (
        !workspace &&
        !operatorSession &&
        req.method !== "GET" &&
        !fileHead &&
        req.headers.origin !== pageOrigin
      )
        throw new AppError(403, "请求来源不匹配");
      if (path === "/api/config" && req.method === "GET") {
        json(res, config.public);
        return true;
      }
      const token = operatorSession ?? cookieValue(req, sessionCookieName);
      let user = workspaceUser ?? store.session(token);
      if (operatorSession && !user)
        throw new AppError(401, "商户工作台会话已过期");
      const setSession = (userId: string) =>
        res.setHeader(
          "Set-Cookie",
          `${sessionCookieName}=${store.newSession(userId, token)}; Path=/; HttpOnly;${pageOrigin.startsWith("https:") ? " Secure;" : ""} SameSite=Strict; Max-Age=86400`,
        );
      if (path === "/api/session" && req.method === "GET") {
        if (!user) {
          user = store.users()[0];
          setSession(user.id);
        }
        json(res, {
          user,
          users: store.users(),
          ledger: store.ledger(user.id),
          results: store.results(user.id),
          requests: store.requests(user.id),
          generationFailure: results.generationFailures.get(user.id),
          eventSyncError: results.syncIssue(user.id),
          eventFailures: results.inbox.diagnostics(user.id),
          platformCosts: store.platformCosts(user.id),
          pendingSales: store.sales.pending(user.id),
          saleRecords: store.sales.records(user.id),
          legacyReservations: store.sales.reservations(user.id),
        });
        return true;
      }
      if (!user) throw new AppError(401, "请刷新页面重新选择本地用户");
      const expectedUser = req.headers["x-demo-user"];
      if (expectedUser !== undefined && expectedUser !== user.id)
        throw new AppError(409, "用户已切换，请重新操作");
      if (req.method === "GET" || fileHead) {
        if (path === "/api/sdk/state")
          json(res, { resultCursor: store.cursor(user.id) || null });
        else if (path === "/api/results/status") {
          const no = string(url.searchParams.get("submissionNo"), 64);
          if (!/^GS[A-Za-z0-9-]{1,62}$/.test(no))
            throw new AppError(400, "受理号格式错误");
          json(res, { result: store.resultForSubmission(user.id, no) || null });
        } else if (
          path.startsWith("/api/music-tracks/") &&
          api.auth.version === "0.6.0"
        ) {
          const match =
            /^\/api\/music-tracks\/([a-f0-9-]+)\/([1-9]|1[0-6])$/i.exec(path);
          if (!match) throw new AppError(400, "曲目地址无效");
          const [, id, position] = match;
          const audio = await api.musicTrack(
            user.externalUserId,
            uuid(id),
            Number(position),
          );
          res.writeHead(200, {
            "Content-Type": audio.type,
            "Content-Disposition": `inline; filename="music-${id}-${position}.${audio.extension}"`,
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
          });
          await audio.stream
            .pipeTo(Writable.toWeb(res))
            .catch(() => res.destroy());
        } else if (
          path.startsWith("/api/commerce/media/") &&
          api.auth.version === "0.6.0"
        ) {
          const id = uuid(path.slice("/api/commerce/media/".length));
          const media = await api.videoWorkflow(
            "digital-human",
            `video/${id}/media`,
            user.externalUserId,
            "GET",
            undefined,
            "stream",
          );
          if (!(media instanceof Response) || !media.body)
            throw new AppError(502, "未取得成片数据");
          res.writeHead(200, {
            "Content-Type": "video/mp4",
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
          });
          await media.body.pipeTo(Writable.toWeb(res));
        } else if (path.startsWith("/files/")) {
          const id = path.slice(7);
          if (!/^[a-f0-9]{64}$/.test(id)) throw new AppError(404, "文件不存在");
          const file = store.file(user.id, id);
          sendFile(req, res, join(config.dataDir, "media", id), file);
        } else throw new AppError(404, "接口不存在");
        return true;
      }
      if (req.method !== "POST") throw new AppError(405, "请求方法不支持");
      if (
        config.public.quoteOnly &&
        path !== "/api/call" &&
        path !== "/api/connection/identity"
      )
        throw new AppError(403, "核价模式禁止此操作");
      const videoUpload = path === "/api/materials/video";
      const replicaImage = path === "/api/materials/replica-image";
      if (
        path === "/api/materials/image" ||
        (api.auth.version === "0.6.0" && (videoUpload || replicaImage))
      ) {
        const bytes = await rawBody(req, (videoUpload ? 51 : 20) * 1024 * 1024);
        const contentType = req.headers["content-type"] || "";
        if (!contentType.startsWith("multipart/form-data;"))
          throw new AppError(400, "需要 multipart 文件上传");
        const form = await new Request(hostOrigin, {
          method: "POST",
          headers: { "Content-Type": contentType },
          body: new Uint8Array(bytes),
        }).formData();
        const file = form.get("file");
        if (
          !(file instanceof File) ||
          [...form.keys()].length !== 1 ||
          !(videoUpload
            ? ["video/mp4", "video/quicktime"].includes(file.type) &&
              file.size <= 50_000_000
            : file.type.startsWith("image/"))
        )
          throw new AppError(
            400,
            videoUpload
              ? "请选择不超过 50 MB 的 MP4/MOV 参考视频"
              : "请选择单个图片文件",
          );
        json(
          res,
          await api.request(
            videoUpload
              ? "/open/materials/videos"
              : replicaImage
                ? "/open/video-workflows/viral-replication/images"
                : "/open/materials/images",
            user.externalUserId,
            {
              file,
            },
          ),
        );
        return true;
      }
      let body: Record<string, unknown>;
      try {
        body = object(JSON.parse((await rawBody(req)).toString("utf8")));
      } catch (error) {
        if (error instanceof AppError) throw error;
        throw new AppError(400, "JSON 格式错误");
      }
      if (
        path === "/api/sdk/workspace" &&
        workbench &&
        token &&
        config.public.apiReady &&
        pageOrigin === config.listenOrigin &&
        pageOrigin !== hostOrigin &&
        req.headers["x-demo-user"] === user.id
      ) {
        json(res, workbench.issue(token, user.id));
      } else if (path === "/api/events/sync" || path === "/api/events/retry") {
        if (path === "/api/events/retry") results.inbox.retry(user.id);
        json(res, await results.syncEvents(user));
      } else if (path === "/api/connection/identity") {
        if (Object.keys(body).length || expectedUser !== user.id)
          throw new AppError(400, "仅允许核对当前工作台身份");
        json(res, await merchantIdentity(api, user.externalUserId, hostOrigin));
      } else if (path === "/api/connection/check") {
        json(
          res,
          await checkConnection(
            api,
            user.externalUserId,
            undefined,
            hostOrigin,
          ),
        );
      } else if (path === "/api/session") {
        // 示例用户切换保留会话 Cookie；另一标签页的旧轮询不会因旧 Token
        // 失效而创建默认 A 会话，覆盖用户刚完成的选择。业务请求仍核对 X-Demo-User。
        const selected = store.selectSessionUser(token, string(body.userId));
        if (token && selected.id !== user.id) workbench?.revoke(token);
        json(res, selected);
      } else if (path === "/api/users")
        json(res, store.addUser(string(body.name, 80)));
      else if (path === "/api/credits") {
        if (typeof body.amount !== "number")
          throw new AppError(400, "充值数量必须是数字");
        json(res, store.addCredit(user.id, body.amount, uuid(body.requestId)));
      } else if (path === "/api/sdk/signature") {
        if (body.parentOrigin !== hostOrigin)
          throw new AppError(403, "SDK 来源不匹配");
        const signature = await sdkSignature(
          api,
          user.externalUserId,
          hostOrigin,
        );
        results.syncState.watch(user.id);
        results.onActivity?.(user.id);
        json(res, { signature });
      } else if (path === "/api/sdk/approve") {
        try {
          json(res, await operations.approve(user, body));
        } finally {
          if (results.syncState.active(user.id)) results.onActivity?.(user.id);
        }
      } else if (path === "/api/sdk/result") {
        await results.sdk(user, uuid(body.eventId));
        json(res, { received: true });
      } else if (path === "/api/commerce") {
        const operation = string(body.operation);
        json(
          res,
          await operations.commerce(user, operation, object(body.params)),
        );
        if (operation === "confirm") {
          results.syncState.watch(user.id);
          results.onActivity?.(user.id);
        }
      } else if (path === "/api/call") {
        if (
          config.public.quoteOnly &&
          !["musicOptions", "musicQuote", "replacementModels"].includes(
            String(body.operation),
          )
        )
          throw new AppError(403, "核价模式仅开放授权目录与配乐报价");
        try {
          json(
            res,
            await operations.call(
              user,
              string(body.operation),
              object(body.params),
            ),
          );
        } finally {
          if (
            body.operation === "musicConfirm" &&
            api.auth.version === "0.6.0"
          ) {
            results.syncState.watch(user.id);
            results.onActivity?.(user.id);
          }
          if (
            [
              "design",
              "apparel",
              "video",
              "replacementDirect",
              "replacementSubmit",
            ].includes(String(body.operation)) &&
            results.syncState.active(user.id)
          )
            results.onActivity?.(user.id);
        }
      } else throw new AppError(404, "接口不存在");
    } catch (error) {
      errorResponse(res, error);
    }
    return true;
  };
}
