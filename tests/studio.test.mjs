import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import test from "node:test";
import { createHandler } from "../server/http.ts";
import { Operations } from "../server/operations.ts";
import { ResultService } from "../server/results.ts";
import { Store } from "../server/store.ts";
import { musicError } from "../shared/studio.ts";
import {
  actor,
  fixture,
  musicInput,
  sale,
  videoInput,
} from "./f072/fixture.mjs";

function setup(t) {
  const f = fixture(),
    store = new Store(":memory:"),
    ops = new Operations(f.api, store);
  const user = store.user("demo-a"),
    other = store.user("demo-b");
  const call = (name, params = {}, who = user) => ops.call(who, name, params);
  const quote = (input = musicInput) =>
    call("musicQuote", { clientRequestId: randomUUID(), input });
  t.after(() => {
    store.close();
    assert.deepEqual(f.errors, []);
  });
  return { ...f, store, ops, user, other, call, quote };
}
function consent({
  clientRequestId,
  merchantQuoteId,
  id,
  quoteVersion,
  inputDigest,
  credits,
}) {
  return {
    clientRequestId,
    merchantQuoteId,
    id,
    quoteVersion,
    inputDigest,
    credits,
  };
}
test("带货替换原片、模特和连续商品图可组合，不接受额外收费字段", async (t) => {
  const { call, videos } = setup(t);
  const sample = videoInput();
  const [video, person] = sample.materials;
  const products = videoInput([
    "PRODUCT_1",
    "PRODUCT_2",
    "PRODUCT_3",
    "PRODUCT_4",
  ]).materials;
  for (const materials of [
    [video, person],
    [video, ...products.slice(0, 3)],
    [video, person, products[0]],
  ]) {
    const body = { ...videoInput(), materials };
    const [one, two] = await Promise.all([
      call("replacementDirect", body),
      call("replacementDirect", body),
    ]);
    assert.deepEqual(one, two);
    await assert.rejects(call("replacementQuote", body), { status: 409 });
  }
  assert.equal(videos.size, 3);
  for (const materials of [
    [video],
    [person, video],
    [video, person, person],
    [video, products[1]],
    [video, ...products],
  ])
    await assert.rejects(call("replacementQuote", { ...sample, materials }), {
      status: 400,
    });
  for (const key of [
    "referenceMode",
    "generateAudio",
    "expectedMemberCredit",
    "externalUserId",
  ])
    await assert.rejects(
      call("replacementDirect", { ...sample, [key]: true }),
      { status: 400 },
    );
});
test("带货替换冻结报价、同号跨路径冲突、并发双击、零余额审计与刷新", async (t) => {
  const { call, store, user, other, count, videos } = setup(t);
  const body = videoInput();
  const { clientRequestId, quoteId, estimatedCredits } = await call(
    "replacementQuote",
    body,
  );
  const params = { clientRequestId, quoteId, estimatedCredits };
  await assert.rejects(call("video", body), { status: 409 });
  await assert.rejects(call("replacementSubmit", params, other), {
    status: 404,
  });
  await assert.rejects(
    call("replacementSubmit", { ...params, estimatedCredits: 0 }),
    { status: 409 },
  );
  const results = await Promise.all(
    [1, 2].map(() => call("replacementSubmit", params)),
  );
  assert.deepEqual(results[0], results[1]);
  assert.equal(results[0].existing, false);
  assert.deepEqual(await call("replacementSubmit", params), {
    ...results[0],
    existing: true,
  });
  assert.equal(count(/approve$/), 1);
  assert.equal(videos.size, 1);
  assert.equal(
    store.requestForUser(user.id, clientRequestId).response.submission
      .submissionNo,
    results[0].submission.submissionNo,
  );
  assert.equal(store.sales.held(user.id), 0);
  assert.equal(
    store.sales.quote(user.id, clientRequestId).estimatedCredits,
    estimatedCredits,
  );
});
test("0.4 不开放两项能力，0.6 未授权和报价后撤销均不提交", async (t) => {
  const { api, flags, call, quote, count } = setup(t);
  api.auth.version = "0.4.0";
  for (const op of [
    "replacementModels",
    "replacementDirect",
    "replacementQuote",
    "musicOptions",
    "musicHistory",
    "musicQuote",
  ])
    await assert.rejects(call(op), { status: 400 });
  await assert.rejects(api.musicTrack(actor, randomUUID(), 1), { status: 400 });
  api.auth.version = "0.6.0";
  flags.denied = true;
  for (const op of ["musicOptions", "replacementModels"])
    await assert.rejects(call(op), { status: 403 });
  flags.denied = false;
  const q = await quote();
  flags.denied = true;
  await assert.rejects(call("musicConfirm", consent(q)), { status: 403 });
  assert.equal(count(/approve$|confirm$/), 0);
});
test("配乐合同校验歌词联动、边界、枚举、乐器去重和 UUID v4", async (t) => {
  const { call, quote } = setup(t);
  for (const delta of [
    { brief: " " },
    { brief: "", title: "仅标题" },
    { title: "字".repeat(121) },
    { brief: "字".repeat(2001) },
    { voice: "male" },
    { sampleRate: 22050 },
    { bitrate: 320 },
    { version: "v7" },
    { seconds: 10 },
    { mode: "instrumental" },
    { lyrics: " " },
    { lyrics: "a".repeat(4001) },
    { lyrics: "自填", seconds: 9 },
    { lyrics: "自填", seconds: 361 },
    { lyrics: "自填", seconds: 12.3 },
    { instruments: ["a".repeat(101)] },
    { instruments: Array.from({ length: 33 }, (_, i) => String(i)) },
    { externalUserId: "user" },
  ])
    assert(musicError({ ...musicInput, ...delta }), JSON.stringify(delta));
  await assert.rejects(
    call("musicQuote", {
      input: musicInput,
      clientRequestId: "00000000-0000-1000-8000-000000000001",
    }),
    { status: 400 },
  );
  const { voice, lyrics, ...instrumental } = musicInput;
  for (const seconds of [null, 10, 360]) {
    assert(!musicError({ ...musicInput, lyrics: "自填", seconds }));
    await quote({
      ...instrumental,
      mode: "instrumental",
      seconds,
      version: "v6-mini",
    });
  }
});
test("配乐按操作和请求号恢复，换价、错用户、过期和分项不符均不批准", async (t) => {
  const { operations, sales, call, quote, other, count } = setup(t);
  const q = await quote(),
    p = consent(q),
    op = operations.get(q.id),
    price = sales.get(q.merchantQuoteId).price;
  for (const diff of [
    { id: randomUUID() },
    { merchantQuoteId: randomUUID() },
    { credits: 0 },
    { quoteVersion: 3 },
    { inputDigest: "b".repeat(64) },
  ])
    await assert.rejects(call("musicConfirm", { ...p, ...diff }), {
      status: 409,
    });
  await assert.rejects(call("musicConfirm", p, other), { status: 404 });
  await assert.rejects(call("musicStatus", { id: q.id }, other), {
    status: 404,
  });
  await assert.rejects(call("musicHistory", { externalUserId: actor }, other), {
    status: 400,
  });
  await assert.rejects(
    call("musicStatus", { id: q.id, clientRequestId: randomUUID() }),
    { status: 409 },
  );
  for (const diff of [
    { credits: 34 },
    { expiresAt: new Date(0).toISOString() },
    { inputDigest: "f".repeat(64) },
  ]) {
    Object.assign(op, diff);
    await assert.rejects(call("musicConfirm", p), { status: 409 });
    Object.assign(op, q);
  }
  price.saleItems[0].credits++;
  await assert.rejects(call("musicConfirm", p), { status: 409 });
  assert.equal(count(/approve$|confirm$/), 0);
});
test("配乐零价同样批准，确认丢包后只查原单，不能跨用户读取作品和曲目", async (t) => {
  const { flags, api, call, quote, count, other } = setup(t);
  const q = await quote({ ...musicInput, version: "v6-mini" });
  flags.lost = true;
  await assert.rejects(call("musicConfirm", consent(q)), { status: 502 });
  assert.equal((await call("musicConfirm", consent(q))).state, "COMPLETED");
  assert.equal(
    (await call("musicHistory", { clientRequestId: q.clientRequestId }))
      .items[0].id,
    q.id,
  );
  assert.equal(count(/approve$/), 1);
  assert.equal(count(/confirm$/), 1);
  await assert.rejects(call("musicWork", { id: q.id }, other), { status: 404 });
  await assert.rejects(api.musicTrack(other.externalUserId, q.id, 2), {
    status: 404,
  });
});
test("配乐有价单并发只批准一次，退款待核对不再确认", async (t) => {
  const { call, quote, count, operations, store, user } = setup(t);
  const q = await quote(),
    p = consent(q);
  const results = await Promise.all([
    call("musicConfirm", p),
    call("musicConfirm", p),
  ]);
  assert.deepEqual(results[0], results[1]);
  for (const state of ["REFUND_PENDING", "RECONCILIATION_REQUIRED", "FAILED"]) {
    operations.get(q.id).state = state;
    assert.equal((await call("musicConfirm", p)).state, state);
  }
  assert.equal(count(/approve$/), 1);
  assert.equal(count(/confirm$/), 1);
  assert.equal(store.sales.held(user.id), 0);
});
test("曲目请求拒绝非音频、空文件、过大响应及越界编号", async (t) => {
  const { api, flags } = setup(t),
    id = randomUUID();
  const track = (i = 2) => api.musicTrack(actor, id, i);
  for (const i of [0, 17, 2.5]) await assert.rejects(track(i), { status: 400 });
  for (const headers of [
    { "Content-Type": "video/mp4" },
    { "Content-Type": "text/html" },
    {
      "Content-Type": "audio/wav",
      "Content-Length": String(201 * 1024 * 1024),
    },
  ]) {
    flags.track = () => new Response("no", { headers });
    await assert.rejects(track(), { status: 502 });
  }
  flags.track = () =>
    new Response("", { headers: { "Content-Type": "audio/mpeg" } });
  await assert.rejects(new Response((await track()).stream).arrayBuffer(), {
    status: 502,
  });
});
test("带货替换 SDK 按权威总价核对，配乐统一批准与功能批准不重复调用", async (t) => {
  const { api, ops, user } = setup(t);
  let current = sale(randomUUID(), 0, "COMMERCE_REPLACEMENT");
  const seen = [];
  api.transport = async (url, init) => {
    seen.push(url.pathname);
    return Response.json({
      code: 0,
      data: init.method === "GET" ? current : { approvalId: current.quoteId },
    });
  };
  await assert.rejects(
    ops.approve(user, { ...current, estimatedCredits: 12 }),
    { status: 409 },
  );
  await assert.rejects(
    ops.approve(user, { ...current, externalUserId: "wrong" }),
    { status: 403 },
  );
  current = sale(randomUUID(), 0, "MUSIC_STUDIO");
  const featureConfirmation = {
    featureCode: current.feature,
    quoteId: randomUUID(),
    quoteVersion: 2,
    inputDigest: "c".repeat(64),
  };
  const first = await ops.approve(user, current);
  assert.deepEqual(
    await ops.approve(user, { ...current, featureConfirmation }),
    first,
  );
  assert.equal(seen.filter((v) => v.endsWith("/approve")).length, 1);
  assert(!seen.some((v) => v.endsWith("/confirm")));
});

