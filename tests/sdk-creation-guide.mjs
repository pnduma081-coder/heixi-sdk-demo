// node --test tests/sdk-creation-guide.mjs
// 仅使用本工作树的前端与 SDK 夹具。所有浏览器请求在发送前由本测试接管。
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import vue from "@vitejs/plugin-vue";
import { chromium } from "playwright-core";
import { build } from "vite";
import { sdkScriptUrl } from "../shared/sdk-release.ts";

const tools = [
  [
    "爆款复刻",
    "video:VIRAL_REPLICATION",
    "replica-actions",
    [
      "分析原片并查看报价",
      "两次报价",
      "0 算力",
      "待确认制作",
      "右下角算力旁的圆形上箭头",
    ],
  ],
  [
    "短剧带货",
    "video:SHORT_DRAMA_COMMERCE",
    "drama-steps",
    ["自填剧本", "保存", "生成视频", "分别批准", "同一成片单"],
  ],
  [
    "带货替换",
    "video:COMMERCE_REPLACEMENT",
    "replacement",
    ["只换人", "只换商品", "首张定款", "默认同时替换", "整单报价"],
  ],
  [
    "配乐工作室",
    "music_studio",
    "music-studio",
    [
      "人声歌曲或纯音乐",
      "确认报价",
      "逐首试听",
      "下载",
      "按次计费",
      "原单退款",
    ],
  ],
];
test("SDK 操作指南按入口展示，不重载嵌入页，不触发业务调用", {
  timeout: 45000,
}, async (t) => {
  const host = "https://127.0.0.1:3443";
  const { output } = await build({
    configFile: false,
    envDir: false,
    publicDir: false,
    logLevel: "silent",
    plugins: [
      vue({ template: { transformAssetUrls: { includeAbsolute: false } } }),
    ],
    build: { write: false },
  });
  const files = new Map(
    output.map((item) => [
      `/${item.fileName}`,
      item.type === "chunk" ? item.code : item.source,
    ]),
  );
  const sdk = await readFile(
    new URL("./fixtures/sdk-browser.js", import.meta.url),
    "utf8",
  );
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const ctx = await browser.newContext({
    serviceWorkers: "block",
    viewport: { width: 1366, height: 820 },
  });
  const user = {
    id: "guest-1",
    name: "合成验收用户",
    credits: 0,
    externalUserId: "synthetic",
  };
  const issues = [],
    calls = [];
  let version = "0.6.0",
    guest = false,
    handoff = false,
    apiReady = true;
  await ctx.route("**/*", (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname;
    const reply = (body, contentType) => route.fulfill({ body, contentType });
    if (req.url() === sdkScriptUrl(version)) {
      calls.push("sdk");
      return reply(
        `${sdk}\nwindow.BlackRhinoSDK.SDK_VERSION="${version}";`,
        "text/javascript",
      );
    }
    if (url.origin === host) {
      if (req.isNavigationRequest()) {
        const html = files.get("/index.html");
        return reply(
          guest
            ? html.replace("<html ", '<html data-workbench-issuer="synthetic" ')
            : html,
          "text/html",
        );
      }
      if (files.has(path))
        return reply(
          files.get(path),
          path.endsWith(".css") ? "text/css" : "text/javascript",
        );
      if (path === "/favicon.ico") return route.fulfill({ status: 204 });
      calls.push(path);
      if (path === "/api/config")
        return route.fulfill({
          json: {
            hostOrigin: handoff ? "https://guide.example.test" : host,
            sdkVersion: version,
            apiReady,
            sdkReady: true,
            missing: [],
          },
        });
      if (path === "/api/session")
        return route.fulfill({
          json: { user, users: [user], requests: [], ledger: [], results: [] },
        });
      if (path === "/api/sdk/signature")
        return route.fulfill({ json: { signature: "synthetic" } });
      if (guest && path === "/merchant-workspace/resume")
        return route.fulfill({ status: 401, json: { error: "未连接" } });
    }
    issues.push(`${req.method()} ${req.url()}`);
    return route.abort();
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(4500);
  page.on("pageerror", (error) => issues.push(error.message));
  const shot = async (name) => {
    if (!process.env.SDK_GUIDE_EVIDENCE_DIR) return;
    await mkdir(process.env.SDK_GUIDE_EVIDENCE_DIR, { recursive: true });
    await page.screenshot({
      path: resolve(process.env.SDK_GUIDE_EVIDENCE_DIR, `${name}.png`),
    });
  };
  const button = (name) => page.getByRole("button", { name, exact: true });
  const trigger = button("操作指南");
  const dialog = page.getByRole("dialog");
  const frame = page.locator(".sdk-mount iframe");
  const waitForPage = (target) =>
    page
      .frameLocator(".sdk-mount iframe")
      .getByRole("heading", { name: target, exact: true })
      .waitFor();
  const menu = page.getByRole("navigation", {
    name: "SDK 创作页",
    exact: true,
  });
  await page.goto(`${host}/create/video/viral-replication`);
  await waitForPage(tools[0][1]);
  const bounds = await frame.boundingBox();
  const initialCalls = [...calls];
  const firstFrame = await frame.elementHandle();
  assert.equal(calls.filter((path) => path === "/api/sdk/signature").length, 1);
  await shot("entry");
  for (const [name, target, section, copy] of tools) {
    if (target !== tools[0][1]) {
      await menu.getByRole("link", { name, exact: true }).click();
      await waitForPage(target);
    }
    await trigger.click();
    await page.getByRole("dialog", { name: `${name}操作指南` }).waitFor();
    assert.deepEqual(await frame.boundingBox(), bounds);
    const text = await dialog.innerText();
    for (const snippet of [...copy, "先查原单"])
      assert(text.includes(snippet), snippet);
    const sdkContent = page.frameLocator(".sdk-mount iframe").locator("body");
    const beforeGuide = await sdkContent.innerText();
    if (name === "爆款复刻") {
      await shot("exact");
      await button("爆款复刻（同款）").click();
      const similar = await dialog.innerText();
      assert.match(similar, /解析并生成剧本.*发言时段.*保存修改.*确认制作/s);
      assert(!similar.includes("分析原片并查看报价"));
      await shot("similar");
      await button("1:1 复刻").click();
    } else await shot(section);
    await dialog.getByText("商户接入说明", { exact: true }).click();
    assert.match(await dialog.innerText(), /嵌入页负责报价和确认.*approvalId/s);
    if (name === "爆款复刻")
      assert.match(
        await dialog.innerText(),
        /官方嵌入页.*audio\.script.*整稿/s,
      );
    assert(
      (
        await dialog
          .getByRole("link", { name: "Open API 调用步骤" })
          .getAttribute("href")
      ).endsWith(`/0.6.0/api.html#${section}`),
    );
    assert(
      (
        await dialog
          .getByRole("link", { name: "SDK 页面操作" })
          .getAttribute("href")
      ).endsWith("/0.6.0/sdk.html#video-walkthrough"),
    );
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert(await trigger.evaluate((el) => el === document.activeElement));
    assert(await firstFrame.evaluate((el) => el.isConnected));
    assert.equal(await sdkContent.innerText(), beforeGuide);
    assert.deepEqual(await frame.boundingBox(), bounds);
  }
  assert.deepEqual(calls, initialCalls);
  await menu.getByRole("link", { name: "AI 数字人", exact: true }).click();
  await waitForPage("video:DIGITAL_HUMAN");
  assert.equal(await trigger.count(), 0);
  assert.deepEqual(await frame.boundingBox(), bounds);
  await menu.getByRole("link", { name: "爆款复刻", exact: true }).click();
  await waitForPage(tools[0][1]);
  for (const width of [980, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 680 });
    const before = await frame.boundingBox();
    const dimensions = await page
      .locator(".platform-topbar")
      .evaluate((el) => [el.clientWidth, el.scrollWidth]);
    if (width === 390) await shot("mobile-entry");
    assert(dimensions[1] <= dimensions[0], `顶栏溢出 ${width}: ${dimensions}`);
    await trigger.click();
    await dialog.waitFor();
    assert.equal(await dialog.evaluate((el) => el.scrollTop), 0);
    if (width === 390) await shot("mobile-guide");
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await dialog.getByText("商户接入说明", { exact: true }).click();
    assert.deepEqual(await frame.boundingBox(), before);
    await button("关闭操作指南").click();
  }
  assert.deepEqual(calls, initialCalls);
  await page.goto(`${host}/create/music-studio`);
  await waitForPage("music_studio");
  await trigger.click();
  await page.goBack();
  await waitForPage(tools[0][1]);
  assert.equal(await dialog.count(), 0);
  handoff = true;
  await page.goto(`${host}/create/video/short-drama-commerce`);
  await page.getByRole("link", { name: "进入通道工作台" }).waitFor();
  await trigger.click();
  await dialog.getByText("点「生成视频」").waitFor();
  assert.equal(await frame.count(), 0);
  handoff = false;
  guest = true;
  await page.goto(`${host}/create/music-studio`);
  await button("连接商户").waitFor();
  await trigger.click();
  await dialog.getByText("确认报价，试听曲目").waitFor();
  assert.equal(await frame.count(), 0);
  guest = false;
  apiReady = false;
  await page.goto(`${host}/local-api/music-studio`);
  await page
    .getByRole("heading", { name: "配乐工作室", exact: true })
    .waitFor();
  assert.equal(await trigger.count(), 0);
  version = "0.4.0";
  apiReady = true;
  await page.goto(`${host}/create/main-image`);
  await waitForPage("main_image");
  assert.equal(await trigger.count(), 0);
  await page.goto(`${host}/create/video/viral-replication`);
  await page.getByText("当前 SDK 版本没有此嵌入页").waitFor();
  assert.equal(await trigger.count(), 0);
  assert.equal(await frame.count(), 0);
  assert.deepEqual(issues, []);
});
