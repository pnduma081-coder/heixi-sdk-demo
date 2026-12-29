import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { commerceInput } from "../server/commerce.ts";
import { commerceActions } from "../shared/commerce.ts";
import type { JsonObject } from "../shared/types.ts";
import { ApiError } from "../src/api.ts";
import {
  createCommerceWorkflow,
  createReplicaReader,
  readyReplicaUrl,
  replicaTrackingComplete,
} from "../src/commerce-workflow.ts";
import {
  dramaRefundText,
  settledDramaFailure,
} from "../src/drama/drama-data.ts";
import { deliveredUrl, statusText } from "../src/replica/replica-media.ts";
import {
  productionForAnalysis,
  replicaRecords,
} from "../src/replica/replica-records.ts";

const input = {
  id: randomUUID(),
  clientRequestId: randomUUID(),
  merchantQuoteId: randomUUID(),
  quoteVersion: 2,
  credits: 7,
  inputDigest: "a".repeat(64),
  state: "QUOTED",
  charged: false,
  expiresAt: new Date(Date.now() + 60000).toISOString(),
};
function fixture(
  t: { after: (cleanup: () => void) => void },
  steps: Array<[string, unknown, number?]>,
) {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "/api/commerce");
    assert.equal(new Headers(init?.headers).get("X-Demo-User"), "demo-a");
    const { operation, params } = JSON.parse(String(init?.body));
    const next = steps.shift();
    assert(next, "多余的 API 请求");
    assert.equal(operation, next[0]);
    if (operation === "confirm") {
      assert.deepEqual(params, {
        id: input.id,
        clientRequestId: input.clientRequestId,
        inputDigest: input.inputDigest,
        quoteVersion: input.quoteVersion,
        credits: input.credits,
      });
    }
    return Response.json(next[1], { status: next[2] ?? 200 });
  };
  t.after(() => {
    globalThis.fetch = original;
    assert.equal(steps.length, 0);
  });
}

test("确认响应丢失后只查原单；另一操作的回执不能用于确认或恢复", async (t) => {
  const flow = createCommerceWorkflow(
    "short-drama",
    "demo-a",
    new AbortController().signal,
  );
  const script = "short-drama:POST:scripts/quote",
    accepted = { ...input, charged: true, state: "ACCEPTED" };
  fixture(t, [
    [script, input],
    ["confirm", { error: "上游超时" }, 502],
    ["status", accepted],
    ["confirm", { ...accepted, id: randomUUID() }],
    ["status", { ...input, clientRequestId: "foreign" }],
  ]);
  const q = await flow.quote(
    "scripts/quote",
    { assetIds: ["fixture"] },
    input.clientRequestId,
  );
  assert.deepEqual(await flow.confirm(q), accepted);
  await assert.rejects(flow.confirm(q), /不一致/);
  await assert.rejects(
    flow.recover({
      id: input.clientRequestId,
      operation: script,
      body: { clientRequestId: input.clientRequestId },
      response: input,
      createdAt: "",
      status: "QUOTED",
    }),
    /不一致/,
  );
});