test("带货替换受理响应丢失后按原请求号找回 GS，刷新和重放均不重复提交", async (t) => {
  const { call, flags, count, other } = setup(t);
  flags.lost = true;
  const body = videoInput();
  await assert.rejects(call("replacementDirect", body), { status: 502 });
  await assert.rejects(call("replacementDirect", body), { status: 409 });
  const params = { clientRequestId: body.clientRequestId };
  await assert.rejects(call("replacementRecover", params, other), {
    status: 404,
  });
  const recovered = await call("replacementRecover", params);
  assert.match(recovered.submission.submissionNo, /^GS/);
  assert.deepEqual(await call("replacementDirect", body), recovered);
  assert.equal(count(/^POST video-workflows$/), 1);
});

async function submitVideo(call, mode, input = videoInput()) {
  if (mode === "direct") return call("replacementDirect", input);
  const { clientRequestId, quoteId, estimatedCredits } = await call(
    "replacementQuote",
    input,
  );
  return call("replacementSubmit", {
    clientRequestId,
    quoteId,
    estimatedCredits,
  });
}

for (const mode of ["direct", "quote"]) {
  test(`带货替换 ${mode} 严格校验受理类型、功能、计时、失败阶段和响应状态码`, async (t) => {
    const { call, flags, store, user, api } = setup(t);
    const target = (path) =>
      mode === "direct" ? path === "video-workflows" : path.endsWith("/submit");
    for (const update of [
      { kind: "DESIGN_JOB" },
      { kind: "COMMERCE_REPLACEMENT" },
      { contextKey: "PRODUCT_REPLACE" },
      { contextKey: undefined },
      { generationTiming: { status: "IN_PROGRESS" } },
      { stage: undefined },
      { clientRequestId: randomUUID() },
      { failure: { code: "FAILED", message: "error", failureStage: 1 } },
    ]) {
      const input = videoInput();
      flags.mutate = (path, data) =>
        target(path)
          ? { ...data, submission: { ...data.submission, ...update } }
          : data;
      await assert.rejects(submitVideo(call, mode, input), (e) =>
        [502, 409].includes(e.status),
      );
      assert.equal(
        store.requestForUser(user.id, input.clientRequestId).status,
        "UNCONFIRMED",
      );
    }
    flags.mutate = (path, data) =>
      target(path) ? { submission: data.submission } : data;
    await assert.rejects(submitVideo(call, mode), { status: 502 });
    flags.mutate = (path, data) =>
      target(path)
        ? {
            ...data,
            submission: {
              ...data.submission,
              status: "FAILED",
              failure: {
                code: "FAIL",
                message: "合成失败",
                failureStage: "PREPARING",
              },
              generationTiming: {
                ...data.submission.generationTiming,
                status: "COMPLETE",
                durationMs: 0,
              },
            },
          }
        : data;
    const ok = await submitVideo(call, mode);
    assert.equal(ok.submission.failure.failureStage, "PREPARING");
    assert.equal(ok.submission.generationTiming.durationMs, 0);
    const transport = api.transport;
    api.transport = async (...args) => {
      const response = await transport(...args);
      return response.status === 202
        ? Response.json(await response.json(), { status: 200 })
        : response;
    };
    await assert.rejects(submitVideo(call, mode), { status: 502 });
  });
}
test("带货替换校验目录和本用户素材的类型、链接与有效期，不允许更换已授权版本", async (t) => {
  const { call, assets, count } = setup(t);
  for (const change of [
    { ratio: "16:9" },
    { duration: "10" },
    { resolution: "4k" },
    { parameterSchemaVersion: "advanced" },
    { platform: "INVALID" },
  ]) {
    await assert.rejects(
      call("replacementDirect", { ...videoInput(), ...change }),
      (e) => [400, 409].includes(e.status),
    );
  }
  const make = () => videoInput(["REFERENCE_VIDEO", "PRODUCT_1"]);
  const foreign = make();
  foreign.materials[1].assetId = randomUUID();
  await assert.rejects(call("replacementQuote", foreign), { status: 404 });
  const asset = assets.get(make().materials[1].assetId);
  for (const change of [
    { url: "https://media.example.test/other" },
    { contentType: "video/mp4" },
    { expiresAt: new Date(0).toISOString() },
  ]) {
    assets.set(asset.assetId, { ...asset, ...change });
    await assert.rejects(call("replacementDirect", make()), { status: 409 });
  }
  assert.equal(count(/^POST /), 0);
});
test("带货替换丢失报价提交回执，错误功能不可恢复，原单重复查询与退款均不再提交", async (t) => {
  const { call, flags, count, other } = setup(t);
  const input = videoInput(),
    clientRequestId = input.clientRequestId;
  flags.lost = true;
  await assert.rejects(submitVideo(call, "quote", input), { status: 502 });
  flags.mutate = (path, data) =>
    path.endsWith("recoverable")
      ? {
          items: data.items.map((r) => ({ ...r, contextKey: "TEXT_TO_VIDEO" })),
        }
      : data;
  await assert.rejects(call("replacementRecover", { clientRequestId }), {
    status: 404,
  });
  flags.mutate = undefined;
  const receipt = await call("replacementRecover", { clientRequestId });
  assert(receipt.existing);
  const status = {
    clientRequestId,
    submissionNo: receipt.submission.submissionNo,
  };
  for (const state of [
    "ACCEPTED",
    "PREPARING",
    "QUEUED",
    "RUNNING",
    "REFUND_PENDING",
    "MANUAL_REVIEW",
    "FAILED",
  ]) {
    flags.videoState = state;
    const data = await call("replacementStatus", status);
    assert.equal(data.terminal, state === "FAILED");
    if (data.terminal) assert.equal(data.credits.net, 0);
  }
  await assert.rejects(call("replacementStatus", status, other), {
    status: 404,
  });
  await assert.rejects(
    call("replacementStatus", { ...status, clientRequestId: randomUUID() }),
    { status: 409 },
  );
  flags.mutate = (path, data) =>
    path.startsWith("generations/") ? { ...data, kind: "DESIGN_JOB" } : data;
  await assert.rejects(call("replacementStatus", status), { status: 409 });
  assert.equal(count(/approve$/), 1);
  assert.equal(count(/submit$/), 1);
});
test("配乐查价缺失、改价、确认回执串单时不继续，丢包只按原操作恢复", async (t) => {
  const { call, flags, count, quote, store, user } = setup(t);
  const q = await quote();
  for (const memberUnitCredit of [null, q.credits + 1]) {
    flags.mutate = (path, data) =>
      path.endsWith("options")
        ? {
            ...data,
            prices: {
              ...data.prices,
              variants: [{ parameterValue: "v6", memberUnitCredit }],
            },
          }
        : data;
    await assert.rejects(call("musicConfirm", consent(q)), { status: 409 });
    if (memberUnitCredit === null)
      await assert.rejects(quote(), { status: 409 });
  }
  assert.equal(count(/approve$/), 0);
  flags.mutate = (path, data) =>
    path.endsWith("/confirm")
      ? { ...data, merchantQuoteId: randomUUID() }
      : data;
  await assert.rejects(call("musicConfirm", consent(q)), { status: 409 });
  assert.equal(
    store.requestForUser(user.id, q.clientRequestId).status,
    "UNCONFIRMED",
  );
  const current = await call("musicStatus", {
    id: q.id,
    clientRequestId: q.clientRequestId,
  });
  assert(current.charged);
  assert.equal(
    store.requestForUser(user.id, q.clientRequestId).status,
    "ACCEPTED",
  );
  assert.equal(count(/confirm$/), 1);
  assert.equal(count(/^POST generation-quotes/), 0);
});
test("配乐作品、历史和原操作校验状态、曲目位置、格式及退款结构", async (t) => {
  const { call, flags, quote, operations, works } = setup(t);
  const q = await quote();
  await call("musicConfirm", consent(q));
  const work = works.get(q.id),
    params = { id: q.id, clientRequestId: q.clientRequestId };
  const original = work.tracks;
  for (const tracks of [
    [original[0], original[0]],
    [{ ...original[0], position: 17 }],
    [{ ...original[0], format: "aac" }],
  ]) {
    work.tracks = tracks;
    await assert.rejects(call("musicWork", params), { status: 502 });
    await assert.rejects(call("musicHistory"), { status: 502 });
  }
  work.tracks = [original[2]];
  assert.equal((await call("musicWork", params)).tracks[0].position, 9);
  for (const state of [
    "ACCEPTED",
    "RUNNING",
    "COMPLETED",
    "REFUND_PENDING",
    "RECONCILIATION_REQUIRED",
  ]) {
    operations.get(q.id).state = state;
    assert.equal((await call("musicStatus", params)).state, state);
  }
  for (const diff of [
    { refund: null },
    { quantity: 2 },
    { state: "VIDEO_WORKFLOW" },
    { unit: undefined },
  ]) {
    flags.mutate = (_path, data) => ({ ...data, ...diff });
    await assert.rejects(call("musicStatus", params), { status: 502 });
  }
});

