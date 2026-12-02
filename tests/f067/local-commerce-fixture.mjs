// The actual merchant client and HTTP backend run in this test. Only the remote platform is replaced.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { MerchantClient } from "../../server/merchant.ts";

export const mediaOrigin = "https://media.example.test";
export const media = (tool, operationId) =>
  `${mediaOrigin}/${tool}${operationId ? `/${operationId}` : ""}.mp4`;
export function commerceFixture() {
  const calls = [];
  const replicaOutputs = new Map();
  const replicaOptions = [
    {
      mode: "SIMILAR",
      recipes: ["first-frame"],
      resolutions: ["480p", "720p", "1080p"],
      rates: { "480p": 5, "720p": 8 },
    },
    {
      mode: "EXACT",
      recipes: ["direct-edit"],
      resolutions: ["720p", "1080p"],
      rates: { "720p": 3, "1080p": 7 },
    },
  ];
  const operations = [],
    uploads = [],
    errors = [],
    saves = [];
  const draft = {
    id: randomUUID(),
    version: 2,
    durationSeconds: 20,
    script: {
      title: "合成保温杯",
      douyinTitle: "保温杯的一天",
      synopsis: "演示商品使用场景",
      characters: [{ name: "顾客", appearance: "蓝色上衣" }],
      commentGuide: "你喜欢哪个镜头？",
      closingLine: "今天带上保温杯",
      shots: [0, 5, 10, 15].map((start) => ({
        start,
        end: start + 5,
        beat: "产品展示",
        camera: "中景",
        visual: "杯中热水",
        tone: "轻快",
        line: "便携保温",
        speaker: "顾客",
        productExposure: "HANDHELD",
      })),
    },
  };
  function dispatch(path, method, body, file, user) {
    const [category, tool, ...parts] = path.split("/");
    const endpoint = parts.join("/");
    if (category === "sdk" && tool === "generation-quotes") {
      const q = operations.find((row) => row.merchantQuoteId === endpoint);
      assert(q);
      return {
        quoteId: q.merchantQuoteId,
        clientRequestId: q.clientRequestId,
        estimatedCredits: q.credits,
        externalUserId: user,
        expiresAt: q.expiresAt,
        saleItems: [{ itemId: q.merchantQuoteId, credits: q.credits }],
      };
    }
    if (category === "feature-operations") {
      const q = operations.find((row) => row.id === tool);
      assert(q && !q.charged && endpoint === "approve" && method === "POST");
      assert.deepEqual(body, {
        externalUserId: user,
        merchantQuoteId: q.merchantQuoteId,
        quoteVersion: q.quoteVersion,
        inputDigest: q.inputDigest,
        estimatedCredits: q.credits,
      });
      q.approved = true;
      return { approvalId: q.merchantQuoteId };
    }
    if (file) {
      assert(file instanceof File && file.size > 0);
      const id = randomUUID();
      uploads.push({ id, path, type: file.type });
      return {
        [path === "video-workflows/viral-replication/images"
          ? "id"
          : "assetId"]: id,
        url: `${mediaOrigin}/materials/${id}.${file.type.startsWith("video/") ? "mp4" : "png"}`,
      };
    }
    assert.equal(category, "video-workflows");
    assert(["viral-replication", "short-drama"].includes(tool));
    if (tool === "viral-replication" && endpoint === "options")
      return replicaOptions;
    if (endpoint === "video/options")
      return {
        resolutions: ["720p", "1080p"],
        ratios: ["9:16", "3:4", "1:1"],
        rates: { "720p": 1, "1080p": 2 },
        segmentMaxSeconds: 10,
      };
    if (method === "POST" && parts.at(-1) === "quote") {
      assert(
        body.clientRequestId &&
          !operations.some((q) => q.clientRequestId === body.clientRequestId),
      );
      let credits = endpoint === "scripts/quote" ? 5 : 40;
      if (tool === "viral-replication") {
        const mode = replicaOptions.find((item) => item.mode === body.mode);
        assert(mode?.recipes.includes(body.recipe));
        assert(Object.hasOwn(mode.rates, body.resolution));
        assert.equal(typeof body.audio?.replaceSpeech, "boolean");
        assert.equal(typeof body.subtitles?.removeOriginal, "boolean");
        assert.equal(typeof body.subtitles?.generateNew, "boolean");
        if (!body.audio.replaceSpeech) assert(!("script" in body.audio));
        if (body.subtitles.generateNew)
          assert(body.audio.replaceSpeech && body.subtitles.removeOriginal);
        // 上传的合成 MP4 为 4 秒；用请求所选规格的替身商户报价。
        credits = 4 * mode.rates[body.resolution];
      }
      const q = {
        id: randomUUID(),
        merchantQuoteId: randomUUID(),
        clientRequestId: body.clientRequestId,
        credits,
        quoteVersion: 1,
        inputDigest: createHash("sha256")
          .update(JSON.stringify(body))
          .digest("hex"),
        state: "QUOTED",
        charged: false,
        expiresAt: new Date(Date.now() + 120000).toISOString(),
        tool,
        endpoint,
        input: body,
      };
      operations.push(q);
      return q;
    }
    if (tool === "viral-replication" && endpoint === "history")
      return {
        items: operations.filter((q) => q.tool === tool && q.charged),
        nextCursor: null,
      };
    if (tool === "viral-replication" && endpoint === "finished") {
      return {
        items: [...replicaOutputs]
          .filter(([, output]) => output.item.status === "READY")
          .map(([operationId, output]) => ({ ...output.item, operationId })),
        nextCursor: null,
      };
    }
    if (
      endpoint === "history" ||
      endpoint === "finished" ||
      endpoint === "videos" ||
      endpoint === "drafts"
    )
      return { items: [], nextCursor: null };
    if (endpoint === `drafts/${draft.id}`) {
      if (method === "PUT") {
        assert.equal(body.version, draft.version);
        assert(body.script);
        draft.script = body.script;
        draft.version++;
        saves.push(body);
      }
      return draft;
    }
    const q = operations.find(
      (row) => row.tool === tool && parts.includes(row.id),
    );
    assert(q, `Unhandled fixture route: ${endpoint}`);
    if (method === "POST" && parts.at(-1) === "confirm") {
      assert(q.approved && !q.charged);
      assert.deepEqual(body, {
        quoteVersion: q.quoteVersion,
        inputDigest: q.inputDigest,
      });
      if (q.tool === "viral-replication") {
        replicaOutputs.set(q.id, {
          generation: "RUNNING",
          item: {
            id: randomUUID(),
            createdAt: new Date().toISOString(),
            status: "PROCESSING",
            phase: q.input.audio.replaceSpeech ? "SEPARATE" : "SEGMENTS",
            asset: null,
          },
        });
      }
      q.charged = true;
      q.state = "ACCEPTED";
      return q;
    }
    assert.equal(method, "GET");
    if (parts[0] === "operations") {
      if (q.charged) q.state = "COMPLETED";
      return q;
    }
    assert(q.charged);
    if (parts[0] === "scripts")
      return { ...q, state: "COMPLETED", draftId: draft.id };
    if (parts[0] === "videos")
      return { id: q.id, phase: "READY", result: { url: media(tool) } };
    if (parts[0] === q.id && parts[1] === "generation")
      return { status: replicaOutputs.get(q.id).generation, accepted: true };
    if (parts[0] === q.id && parts[1] === "exports")
      return [replicaOutputs.get(q.id).item];
    assert.fail(`Unhandled fixture route: ${endpoint}`);
  }
  const api = new MerchantClient(
    "https://platform.example.test",
    "fixture-only",
    async (input, init) => {
      try {
        const url = new URL(input);
        assert.equal(url.origin, "https://platform.example.test");
        assert(url.pathname.startsWith("/api/v1/open/"));
        calls.push([init.method, url.pathname]);
        const headers = new Headers(init.headers);
        assert.equal(headers.get("X-Merchant-Version"), "0.6.0");
        assert.equal(headers.get("Authorization"), "Bearer fixture-only");
        assert.equal(headers.get("X-Merchant-AK"), `ak-${"a".repeat(32)}`);
        if (url.pathname === "/api/v1/open/account") {
          assert.equal(init.method, "GET");
          assert.equal(url.search, "");
          assert.equal(init.body, undefined);
          return Response.json({
            code: 0,
            data: {
              credit:
                1000 -
                operations
                  .filter((q) => q.charged)
                  .reduce((total, q) => total + q.credits, 0),
              membershipActive: true,
              membershipLevel: "PROFESSIONAL",
              membershipName: "测试会员",
              membershipExpireTime: null,
            },
          });
        }
        const body = typeof init.body === "string" ? JSON.parse(init.body) : {};
        const user =
          url.searchParams.get("externalUserId") || body.externalUserId;
        assert.equal(user, "demo-user-a");
        return Response.json({
          code: 0,
          data: dispatch(
            url.pathname.slice("/api/v1/open/".length),
            init.method,
            body,
            init.body instanceof FormData ? init.body.get("file") : undefined,
            user,
          ),
        });
      } catch (error) {
        errors.push(error);
        throw error;
      }
    },
    { version: "0.6.0", accessKey: `ak-${"a".repeat(32)}` },
  );
  return {
    api,
    operations,
    uploads,
    saves,
    errors,
    draft,
    calls,
    setReplicaUnitPrice(mode, resolution, rate) {
      const option = replicaOptions.find((item) => item.mode === mode);
      assert(
        option?.resolutions.includes(resolution) &&
          Number.isSafeInteger(rate) &&
          rate >= 0,
      );
      option.rates[resolution] = rate;
    },
    finishReplicaExport(
      operationId,
      { url, audioNotice, generation = "READY" },
    ) {
      const output = replicaOutputs.get(operationId);
      assert(output, "缺少已受理的复刻原单");
      output.generation = generation;
      // 正式逐单 exports 的列表项可没有 operationId，finished 历史则显式给出归属。
      output.item = {
        id: output.item.id,
        createdAt: output.item.createdAt,
        status: "READY",
        asset: url ? { id: randomUUID(), url } : null,
        ...(audioNotice && { audioNotice }),
      };
    },
  };
}
