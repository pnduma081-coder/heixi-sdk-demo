import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import test from "node:test";
import { object } from "../server/errors.ts";
import { createHandler } from "../server/http.ts";
import { MerchantClient } from "../server/merchant.ts";
import { Operations } from "../server/operations.ts";
import { ResultService } from "../server/results.ts";
import { Store } from "../server/store.ts";
import type { JsonObject, MerchantEvent } from "../shared/types.ts";
import { createSdkOptions } from "../src/sdk.ts";
import { actor, Exchanges, origin } from "./f067/exchanges.ts";

test("0.6 SDK 宿主回调走兼容批准桥，核对冻结售价，仅返回 approvalId", async (t) => {
  const f = new Exchanges(),
    store = new Store(":memory:");
  const ops = new Operations(f.api, store);
  t.after(() => {
    store.close();
    f.done();
  });
  const q = {
    quoteId: randomUUID(),
    clientRequestId: randomUUID(),
    externalUserId: actor,
    estimatedCredits: 12,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
    saleItems: [{ itemId: randomUUID(), credits: 12 }],
  };
  const path = `sdk/generation-quotes/${q.quoteId}`;
  f.expect("GET", path, () => q);
  f.expect("POST", `${path}/approve`, ({ body }) => {
    assert.deepEqual(body, {
      externalUserId: actor,
      clientRequestId: q.clientRequestId,
      estimatedCredits: 12,
    });
    return { approvalId: q.quoteId };
  });
  t.mock.method(
    globalThis,
    "fetch",
    async (input: string, init: RequestInit) => {
      assert.equal(input, "/api/sdk/approve");
      assert.equal(new Headers(init.headers).get("x-demo-user"), "demo-a");
      return Response.json(
        await ops.approve(store.user("demo-a"), JSON.parse(String(init.body))),
      );
    },
  );
  const opts = createSdkOptions("demo-a", {
    onRefresh() {},
    onError() {},
    onRecharge() {},
  });
  const decision = await opts.onBeforeGenerate(
    {
      ...q,
      featureConfirmation: {
        quoteId: randomUUID(),
        quoteVersion: 3,
        inputDigest: "a".repeat(64),
        featureCode: "VIRAL_REPLICATION_PLANNING",
      },
    },
    new AbortController().signal,
  );
  assert.deepEqual(decision, { approvalId: q.quoteId });
  assert.equal(
    store.sales.quote("demo-a", q.clientRequestId)?.estimatedCredits,
    12,
  );
  assert.equal(store.sales.quote("demo-b", q.clientRequestId), undefined);
});

