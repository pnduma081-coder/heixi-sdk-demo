// 离线核对交付回执指定的四份文件，可用命令行指定它们的本地副本。
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import test from "node:test";
import Ajv from "ajv";
import { platformOrigin, readArtifact } from "./handoff.ts";

const [
  iife,
  archive,
  candidate,
  html = candidate && join(dirname(candidate), "api.html"),
] = process.argv.slice(2);
test("候选 0.6.0 IIFE 的指纹、内置平台和 embed 版本", async () => {
  const bytes = await readArtifact("sdk", iife);
  const code = bytes.toString();
  assert(code.includes(JSON.stringify(platformOrigin)));
  assert(!code.includes("https://api.heixi.com"));
  assert(code.includes("/api/v1/sdk/client/launch"));
  assert(code.includes('searchParams.set("sdkVersion","0.6.0")'));
});
test("核对 0.4 历史操作、必填参数和响应状态在候选 OpenAPI 中的变化", async (t) => {
  const old = JSON.parse(await readArtifact("archive", archive));
  const bytes = await readArtifact("openapi", candidate);
  const current = JSON.parse(bytes);
  assert.equal(old.info.version, "0.4.0");
  assert.equal(current.info.version, "0.6.0");
  const apiHtml = (await readArtifact("html", html)).toString();
  assert(
    apiHtml.includes("auxiliaryOperationId") &&
      apiHtml.includes("originalDebitId"),
  );
  let operations = 0;
  const removed = [];
  for (const [path, methods] of Object.entries(old.paths)) {
    for (const [method, previous] of Object.entries(methods)) {
      const next = current.paths[path]?.[method];
      assert(next, `${method} ${path}`);
      operations++;
      const required = previous.parameters
        .filter((p) => p.required)
        .map((p) => `${p.in}.${p.name}`);
      for (const p of next.parameters.filter((p) => p.required))
        assert(required.includes(`${p.in}.${p.name}`));
      for (const status of Object.keys(previous.responses)) {
        if (!(status in next.responses))
          removed.push(`${method} ${path} ${status}`);
      }
    }
  }
  assert.deepEqual(removed.sort(), [
    "post /open/design-jobs/product-image/understand 200",
    "post /open/video-workflows/prompt-assistance 200",
  ]);
  t.diagnostic(
    `${operations} 项旧操作仍在；两个已退役同步接口清理了 200 描述。`,
  );
});

test("/open/events 校验两类售价扣退及退款原单引用", async () => {
  const spec = JSON.parse(await readArtifact("openapi", candidate));
  const envelope =
    spec.paths["/open/events"].get.responses["200"].content["application/json"]
      .schema;
  const validate = new Ajv({
    strict: false,
    formats: {
      uuid: /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i,
      "date-time": true,
    },
  }).compile(envelope.allOf[1].properties.data.properties.items.items);
  const itemId = randomUUID(),
    operationId = randomUUID();
  for (const ref of [
    { taskNo: "AI-fixture" },
    { auxiliaryOperationId: operationId },
  ]) {
    for (const kind of ["debit", "refund"]) {
      const data = {
        ...ref,
        itemId,
        quoteId: randomUUID(),
        clientRequestId: "synthetic-request",
        amount: 12,
        settlementId: `sale:${itemId}:${kind}`,
        ...(kind === "refund" && { originalDebitId: `sale:${itemId}:debit` }),
      };
      const event = {
        eventId: randomUUID(),
        eventVersion: "merchant-events/v1",
        eventType:
          kind === "debit" ? "credits.sale_debited" : "credits.sale_refunded",
        externalUserId: "synthetic-a",
        occurredAt: new Date().toISOString(),
        data,
      };
      assert.equal(validate(event), true);
      assert.equal(validate({ ...event, data: { ...data, amount: 0 } }), true);
      assert.equal(
        validate({
          ...event,
          eventType:
            kind === "debit" ? "credits.sale_refunded" : "credits.sale_debited",
        }),
        false,
      );
      assert.equal(
        validate({
          ...event,
          data: {
            ...data,
            taskNo: "AI-fixture",
            auxiliaryOperationId: operationId,
          },
        }),
        false,
      );
      assert.equal(
        validate({ ...event, data: { ...data, amount: -1 } }),
        false,
      );
      if (kind === "refund") {
        const missingDebit = { ...data };
        delete missingDebit.originalDebitId;
        assert.equal(validate({ ...event, data: missingDebit }), false);
      }
    }
  }
});
