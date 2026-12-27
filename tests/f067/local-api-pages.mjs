import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vue from "@vitejs/plugin-vue";
import { chromium } from "playwright-core";
import { build, preview } from "vite";
import { resolveConfig } from "../../server/config.ts";
import { createHandler } from "../../server/http.ts";
import { Operations } from "../../server/operations.ts";
import { ResultService } from "../../server/results.ts";
import { Store } from "../../server/store.ts";
import {
  commerceFixture,
  media,
  mediaOrigin,
} from "./local-commerce-fixture.mjs";

const file = (name) =>
  fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
test("本地复刻双模式与短剧：原声与口播、商户报价、逐单成片、编辑剧本", {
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
  await page.clock.install();
  page.setDefaultTimeout(8000);
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e));
  const main = page.getByRole("main"),
    nav = page.getByRole("navigation", { name: "本地 API 测试" });
  async function verifyDeliveredVideo(tool, operationId) {
    await page.waitForFunction(
      (src) =>
        Array.from(document.querySelectorAll("main video")).some(
          (video) =>
            video.currentSrc === src &&
            video.readyState >= 1 &&
            video.duration === 4,
        ),
      media(tool, operationId),
      { timeout: 12000 },
    );
  }
  const original = "/api/v1/open/video-workflows/viral-replication/";
  const audioNotice = "原片背景音分离超时，本次成片仅保留新口播";
  const speechSwitch = main.getByRole("checkbox", {
    name: "替换口播",
    exact: true,
  });
  const radio = (name, value) =>
    main.locator(`label:has(input[name="${name}"][value="${value}"])`);
  const qualityGroup = main.getByRole("group", { name: "清晰度", exact: true });
  async function prepareReplica(name, allSlots = false) {
    await main.locator("#rpFile").setInputFiles(file("f067-synthetic.mp4"));
    await main.locator("#rpName").fill(name);
    await main
      .getByLabel("选择主图 1", { exact: true })
      .setInputFiles(file("api-test-product.png"));
    if (allSlots) {
      await main
        .getByRole("button", { name: "移除主图 1", exact: true })
        .waitFor();
      const uploadedBefore = platform.uploads.length;
      await main.getByLabel("选择主图 2", { exact: true }).setInputFiles({
        name: "改名后相同的图.png",
        mimeType: "image/png",
        buffer: await readFile(file("api-test-product.png")),
      });
      await main.getByRole("alert").filter({ hasText: "图片重复" }).waitFor();
      assert.equal(
        await main
          .getByRole("button", { name: "移除主图 2", exact: true })
          .count(),
        0,
      );
      assert.equal(platform.uploads.length, uploadedBefore);
      await main.locator("#rpMaterials summary").click();
      for (const [slot, color] of [
        ["主图 2", "red"],
        ["细节图 1", "green"],
        ["细节图 2", "blue"],
        ["模特图", "purple"],
      ]) {
        const png = await page.evaluate((fill) => {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 16;
          const context = canvas.getContext("2d");
          context.fillStyle = fill;
          context.fillRect(0, 0, 16, 16);
          return canvas.toDataURL("image/png").split(",")[1];
        }, color);
        await main.getByLabel(`选择${slot}`, { exact: true }).setInputFiles({
          name: `${color}.png`,
          mimeType: "image/png",
          buffer: Buffer.from(png, "base64"),
        });
        await main
          .getByRole("button", { name: `移除${slot}`, exact: true })
          .waitFor();
      }
    }
    await main.locator("#rpEditSettings").click();
  }
  async function verifySpeechOff() {
    assert.equal(await speechSwitch.isChecked(), false);
    await main
      .getByText(
        /多人对话、轮流说话或重叠人声，建议关闭口播替换，避免声音与人物错位/,
      )
      .waitFor();
    for (const selector of [
      "#rpScript",
      'input[name="voice"]',
      'input[name="captions"]',
    ]) {
      assert.equal(
        await main.locator(selector).first().isVisible(),
        false,
        selector,
      );
    }
    assert(await radio("clean", "是").isVisible());
  }
  try {
    await page.goto(local);
    await main
      .getByRole("region", { name: "本地 API 测试" })
      .getByRole("link", { name: /爆款复刻/ })
      .click();
    await page.waitForURL(`${local}/local-api/viral-replication`);
    const sdkNav = page.getByRole("navigation", { name: "SDK 创作页" });
    const videoGroup = sdkNav.getByRole("list", {
      name: "电商视频",
      exact: true,
    });
    const imageGroup = sdkNav.getByRole("list", {
      name: "电商生图",
      exact: true,
    });
    await videoGroup.waitFor();
    assert.deepEqual(await videoGroup.getByRole("link").allTextContents(), [
      "爆款复刻",
      "带货替换",
      "AI 数字人",
      "短剧带货",
    ]);
    assert.deepEqual(await imageGroup.getByRole("link").allTextContents(), [
      "爆款首图",
      "A+详情",
      "电商套图",
      "AI 模特",
    ]);
    assert.equal(
      await sdkNav.getByRole("link", { name: "创意视频", exact: true }).count(),
      1,
    );
    const sdkToggle = page.getByRole("button", {
      name: "SDK 创作页",
      exact: true,
    });
    await sdkToggle.focus();
    await sdkToggle.press("Enter");
    assert.equal(await sdkToggle.getAttribute("aria-expanded"), "false");
    assert.equal(await sdkNav.count(), 0);
    await page.reload();
    await sdkToggle.waitFor();
    assert.equal(await sdkToggle.getAttribute("aria-expanded"), "false");
    await sdkToggle.press("Space");
    await videoGroup
      .getByRole("link", { name: "爆款复刻", exact: true })
      .waitFor();
    const localToggle = page.getByRole("button", {
      name: "本地 API 测试",
      exact: true,
    });
    await localToggle.click();
    assert.equal(await localToggle.getAttribute("aria-expanded"), "false");
    await page.reload();
    await nav.getByRole("link", { name: "爆款复刻", exact: true }).waitFor();
    assert.equal(await localToggle.getAttribute("aria-expanded"), "true");
    await main.getByRole("button", { name: /1:1 视频复刻/ }).click();
    await prepareReplica("合成茶杯");
    await verifySpeechOff();
    await radio("quality", "720").waitFor();
    assert.equal(await qualityGroup.locator('input[value="480"]').count(), 0);
    await qualityGroup.getByText("7 算力/秒", { exact: true }).waitFor();
    await main.getByText(/3 算力.秒 × 4 秒，预估 12 算力/).waitFor();
    await speechSwitch.check();
    const replacementScript = main.locator("#rpScript");
    await replacementScript.fill("😀".repeat(501));
    assert(await main.locator("#rpRun").isDisabled());
    await main.locator("#rpVoice").selectOption("longanhuan");
    await replacementScript.fill("😀".repeat(500));
    assert(await main.locator("#rpRun").isEnabled());
    await main.locator("#rpVoice").selectOption("longanhuan");
    await main.locator("#rpScript").fill("杯身采用保温设计");
    await radio("captions", "是").click();
    await main.locator("#rpRun").click();
    const quote = main.getByRole("dialog", { name: "确认成片报价" });
    await quote.getByText("12 算力", { exact: true }).waitFor();
    await quote.getByRole("button", { name: "取消", exact: true }).click();
    assert.equal(platform.operations.length, 1);
    assert(!platform.operations[0].approved && !platform.operations[0].charged);
    await main.locator("#rpRun").click();
    await quote.getByRole("button", { name: "批准并确认生成" }).click();
    const progress = main.locator("#rpStatus");
    await progress.getByText(/分离人声与背景音（SEPARATE）/).waitFor();
    const checkedAt = await progress.locator("time").getAttribute("datetime");
    assert(Number.isFinite(Date.parse(checkedAt)));
    // 推进浏览器时钟，平台导出仍在同一阶段；暂停不应抹去上次实际读取的状态和时间。
    await page.clock.fastForward(10 * 60_000 + 3_000);
    const resume = main.getByRole("button", {
      name: "继续查询原单",
      exact: true,
    });
    await resume.waitFor();
    assert.match(await progress.innerText(), /分离人声与背景音（SEPARATE）/);
    assert.equal(
      await progress.locator("time").getAttribute("datetime"),
      checkedAt,
    );
    await main.getByText("页面自动刷新已暂停，可继续查询这笔订单。").waitFor();
    await main.locator("#rpHistory").click();
    const history = main.getByRole("dialog", { name: "作品记录" });
    await history.getByText(/分离人声与背景音/).waitFor();
    assert.equal(
      await history.getByRole("button", { name: "下载", exact: true }).count(),
      0,
    );
    await history.getByRole("button", { name: "关闭", exact: true }).click();
    const firstOrder = platform.operations[0];
    const firstUrl = media("viral-replication", firstOrder.id);
    platform.finishReplicaExport(firstOrder.id, {
      url: firstUrl,
      audioNotice: "BACKGROUND_SEPARATION_TIMEOUT",
      generation: "RUNNING",
    });
    const beforeResume = platform.calls.length;
    await resume.click();
    await verifyDeliveredVideo("viral-replication", firstOrder.id);
    await main.getByText(audioNotice, { exact: false }).waitFor();
    assert.deepEqual(platform.calls.slice(beforeResume), [
      ["GET", `${original}operations/${platform.operations[0].id}`],
      ["GET", `${original + firstOrder.id}/generation`],
      ["GET", `${original + firstOrder.id}/exports`],
    ]);
    await page.clock.setSystemTime(new Date());
    const replica = platform.operations.find(
      (q) => q.charged && q.tool === "viral-replication",
    );
    assert.equal(replica.input.mode, "EXACT");
    assert.equal(
      replica.input.sourceAssetId,
      platform.uploads.find((a) => a.path === "materials/videos").id,
    );
    assert.equal(
      replica.input.replacements[0].imageAssetId,
      platform.uploads.find((a) => a.path.endsWith("viral-replication/images"))
        .id,
    );
    assert.equal(replica.input.requirements, "");
    assert.equal(replica.input.recipe, "direct-edit");
    assert.equal(replica.input.resolution, "720p");
    assert.deepEqual(replica.input.audio, {
      replaceSpeech: true,
      voiceId: "longanhuan",
      voiceGender: "FEMALE",
      script: "杯身采用保温设计",
    });
    assert.deepEqual(replica.input.subtitles, {
      removeOriginal: true,
      generateNew: true,
    });
    await main.locator("#rpHistory").click();
    const firstHistory = history
      .locator(".rp-record")
      .filter({ hasText: firstOrder.id });
    await firstHistory.getByText(audioNotice, { exact: false }).waitFor();
    assert(
      await firstHistory
        .getByRole("button", { name: "下载", exact: true })
        .isVisible(),
    );
    await history.getByRole("button", { name: "关闭", exact: true }).click();
    assert.equal(await main.locator("iframe").count(), 0);

    await nav.getByRole("link", { name: "短剧带货", exact: true }).click();
    await main
      .locator("#shortDramaUploadInput")
      .setInputFiles(file("api-test-product.png"));
    await main.locator("#shortDramaProductName").fill("合成保温杯");
    await main.locator("#shortDramaSellingPoints").fill("便携保温");
    for (const [group, value] of [
      ["gender", "女"],
      ["age", "24-30"],
      ["tags", "新锐白领"],
      ["style", "家庭温情"],
    ])
      await main
        .locator(`[data-drama-group="${group}"] [data-value="${value}"]`)
        .click();
    await main.getByRole("button", { name: "查询商户算力" }).click();
    await main.getByRole("button", { name: /商户算力.*988/ }).waitFor();
    const nativeDialogs = [];
    const confirmations = [];
    page.on("dialog", async (dialog) => {
      nativeDialogs.push(dialog.message());
      await dialog.dismiss();
    });
    page.on("request", (request) => {
      if (
        request.method() === "POST" &&
        new URL(request.url()).pathname === "/api/commerce"
      ) {
        const payload = request.postDataJSON();
        if (payload?.operation === "confirm")
          confirmations.push(payload.params.clientRequestId);
      }
    });
    async function inspectQuote(name, index, specs) {
      const dialog = main.getByRole("dialog", { name, exact: true });
      await dialog.waitFor();
      const operation = platform.operations[index];
      await dialog
        .getByText(`${operation.credits} 算力`, { exact: true })
        .waitFor();
      assert((await dialog.innerText()).includes(specs));
      assert.equal(
        await dialog.locator("time").getAttribute("datetime"),
        operation.expiresAt,
      );
      assert.equal(
        await dialog
          .getByRole("button", { name: "取消", exact: true })
          .evaluate((el) => el === document.activeElement),
        true,
      );
      assert(!operation.approved && !operation.charged);
      return dialog;
    }
    const getScriptQuote = main.getByRole("button", {
      name: "获取剧本报价",
      exact: true,
    });
    await getScriptQuote.click();
    const scriptDialog = await inspectQuote(
      "确认剧本报价",
      1,
      "合成保温杯 · 家庭温情 · 24-30 · 20 秒",
    );
    await scriptDialog
      .getByRole("button", { name: "取消", exact: true })
      .click();
    await main.getByText("已取消本次报价确认。", { exact: false }).waitFor();
    await getScriptQuote.click();
    await inspectQuote("确认剧本报价", 1, "合成保温杯");
    await page.keyboard.press("Escape");
    await scriptDialog.waitFor({ state: "hidden" });
    await getScriptQuote.click();
    await inspectQuote("确认剧本报价", 1, "合成保温杯");
    await page.goto(local);
    await main
      .getByRole("region", { name: "本地 API 测试" })
      .getByRole("link", { name: /短剧带货/ })
      .click();
    await main
      .locator(".drama-recovery summary")
      .filter({ hasText: "本机原单" })
      .click();
    await main.getByRole("button", { name: /剧本.*查看原单/ }).click();
    await inspectQuote("确认剧本报价", 1, "合成保温杯");
    assert.deepEqual(confirmations, []);
    assert.equal(platform.operations.length, 2);
    await scriptDialog
      .getByRole("button", { name: "批准并确认生成", exact: true })
      .click();
    await main
      .getByLabel("分镜 1 画面", { exact: true })
      .fill("修改后展示水杯细节");
    await main
      .locator('[data-drama-group="quality"] [data-value="1080P"]')
      .click();
    await main.locator('[data-drama-group="ratio"] [data-value="1:1"]').click();
    const getVideoQuote = main.getByRole("button", {
      name: "获取成片报价",
      exact: true,
    });
    await getVideoQuote.click();
    const videoDialog = await inspectQuote(
      "确认成片报价",
      2,
      "稿件版本 3 · 1080P · 1:1",
    );
    await page.keyboard.press("Enter");
    await videoDialog.waitFor({ state: "hidden" });
    assert.equal(platform.operations.length, 3);
    assert(!platform.operations[2].approved && !platform.operations[2].charged);
    assert.deepEqual(confirmations, [platform.operations[1].clientRequestId]);
    await getVideoQuote.click();
    await inspectQuote("确认成片报价", 2, "稿件版本 3 · 1080P · 1:1");
    // 连续激活同一个已显示的批准按钮，只能消费同一份显式确认一次。
    await videoDialog
      .getByRole("button", { name: "批准并确认生成", exact: true })
      .evaluate((button) => {
        button.click();
        button.click();
      });
    await verifyDeliveredVideo("short-drama");
    assert.equal(platform.saves.length, 1);
    assert.equal(
      platform.saves[0].script.shots[0].visual,
      "修改后展示水杯细节",
    );
    const charged = platform.operations.filter((q) => q.charged);
    assert.deepEqual(
      charged.map((q) => q.credits),
      [12, 5, 40],
    );
    assert.equal(
      charged[1].input.assetIds[0],
      platform.uploads.find((a) => a.path === "materials/images").id,
    );
    assert.equal(charged[1].input.brief.storyStyle, "家庭温情");
    assert.equal(charged[2].input.draftVersion, platform.draft.version);
    assert.deepEqual(
      [charged[2].input.resolution, charged[2].input.ratio],
      ["1080p", "1:1"],
    );
    assert.equal(platform.operations.length, 3);
    assert.equal(platform.draft.version, 3);
    assert.deepEqual(nativeDialogs, []);
    assert.deepEqual(confirmations, [
      charged[1].clientRequestId,
      charged[2].clientRequestId,
    ]);
    assert(
      charged
        .filter((q) => q.tool === "short-drama")
        .every((q) => q.input.speed === undefined),
    );
    assert.equal(
      await main.getByLabel("分镜 1 画面", { exact: true }).isDisabled(),
      true,
    );
    const shortCopy = main.getByRole("button", {
      name: "免费复制剧本再编辑",
      exact: true,
    });
    const operationsBeforeCopy = platform.operations.length;
    platform.failNextDramaCopy();
    await shortCopy.click();
    await main
      .getByRole("alert")
      .filter({ hasText: /复制响应丢失|无响应/ })
      .waitFor();
    await shortCopy.click();
    await main.getByText(/已免费复制剧本/).waitFor();
    assert.equal(platform.dramaCopies.size, 1);
    assert.equal(platform.operations.length, operationsBeforeCopy);
    assert.equal(platform.draft.status, "SUBMITTED");
    assert.equal(
      await main.getByLabel("分镜 1 画面", { exact: true }).isEnabled(),
      true,
    );
    assert.equal(await getVideoQuote.isEnabled(), true);
    await getVideoQuote.click();
    await videoDialog
      .getByRole("button", { name: "取消", exact: true })
      .waitFor();
    const copiedDramaQuote = platform.operations.at(-1);
    const copiedDrama = [...platform.dramaCopies.values()][0];
    assert.equal(
      copiedDramaQuote.endpoint,
      `drafts/${copiedDrama.id}/videos/quote`,
    );
    assert.equal(copiedDramaQuote.input.draftVersion, 1);
    assert.equal(copiedDramaQuote.input.speed, undefined);
    assert.equal(copiedDramaQuote.charged, false);
    await videoDialog
      .getByRole("button", { name: "取消", exact: true })
      .click();
    if (evidence)
      await page.screenshot({
        path: resolve(evidence, "short-drama-desktop.png"),
        fullPage: false,
      });

    // 爆款先免费解析，保存版本后单独批准制作，不能沿用1:1口播参数。
    await nav.getByRole("link", { name: "爆款复刻", exact: true }).click();
    await main.getByRole("button", { name: /爆款视频复刻/ }).click();
    const uploadsBeforeSimilar = platform.uploads.length;
    await prepareReplica("另一只合成杯", true);
    assert.equal(await speechSwitch.count(), 0);
    await main.getByText(/解析阶段不扣费/).waitFor();
    await radio("quality", "480").click();
    await radio("captions", "是").click();
    await main.locator("#rpRun").click();
    const scriptQuote = main.getByRole("dialog", { name: "确认剧本解析报价" });
    await scriptQuote.getByText("0 算力", { exact: true }).waitFor();
    const planning = platform.operations.at(-1);
    assert.equal(planning.endpoint, "scripts/quote");
    assert.equal(planning.input.audio, undefined);
    assert.deepEqual(planning.input.subtitles, {
      removeOriginal: true,
      generateNew: true,
    });
    assert.equal(planning.input.requirements, undefined);
    assert.deepEqual(
      planning.input.replacements.map((item) => item.kind),
      ["PRODUCT", "PRODUCT", "PRODUCT", "PRODUCT", "MODEL"],
    );
    assert.equal(platform.uploads.slice(uploadsBeforeSimilar).length, 6);
    await scriptQuote
      .getByRole("button", { name: "取消", exact: true })
      .click();
    assert.equal(planning.charged, false);
    await main.locator("#rpRun").click();
    await scriptQuote.getByRole("button", { name: "批准并确认生成" }).click();
    await main.getByRole("region", { name: "爆款剧本确认" }).waitFor();
    assert.equal(planning.charged, true);
    assert.equal(planning.credits, 0);
    assert.equal(
      platform.calls.some(
        ([method, path]) =>
          method === "GET" && path === `${original}${planning.id}/exports`,
      ),
      false,
    );
    await page.reload();
    await main.locator("#rpHistory").click();
    await history
      .locator(".rp-record")
      .filter({ hasText: planning.id })
      .getByRole("button", { name: "查看剧本", exact: true })
      .click();
    assert(
      platform.calls.some(
        ([method, path]) =>
          method === "GET" && path === `${original}drafts/${planning.id}`,
      ),
    );
    assert.equal(
      platform.operations.filter(
        (q) => q.endpoint === "scripts/quote" && q.tool === "viral-replication",
      ).length,
      1,
    );
    await main.locator("#rpShotPicture0").fill("修改后的商品细节");
    await main
      .locator('label:has(input[name="rpCut-0-2"][value="remove"])')
      .click();
    await main
      .getByRole("button", { name: "保存剧本修改", exact: true })
      .click();
    await main.getByText("剧本修改已保存。", { exact: false }).waitFor();
    await main.locator("#rpQuoteVideo").click();
    await quote.getByText("24 算力", { exact: true }).waitFor();
    await quote.getByText("剧本：5 算力", { exact: true }).waitFor();
    let similar = platform.operations.at(-1);
    assert.equal(similar.endpoint, `drafts/${planning.id}/videos/quote`);
    assert.equal(similar.input.version, 2);
    const savedDraft = platform.replicaDrafts.get(planning.id);
    assert.equal(similar.input.digest, savedDraft.digest);
    assert.equal(savedDraft.script.shots[0].picture, "修改后的商品细节");
    assert(!savedDraft.script.shots[0].action.includes("2秒切换画面"));
    assert.equal(savedDraft.sceneCuts[0].time, 2);
    await quote.getByRole("button", { name: "取消", exact: true }).click();
    assert.equal(similar.charged, false);
    const staleQuote = similar;
    await main
      .locator('label:has(input[name="rpCut-0-2"][value="keep"])')
      .click();
    const actionText = main.getByLabel("第 1 镜 0–2 秒动作", { exact: true });
    await actionText.fill("");
    assert(await main.locator("#rpQuoteVideo").isDisabled());
    await actionText.fill("好".repeat(4000));
    assert(await main.locator("#rpQuoteVideo").isDisabled());
    await main
      .getByLabel("第 1 镜 0–2 秒动作", { exact: true })
      .fill("缓慢展示商品细节");
    await main.locator("#rpQuoteVideo").click();
    await quote.getByText("24 算力", { exact: true }).waitFor();
    similar = platform.operations.at(-1);
    assert.notEqual(similar.id, staleQuote.id);
    assert.notEqual(similar.input.digest, staleQuote.input.digest);
    assert.equal(similar.input.version, 3);
    assert(
      platform.replicaDrafts
        .get(planning.id)
        .script.shots[0].action.includes("2秒切换画面"),
    );
    assert.equal(staleQuote.approved, undefined);
    await quote
      .getByRole("button", { name: "批准并确认生成" })
      .evaluate((button) => {
        button.click();
        button.click();
      });
    await progress.getByText(/处理分镜片段（SEGMENTS）/).waitFor();
    assert.equal(await main.locator("#rpShotPicture0").isDisabled(), true);
    platform.finishReplicaExport(similar.id, { url: null });
    await page.clock.fastForward(3100);
    await progress.getByText(/待核实可用成片/).waitFor();
    assert.equal(await main.locator("#rpAfter video").count(), 0);
    platform.finishReplicaExport(similar.id, {
      url: media("viral-replication", similar.id),
    });
    await page.clock.fastForward(3100);
    await verifyDeliveredVideo("viral-replication", similar.id);
    await main.locator("#rpHistory").click();
    const similarHistory = history
      .locator(".rp-record")
      .filter({ hasText: similar.id });
    await similarHistory
      .getByRole("button", { name: "查看剧本", exact: true })
      .click();
    platform.failNextReplicaCopy();
    await main
      .getByRole("button", { name: "免费复制剧本再编辑", exact: true })
      .click();
    await main
      .getByRole("alert")
      .filter({ hasText: /复制响应丢失/ })
      .waitFor();
    await main
      .getByRole("button", { name: "免费复制剧本再编辑", exact: true })
      .click();
    await main
      .getByText("已建立免费副本。编辑后重新获取制作报价。", { exact: false })
      .waitFor();
    assert.equal(await main.locator("#rpShotPicture0").isEnabled(), true);
    const firstCopy = [...platform.replicaDrafts.values()].find(
      (item) => item.id !== planning.id,
    );
    assert(firstCopy);
    await main.locator("#rpHistory").click();
    await history
      .locator(`[data-record-id="${savedDraft.creationId}"]`)
      .getByRole("button", { name: "查看剧本", exact: true })
      .click();
    await main
      .getByRole("button", { name: "免费复制剧本再编辑", exact: true })
      .click();
    await main
      .getByText("已建立免费副本。编辑后重新获取制作报价。", { exact: false })
      .waitFor();
    const sameSourceDrafts = [...platform.replicaDrafts.values()].filter(
      (item) => item.sourceOperationId === planning.id,
    );
    assert.equal(sameSourceDrafts.length, 3);
    for (const item of sameSourceDrafts) {
      await main.locator("#rpHistory").click();
      const row = history.locator(`[data-record-id="${item.creationId}"]`);
      await row
        .getByRole("button", { name: "查看剧本", exact: true })
        .waitFor();
      if (item.copiedFromDraftId)
        assert.equal(
          await row
            .getByRole("button", { name: "查询原单", exact: true })
            .count(),
          0,
        );
      const readDraft = page.waitForResponse((response) => {
        if (
          response.request().method() !== "POST" ||
          new URL(response.url()).pathname !== "/api/commerce"
        )
          return false;
        const request = response.request().postDataJSON();
        return (
          request.operation === "viral-replication:GET:drafts/{id}" &&
          request.params.id === item.id
        );
      });
      await row.getByRole("button", { name: "查看剧本", exact: true }).click();
      assert.equal((await (await readDraft).json()).id, item.id);
    }
    assert.equal(platform.operations.filter((q) => q.charged).length, 5);
    assert.deepEqual(
      platform.operations
        .filter((q) => q.charged && q.tool === "viral-replication")
        .map((q) => q.credits),
      [12, 0, 24],
    );
    await main.locator(".rp-script-review .rp-fields").evaluate((element) => {
      element.scrollTop = 0;
    });
    assert((await main.locator("#rpDraftSound").boundingBox()).height < 200);
    if (evidence)
      await page.screenshot({
        path: resolve(evidence, "replica-desktop.png"),
        fullPage: false,
      });
    await page.setViewportSize({ width: 390, height: 844 });
    assert(
      await main.getByRole("region", { name: "爆款剧本确认" }).isVisible(),
    );
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth + 1,
      ),
    );
    if (evidence)
      await page.screenshot({
        path: resolve(evidence, "replica-mobile-viewport.png"),
        fullPage: false,
      });
    const mobileLayout = await page.evaluate(() => ({
      viewport: { width: innerWidth, height: innerHeight },
      globalHeaders: Array.from(
        document.querySelectorAll(".platform-topbar"),
        (element) => {
          const rect = element.getBoundingClientRect();
          return {
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
            position: getComputedStyle(element).position,
          };
        },
      ),
      documentWidth: document.documentElement.scrollWidth,
    }));
    assert.equal(mobileLayout.globalHeaders.length, 1);
    assert.equal(mobileLayout.globalHeaders[0].y, 0);
    if (evidence)
      await writeFile(
        resolve(evidence, "replica-mobile-layout.json"),
        `${JSON.stringify(mobileLayout, null, 2)}\n`,
      );
    assert.deepEqual(sdkCalls, []);
    assert.equal(await main.locator("iframe").count(), 0);
    assert.deepEqual(external, []);
    assert.deepEqual(pageErrors, []);
  } catch (error) {
    throw platform.errors[0] ?? pageErrors[0] ?? error;
  }
  assert.deepEqual(platform.errors, []);
});
