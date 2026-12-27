import { existsSync, readFileSync } from "node:fs";
import {
  createServer as createHttpServer,
  type Server as HttpServer,
  type RequestListener,
} from "node:http";
import {
  createServer as createHttpsServer,
  type Server as HttpsServer,
} from "node:https";
import { resolve } from "node:path";
import { createServer as createViteServer } from "vite";
import {
  localSdkPath,
  resolveSdkVersion,
  startupSdkVersion,
} from "../shared/sdk-release.ts";
import { type Config, loadConfig, root } from "./config.ts";
import { quoteOnlyTransport } from "./connection.ts";
import { EventPoller } from "./event-poller.ts";
import { localReadTransport } from "./f065-local.ts";
import { createHandler, errorResponse } from "./http.ts";
import { MediaStore } from "./media.ts";
import { MerchantClient } from "./merchant.ts";
import { Operations } from "./operations.ts";
import { createPublicHost, isForwarded } from "./public-host.ts";
import { ResultService } from "./results.ts";
import {
  merchantWorkspaceControls,
  SdkWorkbench,
  workbenchEndpoints,
} from "./sdk-workbench.ts";
import { Store } from "./store.ts";

export function createFrontendServer(
  server: HttpServer | HttpsServer,
  pageOrigin?: string,
) {
  const page = pageOrigin ? new URL(pageOrigin) : undefined;
  return createViteServer({
    root,
    configFile: resolve(root, "vite.config.ts"),
    // bundle 模式会删除刚导入的临时配置，触发 node --watch 无限重启。
    // 项目已要求 Node 24+，可直接加载 TS 配置并保留前端热更新。
    configLoader: "native",
    server: {
      middlewareMode: true,
      ...(page ? { allowedHosts: [page.hostname] } : {}),
      hmr: {
        server,
        ...(page
          ? {
              protocol: page.protocol === "https:" ? "wss" : "ws",
              host: page.hostname,
              clientPort: Number(
                page.port || (page.protocol === "https:" ? 443 : 80),
              ),
            }
          : {}),
      },
    },
  });
}

