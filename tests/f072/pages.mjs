import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vue from "@vitejs/plugin-vue";
import Ajv from "ajv";
import { chromium } from "playwright-core";
import { build, preview } from "vite";
import { resolveConfig } from "../../server/config.ts";
import { createHandler } from "../../server/http.ts";
import { Operations } from "../../server/operations.ts";
import { ResultService } from "../../server/results.ts";
import { Store } from "../../server/store.ts";
import studioSchemas from "../../server/studio-schemas.json" with {
  type: "json",
};
import { fixture, mediaOrigin } from "./fixture.mjs";

const file = (name) =>
  fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
test("带货替换与配乐工作室全流程，独立商户服务、合成平台、Chrome", {
  timeout: 60000,
}, async (t) => {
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
  const platform = fixture();
  // 同一目录混合仅生成音频、同时支持参考音频、未声明音频能力的模型。
  platform.flags.mutate = (path, rows) => {
    if (path !== "models") return rows;
    const generatedAudio = { supported: true, defaultValue: false };
    Object.assign(rows[0].capabilities.video, {
      supportsAudio: true,
      audioCapabilities: { version: 1, generatedAudio },
    });
    Object.assign(rows[1].capabilities.video, {
      supportsAudio: true,
      supportsReferenceAudio: true,
      maxInputAudios: 3,
      maxInputVideos: 1,
      referenceVideoMinSeconds: 1.8,
      referenceVideoMaxSeconds: 15,
      generationModes: ["reference", "edit", "extend"],
      audioCapabilities: {
        version: 1,
        generatedAudio,
        referenceAudio: {
          formats: ["mp3", "wav"],
          allowedModes: ["reference", "edit", "extend"],
          maxItems: 3,
          minDurationSeconds: 1.8,
          maxDurationSeconds: 15,
          maxTotalDurationSeconds: 15,
          combinedAudioVideoMaxDurationSeconds: 30,
          maxFileBytes: 52428800,
          visualRequirement: "IMAGE_OR_VIDEO",
          audioOnly: "UNCONFIRMED",
        },
      },
    });
    return rows;
  };
  if (process.env.F072_OPENAPI) {
    const raw = await readFile(process.env.F072_OPENAPI);
    assert.equal(
      createHash("sha256").update(raw).digest("hex"),
      studioSchemas.sha256,
    );
    const spec = JSON.parse(raw);
    const ajv = new Ajv({
      strict: true,
      keywords: ["example", "components"],
      formats: {
        "date-time": (v) => Number.isFinite(Date.parse(v)),
        uuid: /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i,
      },
    });
    // oneOf 的 required 约束引用外层 capabilities 定义。展开同一组属性，保留外层约束。
    const components = structuredClone(spec.components);
    const audio = components.schemas.PublicAiModelVideoAudioCapabilities;
    for (const branch of audio.anyOf) branch.properties = audio.properties;
    for (const branch of components.schemas.MerchantAiModel.oneOf) {
      const caps = components.schemas.PublicAiModelCapabilities;
      branch.properties.capabilities = {
        ...caps,
        required: [
          ...caps.required,
          ...branch.properties.capabilities.required,
        ],
      };
    }
    const models = ajv.compile({
      ...spec.paths["/open/models"].get.responses["200"].content[
        "application/json"
      ].schema.allOf[1].properties.data,
      components,
    });
    const validated = new Set();
    platform.flags.inspectResponse = (path, method, status, result) => {
      const endpoint = `/open/${path
        .replace(/materials\/[a-f0-9-]{36}$/, "materials/{assetId}")
        .replace(/generations\/GS[a-f0-9-]+$/, "generations/{submissionNo}")
        .replace(/\/[a-f0-9-]{36}(?=\/|$)/g, "/{id}")}`;
      const schema =
        spec.paths[endpoint][method.toLowerCase()].responses[status].content[
          "application/json"
        ].schema.allOf[1].properties.data;
      const check = path === "models" ? models : ajv.compile(schema);
      assert(check(result), endpoint + ajv.errorsText(check.errors));
      validated.add(`${method} ${endpoint} ${status}`);
    };
    t.after(() => {
      for (const route of [
        "GET /open/models 200",
        "POST /open/video-workflows 202",
        "POST /open/generation-quotes/{id}/submit 202",
        "POST /open/music-studio/operations/{id}/confirm 202",
        "GET /open/music-studio/{id} 200",
      ])
        assert(validated.has(route), route);
      t.diagnostic(`${validated.size} 种 JSON 响应的 data 按指定 OpenAPI 校验`);
    });
    const validate = (path, body) => {
      const check = ajv.compile(
        spec.paths[path].post.requestBody.content["application/json"].schema,
      );
      assert(check(body), path + ajv.errorsText(check.errors));
    };
    platform.flags.inspect = (path, body) => {
      if (!body) return;
      const endpoint = `/open/${path.replace(/\/[a-f0-9-]{36}\//g, "/{id}/")}`;
      validate(endpoint, body);
      if (endpoint === "/open/generation-quotes")
        validate(body.path, {
          ...body.input,
          externalUserId: body.externalUserId,
        });
    };
  }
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
        headers: { "Access-Control-Allow-Origin": "*" },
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
  const main = page.getByRole("main");
  page.setDefaultTimeout(5500);
  page.on("pageerror", (e) => platform.errors.push(e));
  const btn = (name) => main.getByRole("button", { name, exact: true });
  const label = (name) => main.getByLabel(name);
  const shot = async (name) => {
    if (evidence)
      await page.screenshot({
        path: resolve(evidence, `${name}.png`),
        fullPage: true,
      });
  };
  async function download(button, extension) {
    const [file] = await Promise.all([
      page.waitForEvent("download"),
      button.click(),
    ]);
    assert(file.suggestedFilename().endsWith(`.${extension}`));
    assert((await readFile(await file.path())).length > 1200);
  }
  const formats = {
    2: ["mp3", "audio/mpeg"],
    5: ["mp4", "audio/mp4"],
    9: ["wav", "audio/wav"],
  };
  platform.flags.track = (position) => {
    const [format, type] = formats[position];
    const bytes = execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=${200 + position * 30}:duration=2`,
      ...(position === 5 ? ["-movflags", "frag_keyframe+empty_moov"] : []),
      "-f",
      format,
      "pipe:1",
    ]);
    return new Response(bytes, { headers: { "content-type": type } });
  };
  try {
    for (const [title, path] of [
      ["带货替换", "commerce-replacement"],
      ["配乐工作室", "music-studio"],
    ]) {
      await page.goto(local);
      await main
        .locator(".local-section")
        .getByRole("link", { name: new RegExp(title) })
        .click();
      await page.waitForURL(`${local}/local-api/${path}`);
      await main.getByRole("heading", { name: title, exact: true }).waitFor();
      await page.goto(`${local}/local-api/${path}`);
      await main.getByRole("heading", { name: title, exact: true }).waitFor();
      assert.equal(await page.locator("iframe").count(), 0);
    }
    const nav = page.locator("#sidebar-local");
    await nav.getByText("带货替换", { exact: true }).click();
    await main.getByText("素材分析 0 算力 / 单（免费）").waitFor();
    await label("视频模型").selectOption({ label: "合成模型 3" });
    await main.getByText("素材分析 0 算力 / 单（免费）").waitFor();
    await label("视频模型").selectOption({ label: "合成模型 2" });
    await main.getByText("素材分析 4 算力 / 单（已计入整单报价）").waitFor();
    assert.equal(await label("清晰度").inputValue(), "1080p");
    await label("时长（秒）").selectOption("9");
    async function upload(name, filename) {
      const wait = page.waitForResponse((r) =>
        r.url().includes("/api/materials/"),
      );
      await label(name).setInputFiles(file(filename));
      assert.equal((await wait).status(), 200);
      await page.locator("fieldset:not([disabled])").first().waitFor();
    }
    await upload("原片（必填）", "f067-synthetic.mp4");
    assert(await btn("报价试算").isDisabled());
    await upload("模特图", "api-test-product.png");
    await upload("添加商品图", "api-test-product.png");
    await upload("添加商品图", "api-test-product.png");
    await btn("前移").click();
    await page.locator(".platform-main").evaluate((el) => (el.scrollTop = 0));
    await shot("replacement");
    await btn("报价试算").click();
    await main.getByText("本次报价 33 算力").waitFor();
    const video = Array.from(platform.sales.values())[0].input;
    assert(!("analysisCredit" in video));
    assert.equal(video.duration, "9");
    assert.equal(video.ratio, "9:16");
    assert.equal(video.modelId, `pm_${"2".repeat(24)}`);
    assert.deepEqual(
      video.materials.map((v) => v.role),
      ["REFERENCE_VIDEO", "MODEL", "PRODUCT_1", "PRODUCT_2"],
    );
    assert.equal(video.materials[2].assetId, platform.uploads[3].assetId);
    page.once("dialog", (d) => d.dismiss());
    await btn("同意报价并生成").click();
    assert.equal(platform.count(/approve$/), 0);
    page.once("dialog", (d) => d.accept());
    await btn("同意报价并生成").click();
    await btn("下载成片").waitFor();
    await main.locator("video").evaluate((v) => v.play());
    await page.waitForFunction(
      () => document.querySelector("main video").currentTime > 0,
    );
    await download(btn("下载成片"), "mp4");
    await main.getByText(/受理时间/).waitFor();
    platform.flags.videoState = "REFUND_PENDING";
    await btn("刷新原单").click();
    await main.getByText(/受理号 GS.*退款中/).waitFor();
    platform.flags.videoState = "FAILED";
    await btn("刷新原单").click();
    await main.getByText(/失败阶段 GENERATION/).waitFor();
    await main.getByText(/已退款/).waitFor();
    assert.equal(await btn("下载成片").count(), 0);
    platform.flags.videoState = "SUCCEEDED";
    await page.reload();
    await btn("下载成片").waitFor();
    await btn("复制参数修改").click();
    await btn("移除").nth(1).click();
    page.once("dialog", (d) => d.accept());
    await btn("直接生成").click();
    await btn("下载成片").waitFor();
    assert.equal(platform.videos.size, 2);
    assert.equal(platform.count(/approve$/), 1);
    await btn("查询平台历史").click();
    await btn("查询原单").last().click();
    await btn("下载成片").waitFor();
    await nav.getByText("配乐工作室", { exact: true }).click();
    await label("创作描述").fill("城市清晨");
    await label("版本").selectOption("v6-mini");
    await label("主奏乐器").fill("钢琴、小提琴，钢琴");
    await btn("获取报价").click();
    await main.getByText("本次报价 0 算力").waitFor();
    await shot("music-quote");
    page.once("dialog", (d) => d.accept());
    await btn("同意报价并生成").click();
    await main.getByText(/部分交付，已交付 3/).waitFor();
    for (const [i, ext] of ["mp3", "m4a", "wav"].entries()) {
      await btn("试听").nth(i).click();
      await main.getByText(`当前曲目 ${[2, 5, 9][i]}`).waitFor();
      await page.waitForFunction(
        () => document.querySelector("audio")?.currentTime > 0,
      );
      await main.locator("audio").evaluate((a) => a.pause());
      await download(btn("下载").nth(i), ext);
    }
    await shot("music-result");
    const delivered = [...platform.works.values()][0];
    delivered.transferring = true;
    await btn("刷新原单").click();
    await main.getByText("音频转存中").waitFor();
    delivered.transferring = false;
    delivered.tracks[2].expired = true;
    await btn("刷新原单").click();
    await main.getByText("已过期", { exact: true }).waitFor();
    assert.equal(await btn("试听").count(), 2);
    assert.equal(await main.locator("audio").count(), 0);
    delivered.tracks[2].expired = false;
    await page.reload();
    await main.getByText(/部分交付，已交付 3/).waitFor();
    await btn("查询作品").click();
    await btn("查看作品").click();
    assert.equal(platform.count(/\/confirm$/), 1);
    await btn("新建创作").click();
    await label("创作模式").selectOption("instrumental");
    await label("目标时长").fill("360");
    await label("曲风").fill("古典");
    platform.flags.failed = true;
    await btn("获取报价").click();
    await main.getByText("本次报价 19 算力").waitFor();
    page.once("dialog", (d) => d.accept());
    await btn("同意报价并生成").click();
    await main.getByText(/退款 已完成 · 已扣 19 · 已退 19/).waitFor();
    const [first, second] = [...platform.works.values()];
    assert.equal(first.input.seconds, null);
    assert.equal(first.input.lyrics, null);
    assert.deepEqual(first.input.instruments, ["钢琴", "小提琴"]);
    assert.equal(second.input.seconds, 360);
    assert(!("voice" in second.input) && !("lyrics" in second.input));
    await btn("新建创作").click();
    await label("作词方式").selectOption({ label: "自填歌词" });
    await main.getByLabel("歌词", { exact: true }).fill("云端的风，唱给你听");
    await label("目标时长").fill("10");
    await main
      .getByRole("combobox", { name: "人声", exact: true })
      .selectOption("f");
    await btn("获取报价").click();
    await main.getByText("本次报价 19 算力").waitFor();
    assert.equal([...platform.sales.values()].at(-1).input.voice, "f");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(".platform-main").evaluate((el) => (el.scrollTop = 0));
    await shot("music-mobile");
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.goto(`${local}/api`);
    for (const category of ["replacement", "music"]) {
      await label("接口类别").selectOption(category);
      await main.getByRole("heading", { name: "调用示例" }).waitFor();
      assert.equal(
        await main
          .getByLabel("接口", { exact: true })
          .locator("option")
          .count(),
        category === "music" ? 8 : 11,
      );
    }
    config.public.quoteOnly = true;
    await page.goto(`${local}/integration`);
    await btn("核对商户编号").click();
    await main
      .getByText("商户编号 10000000-0000-4000-8000-123456789012")
      .waitFor();
    assert(!(await main.innerText()).includes("synthetic-not-for-ui"));
    const before = platform.calls.length;
    await page.goto(`${local}/local-api/commerce-replacement`);
    await main.getByText("素材分析 0 算力 / 单（免费）").waitFor();
    assert.equal(await btn("直接生成").count(), 0);
    await page.goto(`${local}/local-api/music-studio`);
    await label("创作描述").fill("合成核价");
    await label("版本").selectOption("v6-mini");
    await btn("获取报价").click();
    await main.getByText("本次报价 0 算力").waitFor();
    assert.equal(await btn("同意报价并生成").count(), 0);
    assert.deepEqual(platform.calls.slice(before), [
      "GET models",
      "GET music-studio/options",
      "GET music-studio/options",
      "POST music-studio/quote",
    ]);
    config.public.quoteOnly = false;
    config.public.sdkVersion = "0.4.0";
    await page.setViewportSize({ width: 1400, height: 900 });
    for (const path of [
      "/create/video/commerce-replacement",
      "/create/music-studio",
      "/local-api/commerce-replacement",
      "/local-api/music-studio",
    ]) {
      await page.goto(local + path);
      await main
        .getByText(
          path.startsWith("/local")
            ? "此 API 工作流需要 0.6.0"
            : "当前 SDK 版本没有此嵌入页",
        )
        .waitFor();
      assert.equal(
        await page
          .locator("aside")
          .getByText(/带货替换|配乐工作室/)
          .count(),
        0,
      );
    }
    assert.deepEqual(external, []);
    assert.deepEqual(platform.errors, []);
    assert.deepEqual(sdkCalls, []);
  } catch (err) {
    await shot("failure");
    console.error(
      platform.errors,
      platform.calls,
      await main.innerText({ timeout: 1500 }).catch(() => "-"),
    );
    throw err;
  }
});
