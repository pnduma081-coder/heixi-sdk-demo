import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { parameterPage } from "./parameter-page-harness.mjs";

test("商户参数对齐：三风格/时长/自填稿恢复，1:1字幕位置/识音/改写及冻结原单", {
  timeout: 60000,
}, async (t) => {
  const { page, main, platform, local, file, evidence } =
    await parameterPage(t);
  await page.goto(`${local}/local-api/short-drama`);
  await main
    .locator("#shortDramaUploadInput")
    .setInputFiles(file("api-test-product.png"));
  await main
    .getByRole("button", { name: "选择第2张商品图", exact: true })
    .click();
  await main.locator("#shortDramaUploadInput").setInputFiles({
    name: "second.png",
    mimeType: "image/png",
    buffer: await readFile(file("api-test-product.png")),
  });
  await main
    .getByRole("button", { name: "将第2张图设为封面", exact: true })
    .click();
  await main
    .getByRole("textbox", { name: "商品名称", exact: true })
    .fill("自定义风格保温杯");
  await main
    .getByRole("textbox", { name: "商品卖点", exact: true })
    .fill("轻巧便携，保温不烫手");
  await main.locator('[data-drama-group="age"] [data-value="24-30"]').click();
  await main
    .getByRole("textbox", { name: "剧情风格", exact: true })
    .fill("雨夜轻喜剧");
  await main
    .getByRole("textbox", { name: "画面风格", exact: true })
    .fill("复古胶片");
  await main
    .getByRole("textbox", { name: "人物风格", exact: true })
    .fill("校园青年");
  await main
    .getByRole("textbox", { name: "自定义人群标签", exact: true })
    .fill("晨跑青年");
  await main.getByRole("button", { name: "添加标签", exact: true }).click();
  const duration = main.locator("#shortDramaDuration"),
    generate = main.locator("#shortDramaGenerateScript");
  for (const value of ["14", "60.1", "61"]) {
    await duration.fill(value);
    assert(await generate.isDisabled());
  }
  for (const value of ["15", "60"]) {
    await duration.fill(value);
    assert(await generate.isEnabled());
  }
  await duration.fill("37");
  await generate.click();
  const scriptDialog = main.getByRole("dialog", {
    name: "确认剧本报价",
    exact: true,
  });
  await scriptDialog.waitFor();
  const quoted = platform.operations.at(-1);
  assert.deepEqual(quoted.input.brief, {
    productName: "自定义风格保温杯",
    sellingPoints: "轻巧便携，保温不烫手",
    audience: { gender: "ANY", ageGroup: "24-30", tags: ["晨跑青年"] },
    storyStyle: "雨夜轻喜剧",
    visualStyle: "复古胶片",
    characterStyle: "校园青年",
    durationSeconds: 37,
  });
  assert.equal(platform.uploads[0].name, "second.png");
  await scriptDialog.getByRole("button", { name: "取消", exact: true }).click();
  await main.getByRole("textbox", { name: "画面风格", exact: true }).fill("");
  await main.getByRole("textbox", { name: "人物风格", exact: true }).fill("");
  await generate.click();
  await scriptDialog.waitFor();
  const withoutStyles = platform.operations.at(-1);
  assert(!("visualStyle" in withoutStyles.input.brief));
  assert(!("characterStyle" in withoutStyles.input.brief));
  await scriptDialog.getByRole("button", { name: "取消", exact: true }).click();
  await main
    .getByRole("textbox", { name: "画面风格", exact: true })
    .fill("复古胶片");
  await main
    .getByRole("textbox", { name: "人物风格", exact: true })
    .fill("校园青年");
  await main.locator("#shortDramaOwnScript").click();
  await main
    .locator("#shortDramaOwnScriptText")
    .fill(
      "0–37秒：清晨，年轻人拿起保温杯出门，展示轻巧便携，结尾说今天也带上温暖。",
    );
  platform.failNextCustomDraft();
  await main.locator("#shortDramaSaveOwnScript").click();
  await main.getByText(/上次保存结果未确认/).waitFor();
  assert(await main.locator("#shortDramaSaveOwnScript").isDisabled());
  assert.equal(platform.customDramaDrafts.size, 1);
  assert(platform.operations.every((q) => !q.charged));
  page.on("dialog", (dialog) => dialog.accept());
  const draftLink = main.getByRole("button", {
    name: "打开待确认剧本：自定义风格保温杯",
    exact: true,
  });
  await draftLink.click();
  await main.getByText(/已读取待确认剧本/).waitFor();
  assert.equal(platform.customDramaDrafts.size, 1);
  await page.reload();
  await draftLink.click();
  await main.getByText(/已读取待确认剧本/).waitFor();
  assert.equal(await duration.inputValue(), "37");
  assert.equal(
    await main
      .getByRole("textbox", { name: "画面风格", exact: true })
      .inputValue(),
    "复古胶片",
  );
  assert.equal(
    await main
      .getByRole("textbox", { name: "人物风格", exact: true })
      .inputValue(),
    "校园青年",
  );
  assert.equal(
    await main
      .locator('[data-drama-group="tags"] [data-value="晨跑青年"]')
      .getAttribute("aria-pressed"),
    "true",
  );
  await main.locator("#shortDramaGenerateVideo").click();
  const videoDialog = main.getByRole("dialog", {
    name: "确认成片报价",
    exact: true,
  });
  await videoDialog.waitFor();
  const video = platform.operations.at(-1),
    custom = [...platform.customDramaDrafts.values()][0];
  assert.equal(video.endpoint, `drafts/${custom.id}/videos/quote`);
  assert.equal(video.input.draftVersion, 1);
  assert.equal(video.input.speed, undefined);
  await videoDialog.getByRole("button", { name: "取消", exact: true }).click();
  await main
    .getByRole("button", { name: "打开待确认剧本：合成保温杯", exact: true })
    .click();
  await main.getByText(/已读取待确认剧本/).waitFor();
  assert.equal(
    await main
      .getByRole("textbox", { name: "画面风格", exact: true })
      .inputValue(),
    "",
  );
  assert.equal(
    await main
      .getByRole("textbox", { name: "人物风格", exact: true })
      .inputValue(),
    "",
  );
  assert.equal(await duration.inputValue(), "20");
  await draftLink.click();
  await main.getByText(/已读取待确认剧本/).waitFor();
  await main
    .getByRole("textbox", { name: "画面风格", exact: true })
    .scrollIntoViewIfNeeded();
  if (evidence)
    await page.screenshot({
      path: resolve(evidence, "short-drama-parameters-desktop.png"),
      fullPage: false,
    });
  await page.setViewportSize({ width: 390, height: 844 });
  await duration.scrollIntoViewIfNeeded();
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  if (evidence)
    await page.screenshot({
      path: resolve(evidence, "short-drama-parameters-mobile.png"),
      fullPage: false,
    });
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.goto(`${local}/local-api/viral-replication`);
  await main.getByRole("button", { name: /1:1 视频复刻/ }).click();
  await main.locator("#rpFile").setInputFiles(file("f067-synthetic.mp4"));
  await main.locator("#rpName").fill("保温杯");
  await main
    .getByLabel("选择主图 1", { exact: true })
    .setInputFiles(file("api-test-product.png"));
  await main.locator("#rpEditSettings").click();
  assert.equal(await main.locator('input[name="ratio"]').count(), 0);
  await main.getByText(/1:1 成片跟随原片比例（9:16）/).waitFor();
  assert(
    !platform.calls.some(
      ([, path]) =>
        path.endsWith("/source-speech") || path.endsWith("/script/quote"),
    ),
  );
  await main.getByRole("checkbox", { name: "替换口播", exact: true }).check();
  await main.locator("#rpVoice").selectOption("longanhuan");
  await main
    .getByRole("button", { name: "识别／查询原片口播", exact: true })
    .click();
  await main.getByText(/原片口播已识别/).waitFor();
  assert.match(await main.locator("#rpScript").inputValue(), /保温杯/);
  await main
    .getByRole("button", { name: "获取口播改写报价", exact: true })
    .click();
  const rewriteDialog = main.getByRole("dialog", {
    name: "口播改写报价与结果",
    exact: true,
  });
  await rewriteDialog.waitFor();
  await rewriteDialog
    .getByLabel("口播改写商品名称（最多20字）", { exact: true })
    .fill("上班族保温杯");
  await rewriteDialog
    .getByRole("button", { name: "获取改写报价", exact: true })
    .click();
  await rewriteDialog
    .getByRole("button", { name: "批准并确认改写", exact: true })
    .waitFor();
  const rewrite = platform.operations.at(-1);
  assert.equal(rewrite.input.productName, "上班族保温杯");
  assert.equal(await main.locator("#rpName").inputValue(), "保温杯");
  assert.equal(rewrite.endpoint, "script/quote");
  assert(!rewrite.charged);
  await rewriteDialog
    .getByRole("button", { name: "批准并确认改写", exact: true })
    .click();
  await rewriteDialog.getByLabel("改写口播预览", { exact: true }).waitFor();
  await rewriteDialog
    .getByRole("button", { name: "使用改写口播", exact: true })
    .click();
  assert.equal(
    await main.locator("#rpScript").inputValue(),
    "轻巧保温杯，随身带走温暖。",
  );
  const radio = (name, value) =>
    main.locator(`label:has(input[name="${name}"][value="${value}"])`);
  await radio("captions", "是").click();
  await radio("subtitlePosition", "TOP").click();
  await main.locator("#rpRun").click();
  const quoteDialog = main.getByRole("dialog", {
    name: "确认分析报价",
    exact: true,
  });
  await quoteDialog.waitFor();
  let exact = platform.operations.at(-1);
  assert.equal(exact.input.subtitles.position, "TOP");
  assert.equal(exact.input.requirements, "");
  assert(!("aspectRatio" in exact.input));
  await quoteDialog.getByRole("button", { name: "取消", exact: true }).click();
  await radio("captions", "否").click();
  await main.locator("#rpRun").click();
  await quoteDialog.waitFor();
  assert(!("position" in platform.operations.at(-1).input.subtitles));
  await quoteDialog.getByRole("button", { name: "取消", exact: true }).click();
  await radio("captions", "是").click();
  await radio("subtitlePosition", "").click();
  if (evidence)
    await page.screenshot({
      path: resolve(evidence, "replica-parameters-desktop.png"),
      fullPage: false,
    });
  await main.locator("#rpRun").click();
  await quoteDialog.waitFor();
  exact = platform.operations.at(-1);
  assert(!("position" in exact.input.subtitles));
  await quoteDialog
    .getByRole("button", { name: "批准并确认分析", exact: true })
    .click();
  await main.locator("#rpProduction").waitFor();
  assert.equal(exact.exactStage, "ANALYSIS");
  assert(!platform.operations.some((q) => q.exactStage === "PRODUCTION"));
  await main.locator("#rpHistory").click();
  const history = main.getByRole("dialog", { name: "作品记录", exact: true });
  await history
    .locator(`[data-record-id="${exact.id}"]`)
    .getByRole("button", { name: "继续制作", exact: true })
    .click();
  await main.getByText("字幕位置 · 偏下", { exact: true }).waitFor();
  assert.equal(await main.locator("#rpScript").count(), 0);
  assert.equal(await main.locator("#rpProduction").isVisible(), true);
  assert(
    platform.calls.some(
      ([verb, path]) => verb === "GET" && path.endsWith(`${exact.id}/inputs`),
    ),
  );
  assert(!("position" in exact.input.subtitles));

  // 同一条分析只在制作全退并由用户主动选择后再报价，原制作编号不会替代分析编号。
  await main.locator("#rpProduction").click();
  const order = main.getByRole("dialog", { name: "确认制作报价" });
  await order.getByRole("button", { name: "批准并确认制作" }).click();
  await main
    .locator("#rpStatus")
    .getByText(/正在导出成片|分离人声/)
    .waitFor();
  const produced = platform.operations.at(-1);
  assert.equal(produced.analysisOperationId, exact.id);
  assert(produced.charged && produced.approved);
  const count = platform.operations.length;
  produced.refund = { state: "PENDING" };
  await page.reload();
  await main.locator("#rpHistory").click();
  const prior = history.locator(`[data-record-id="${produced.id}"]`);
  await prior.getByText(/退款处理中/).waitFor();
  assert.equal(
    await history.locator(`[data-record-id="${exact.id}"]`).count(),
    0,
  );
  assert.equal(
    await history.getByRole("button", { name: "复用分析重做" }).count(),
    0,
  );
  produced.refund = { state: "COMPLETED", refundedCredits: produced.credits };
  produced.refundCompleted = true;
  produced.retryProductionId = produced.id;
  exact.retryProductionId = produced.id;
  await history.getByRole("button", { name: "刷新记录" }).click();
  await prior.getByText("已退款", { exact: false }).waitFor();
  if (evidence)
    await page.screenshot({ path: resolve(evidence, "refund-history.png") });
  await prior.getByRole("button", { name: "复用分析重做" }).click();
  const requote = main.getByRole("button", { name: "重新获取制作报价" });
  await requote.waitFor();
  assert.equal(platform.operations.length, count);
  await requote.click();
  await order.waitFor();
  const retry = platform.operations.at(-1);
  assert.equal(platform.operations.length, count + 1);
  assert.equal(retry.analysisOperationId, exact.id);
  assert.notEqual(retry.id, produced.id);
  assert.notEqual(retry.clientRequestId, produced.clientRequestId);
  await order.getByRole("button", { name: "取消", exact: true }).click();
  assert(!retry.charged && !retry.approved);
});