test("复刻解析完成只交付原操作的导出，短剧成片按 phase 和可用媒体交付", async (t) => {
  const signal = new AbortController().signal;
  const replica = createCommerceWorkflow("viral-replication", "demo-a", signal),
    drama = createCommerceWorkflow("short-drama", "demo-a", signal);
  const asset = { url: "https://media.example/delivered.mp4" };
  const exported = { id: randomUUID(), status: "READY", asset };
  const q = { ...input, path: "quote" };
  const draftVideo = { ...input, path: "drafts/{id}/videos/quote" };
  fixture(t, [
    ["viral-replication:GET:operations/{id}", { ...input, state: "COMPLETED" }],
    [
      "viral-replication:GET:{id}/generation",
      { status: "RUNNING", accepted: true },
    ],
    ["viral-replication:GET:{id}/exports", [exported]],
    [
      "short-drama:GET:videos/{id}",
      { id: input.id, phase: "READY", result: { ...asset, expired: false } },
    ],
    [
      "short-drama:GET:videos/{id}",
      { id: input.id, phase: "READY", result: { ...asset, expired: true } },
    ],
    [
      "short-drama:GET:scripts/{id}",
      { id: input.id, state: "FAILED", failureCode: "MODEL_FAILED" },
    ],
  ]);
  const seen: JsonObject[] = [];
  assert.deepEqual(await replica.follow(q, (row) => seen.push(row)), {
    ...exported,
    operationId: input.id,
  });
  assert.equal(
    seen.at(-1)?.asset && (seen.at(-1)?.asset as JsonObject).url,
    asset.url,
  );
  assert.deepEqual((await drama.follow(draftVideo)).result, {
    ...asset,
    expired: false,
  });
  await assert.rejects(drama.follow(draftVideo), /失效/);
  await assert.rejects(
    drama.follow({ ...input, path: "scripts/quote" }),
    /MODEL_FAILED/,
  );
});

test("复刻历史只为具备可用媒体的 READY 导出提供播放和下载", () => {
  const asset = { url: "https://media.example/delivered.mp4" };
  const planned = { id: input.id, state: "COMPLETED", asset };
  assert.match(statusText(planned), /规划已完成，待查询成片/);
  assert.equal(deliveredUrl(planned), "");
  const ready = { operationId: input.id, status: "READY", asset };
  assert.equal(deliveredUrl(ready), asset.url);
  assert.equal(statusText(ready), "成片已就绪");
  for (const unverified of [
    { ...ready, operationId: undefined },
    { ...ready, asset: { ...asset, expired: true } },
    { ...ready, asset: { url: "http://media.example/old.mp4" } },
    { ...ready, asset: null },
  ]) {
    assert.equal(deliveredUrl(unverified), "");
    assert.equal(statusText(unverified), "待核实可用成片");
  }
});

test("整片新报价默认保留原声，两种模式恢复旧请求时保留原始字段和冻结参数", () => {
  const quote = commerceActions.find(
    (action) => action.tool === "viral-replication" && action.path === "quote",
  );
  assert(quote);
  assert.deepEqual(quote.params.audio, { replaceSpeech: false });
  for (const [mode, recipe] of [
    ["EXACT", "direct-edit"],
    ["SIMILAR", "first-frame"],
  ]) {
    const base: JsonObject = {
      ...quote.params,
      clientRequestId: input.clientRequestId,
      mode,
      recipe,
    };
    for (const audio of [
      { voiceGender: "FEMALE", script: "旧口播" },
      { replaceSpeech: true, voiceGender: "MALE", script: "新口播" },
      { replaceSpeech: false },
    ]) {
      const body: JsonObject = { ...base, audio };
      const original: JsonObject = structuredClone(body);
      assert.deepEqual(commerceInput(quote, body).body, original);
      assert.deepEqual(body, original);
    }
    assert.throws(
      () =>
        commerceInput(quote, {
          ...base,
          audio: { replaceSpeech: false, script: "手填替换稿" },
        }),
      /移除 audio.script/,
    );
    const legacy: JsonObject = { ...base };
    delete legacy.audio;
    assert(!("audio" in commerceInput(quote, legacy).body));
    assert.throws(
      () =>
        commerceInput(quote, {
          ...base,
          audio: { replaceSpeech: false },
          subtitles: { generateNew: true },
        }),
      { status: 400 },
    );
    assert.throws(
      () =>
        commerceInput(quote, { ...base, audio: { replaceSpeech: "false" } }),
      { status: 400 },
    );
  }
});