test("0.6 API 原报价重确认、双用户隔离，HTTP 售价扣退和整片回调重投只记录一次", async (t) => {
  const store = new Store(":memory:"),
    operationId = randomUUID(),
    quoteId = randomUUID(),
    itemId = randomUUID(),
    requestId = randomUUID();
  t.after(() => store.close());
  const q = {
    id: operationId,
    clientRequestId: requestId,
    merchantQuoteId: quoteId,
    credits: 12,
    quoteVersion: 3,
    inputDigest: "b".repeat(64),
  };
  const frozen = { quoteVersion: q.quoteVersion, inputDigest: q.inputDigest };
  const sale = {
    quoteId,
    clientRequestId: requestId,
    itemId,
    auxiliaryOperationId: operationId,
    amount: 12,
  };
  const events: MerchantEvent[] = [];
  const emit = (eventType: string, data: JsonObject) =>
    events.push({
      eventId: randomUUID(),
      eventType,
      eventVersion: "merchant-events/v1",
      externalUserId: actor,
      occurredAt: new Date().toISOString(),
      data,
    });
  const keyId = randomUUID(),
    signingKey = `whsec_${randomBytes(32).toString("base64url")}`;
  let approved = false,
    submitted = false;
  const ok = (data: unknown, status = 200) =>
    Response.json({ code: 0, data }, { status });
  const reject = (status: number) =>
    Response.json({ code: status * 100, data: null }, { status });
  const tool = "viral-replication",
    base = `/api/v1/open/video-workflows/${tool}`;
  const api = new MerchantClient(
    origin,
    "fixture-key",
    async (input, init) => {
      const url = new URL(String(input)),
        path = url.pathname;
      assert.equal(url.origin, origin);
      assert.equal(
        new Headers(init?.headers).get("X-Merchant-Version"),
        "0.6.0",
      );
      if (
        /^\/api\/v1\/open\/webhooks\/(credits|generation)\/signing-key$/.test(
          path,
        )
      )
        return ok({ keyId, secret: signingKey });
      const body = init?.body && JSON.parse(String(init.body));
      const user =
        url.searchParams.get("externalUserId") ?? body?.externalUserId;
      if (path === `${base}/history`)
        return ok({
          items:
            user === actor && submitted
              ? [
                  {
                    id: operationId,
                    state: "RUNNING",
                    credits: 12,
                    refundCompleted: false,
                    createdAt: new Date().toISOString(),
                  },
                ]
              : [],
          nextCursor: null,
        });
      if (path === `${base}/finished`)
        return ok({ items: [], nextCursor: null }); // 当前单尚在制作，随后走失败退款。
      if (user !== actor) return reject(404);
      if (
        path === `${base}/operations/${operationId}` &&
        init?.method === "GET"
      )
        return ok({ ...q, state: submitted ? "RUNNING" : "QUOTED" });
      if (path === `/api/v1/open/feature-operations/${operationId}/approve`) {
        assert.deepEqual(body, {
          externalUserId: actor,
          merchantQuoteId: quoteId,
          estimatedCredits: 12,
          ...frozen,
        });
        approved = true;
        return ok({ approvalId: quoteId });
      }
      if (path === `${base}/operations/${operationId}/confirm`) {
        if (
          !approved ||
          body.quoteVersion !== q.quoteVersion ||
          body.inputDigest !== q.inputDigest
        )
          return reject(409);
        if (!submitted)
          emit("credits.sale_debited", {
            ...sale,
            settlementId: `sale:${itemId}:debit`,
          });
        submitted = true;
        return ok({ ...q, state: "ACCEPTED" }, 202);
      }
      throw new Error("fixture route unavailable");
    },
    { version: "0.6.0", accessKey: `ak-${"a".repeat(32)}` },
  );
  const service = new ResultService(store, api, {
    save: async () => assert.fail("终态通知不带可下载成片"),
  });
  const handler = createHandler(
    {
      apiOrigin: origin,
      apiKey: api.key,
      dataDir: ":memory:",
      public: {
        apiReady: true,
        sdkReady: false,
        callbacksReady: true,
        missing: [],
        sdkApiOrigin: origin,
        hostOrigin: "https://merchant.f067.test",
      },
    },
    store,
    api,
    new Operations(api, store),
    service,
  );
  const server = createServer((req, res) => {
    void handler(req, res);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(
    () =>
      new Promise<void>((done, reject) =>
        server.close((err) => (err ? reject(err) : done())),
      ),
  );
  const address = server.address();
  assert(address && typeof address === "object");
  const receiver = `http://127.0.0.1:${address.port}`;
  async function deliver(event: MerchantEvent) {
    const raw = JSON.stringify(event),
      time = String(Math.floor(Date.now() / 1000)),
      deliveryId = randomUUID();
    const proof = createHmac("sha256", signingKey)
      .update(`${time}.${keyId}.${deliveryId}.${event.eventId}.${raw}`)
      .digest("hex");
    const topic =
      event.eventType === "generation.finished" ? "generation" : "credits";
    const response = await fetch(`${receiver}/webhooks/${topic}`, {
      method: "POST",
      body: raw,
      headers: {
        "x-black-rhino-timestamp": time,
        "x-black-rhino-key-id": keyId,
        "x-black-rhino-event-id": event.eventId,
        "x-black-rhino-delivery-id": deliveryId,
        "x-black-rhino-signature": `v1=${proof}`,
      },
    });
    return response.status;
  }
  // 结算用例从已取得的权威售价分项开始，不根据总价推算 itemId。
  store.sales.freezeAudit(store.user("demo-a"), {
    quoteId,
    clientRequestId: requestId,
    externalUserId: actor,
    estimatedCredits: 12,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
    saleItems: [{ itemId, credits: 12 }],
  });
  const confirm = (params: JsonObject = frozen) =>
    api.videoWorkflow(
      tool,
      `operations/${operationId}/confirm`,
      actor,
      "POST",
      params,
    );
  await assert.rejects(confirm(), { status: 409 });
  assert.equal(events.length, 0);
  await api.request(`/open/feature-operations/${operationId}/approve`, actor, {
    body: { merchantQuoteId: quoteId, estimatedCredits: 12, ...frozen },
  });
  await assert.rejects(confirm({ ...frozen, quoteVersion: 2 }), {
    status: 409,
  });
  assert.equal(events.length, 0);
  await Promise.all([confirm(), confirm()]);
  assert.equal(events.length, 1);
  const other = "demo-user-b";
  await assert.rejects(
    api.videoWorkflow(tool, `operations/${operationId}`, other),
    { status: 404 },
  );
  const ownHistory = object(
    await api.videoWorkflow(tool, "history", actor),
  ).items;
  assert(Array.isArray(ownHistory) && ownHistory[0].id === operationId);
  assert.deepEqual(
    object(await api.videoWorkflow(tool, "history", other)).items,
    [],
  );
  assert.deepEqual(
    object(await api.videoWorkflow(tool, "finished", other)).items,
    [],
  );
  emit("credits.sale_refunded", {
    ...sale,
    settlementId: `sale:${itemId}:refund`,
    originalDebitId: `sale:${itemId}:debit`,
  });
  emit("generation.finished", {
    kind: "ORDER_VIDEO",
    clientRequestId: requestId,
    operationId,
    requestChannel: "API",
    featureCode: "VIRAL_REPLICATION_PLANNING",
    status: "FAILED",
  });
  for (const event of events) {
    assert.equal(await deliver(event), 200);
    assert.equal(await deliver(event), 200);
  }
  assert.equal(await deliver({ ...events[0], eventId: randomUUID() }), 200);
  assert.equal(
    await deliver({
      ...events[2],
      data: { ...events[2].data, status: "COMPLETED" },
    }),
    409,
  );
  const rows = store.sales.records("demo-a");
  assert.deepEqual(
    rows.map((r) => [r.kind, r.amount, r.status]),
    [
      ["SALE_REFUND", 12, "RECORDED"],
      ["SALE_DEBIT", 12, "RECORDED"],
    ],
  );
  assert.deepEqual(store.sales.records("demo-b"), []);
  const results = store.results("demo-a");
  assert.equal(results.length, 1);
  assert.equal(results[0].payload.operationId, operationId);
  assert.equal(results[0].status, "FAILED");
  assert.deepEqual(store.results("demo-b"), []);
  assert.equal(results[0].reference, operationId);
  assert.equal(results[0].submissionNo, "");
  // 旧记录保存的是 eventId。平台用新的通知 ID 投递同一业务结果时仍只展示一次。
  store.db
    .prepare("UPDATE results SET reference=? WHERE id=?")
    .run(events[2].eventId, results[0].id);
  const laterEventId = randomUUID();
  assert.equal(await deliver({ ...events[2], eventId: laterEventId }), 200);
  assert.equal(store.results("demo-a").length, 1);
  assert.equal(store.processed(laterEventId, "demo-a"), true);
  const conflictingEventId = randomUUID();
  assert.equal(
    await deliver({
      ...events[2],
      eventId: conflictingEventId,
      data: { ...events[2].data, status: "COMPLETED" },
    }),
    409,
  );
  assert.equal(store.processed(conflictingEventId, "demo-a"), false);
  const otherOperation = randomUUID();
  assert.equal(
    await deliver({
      ...events[2],
      externalUserId: other,
      eventId: randomUUID(),
      data: {
        ...events[2].data,
        clientRequestId: randomUUID(),
        operationId: otherOperation,
        status: "COMPLETED",
      },
    }),
    200,
  );
  assert.deepEqual(
    store.results("demo-a").map((r) => r.payload.operationId),
    [operationId],
  );
  assert.deepEqual(
    store.results("demo-b").map((r) => r.payload.operationId),
    [otherOperation],
  );
});