export async function startDemo(
  config: Config,
  tlsDirectory = resolve(root, ".local/tls"),
  quoteOnly = false,
) {
  if (quoteOnly) {
    if (config.public.sdkVersion !== "0.6.0" || config.public.sdkMode)
      throw new Error("核价模式仅支持正式 SDK 0.6.0");
    config = {
      ...config,
      public: { ...config.public, quoteOnly: true, callbacksReady: false },
    };
  }
  const hostOrigin = config.public.hostOrigin;
  const listenOrigin = config.listenOrigin || hostOrigin;
  const useHttps = new URL(listenOrigin).protocol === "https:";
  const cert = resolve(tlsDirectory, "cert.pem"),
    key = resolve(tlsDirectory, "key.pem");
  if (useHttps && (!existsSync(cert) || !existsSync(key)))
    throw new Error("请先运行 pnpm setup:local 准备本地证书");
  const local = config.public.sdkMode === "f065-local";
  if (local && !config.localSdk) throw new Error("本地 SDK 制品缺失");
  const listenHost = new URL(listenOrigin).host;
  const pageHost = new URL(hostOrigin).host;
  const workbench = new SdkWorkbench();
  const publicPage =
    pageHost !== listenHost
      ? await createPublicHost(workbench.issuer, config.public.sdkVersion)
      : undefined;
  const store = new Store(resolve(config.dataDir, "demo.sqlite"));
  const api = new MerchantClient(
    config.apiOrigin,
    config.apiKey,
    local
      ? localReadTransport(
          config.apiOrigin,
          fetch,
          config.localCreditsEnabled === true,
        )
      : quoteOnly
        ? quoteOnlyTransport(config.apiOrigin)
        : fetch,
    {
      version: local ? "0.4.0" : resolveSdkVersion(config.public.sdkVersion),
      accessKey: config.accessKey,
    },
  );
  const results = new ResultService(
    store,
    api,
    new MediaStore(resolve(config.dataDir, "media")),
  );
  const handle = createHandler(
    config,
    store,
    api,
    new Operations(api, store),
    results,
    workbench,
  );
  const listener: RequestListener = (req, res) => {
    // 仅原回调域名的既有credits路径接受新增入口，不能把它当作宿主页来源。
    const localCreditsRequest =
      local &&
      config.localCreditsEnabled === true &&
      req.headers.host === "rhino-callback.laotangcode.shop" &&
      req.method === "POST" &&
      req.url === "/webhooks/credits";
    if (
      !localCreditsRequest &&
      ![new URL(hostOrigin).host, new URL(listenOrigin).host].includes(
        req.headers.host || "",
      )
    ) {
      res.writeHead(403).end();
      return;
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    const publicRequest = publicPage && req.headers.host === pageHost;
    let path: string;
    try {
      path = new URL(req.url ?? "/", hostOrigin).pathname;
    } catch {
      res.writeHead(400).end();
      return;
    }
    const workspaceRoute =
      !local &&
      (Object.hasOwn(workbenchEndpoints, req.url ?? "") ||
        merchantWorkspaceControls.has(path) ||
        path.startsWith("/api/") ||
        path.startsWith("/files/"));
    if (publicRequest && !workspaceRoute) {
      void publicPage(req, res).catch((error) => errorResponse(res, error));
      return;
    }
    const callback =
      req.method === "POST" &&
      (req.url === "/webhooks/credits" || req.url === "/webhooks/generation");
    if (isForwarded(req) && req.headers.host !== pageHost && !callback) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
    if (req.headers.host === listenHost && !isForwarded(req))
      res.setHeader("Referrer-Policy", "strict-origin");
    if (
      local &&
      new URL(req.url || "/", hostOrigin).pathname === localSdkPath
    ) {
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405).end();
        return;
      }
      res.writeHead(200, {
        "Content-Type": "application/javascript",
        "Cache-Control": "no-store",
      });
      res.end(req.method === "HEAD" ? undefined : config.localSdk?.bytes);
      return;
    }
    const directLoopback =
      req.headers.host === listenHost &&
      !isForwarded(req) &&
      ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
        req.socket.remoteAddress ?? "",
      ) &&
      ["127.0.0.1", "localhost", "[::1]"].includes(
        new URL(listenOrigin).hostname,
      );
    void handle(req, res, directLoopback)
      .then((handled) => {
        if (!handled && publicRequest) res.writeHead(404).end();
        else if (!handled) vite.middlewares(req, res);
      })
      .catch((error) => errorResponse(res, error));
  };
  const server = useHttps
    ? createHttpsServer(
        { cert: readFileSync(cert), key: readFileSync(key) },
        listener,
      )
    : createHttpServer(listener);
  // Only direct workbench connections may reach the development WebSocket.
  const localUpgrades = createHttpServer();
  const vite = await createFrontendServer(localUpgrades, listenOrigin);
  server.on("upgrade", (req, socket, head) => {
    if (
      req.headers.host === listenHost &&
      req.headers.origin === listenOrigin &&
      !isForwarded(req)
    )
      localUpgrades.emit("upgrade", req, socket, head);
    else socket.destroy();
  });
  server.requestTimeout = 120_000;
  await new Promise<void>((ready, reject) => {
    server.once("error", reject);
    server.listen(
      Number(new URL(listenOrigin).port || (useHttps ? 443 : 80)),
      "127.0.0.1",
      () => {
        ready();
        console.info(
          `商户工作台（SDK ${config.public.sdkVersion}）：${hostOrigin}/`,
        );
        if (quoteOnly)
          console.info(
            "核价模式已开启，禁止批准、确认、提交和生成，暂停事件轮询。",
          );
        if (hostOrigin !== listenOrigin)
          console.info(`本机回源监听：${listenOrigin}`);
        if (publicPage && !local && config.public.apiReady)
          console.info(
            "其他设备连接此商户：在本机终端运行 pnpm workbench:pair 获取一次性配对码。",
          );
        for (const issue of config.public.configurationIssues || [])
          console.info(issue);
        console.info(
          config.public.missing.length
            ? `待填写配置：${config.public.missing.join(", ")}`
            : config.public.apiReady
              ? "AK/SK 格式有效；可在接入设置中检测商户鉴权"
              : "AK/SK 格式无效，API 调用与后台同步未启用",
        );
      },
    );
  });
  let stopping = false;
  const poller = new EventPoller(
    () => results.syncState.users(),
    (user) => results.syncEvents(user),
    Date.now,
    (userId) => results.syncState.active(userId),
    (userId) => store.user(userId),
    (userId, now) => results.inbox.nextRetryAt(userId, now),
  );
  results.onActivity = (userId) => poller.wake(userId);
  const pollTimer =
    !local && !quoteOnly && config.public.apiReady
      ? setInterval(() => {
          void poller.tick();
        }, 1000)
      : undefined;
  async function stop() {
    if (stopping) return;
    stopping = true;
    clearInterval(pollTimer);
    await poller.stop();
    await vite.close();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
    store.close();
  }
  return { stop, address: server.address() };
}
if (process.argv[1] === import.meta.filename) {
  const { stop } = await startDemo(
    loadConfig({
      https: process.argv.includes("--https"),
      sdkVersion: startupSdkVersion(process.argv),
    }),
    undefined,
    process.argv.includes("--quote-only"),
  );
  for (const signal of ["SIGINT", "SIGTERM"])
    process.on(signal, () => {
      void stop().then(() => process.exit(0));
    });
}