function settlementEvent(price, ref, refund = false) {
  const { itemId, credits } = price.saleItems[0];
  return {
    eventVersion: "merchant-events/v1",
    eventId: randomUUID(),
    externalUserId: actor,
    occurredAt: new Date().toISOString(),
    eventType: refund ? "credits.sale_refunded" : "credits.sale_debited",
    data: {
      ...ref,
      quoteId: price.quoteId,
      clientRequestId: price.clientRequestId,
      itemId,
      amount: credits,
      settlementId: `sale:${itemId}:${refund ? "refund" : "debit"}`,
      ...(refund ? { originalDebitId: `sale:${itemId}:debit` } : {}),
    },
  };
}
test("配乐单曲按次结算、全部失败原单退款及带货替换分项事件，错操作拦截且乱序重投幂等", async (t) => {
  const { flags, store, user, quote, call, works } = setup(t);
  const ledger = store.sales;
  for (const failed of [false, true]) {
    flags.failed = failed;
    const q = await quote();
    const current = await call("musicConfirm", consent(q));
    const price = ledger.quote(user.id, q.clientRequestId);
    const ref = { auxiliaryOperationId: q.id };
    assert.throws(
      () =>
        ledger.receive(
          settlementEvent(price, { auxiliaryOperationId: randomUUID() }),
        ),
      { status: 409 },
    );
    const debit = settlementEvent(price, ref);
    if (failed) {
      assert.equal(current.refund.state, "COMPLETED");
      assert.equal(current.refund.refundedCredits, q.credits);
      const refund = settlementEvent(price, ref, true);
      ledger.receive(refund);
      ledger.receive(refund);
      assert.equal(ledger.pending(user.id).length, 1);
    } else {
      const work = works.get(q.id);
      work.tracks = work.tracks.slice(-1);
      assert.equal(
        (await call("musicWork", { id: q.id })).credits,
        price.estimatedCredits,
      );
    }
    ledger.receive(debit);
    ledger.receive(debit);
    ledger.receive({ ...debit, eventId: randomUUID() });
    assert.equal(ledger.pending(user.id).length, 0);
    const rows = ledger
      .records(user.id)
      .filter((r) => r.quoteId === price.quoteId);
    assert.equal(rows.length, failed ? 2 : 1);
    assert(
      rows.every((r) => r.status === "RECORDED" && r.amount === q.credits),
    );
  }
  const video = await submitVideo(call, "quote");
  const price = ledger.quote(user.id, video.submission.clientRequestId);
  assert.throws(
    () =>
      ledger.receive(
        settlementEvent(price, { auxiliaryOperationId: randomUUID() }),
      ),
    { status: 409 },
  );
  for (const refund of [false, true]) {
    const e = settlementEvent(price, { taskNo: "task-video" }, refund);
    ledger.receive(e);
    ledger.receive(e);
  }
  assert.equal(ledger.records(user.id).length, 5);
  assert.equal(ledger.records("demo-b").length, 0);
  assert.equal(store.user(user.id).credits, user.credits);
});

