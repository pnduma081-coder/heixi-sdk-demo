import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vue from "@vitejs/plugin-vue";
import { chromium } from "playwright-core";
import { build, preview } from "vite";
import { resolveConfig } from "../../server/config.ts";
import { createHandler } from "../../server/http.ts";
import { Operations } from "../../server/operations.ts";
import { ResultService } from "../../server/results.ts";
import { Store } from "../../server/store.ts";
import { commerceFixture, mediaOrigin } from "./local-commerce-fixture.mjs";

const file = (name) =>
  fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
export async function parameterPage(t) {
  const dir = await mkdtemp(resolve(tmpdir(), "rhino-local-tools-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const buildConfig = {
    configFile: false,
    envDir: false,
    cacheDir: resolve(dir, "cache"),
    logLevel: "error",
    build: { outDir: resolve(dir, "dist") },
  };
  await build({ ...buildConfig, plugins: [vue()] });
  const evidence = process.env.SDK_UI_EVIDENCE_DIR;
  if (evidence) await mkdir(evidence, { recursive: true });
  const platform = commerceFixture();
  const store = new Store(":memory:");
  t.after(() => store.close());
  let handler;
  const vite = await preview({
    ...buildConfig,
    preview: { port: 0, host: "127.0.0.1", open: false },
    plugins: [
      {
        name: "test-merchant-api",
        configurePreviewServer(server) {
          server.middlewares.use((req, res, next) => {
            handler(req, res).then((handled) => {
              if (!handled) next();
            }, next);
          });
        },
      },
    ],
  });
  t.after(() => vite.close());
  const local = `http://127.0.0.1:${vite.httpServer.address().port}`;
  const config = resolveConfig({
    directory: dir,
    sdkVersion: "0.6.0",
    env: {
      BLACK_RHINO_ACCESS_KEY: `ak-${"a".repeat(32)}`,
      BLACK_RHINO_API_KEY: `sk-${"s".repeat(43)}`,
    },
  });
  config.listenOrigin = local;
  config.public.hostOrigin = "https://embed.example.test";
  handler = createHandler(
    config,
    store,
    platform.api,
    new Operations(platform.api, store),
    new ResultService(store, platform.api, {
      save: async () => assert.fail("Unexpected archive"),
    }),
  );
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const ctx = await browser.newContext({
    serviceWorkers: "block",
    viewport: { width: 1500, height: 900 },
  });
  const external = [];
  const sdkCalls = [];
  await ctx.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === local) {
      if (
        /^\/(?:api\/sdk\/|merchant-workspace\/|merchant-embed\.js$)/.test(
          url.pathname,
        )
      )
        sdkCalls.push(url.pathname);
      return route.continue();
    }
    if (url.origin === mediaOrigin)
      return route.fulfill({
        path: file(
          url.pathname.endsWith(".mp4")
            ? "f067-synthetic.mp4"
            : "api-test-product.png",
        ),
        contentType: url.pathname.endsWith(".mp4") ? "video/mp4" : "image/png",
      });
    external.push(url.origin);
    return route.abort();
  });
  const page = await ctx.newPage();

  page.setDefaultTimeout(8000);
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e));
  const main = page.getByRole("main"),
    nav = page.getByRole("navigation", { name: "本地 API 测试" });
  t.after(() => {
    assert.deepEqual(platform.errors, []);
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(external, []);
  });
  return { page, main, nav, platform, local, file, evidence };
}
