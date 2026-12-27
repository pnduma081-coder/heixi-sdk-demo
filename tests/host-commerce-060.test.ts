import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { resolveConfig } from "../server/config.ts";
import { Operations } from "../server/operations.ts";
import { Store } from "../server/store.ts";
import { commerceActions } from "../shared/commerce.ts";
import { startupSdkVersion } from "../shared/sdk-release.ts";
import { commerceToolFor, menuFor, toolsFor } from "../src/navigation.ts";
import { actor, Exchanges } from "./f067/exchanges.ts";

test("新版启动成套选择 SDK、文档和页面，旧版入口保持原目录", () => {
  const { scripts } = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  for (const [command, expected] of [
    ["dev", "0.6.0"],
    ["dev:060", "0.6.0"],
    ["dev:040", "0.4.0"],
  ]) {
    const sdkVersion = startupSdkVersion(scripts[command].split(" "));
    const started = resolveConfig({
      sdkVersion,
      env: { BLACK_RHINO_SDK_VERSION: "0.4.0" },
    });
    assert.equal(sdkVersion, expected);
    assert.equal(
      started.public.sdkScriptUrl,
      `https://cdn.heixi.com/online/merchant-sdk/${expected}/black-rhino-sdk.iife.js`,
    );
  }
  const cfg = resolveConfig({ env: { BLACK_RHINO_SDK_VERSION: "0.6.0" } });
  assert.equal(cfg.public.sdkVersion, "0.6.0");
  assert(cfg.public.sdkScriptUrl?.includes("/0.6.0/"));
  assert(cfg.public.apiDocsUrl?.endsWith("/docs/0.6.0/api.html"));
  assert.equal(resolveConfig().public.sdkVersion, "0.4.0");
  assert.throws(
    () => resolveConfig({ env: { BLACK_RHINO_SDK_VERSION: "0.5.0" } }),
    /版本/,
  );
  const old = toolsFor("0.4.0").map((t) => t.page),
    current = toolsFor("0.6.0").map((t) => t.page);
  const entries = menuFor(toolsFor("0.6.0"), "0.6.0");
  assert.deepEqual(
    entries.filter((e) => e.section === "电商视频").map((e) => e.title),
    ["爆款复刻", "带货替换", "AI 数字人", "短剧带货"],
  );
  assert.equal(toolsFor("0.6.0").filter((t) => t.group === "video").length, 3);
  assert.equal(toolsFor("0.4.0").filter((t) => t.group === "video").length, 5);
  assert.equal(commerceToolFor("video:MODEL_SELLING"), undefined);
  for (const id of [
    "creative_image",
    "video:VIRAL_REPLICATION",
    "video:COMMERCE_REPLACEMENT",
    "music_studio",
    "video:SHORT_DRAMA_COMMERCE",
    "video:DIGITAL_HUMAN",
  ]) {
    assert(current.includes(id));
    assert(!old.includes(id));
  }
  for (const id of [
    "video:MODEL_SELLING",
    "video:PRODUCT_REPLACEMENT",
    "apparel:APPAREL_TRY_ON",
    "apparel:SHOES_TRY_ON",
  ]) {
    assert(old.includes(id));
    assert(!current.includes(id));
  }
});

test("SDK 生成类批准核对用户、售价、原版本和摘要，只批准一次", async (t) => {
  const f = new Exchanges(),
    store = new Store(":memory:"),
    ops = new Operations(f.api, store);
  t.after(() => {
    store.close();
    f.done();
  });
  const user = store.user("demo-a"),
    featureCode = "CHARACTER_SHEET_IMAGE",
    id = randomUUID();
  const q = {
    quoteId: randomUUID(),
    clientRequestId: randomUUID(),
    externalUserId: actor,
    estimatedCredits: 3,
    feature: featureCode,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
    saleItems: [{ itemId: randomUUID(), credits: 3 }],
  };
  const featureConfirmation = {
    quoteId: id,
    featureCode,
    quoteVersion: 2,
    inputDigest: "b".repeat(64),
  };
  const input = { ...q, featureConfirmation };
  await assert.rejects(ops.approve(store.user("demo-b"), input), {
    status: 403,
  });
  await assert.rejects(
    ops.approve(user, {
      ...input,
      featureConfirmation: { ...featureConfirmation, inputDigest: "invalid" },
    }),
    { status: 400 },
  );
  const mismatch = {
    ...input,
    clientRequestId: randomUUID(),
    estimatedCredits: 2,
  };
  f.expect("GET", `sdk/generation-quotes/${q.quoteId}`, () => ({
    ...q,
    clientRequestId: mismatch.clientRequestId,
  }));
  await assert.rejects(ops.approve(user, mismatch), /售价已变化/);
  f.expect("GET", `sdk/generation-quotes/${q.quoteId}`, () => q);
  f.expect(
    "POST",
    `ai-features/${featureCode}/quotes/${id}/approve`,
    ({ body }) => {
      assert.deepEqual(body, {
        merchantQuoteId: q.quoteId,
        externalUserId: actor,
        estimatedCredits: 3,
        quoteVersion: 2,
        inputDigest: featureConfirmation.inputDigest,
      });
      return { approvalId: q.quoteId, extra: "only return approvalId" };
    },
  );
  assert.deepEqual(await ops.approve(user, input), { approvalId: q.quoteId });
  assert.deepEqual(await ops.approve(user, input), { approvalId: q.quoteId });
  await assert.rejects(
    ops.approve(user, {
      ...input,
      featureConfirmation: { ...featureConfirmation, quoteVersion: 3 },
    }),
    { status: 409 },
  );
});

