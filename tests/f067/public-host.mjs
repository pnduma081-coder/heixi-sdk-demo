import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import test from "node:test";
import { chromium } from "playwright-core";
import { resolveConfig } from "../../server/config.ts";
import { createPublicHost } from "../../server/public-host.ts";
import { sdkScriptUrl } from "../../shared/sdk-release.ts";

test("同一通道中的 SDK、两张本地 API 页与商户账户分别使用访客自己的身份", {
  timeout: 45000,
}, async (t) => {
  const origin = "https://embed.example",
    loopback = "http://127.0.0.1:3443";
  const publisher = randomUUID();
  const serve = await createPublicHost(publisher, "0.6.0");
  const server = createServer((req, res) => {
    void serve(req, res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  );
  const source = `http://127.0.0.1:${server.address().port}`;
  const config = resolveConfig({
    appOrigin: origin,
    sdkVersion: "0.6.0",
  }).public;
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  for (const own of [true, false]) {
    const merchant = own ? "paired-merchant" : "visiting-merchant";
    const identity = {
      token: randomBytes(32).toString("base64url"),
      issuer: own ? publisher : randomUUID(),
    };
    const backend = own ? origin : loopback;
    const ctx = await browser.newContext({ serviceWorkers: "block" });
    const calls = [];
    const failures = [];
    const sdk = `window.BlackRhinoSDK={SDK_VERSION:"0.6.0",init:options=>async input=>{
      const signed=await options.getSignature({parentOrigin:location.origin,signal:input.signal});
      const result=await options.onBeforeGenerate({quoteId:signed,clientRequestId:signed},input.signal);
      input.container.textContent=signed+"/"+result.approvalId;return {destroy(){},ready:Promise.resolve(),navigate:async()=>{}};
    }};`;
    await ctx.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      try {
        if (url.href === sdkScriptUrl("0.6.0"))
          return route.fulfill({ contentType: "text/javascript", body: sdk });
        if (![origin, loopback].includes(url.origin)) return route.abort();
        const path = url.pathname;
        if (path === "/merchant-workspace/resume")
          return route.fulfill({ status: 401, json: { error: "未连接" } });
        if (
          (own && path === "/merchant-workspace/pair") ||
          (!own && path === "/merchant-workspace/connect")
        ) {
          assert.equal(url.origin, backend);
          if (own) assert.equal(req.postDataJSON().code, "synthetic-pair");
          return route.fulfill({ json: identity });
        }
        if (
          path.startsWith("/api/") ||
          path === "/merchant-workspace/activate"
        ) {
          assert.equal(url.origin, backend);
          assert.equal(
            await req.headerValue("authorization"),
            `Bearer ${identity.token}`,
          );
          calls.push(path);
          if (path.endsWith("/activate"))
            return route.fulfill({ json: { activated: true } });
          if (path === "/api/config")
            return route.fulfill({
              json: { ...config, apiReady: true, missing: [] },
            });
          if (path === "/api/session") {
            const user = {
              id: merchant,
              name: merchant,
              externalUserId: merchant,
              credits: 0,
            };
            return route.fulfill({
              json: {
                user,
                users: [user],
                ledger: [],
                requests: [],
                results: [],
              },
            });
          }
          if (path.startsWith("/api/sdk/")) {
            assert.equal(await req.headerValue("x-demo-user"), merchant);
            if (path.endsWith("signature"))
              assert.deepEqual(req.postDataJSON(), { parentOrigin: origin });
            return route.fulfill({
              json: path.endsWith("signature")
                ? { signature: merchant }
                : { approvalId: merchant },
            });
          }
          if (path === "/api/commerce") {
            const action = req.postDataJSON().operation;
            const answer = action.endsWith("video/options")
              ? { resolutions: ["720p"], ratios: ["9:16"] }
              : action.endsWith(":options")
                ? [
                    {
                      mode: "EXACT",
                      resolutions: ["720p"],
                      recipes: ["direct-edit"],
                    },
                  ]
                : { items: [], nextCursor: null };
            return route.fulfill({ json: answer });
          }
          if (path === "/api/call")
            return route.fulfill({ json: { credit: 1 } });
          assert.fail(`unexpected authenticated route: ${path}`);
        }
        assert.equal(url.origin, origin);
        const response = await fetch(source + path);
        return route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: Buffer.from(await response.arrayBuffer()),
        });
      } catch (cause) {
        failures.push(cause);
        return route.abort();
      }
    });
    try {
      const tab = await ctx.newPage();
      tab.setDefaultTimeout(6000);
      await tab.goto(`${origin}/local-api/short-drama`);
      const localMenu = tab.getByRole("navigation", { name: "本地 API 测试" });
      const sdkMenu = tab.getByRole("navigation", { name: "SDK 创作页" });
      await tab.locator("#shortDramaProductName").waitFor();
      assert.deepEqual(calls, []);
      await tab
        .getByRole("button", { name: "连接我的商户", exact: true })
        .click();
      if (own) {
        await tab.getByLabel("使用配对码").fill("synthetic-pair");
        await tab.getByRole("button", { name: "配对", exact: true }).click();
      } else
        await tab
          .getByRole("button", { name: "连接本机商户", exact: true })
          .click();
      await tab.getByRole("button", { name: "退出", exact: true }).waitFor();
      await tab
        .locator('[data-drama-group="quality"] [data-value="720P"]')
        .waitFor();
      await localMenu
        .getByRole("link", { name: "爆款复刻", exact: true })
        .click();
      await tab.locator("#rpRun").waitFor();
      assert.equal(tab.url(), `${origin}/local-api/viral-replication`);
      assert.equal(await tab.locator("iframe").count(), 0);
      await sdkMenu
        .getByRole("link", { name: "爆款复刻", exact: true })
        .click();
      await tab.getByText(`${merchant}/${merchant}`, { exact: true }).waitFor();
      assert.equal(tab.url(), `${origin}/create/video/viral-replication`);
      await tab.getByRole("link", { name: "接入设置", exact: true }).click();
      await tab
        .getByRole("button", { name: "检测接入", exact: true })
        .waitFor();
      assert.equal(tab.url(), `${origin}/integration`);
      assert.equal(ctx.pages().length, 1);
      await tab.reload();
      await tab.getByRole("button", { name: "退出", exact: true }).waitFor();
      assert(calls.includes("/api/commerce"));
      assert.deepEqual(failures, []);
    } catch (error) {
      throw failures[0] ?? error;
    } finally {
      await ctx.close();
    }
  }
});