test("本机签名回调核对配乐扣退与视频终态，拒绝错误签名，重复投递只保存一次", async (t) => {
  const { store, ops, user, api, flags, quote, call } = setup(t);
  flags.failed = true;
  const q = await quote();
  await call("musicConfirm", consent(q));
  const { submission } = await submitVideo(call, "quote");
  const video = await call("replacementStatus", {
    clientRequestId: submission.clientRequestId,
    submissionNo: submission.submissionNo,
  });
  const keyId = randomUUID(),
    secret = `whsec_${randomBytes(32).toString("base64url")}`;
  api.transport = async (url, init) => {
    assert.match(
      url.pathname,
      /^\/api\/v1\/open\/webhooks\/(credits|generation)\/signing-key$/,
    );
    assert.equal(JSON.parse(init.body).keyId, keyId);
    return Response.json({ code: 0, data: { keyId, secret } });
  };
  let archiveCount = 0;
  const results = new ResultService(store, api, {
    save: async (url) => {
      assert.equal(url, video.tasks[0].results[0].url);
      archiveCount++;
      return {
        id: "f".repeat(64),
        name: "synthetic.mp4",
        contentType: "video/mp4",
        bytes: 1024,
      };
    },
  });
  const handler = createHandler(
    {
      apiOrigin: api.apiOrigin,
      apiKey: api.key,
      public: { hostOrigin: "https://host.invalid" },
    },
    store,
    api,
    ops,
    results,
  );
  const server = createServer((req, res) => {
    void handler(req, res);
  });
  await new Promise((resolve, reject) =>
    server.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  t.after(() => new Promise((resolve) => server.close(resolve)));
  async function post(event, badSignature = false) {
    const raw = JSON.stringify(event),
      time = String(Math.floor(Date.now() / 1000)),
      deliveryId = randomUUID();
    const signature = createHmac("sha256", badSignature ? "incorrect" : secret)
      .update(`${time}.${keyId}.${deliveryId}.${event.eventId}.${raw}`)
      .digest("hex");
    const topic =
      event.eventType === "generation.finished" ? "generation" : "credits";
    const result = await fetch(
      `http://127.0.0.1:${server.address().port}/webhooks/${topic}`,
      {
        method: "POST",
        body: raw,
        redirect: "error",
        headers: {
          "x-black-rhino-timestamp": time,
          "x-black-rhino-key-id": keyId,
          "x-black-rhino-event-id": event.eventId,
          "x-black-rhino-delivery-id": deliveryId,
          "x-black-rhino-signature": `v1=${signature}`,
        },
      },
    );
    return result.status;
  }
  const price = store.sales.quote(user.id, q.clientRequestId);
  const debit = settlementEvent(price, { auxiliaryOperationId: q.id });
  assert.equal(await post(debit, true), 401);
  assert.equal(store.sales.records(user.id).length, 0);
  for (const event of [
    debit,
    settlementEvent(price, { auxiliaryOperationId: q.id }, true),
    settlementEvent(store.sales.quote(user.id, submission.clientRequestId), {
      taskNo: video.tasks[0].taskNo,
    }),
    {
      ...debit,
      eventId: randomUUID(),
      eventType: "generation.finished",
      data: { ...video, requestChannel: "API" },
    },
  ]) {
    assert.equal(await post(event), 200);
    assert.equal(await post(event), 200);
  }
  assert.equal(archiveCount, 1);
  assert.equal(store.results(user.id).length, 1);
  assert.equal(store.results(user.id)[0].submissionNo, submission.submissionNo);
  assert.equal(store.sales.records(user.id).length, 3);
});

test("正式目录的分析费支持缺省、零和正整数，拒绝 null、负数、非整数、越界和浏览器自报价", async (t) => {
  const { call, flags, count } = setup(t);
  const rows = await call("replacementModels");
  assert.deepEqual(
    rows.map((row) => row.analysisCredit),
    [0, 4, undefined],
  );
  for (const value of [null, -1, "0", 0.1, 2147483648]) {
    flags.mutate = (_path, items) => [{ ...items[0], analysisCredit: value }];
    await assert.rejects(call("replacementModels"), { status: 502 });
  }
  flags.mutate = undefined;
  await assert.rejects(
    call("replacementQuote", { ...videoInput(), analysisCredit: 0 }),
    { status: 400 },
  );
  assert.equal(count(/^POST /), 0);
});

test("SDK 带货替换只批准整单，零分析费及正价均不另行收费，防止并发串价", async (t) => {
  const { api, ops, user, store } = setup(t);
  for (const analysis of [0, 4]) {
    const q = sale(randomUUID(), 23 + analysis, "COMMERCE_REPLACEMENT");
    q.saleItems = [
      { itemId: randomUUID(), credits: 23 },
      { itemId: randomUUID(), credits: analysis },
    ];
    const requests = [];
    api.transport = async (url, init) => {
      requests.push(url.pathname);
      if (init.method === "POST")
        assert.deepEqual(JSON.parse(init.body), {
          clientRequestId: q.clientRequestId,
          externalUserId: actor,
          estimatedCredits: 23 + analysis,
        });
      return Response.json({
        code: 0,
        data: init.method === "GET" ? q : { approvalId: q.quoteId },
      });
    };
    const one = ops.approve(user, q),
      two = ops.approve(user, q);
    await assert.rejects(
      ops.approve(user, { ...q, estimatedCredits: q.estimatedCredits + 1 }),
      { status: 409 },
    );
    const results = await Promise.all([one, two]);
    assert.deepEqual(results[0], results[1]);
    assert.deepEqual(
      await new Operations(api, store).approve(user, q),
      results[0],
    );
    assert.deepEqual(requests, [
      `/api/v1/open/sdk/generation-quotes/${q.quoteId}`,
      `/api/v1/open/sdk/generation-quotes/${q.quoteId}/approve`,
    ]);
    assert.deepEqual(
      store.sales.quote(user.id, q.clientRequestId).saleItems,
      q.saleItems,
    );
  }
});

test("带货替换兼容仅生成音频的模型和旧模型，目录能力不进入报价或直接生成请求", async (t) => {
  const { call, flags, count } = setup(t);
  const audio = {
    supportsAudio: true,
    audioCapabilities: {
      version: 1,
      generatedAudio: { supported: true, defaultValue: false },
    },
    generationModes: ["reference", "extend"],
  };
  flags.mutate = (path, rows) => {
    if (path === "models") Object.assign(rows[0].capabilities.video, audio);
    return rows;
  };
  const rows = await call("replacementModels");
  for (const [key, value] of Object.entries(audio)) {
    assert.deepEqual(rows[0].capabilities.video[key], value);
    assert.equal(rows[1].capabilities.video[key], undefined);
  }
  flags.inspect = (path, body) => {
    const input = path === "generation-quotes" ? body.input : body;
    if (!input) return;
    for (const key of [...Object.keys(audio), "generateAudio"])
      assert(!Object.hasOwn(input, key));
  };
  await call("replacementQuote", videoInput());
  await call("replacementDirect", videoInput());
  assert.equal(count(/^POST generation-quotes$/), 1);
  assert.equal(count(/^POST video-workflows$/), 1);
});

test("带货替换按 0.6.0 合同校验参考音频、双音频能力和视频规格", async (t) => {
  const { call, flags, count } = setup(t);
  const base = {
    minDurationSeconds: 1.8,
    maxDurationSeconds: 15,
    maxTotalDurationSeconds: 15,
    formats: ["mp3", "wav"],
    allowedModes: ["reference", "edit"],
    maxItems: 3,
    maxFileBytes: 52428800,
    visualRequirement: "IMAGE",
    audioOnly: "UNSUPPORTED",
    combinedAudioVideoMaxDurationSeconds: 15,
  };
  const extras = {
    audioCapabilities: { version: 1, referenceAudio: base },
    supportsReferenceAudio: true,
    maxInputAudios: 3,
    maxInputVideos: 3,
    referenceVideoMinSeconds: 1.8,
    referenceVideoMaxSeconds: 15,
    generationModes: [
      "text-to-video",
      "reference",
      "edit",
      "first-frame",
      "first-last",
    ],
  };
  const inject = (delta) => {
    flags.mutate = (path, items) => {
      if (path !== "models") return items;
      Object.assign(items[0].capabilities.video, extras, delta);
      return items;
    };
  };
  const audio = (changes) => ({
    audioCapabilities: { version: 1, referenceAudio: { ...base, ...changes } },
  });
  for (const change of [
    {},
    {
      supportsAudio: true,
      maxInputAudios: 100,
      generationModes: ["extend", "future-mode"],
      audioCapabilities: {
        version: 1,
        generatedAudio: { supported: true },
        referenceAudio: {
          ...base,
          allowedModes: [
            "text-to-video",
            "first-frame",
            "first-last",
            "extend",
          ],
          audioOnly: "UNCONFIRMED",
          maxItems: 100,
          maxFileBytes: 1073741824,
          combinedAudioVideoMaxDurationSeconds: 7200,
        },
      },
    },
    audio({
      combinedAudioVideoMaxDurationSeconds: undefined,
      visualRequirement: "NONE",
      audioOnly: "SUPPORTED",
    }),
    audio({ visualRequirement: "IMAGE_OR_VIDEO", allowedModes: ["reference"] }),
  ]) {
    inject(change);
    const rows = await call("replacementModels");
    assert.equal(rows[0].capabilities.video.referenceVideoMinSeconds, 1.8);
    assert.equal(
      rows[0].capabilities.video.audioCapabilities.referenceAudio
        .minDurationSeconds,
      1.8,
    );
    assert.deepEqual(rows[0].capabilities.video.durations, ["7"]);
    assert.equal(rows[0].analysisCredit, 0);
    assert.equal(rows[1].capabilities.video.maxInputAudios, undefined);
  }
  for (const delta of [
    { unexpected: "not allowed" },
    { durations: undefined },
    { ratios: [false] },
    { supportsAudio: false },
    { supportsReferenceAudio: false },
    { supportsReferenceAudio: "yes" },
    { maxInputAudios: 0 },
    { maxInputAudios: 101 },
    { maxInputAudios: 1.5 },
    { maxInputVideos: -1 },
    { referenceVideoMinSeconds: "1.8" },
    { referenceVideoMaxSeconds: -1 },
    { generationModes: [false] },
    { audioCapabilities: { version: 1 } },
    { audioCapabilities: { generatedAudio: { supported: true } } },
    { audioCapabilities: { version: 1, generatedAudio: {} } },
    { audioCapabilities: { version: 1, generatedAudio: { supported: false } } },
    {
      audioCapabilities: {
        version: 1,
        generatedAudio: { supported: true, defaultValue: 1 },
      },
    },
    {
      audioCapabilities: {
        version: 1,
        generatedAudio: { supported: true, unexpected: true },
        referenceAudio: base,
      },
    },
    { audioCapabilities: { version: 2, referenceAudio: base } },
    {
      audioCapabilities: { version: 1, referenceAudio: base, unexpected: true },
    },
    audio({ unexpected: true }),
    audio({ formats: [] }),
    audio({ formats: ["mp3", "mp3"] }),
    audio({ formats: [1] }),
    audio({ maxItems: 101 }),
    audio({ maxItems: -1 }),
    audio({ minDurationSeconds: 0 }),
    audio({ maxDurationSeconds: 3601 }),
    audio({ maxTotalDurationSeconds: 3601 }),
    audio({ combinedAudioVideoMaxDurationSeconds: 7201 }),
    audio({ combinedAudioVideoMaxDurationSeconds: "15" }),
    audio({ maxFileBytes: 1073741825 }),
    audio({ maxFileBytes: undefined }),
    audio({ allowedModes: [] }),
    audio({ allowedModes: ["unknown"] }),
    audio({ audioOnly: "UNKNOWN" }),
    audio({ visualRequirement: "INVALID" }),
  ]) {
    inject(delta);
    await assert.rejects(call("replacementModels"), { status: 502 });
  }
  assert.equal(count(/^POST /), 0);
});
