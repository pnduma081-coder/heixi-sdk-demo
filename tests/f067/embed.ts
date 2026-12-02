// 显式联调命令。运行前由平台确认测试库、测试商户、替身及可信回源。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { chromium } from "playwright-core";
import {
  callbackOrigin as callback,
  hostOrigin as host,
  platformOrigin as platform,
} from "./handoff.ts";

const [version, sha256] = process.argv.slice(2);

test("真实 HTTPS 宿主加载已固定的测试 SDK，原 iframe 完成初始化并挂载主图页", {
  timeout: 90000,
}, async (t) => {
  assert(
    ["0.4.0", "0.6.0"].includes(version) && /^[a-f0-9]{64}$/.test(sha256 ?? ""),
    "需要明确的协议版本和测试制品 SHA-256",
  );
  const res = await fetch(`${host}/api/config`, {
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  assert(res.ok, "测试宿主配置不可用");
  const config = await res.json();
  for (const [field, value] of Object.entries({
    hostOrigin: host,
    apiOrigin: platform,
    sdkApiOrigin: platform,
    callbackOrigin: callback,
    sdkVersion: version,
    apiReady: true,
    sdkReady: true,
  }))
    assert(config[field] === value, `测试宿主配置不匹配：${field}`);
  assert(
    typeof config.sdkScriptUrl === "string" && config.sdkScriptUrl.length > 0,
  );
  const script = new URL(config.sdkScriptUrl, host);
  assert(
    script.origin === host &&
      !script.username &&
      !script.password &&
      !script.search &&
      !script.hash,
    "测试制品需由测试宿主提供",
  );
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: "block" });
  let verified = false,
    launched = false;
  await context.route("**/*", async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (![host, platform].includes(url.origin)) return route.abort();
    if (
      req.method() !== "GET" &&
      req.method() !== "HEAD" &&
      req.method() !== "OPTIONS" &&
      !(
        req.method() === "POST" &&
        (url.origin === host
          ? url.pathname === "/api/sdk/signature"
          : [
              "/api/v1/sdk/client/launch",
              "/api/v1/sdk/client/session",
            ].includes(url.pathname))
      )
    )
      return route.abort();
    const response = await route.fetch({ maxRedirects: 0 }).catch(() => null);
    if (!response) return route.abort();
    if (response.status() >= 300 && response.status() < 400)
      return route.abort();
    if (url.href === script.href) {
      const bytes = await response.body();
      verified =
        response.ok() &&
        createHash("sha256").update(bytes).digest("hex") === sha256 &&
        bytes.includes(JSON.stringify(platform)) &&
        !bytes.includes("https://api.heixi.com");
      if (!verified) return route.abort();
    }
    if (
      url.origin === platform &&
      url.pathname === "/api/v1/sdk/client/launch" &&
      req.method() === "POST"
    )
      launched = response.ok();
    return route.fulfill({ response });
  });
  const page = await context.newPage();
  await page.addInitScript(
    ({ platform, host, version }) => {
      if (window.top !== window || location.origin !== host) return;
      window.addEventListener("message", (event) => {
        const frame = document.querySelector("iframe");
        if (
          !frame ||
          event.source !== frame.contentWindow ||
          event.origin !== platform
        )
          return;
        const src = new URL(frame.src);
        const rpc = event.data;
        if (
          src.origin === platform &&
          src.pathname === "/embed" &&
          (src.searchParams.get("sdkVersion") === version ||
            (version === "0.4.0" && !src.searchParams.has("sdkVersion"))) &&
          src.searchParams.get("parentOrigin") === host &&
          rpc?.channel === "black-rhino-sdk" &&
          rpc.version === 1 &&
          rpc.instanceId === src.searchParams.get("instanceId") &&
          rpc.method === "initialize" &&
          rpc.kind === "response" &&
          rpc.payload?.ok === true
        )
          frame.dataset.f067Initialized = "true";
      });
    },
    { platform, host, version },
  );
  await page.goto(`${host}/create/main-image`, {
    waitUntil: "domcontentloaded",
  });
  const frame = page.locator("iframe[data-f067-initialized=true]");
  await frame.waitFor({ timeout: 60000 });
  const inner = frame.contentFrame();
  await inner
    .locator(version === "0.6.0" ? "html[data-embedded-member] #app" : "#app")
    .waitFor();
  await inner
    .getByText(/商品主图|爆款首图|生成主图/)
    .first()
    .waitFor();
  assert(verified && launched, "需核实测试制品和实际 launch 请求");
});