test("复刻逐单恢复跨过早期404、READY空地址及暂空列表，保留导出阶段，接受先到的同单成片与分离提示", async () => {
  const operation = {
    ...input,
    state: "COMPLETED",
    charged: true,
    refund: { state: "NONE" },
  };
  const attempt = {
    id: randomUUID(),
    status: "PROCESSING",
    phase: "SEPARATE",
    asset: null,
  };
  const ready = {
    ...attempt,
    status: "READY",
    asset: { url: "https://media.example/original.mp4" },
    audioNotice: "BACKGROUND_SEPARATION_TIMEOUT",
  };
  const generation = (status: string) => ({ accepted: true, status });
  const responses: Array<[string, unknown]> = [];
  const reader = createReplicaReader(input, async (path, params) => {
    assert.deepEqual(params, { id: input.id });
    const step = responses.shift();
    assert(step);
    assert.equal(path, step[0]);
    if (step[1] instanceof Error) throw step[1];
    return step[1];
  });
  for (const [g, exports] of [
    [new ApiError(404, "制作子单尚未建立"), []],
    [generation("RUNNING"), [attempt]],
    [generation("READY"), [{ ...ready, asset: { url: null } }]],
    [generation("READY"), []],
    [generation("RUNNING"), [attempt]],
    [generation("RUNNING"), [ready]],
  ]) {
    responses.push(
      ["operations/{id}", operation],
      ["{id}/generation", g],
      ["{id}/exports", exports],
    );
  }
  const initial = await reader();
  assert(!replicaTrackingComplete(initial));
  const preparing = await reader();
  assert.equal(preparing.phase, "SEPARATE");
  assert(!replicaTrackingComplete(preparing));
  for (let i = 0; i < 3; i++) {
    const row = await reader();
    assert.equal(row.operationId, input.id);
    assert.equal(row.status, "READY");
    assert(!readyReplicaUrl(row));
    assert(!replicaTrackingComplete(row));
  }
  const delivered = await reader();
  assert(replicaTrackingComplete(delivered));
  assert.equal(readyReplicaUrl(delivered), ready.asset.url);
  assert.equal(delivered.audioNotice, ready.audioNotice);
  assert.equal(responses.length, 0);
});

test("复刻制作失败后继续查询原单退款，网络错误可恢复，完成依据为原单退款金额", async () => {
  const operation = { ...input, state: "COMPLETED", charged: true };
  const steps: Array<[string, unknown]> = [
    ["operations/{id}", { ...operation, refund: { state: "NONE" } }],
    ["{id}/generation", { status: "FAILED", failureCode: "GENERATION_FAILED" }],
    ["operations/{id}", new TypeError("暂时断网")],
    [
      "operations/{id}",
      { ...operation, refund: { state: "PENDING", refundedCredits: 0 } },
    ],
    [
      "operations/{id}",
      { ...operation, refund: { state: "COMPLETED", refundedCredits: 7 } },
    ],
  ];
  const reader = createReplicaReader(input, async (path, params) => {
    assert.equal(params.id, input.id);
    const step = steps.shift();
    assert(step);
    assert.equal(path, step[0]);
    if (step[1] instanceof Error) throw step[1];
    return step[1];
  });
  assert(!replicaTrackingComplete(await reader()));
  await assert.rejects(reader(), /断网/);
  const pending = await reader();
  assert.equal(pending.status, "FAILED");
  assert(!replicaTrackingComplete(pending));
  const final = await reader();
  assert(replicaTrackingComplete(final));
  assert.deepEqual(final.refund, { state: "COMPLETED", refundedCredits: 7 });
  assert.equal(steps.length, 0);
});

test("爆款解析终态只交接原稿，不查成片；待核对与退款按原操作事实呈现", async (t) => {
  const flow = createCommerceWorkflow(
    "viral-replication",
    "demo-a",
    new AbortController().signal,
  );
  const q = { ...input, path: "scripts/quote" };
  const completed = {
    ...input,
    charged: true,
    state: "COMPLETED",
    scriptReview: true,
  };
  fixture(t, [
    ["viral-replication:GET:operations/{id}", completed],
    [
      "viral-replication:GET:operations/{id}",
      { ...input, charged: true, state: "RECONCILIATION_REQUIRED" },
    ],
    [
      "viral-replication:GET:operations/{id}",
      {
        ...input,
        charged: true,
        state: "FAILED",
        refund: { state: "PENDING" },
      },
    ],
    [
      "viral-replication:GET:operations/{id}",
      {
        ...input,
        charged: true,
        state: "FAILED",
        refund: { state: "COMPLETED", refundedCredits: 7 },
      },
    ],
  ]);
  assert.deepEqual(await flow.follow(q), completed);
  await assert.rejects(flow.follow(q), /需要平台对账/);
  await assert.rejects(flow.follow(q), /正在处理原单退款/);
  await assert.rejects(flow.follow(q), /已退回 7 算力/);
});