test("纯 API 报价按用户恢复，显式确认后响应丢失只查原操作", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "rhino-060-commerce-")),
    file = join(dir, "merchant.sqlite");
  let store = new Store(file);
  const f = new Exchanges();
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
    f.done();
  });
  const user = store.user("demo-a"),
    draftId = randomUUID(),
    clientRequestId = randomUUID();
  const a = commerceActions.find(
    (a) => a.tool === "short-drama" && a.path === "drafts/{id}/videos/quote",
  );
  assert(a);
  const input = {
    id: draftId,
    clientRequestId,
    draftVersion: 2,
    resolution: "720p",
    ratio: "9:16",
  };
  const q = f.quote(
    `video-workflows/short-drama/drafts/${draftId}/videos/quote`,
    40,
    (body) =>
      assert.deepEqual(body, {
        draftVersion: 2,
        resolution: "720p",
        ratio: "9:16",
      }),
  );
  const ops = new Operations(f.api, store);
  await Promise.all([
    ops.commerce(user, a.id, input),
    ops.commerce(user, a.id, input),
  ]);
  assert.equal(store.requests(user.id)[0].status, "QUOTED");
  await assert.rejects(ops.commerce(user, a.id, { ...input, ratio: "1:1" }), {
    status: 409,
  });
  store.close();
  store = new Store(file);
  const resumed = new Operations(f.api, store);
  const terms = {
    id: q.id,
    clientRequestId,
    credits: q.credits,
    quoteVersion: q.quoteVersion,
    inputDigest: q.inputDigest,
  };
  await assert.rejects(
    resumed.commerce(store.user("demo-b"), "confirm", terms),
    { status: 404 },
  );
  await assert.rejects(
    resumed.commerce(user, "confirm", { ...terms, credits: 0 }),
    { status: 409 },
  );
  const path = `video-workflows/short-drama/operations/${q.id}`;
  f.expect("GET", path, () => ({ ...q, quoteVersion: 4 }));
  await assert.rejects(resumed.commerce(user, "confirm", terms), {
    status: 409,
  });
  f.expect("GET", path, () => q);
  f.expect("GET", `sdk/generation-quotes/${q.merchantQuoteId}`, () => ({
    quoteId: q.merchantQuoteId,
    externalUserId: actor,
    clientRequestId,
    estimatedCredits: 40,
    expiresAt: q.expiresAt,
    saleItems: [{ itemId: randomUUID(), credits: 40 }],
  }));
  f.expect("POST", `feature-operations/${q.id}/approve`, ({ body }) => {
    assert.deepEqual(body, {
      externalUserId: actor,
      merchantQuoteId: q.merchantQuoteId,
      estimatedCredits: 40,
      quoteVersion: 3,
      inputDigest: q.inputDigest,
    });
    return { approvalId: q.merchantQuoteId };
  });
  f.expect(
    "POST",
    `${path}/confirm`,
    ({ body }) => {
      assert.deepEqual(body, { quoteVersion: 3, inputDigest: q.inputDigest });
      return null;
    },
    502,
  );
  await assert.rejects(resumed.commerce(user, "confirm", terms), {
    status: 502,
  });
  const accepted = { ...q, state: "RUNNING", charged: true };
  f.expect("GET", path, () => accepted);
  // 两个标签页同时恢复同一笔不确定订单，只发送一次原单查询。
  assert.deepEqual(
    await Promise.all([
      resumed.commerce(user, "confirm", terms),
      resumed.commerce(user, "confirm", terms),
    ]),
    [accepted, accepted],
  );
  f.expect("GET", path, () => ({ ...accepted, state: "COMPLETED" }));
  assert.equal(
    (
      (await resumed.commerce(user, "status", { clientRequestId })) as {
        state: string;
      }
    ).state,
    "COMPLETED",
  );
  assert.equal(
    store.sales.quote(user.id, clientRequestId)?.estimatedCredits,
    40,
  );
});

test("电商 API 只允许登记操作，拒绝旧协议和自报用户", async (t) => {
  const f = new Exchanges(),
    store = new Store(":memory:"),
    ops = new Operations(f.api, store),
    user = store.user("demo-a");
  t.after(() => {
    store.close();
    f.done();
  });
  const id = "digital-human:GET:presets";
  await assert.rejects(
    ops.commerce(user, id, { externalUserId: "demo-user-b" }),
    { status: 400 },
  );
  await assert.rejects(
    ops.commerce(user, "/open/feature-operations/anything/approve", {}),
    { status: 400 },
  );
  await assert.rejects(
    ops.commerce(user, "digital-human:POST:presets/{id}/prepare", {
      id: "../escape",
    }),
    { status: 400 },
  );
  f.api.auth.version = "0.4.0";
  await assert.rejects(ops.commerce(user, id, {}), { status: 400 });
});
