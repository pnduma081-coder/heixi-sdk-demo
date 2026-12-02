// 每个用例单独列出预期的线协议。替身只消费预期交互，没有外部网络传输。
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { MerchantClient } from "../../server/merchant.ts";
import type { JsonObject } from "../../shared/types.ts";

import { platformOrigin } from "./handoff.ts";

export const actor = "demo-user-a";
export const origin = platformOrigin;
type Incoming = { body?: JsonObject; file?: File; user: string | null };
type Step = {
  method: string;
  path: string;
  user: string;
  answer: (req: Incoming) => unknown;
  status: number;
};

export class Exchanges {
  steps: Step[] = [];
  errors: unknown[] = [];
  seen: string[] = [];
  inspect?: (path: string, method: string, body?: JsonObject) => void;
  api = new MerchantClient(
    origin,
    "fixture-only",
    async (input, init) => {
      try {
        const url = new URL(String(input));
        const headers = new Headers(init?.headers);
        assert.equal(url.origin, origin);
        assert.equal(init?.redirect, "error");
        assert.equal(headers.get("X-Merchant-Version"), "0.6.0");
        assert(headers.get("X-Merchant-AK") === `ak-${"a".repeat(32)}`);
        assert(headers.get("Authorization") === "Bearer fixture-only");
        const step = this.steps.shift();
        assert(step, "未预期的平台请求");
        assert.equal(url.pathname, `/api/v1/open/${step.path}`);
        assert.equal(init?.method, step.method);
        const body =
          typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
        const file =
          init?.body instanceof FormData ? init.body.get("file") : undefined;
        const bodyIdentity =
          step.path === "sdk/signature" ||
          step.path.startsWith("feature-operations/") ||
          (step.method === "POST" &&
            step.path.startsWith("ai-features/") &&
            step.path.endsWith("/approve")) ||
          (step.method === "POST" &&
            step.path.startsWith("sdk/generation-quotes/"));
        assert.equal(
          url.searchParams.get("externalUserId"),
          bodyIdentity ? null : step.user,
        );
        assert.equal(
          body?.externalUserId,
          bodyIdentity ? step.user : undefined,
        );
        if (body) assert.equal(headers.get("content-type"), "application/json");
        this.inspect?.(`/open/${step.path}`, step.method, body);
        this.seen.push(`${step.method} ${step.path}`);
        const data = step.answer({
          body,
          file: file instanceof File ? file : undefined,
          user: step.user,
        });
        if (data instanceof Blob) return new Response(data);
        return Response.json(
          { code: step.status >= 400 ? step.status * 100 : 0, data },
          { status: step.status },
        );
      } catch (error) {
        this.errors.push(error);
        throw error;
      }
    },
    { version: "0.6.0", accessKey: `ak-${"a".repeat(32)}` },
  );
  expect(
    method: string,
    path: string,
    answer: Step["answer"],
    status = 200,
    user = actor,
  ) {
    this.steps.push({ method, path, answer, status, user });
  }
  done() {
    if (this.errors.length) throw this.errors[0];
    assert.deepEqual(
      this.steps.map((s) => `${s.method} ${s.path}`),
      [],
    );
  }
  upload(path: string, type: string, field = "assetId") {
    const id = randomUUID();
    this.expect("POST", path, ({ file }) => {
      assert(file && file.size > 0 && file.type === type);
      return { [field]: id, url: `${origin}/media/${id}` };
    });
    return id;
  }
  quote(path: string, credits: number, check: (input: JsonObject) => void) {
    const q = {
      id: randomUUID(),
      merchantQuoteId: randomUUID(),
      clientRequestId: "",
      credits,
      quoteVersion: 3,
      inputDigest: "",
      state: "QUOTED",
      charged: false,
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    };
    this.expect("POST", path, ({ body }) => {
      assert(body && typeof body.clientRequestId === "string");
      const { clientRequestId, ...input } = body;
      check(input);
      q.clientRequestId = clientRequestId;
      q.inputDigest = createHash("sha256")
        .update(JSON.stringify(input))
        .digest("hex");
      return q;
    });
    return q;
  }
  accepted(
    q: ReturnType<Exchanges["quote"]>,
    confirmPath: string,
    pollPath: string,
    result: JsonObject = {},
  ) {
    this.expect("POST", `feature-operations/${q.id}/approve`, ({ body }) => {
      assert.deepEqual(body, {
        externalUserId: actor,
        merchantQuoteId: q.merchantQuoteId,
        quoteVersion: 3,
        inputDigest: q.inputDigest,
        estimatedCredits: q.credits,
      });
      return { approvalId: q.merchantQuoteId };
    });
    this.expect(
      "POST",
      confirmPath,
      ({ body }) => {
        assert.deepEqual(body, { quoteVersion: 3, inputDigest: q.inputDigest });
        return { ...q, charged: true, state: "ACCEPTED" };
      },
      202,
    );
    this.expect("GET", pollPath, () => ({
      ...q,
      charged: true,
      ...(result.phase ? { phase: "GENERATING" } : { state: "RUNNING" }),
    }));
    this.expect("GET", pollPath, () => ({
      ...q,
      charged: true,
      state: "COMPLETED",
      ...result,
    }));
  }
}