test("创作历史不交付过期媒体；短剧退款待核对不显示已退，未知结果不解锁复制", () => {
  const result = replicaRecords(
    [],
    [
      {
        id: "creation",
        creationId: "creation",
        recordType: "CREATION",
        operationId: input.id,
        state: "COMPLETED",
        asset: { url: "https://media.example/expired.mp4", expired: true },
      },
    ],
  );
  assert.equal(result[0].url, "");
  assert.match(result[0].state, /失效/);
  assert.match(
    dramaRefundText({ state: "RECONCILIATION_REQUIRED", refundedCredits: 0 }),
    /待核对/,
  );
  assert.doesNotMatch(
    dramaRefundText({ state: "PENDING", refundedCredits: 0 }),
    /已退/,
  );
  assert.equal(
    settledDramaFailure({
      id: "fixture",
      phase: "FAILED",
      refund: { state: "COMPLETED" },
    }),
    true,
  );
  assert.equal(
    settledDramaFailure({
      id: "fixture",
      phase: "CONFIRMING",
      refund: { state: "COMPLETED" },
    }),
    false,
  );
  assert.equal(
    settledDramaFailure({
      id: "fixture",
      phase: "FAILED",
      refund: { state: "PENDING" },
    }),
    false,
  );
});

test("分析和同款新旧报价均在解析终态停下，不自动申请制作、查导出或重复计费", async (t) => {
  const flow = createCommerceWorkflow(
    "viral-replication",
    "demo-a",
    new AbortController().signal,
  );
  const a = {
    ...input,
    charged: true,
    credits: 0,
    state: "COMPLETED",
    exactStage: "ANALYSIS",
  };
  const script = {
    ...input,
    charged: true,
    credits: 0,
    state: "COMPLETED",
    scriptReview: true,
  };
  const path = "viral-replication:GET:operations/{id}";
  fixture(t, [
    [path, a],
    [path, script],
    [path, script],
    [path, { ...a, exactStage: "PRODUCTION" }],
    [path, { ...script, scriptReview: false }],
  ]);
  assert.deepEqual(await flow.follow({ ...input, path: "analyses/quote" }), a);
  for (const key of ["v2/scripts/quote", "v2/creations/{id}/scripts/quote"]) {
    assert.deepEqual(await flow.follow({ ...input, path: key }), script);
  }
  await assert.rejects(
    flow.follow({ ...input, path: "analyses/quote" }),
    /分析状态/,
  );
  await assert.rejects(
    flow.follow({ ...input, path: "v2/scripts/quote" }),
    /解析状态/,
  );
});

test("回到分析时保留同一笔制作请求，已全退的轮次不能重新确认", () => {
  const order = (
    id: string,
    day: number,
    receipt: string | null,
    source = "A",
  ) => ({
    operation: "viral-replication:POST:analyses/{id}/videos/quote",
    id,
    body: { id: source, clientRequestId: id },
    response: receipt ? { id: receipt } : null,
    createdAt: new Date(Date.UTC(2026, 11, day)).toISOString(),
    status: "QUOTED",
  });
  const refunded = order("1", 1, "B");
  const next = order("2", 2, null);
  const other = order("3", 3, "D", "X");
  assert.equal(productionForAnalysis([other], "A"), undefined);
  assert.equal(productionForAnalysis([other, refunded], "A"), refunded);
  assert.equal(productionForAnalysis([refunded, other], "A", "B"), undefined);
  assert.equal(productionForAnalysis([refunded, other, next], "A", "B"), next);
  assert.equal(productionForAnalysis([next, other, refunded], "A"), next);
});

