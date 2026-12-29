// 真实候选 IIFE 运行在两个隔离的 HTTPS origin；宿主页面、launch 和会员页由本机提供。
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, request as httpRequest } from "node:http";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vue from "@vitejs/plugin-vue";
import { chromium } from "playwright-core";
import { build } from "vite";
import { resolveConfig } from "../../server/config.ts";
import { createHandler } from "../../server/http.ts";
import { Operations } from "../../server/operations.ts";
import { ResultService } from "../../server/results.ts";
import { Store } from "../../server/store.ts";
import { sdkScriptUrl } from "../../shared/sdk-release.ts";
import { actor, Exchanges } from "./exchanges.ts";
import {
  hostOrigin,
  platformOrigin as previousOrigin,
  readArtifact,
} from "./handoff.ts";

test("测试 SDK 跨域启动、ready、宿主报价批准、功能导航与释放", {
  timeout: 30000,
}, async (t) => {
  const current = process.env.F072_SDK_IIFE;
  const sdk = current
    ? await readFile(current)
    : await readArtifact("sdk", process.argv[2]);
  // 正式包的 launch、embed 和所有外部资源均在浏览器内截获，禁止任何放行。
  if (current)
    assert.equal(
      createHash("sha256").update(sdk).digest("hex"),
      "223246235ebe91d1f6b070cb3aab739adedb4f959f7435351e32dc769f6a171c",
    );
  const platformOrigin = current ? "https://api.heixi.com" : previousOrigin;
  const merchantId = randomUUID();
  const targets = [
    "video:VIRAL_REPLICATION",
    "video:SHORT_DRAMA_COMMERCE",
    "video:DIGITAL_HUMAN",
    ...(current ? ["video:COMMERCE_REPLACEMENT", "music_studio"] : []),
  ];
  const signature = "synthetic.browser.fixture";
  const bootstrap = `sb-${"t".repeat(43)}`;
  const session = {
    merchantId,
    externalUserId: actor,
    capabilities: targets,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  };
  const exchanges = new Exchanges();
  exchanges.expect("POST", "sdk/signature", ({ body }) => {
    assert.deepEqual(body, { externalUserId: actor, parentOrigin: hostOrigin });
    return { signature, expiresAt: session.expiresAt };
  });

  const store = new Store(":memory:");
  t.after(() => store.close());
  const ops = new Operations(exchanges.api, store);
  const quote = {
    quoteId: randomUUID(),
    clientRequestId: randomUUID(),
    externalUserId: actor,
    estimatedCredits: 12,
    expiresAt: session.expiresAt,
    saleItems: [{ itemId: randomUUID(), credits: 12 }],
    feature: "VIRAL_REPLICATION_PLANNING",
  };
  // 同一个嵌入页先确认分析，用户再主动确认制作。每个阶段独立冻结并按本阶段请求号去重。
  const stages = [
    {
      item: {
        ...quote,
        estimatedCredits: 0,
        quoteId: randomUUID(),
        clientRequestId: randomUUID(),
        saleItems: [{ itemId: randomUUID(), credits: 0 }],
      },
      quoteVersion: 1,
      inputDigest: "b".repeat(64),
    },
    { item: quote, quoteVersion: 2, inputDigest: "a".repeat(64) },
  ].map(({ item, quoteVersion, inputDigest }) => ({
    item,
    confirmation: {
      quoteId: randomUUID(),
      quoteVersion,
      inputDigest,
      featureCode: item.feature,
    },
  }));
  const featureConfirmation = stages[1].confirmation;
  for (const { item, confirmation } of stages) {
    exchanges.expect(
      "GET",
      `sdk/generation-quotes/${item.quoteId}`,
      () => item,
    );
    exchanges.expect(
      "POST",
      `feature-operations/${confirmation.quoteId}/approve`,
      ({ body }) => {
        assert.deepEqual(body, {
          externalUserId: actor,
          merchantQuoteId: item.quoteId,
          quoteVersion: confirmation.quoteVersion,
          inputDigest: confirmation.inputDigest,
          estimatedCredits: item.estimatedCredits,
        });
        return { approvalId: item.quoteId };
      },
    );
  }
  const config = resolveConfig({
    appOrigin: hostOrigin,
    sdkVersion: "0.6.0",
    env: {
      BLACK_RHINO_API_KEY: `sk-${"s".repeat(43)}`,
      BLACK_RHINO_ACCESS_KEY: `ak-${"a".repeat(32)}`,
    },
  });
  config.apiOrigin =
    config.public.apiOrigin =
    config.public.sdkApiOrigin =
      platformOrigin;
  const handler = createHandler(
    config,
    store,
    exchanges.api,
    ops,
    new ResultService(store, exchanges.api, {
      save: async () => assert.fail("意外的媒体请求"),
    }),
  );
  const server = createServer((req, res) => {
    void handler(req, res);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const local = `http://127.0.0.1:${server.address().port}`;
  const bundle = await build({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    configFile: false,
    envDir: false,
    publicDir: false,
    logLevel: "silent",
    plugins: [
      vue({ template: { transformAssetUrls: { includeAbsolute: false } } }),
    ],
    build: { write: false },
  });
  const hostFiles = new Map(
    bundle.output.map((asset) => [
      asset.fileName,
      asset.type === "chunk" ? asset.code : asset.source,
    ]),
  );
  const cdn = sdkScriptUrl("0.6.0");
  const loopbackHost = config.listenOrigin;
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: "block" });
  const requests = [];
  let routeError;
  await context.route("**/*", async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    const method = req.method();
    try {
      if (
        (url.href === cdn || url.href === `${platformOrigin}/sdk.js`) &&
        method === "GET"
      )
        return route.fulfill({
          contentType: "application/javascript",
          body: sdk,
        });
      const fromHost = url.origin === hostOrigin || url.origin === loopbackHost;
      if (fromHost && url.pathname.startsWith("/api/")) {
        const inbound = await req.allHeaders();
        const headers = Object.fromEntries(
          ["cookie", "origin", "x-demo-user", "content-type"]
            .filter((k) => inbound[k])
            .map((k) => [k, inbound[k]]),
        );
        const response = await new Promise((resolve, reject) => {
          const call = httpRequest(
            local + url.pathname + url.search,
            { method, headers: { ...headers, Host: url.host } },
            async (res) => {
              const chunks = [];
              try {
                for await (const part of res) chunks.push(part);
                const publicHeaders = Object.fromEntries(
                  Object.entries(res.headers)
                    .filter(([k]) =>
                      ["set-cookie", "content-type", "cache-control"].includes(
                        k,
                      ),
                    )
                    .map(([k, v]) => [k, Array.isArray(v) ? v.join("\n") : v]),
                );
                resolve({
                  status: res.statusCode,
                  headers: publicHeaders,
                  body: Buffer.concat(chunks),
                });
              } catch (error) {
                reject(error);
              }
            },
          );
          call.on("error", reject);
          call.end(req.postDataBuffer());
        });
        return route.fulfill(response);
      }
      if (fromHost && method === "GET") {
        const file = url.pathname.slice(1);
        if (req.isNavigationRequest())
          return route.fulfill({
            contentType: "text/html",
            body: hostFiles.get("index.html"),
          });
        if (hostFiles.has(file))
          return route.fulfill({
            contentType: file.endsWith(".css")
              ? "text/css"
              : "application/javascript",
            body: hostFiles.get(file),
          });
      }
      if (url.href === `${platformOrigin}/api/v1/sdk/client/launch`) {
        const headers = {
          "Access-Control-Allow-Origin": hostOrigin,
          "Access-Control-Allow-Methods": "POST",
          "Access-Control-Allow-Headers": "Content-Type",
        };
        assert.equal(req.headers().origin, hostOrigin);
        if (method === "OPTIONS")
          return route.fulfill({ status: 204, headers });
        assert.equal(method, "POST");
        const launch = req.postDataJSON();
        assert.equal(launch.parentOrigin, hostOrigin);
        assert(launch.signature === signature);
        requests.push("launch");
        return route.fulfill({
          headers,
          json: {
            code: 0,
            data: {
              merchantId,
              externalUserId: actor,
              expiresAt: session.expiresAt,
              frameOrigin: platformOrigin,
              bootstrapToken: bootstrap,
            },
          },
        });
      }
      if (
        url.origin === platformOrigin &&
        url.pathname === "/embed" &&
        method === "GET"
      ) {
        assert.equal(url.searchParams.get("sdkVersion"), "0.6.0");
        assert.equal(url.searchParams.get("merchantId"), merchantId);
        assert.equal(url.searchParams.get("parentOrigin"), hostOrigin);
        requests.push("embed");
        return route.fulfill({
          contentType: "text/html",
          body: '<output></output><script src="/sdk.js"></script>',
        });
      }
      if (url.pathname === "/favicon.ico")
        return route.fulfill({ status: 204 });
      throw new Error(
        `隔离 SDK 发起未登记请求：${method} ${url.origin}${url.pathname}`,
      );
    } catch (error) {
      routeError ??= error;
      return route.abort();
    }
  });
  // 仅替身实现会员页的会话兑换与渲染；父子窗口间的握手和导航由同一 IIFE 处理。
  await context.addInitScript(
    ({ platformOrigin, hostOrigin, session, bootstrap }) => {
      if (location.origin !== platformOrigin || location.pathname !== "/embed")
        return;
      window.addEventListener(
        "DOMContentLoaded",
        () => {
          const sdk = window.BlackRhinoSDK;
          window.bridge = sdk.createFrameBridge({
            ...sdk.readFrameLaunch(),
            exchangeBootstrap: async (value, expected) => {
              if (
                value !== bootstrap ||
                expected.parentOrigin !== hostOrigin ||
                expected.merchantId !== session.merchantId
              )
                throw new Error("合成会话身份不匹配");
              return session;
            },
            onHostState() {},
            onNavigate({ page }) {
              if (!session.capabilities.includes(page))
                throw new Error("未登记的目标");
              document.querySelector("output").textContent = page;
            },
            getDelivery() {
              throw new Error("意外的交付请求");
            },
            acknowledgeDelivery() {
              throw new Error("意外的交付确认");
            },
            onDispose() {},
          });
        },
        { once: true },
      );
    },
    { platformOrigin, hostOrigin, session, bootstrap },
  );

  const page = await context.newPage();
  try {
    await page.goto(`${hostOrigin}/create/video/viral-replication`);
    const frame = page.frameLocator("iframe");
    await frame
      .getByText(targets[0], { exact: true })
      .waitFor({ timeout: 10000 });
    assert.equal(
      await page.evaluate(() => window.BlackRhinoSDK.SDK_VERSION),
      "0.6.0",
    );
    const child = page
      .frames()
      .find((frame) => new URL(frame.url()).origin === platformOrigin);
    assert(child);
    assert.deepEqual(await child.evaluate(() => window.bridge.ready), session);
    assert.equal(
      await page.getByRole("link", { name: "模特带货", exact: true }).count(),
      0,
    );
    for (const { item, confirmation } of stages) {
      const before = exchanges.seen.length;
      await page.getByRole("button", { name: "操作指南", exact: true }).click();
      await page
        .getByRole("dialog", { name: "爆款复刻操作指南" })
        .getByText(/待确认制作/)
        .first()
        .waitFor();
      await page.keyboard.press("Escape");
      assert.deepEqual(requests, ["launch", "embed"]);
      assert.equal(exchanges.seen.length, before);
      assert(!child.isDetached());
      const decisions = await child.evaluate(
        async (request) => [
          await window.bridge.requestGenerationApproval(request),
          await window.bridge.requestGenerationApproval(request),
        ],
        {
          ...item,
          outputCount: 1,
          feature: targets[0],
          context: null,
          featureConfirmation: confirmation,
        },
      );
      for (const decision of decisions)
        assert.deepEqual(decision, { approvalId: item.quoteId });
      assert.equal(
        store.sales.quote("demo-a", item.clientRequestId)?.estimatedCredits,
        item.estimatedCredits,
      );
      assert.deepEqual(exchanges.seen.slice(before), [
        `GET sdk/generation-quotes/${item.quoteId}`,
        `POST feature-operations/${confirmation.quoteId}/approve`,
      ]);
    }
    for (const [name, target] of [
      ["短剧带货", targets[1]],
      ["AI 数字人", targets[2]],
    ]) {
      await page
        .getByRole("navigation", { name: "SDK 创作页" })
        .getByRole("link", { name, exact: true })
        .click();
      await frame.getByText(target, { exact: true }).waitFor();
    }
    if (current) {
      for (const [name, target, code] of [
        ["带货替换", targets[3], "COMMERCE_REPLACEMENT"],
        ["配乐工作室", targets[4], "MUSIC_STUDIO"],
      ]) {
        await page
          .locator("#sidebar-sdk")
          .getByRole("link", { name, exact: true })
          .click();
        await frame.getByText(target, { exact: true }).waitFor();
        const estimatedCredits = target === "music_studio" ? 0 : 26;
        const item = {
          ...quote,
          quoteId: randomUUID(),
          clientRequestId: randomUUID(),
          feature: code,
          estimatedCredits,
          saleItems:
            target === "music_studio"
              ? [{ itemId: randomUUID(), credits: 0 }]
              : [
                  { itemId: randomUUID(), credits: 0 },
                  { itemId: randomUUID(), credits: estimatedCredits },
                ],
        };
        const path = `sdk/generation-quotes/${item.quoteId}`;
        const confirmation =
          target === "music_studio"
            ? {
                ...featureConfirmation,
                featureCode: code,
                quoteId: randomUUID(),
              }
            : undefined;
        exchanges.expect("GET", path, () => item);
        exchanges.expect(
          "POST",
          confirmation
            ? `feature-operations/${confirmation.quoteId}/approve`
            : `${path}/approve`,
          ({ body }) => {
            assert.equal(body.estimatedCredits, estimatedCredits);
            if (confirmation) assert.equal(body.merchantQuoteId, item.quoteId);
            else assert.equal(body.clientRequestId, item.clientRequestId);
            return { approvalId: item.quoteId };
          },
        );
        // 会员页是本地替身，只验证 SDK 发起审批，宿主不做 confirm。
        const decisions = await child.evaluate(
          async (request) => [
            await window.bridge.requestGenerationApproval(request),
            await window.bridge.requestGenerationApproval(request),
          ],
          {
            ...item,
            context: null,
            outputCount: 1,
            feature: target,
            ...(confirmation && { featureConfirmation: confirmation }),
          },
        );
        for (const decision of decisions)
          assert.deepEqual(decision, { approvalId: item.quoteId });
        assert.equal(
          exchanges.seen.filter(
            (path) =>
              path ===
              `POST ${confirmation ? `feature-operations/${confirmation.quoteId}/approve` : `sdk/generation-quotes/${item.quoteId}/approve`}`,
          ).length,
          1,
        );
        assert.equal(
          store.sales.quote("demo-a", item.clientRequestId).estimatedCredits,
          estimatedCredits,
        );
      }
    }
    await page.getByRole("link", { name: "API 调试", exact: true }).click();
    await page.getByLabel("接口类别").selectOption("commerce");
    assert.equal(await page.locator("iframe").count(), 0);
    exchanges.expect("GET", "video-workflows/viral-replication/options", () => [
      { mode: "EXACT", recipes: ["direct-edit"], rates: { "720p": 3 } },
    ]);
    await page
      .getByRole("button", { name: "查询可用模式与单价", exact: true })
      .click();
    await page
      .locator("pre.response")
      .filter({ hasText: "direct-edit" })
      .waitFor();
    await page.getByLabel("电商视频功能").selectOption("short-drama");
    await page.getByLabel("电商视频操作").selectOption({ label: "剧本报价" });
    const editor = page.getByLabel("请求 JSON");
    const input = JSON.parse(await editor.inputValue());
    input.assetIds = [randomUUID()];
    input.brief.productName = "测试杯";
    input.brief.sellingPoints = "保温";
    await editor.fill(JSON.stringify(input));
    const prefix = "video-workflows/short-drama/";
    const script = exchanges.quote(`${prefix}scripts/quote`, 5, (body) => {
      assert.deepEqual(body, { assetIds: input.assetIds, brief: input.brief });
    });
    await page.getByRole("button", { name: "获取报价" }).click();
    await page.getByText("本次报价 5 算力", { exact: true }).waitFor();
    const approve = page.getByRole("button", { name: "批准并确认生成" });
    const count = exchanges.seen.length;
    page.once("dialog", (d) => d.dismiss());
    await approve.click();
    assert.equal(exchanges.seen.length, count);
    const read = `${prefix}operations/${script.id}`;
    exchanges.expect("GET", read, () => script);
    exchanges.expect(
      "GET",
      `sdk/generation-quotes/${script.merchantQuoteId}`,
      () => ({
        quoteId: script.merchantQuoteId,
        clientRequestId: script.clientRequestId,
        externalUserId: actor,
        estimatedCredits: 5,
        expiresAt: script.expiresAt,
        saleItems: [{ itemId: randomUUID(), credits: 5 }],
      }),
    );
    exchanges.accepted(script, `${read}/confirm`, read, {
      draftId: randomUUID(),
    });
    page.once("dialog", (d) => d.accept());
    await approve.click();
    await page
      .locator("pre.response")
      .filter({ hasText: "COMPLETED" })
      .waitFor({ timeout: 9000 });
    assert.equal(
      store.sales.quote("demo-a", script.clientRequestId)?.estimatedCredits,
      5,
    );
    await page.getByRole("link", { name: "接入设置", exact: true }).click();
    assert.equal(
      await page
        .getByRole("link", { name: "SDK 文档", exact: true })
        .getAttribute("href"),
      "https://cdn.heixi.com/online/merchant-sdk/docs/0.6.0/sdk.html",
    );
    await page.getByText(cdn, { exact: true }).waitFor();
    assert.deepEqual(requests, ["launch", "embed"]);
    await page.goto(`${loopbackHost}/`);
    const main = page.getByRole("main");
    await main.getByRole("heading", { name: "创作工作台" }).waitFor();
    const sdkMenu = page.getByRole("navigation", { name: "SDK 创作页" });
    const localMenu = page.getByRole("navigation", { name: "本地 API 测试" });
    for (const [name, sdkPath, localPath] of [
      ["爆款复刻", "viral-replication", "viral-replication"],
      ["短剧带货", "short-drama-commerce", "short-drama"],
    ]) {
      assert.equal(
        await sdkMenu
          .getByRole("link", { name, exact: true })
          .getAttribute("href"),
        `/create/video/${sdkPath}`,
      );
      assert.equal(
        await localMenu
          .getByRole("link", { name, exact: true })
          .getAttribute("href"),
        `/local-api/${localPath}`,
      );
    }
    await sdkMenu.getByRole("link", { name: "爆款复刻", exact: true }).click();
    await main.getByRole("link", { name: "进入通道工作台" }).waitFor();
    assert.equal(await page.locator("iframe").count(), 0);
    exchanges.expect("GET", "video-workflows/digital-human/presets", () => [
      {
        id: "voice_0001",
        voiceId: "preset:voice_0001",
        name: "测试音色",
        status: "READY",
      },
    ]);
    exchanges.expect(
      "GET",
      "video-workflows/digital-human/script/templates",
      () => [{ id: "demo", name: "测试模板" }],
    );
    await localMenu
      .getByRole("link", { name: "AI 数字人", exact: true })
      .click();
    await main.getByLabel("电商视频操作").selectOption({ label: "配音报价" });
    await main
      .getByRole("option", { name: "测试音色" })
      .waitFor({ state: "attached" });
    assert.equal(await main.getByLabel("口播文案").count(), 1);
    assert.equal(await page.locator("iframe").count(), 0);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "展开导航" }).click();
    await page
      .getByRole("navigation", { name: "工作台" })
      .getByRole("link", { name: "首页", exact: true })
      .click();
    await main.getByRole("heading", { name: "创作工作台" }).waitFor();
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    );
    assert.deepEqual(requests, ["launch", "embed"]);
    if (current) {
      for (const [name, target, route] of [
        ["带货替换", targets[3], "/create/video/commerce-replacement"],
        ["配乐工作室", targets[4], "/create/music-studio"],
      ]) {
        await page.goto(hostOrigin);
        for (const direct of [false, true]) {
          exchanges.expect("POST", "sdk/signature", () => ({
            signature,
            expiresAt: session.expiresAt,
          }));
          if (direct) await page.goto(hostOrigin + route);
          else
            await main
              .locator(".sdk-section")
              .getByRole("link", { name, exact: true })
              .click();
          await frame
            .getByText(target, { exact: true })
            .waitFor({ timeout: 6000 });
          assert.equal(page.url(), hostOrigin + route);
        }
      }
    }
    exchanges.done();
  } catch (error) {
    throw routeError ?? error;
  }
  if (routeError) throw routeError;
});