test("商户制作请求只引用原分析和新请求号，拒绝错单、漏项和错价", async () => {
  const { verifyReplicaStage } = await import("../server/commerce.ts");
  const resolve = (path: string) => {
    const action = commerceActions.find(
      (a) =>
        a.tool === "viral-replication" &&
        a.path === path &&
        a.method === "POST",
    );
    assert(action);
    return action;
  };
  const analysis = resolve("analyses/quote"),
    production = resolve("analyses/{id}/videos/quote");
  const params = { id: randomUUID(), clientRequestId: randomUUID() };
  const item = (stageCode: string, quantity: number, unitCredits: number) => ({
    stageCode,
    quantity,
    unitCredits,
    credits: quantity * unitCredits,
  });
  const items = [
    item("RENDER", 0, 8),
    item("REFERENCE_VIDEO_INPUT", 3, 1),
    item("REPLICATE_VIDEO", 4, 1),
  ];
  const b = {
    ...input,
    exactStage: "PRODUCTION",
    analysisOperationId: params.id,
    pricingBreakdown: { items, totalCredits: 7 },
  };
  assert.deepEqual(commerceInput(production, params), {
    path: `analyses/${params.id}/videos/quote`,
    body: { clientRequestId: params.clientRequestId },
  });
  assert.doesNotThrow(() => verifyReplicaStage(production, params, b));
  for (const wrong of [
    { ...b, analysisOperationId: randomUUID() },
    { ...b, id: params.id },
    { ...b, exactStage: "ANALYSIS" },
    { ...b, credits: 6 },
    {
      ...b,
      pricingBreakdown: {
        items: [...items.slice(1), items[1]],
        totalCredits: 7,
      },
    },
    {
      ...b,
      pricingBreakdown: {
        items: [...items.slice(0, 2), { ...items[2], unitCredits: 2 }],
        totalCredits: 7,
      },
    },
    { ...b, pricingBreakdown: { items: items.slice(0, 2), totalCredits: 7 } },
  ])
    assert.throws(
      () => verifyReplicaStage(production, params, wrong),
      /分析|明细/,
    );
  assert.throws(() => verifyReplicaStage(analysis, {}, b), /阶段/);
  assert.throws(
    () => commerceInput(production, { ...params, resolution: "720p" }),
    /原分析/,
  );
  assert.throws(
    () =>
      commerceInput(analysis, {
        ...analysis.params,
        audio: { replaceSpeech: true, scriptLines: [] },
      }),
    /整稿/,
  );
  const timed = resolve("v2/scripts/quote");
  assert.throws(
    () => commerceInput(timed, { ...timed.params, audio: {} }),
    /独立口播/,
  );
  const repeat = resolve("v2/creations/{id}/scripts/quote");
  assert.throws(
    () => commerceInput(repeat, { ...params, revision: 0 }),
    /创作版本/,
  );
  assert.deepEqual(commerceInput(repeat, { ...params, revision: 4 }), {
    path: `v2/creations/${params.id}/scripts/quote`,
    body: { clientRequestId: params.clientRequestId, revision: 4 },
  });
});

test("持续查证、制作重试和待确认分析的提示不冒充成片", async () => {
  const operation = {
    ...input,
    state: "RECONCILIATION_REQUIRED",
    charged: true,
    verificationPending: true,
  };
  const read = createReplicaReader(input, async () => operation);
  const row = await read();
  assert.equal(replicaTrackingComplete(row), false);
  assert.match(statusText(row), /核实原单/);
  assert.match(
    statusText({ recovery: { retrying: true, segment: 2 } }),
    /第 2 段/,
  );
  assert.equal(
    statusText({ state: "COMPLETED", exactStage: "ANALYSIS" }),
    "待确认制作",
  );
  assert.equal(
    statusText({
      state: "COMPLETED",
      exactStage: "ANALYSIS",
      retryProductionId: "r",
    }),
    "可重新报价",
  );
});
