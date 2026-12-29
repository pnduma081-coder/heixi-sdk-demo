// The actual merchant client and HTTP backend run in this test. Only the remote platform is replaced.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { MerchantClient } from "../../server/merchant.ts";

export const mediaOrigin = "https://media.example.test";
export const media = (tool, operationId) =>
  `${mediaOrigin}/${tool}${operationId ? `/${operationId}` : ""}.mp4`;
export function commerceFixture(checkRequest) {
  const calls = [];
  const replicaOutputs = new Map();
  const replicaDrafts = new Map();
  const dramaCopies = new Map();
  const customDramaDrafts = new Map();
  let loseDramaCopyResponse = false;
  let loseReplicaCopyResponse = false;
  let loseCustomDraftResponse = false;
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
    status: "DRAFT",
    source: "AI",
    brief: {
      productName: "合成保温杯",
      sellingPoints: "便携保温",
      audience: { gender: "ANY", ageGroup: "24-30", tags: [] },
      storyStyle: "家庭温情",
      durationSeconds: 20,
    },
    images: [{ assetId: randomUUID(), url: `${mediaOrigin}/legacy.png` }],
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
      uploads.push({ id, path, type: file.type, name: file.name });
      return {
        [path === "video-workflows/viral-replication/images"
          ? "id"
          : "assetId"]: id,
        url: `${mediaOrigin}/materials/${id}.${file.type.startsWith("video/") ? "mp4" : "png"}`,
      };
    }
    assert.equal(category, "video-workflows");
    assert(["viral-replication", "short-drama"].includes(tool));
    if (tool === "viral-replication" && method !== "GET")
      checkRequest?.(method, endpoint, body);
    if (tool === "viral-replication" && endpoint === "source-speech") {
      assert.equal(method, "POST");
      assert.equal(typeof body.sourceAssetId, "string");
      return { state: "COMPLETED", text: "这只保温杯轻巧便携，杯身保温设计。" };
    }
    if (tool === "viral-replication" && endpoint === "options")
      return replicaOptions;
    if (tool === "viral-replication" && endpoint === "voices")
      return [
        {
          id: "longanhuan",
          name: "龙安欢",
          gender: "FEMALE",
          description: "合成女声",
        },
        {
          id: "longanlang_v3",
          name: "龙安朗",
          gender: "MALE",
          description: "合成男声",
        },
      ];
    if (
      tool === "viral-replication" &&
      parts[0] === "creations" &&
      parts.length === 2 &&
      method === "GET"
    ) {
      const draft = [...replicaDrafts.values()].findLast(
        (d) => d.creationId === parts[1],
      );
      assert(draft);
      const render = draft.submittedOperationId;
      return {
        id: draft.creationId,
        state:
          render && replicaOutputs.get(render)?.item.status === "READY"
            ? "COMPLETED"
            : render
              ? "PROCESSING"
              : "DRAFT",
        renderOperationId: render,
        recordType: "CREATION",
        revision: draft.creationRevision,
        latestPlanningOperationId: draft.sourceOperationId,
        currentDraftId: draft.id,
        draft,
      };
    }
    if (tool === "viral-replication" && endpoint === "creations")
      return {
        items: operations
          .filter(
            (q) =>
              q.tool === tool &&
              q.charged &&
              (q.endpoint === "quote" || q.exactStage) &&
              !(
                q.exactStage === "ANALYSIS" &&
                operations.some(
                  (b) => b.analysisOperationId === q.id && b.charged,
                )
              ),
          )
          .map((q) => ({
            ...q,
            source: {
              url: media("source", q.analysisOperationId ?? q.id),
              expired: false,
            },
            recordType: "LEGACY",
            ...(replicaOutputs.get(q.id)?.item ?? {}),
            operationId: q.id,
          }))
          .concat(
            [
              ...new Map(
                [...replicaDrafts.values()].map((d) => [d.creationId, d]),
              ).values(),
            ].map((draft) => {
              const render = operations.find(
                (q) => q.referenceDraftId === draft.id && q.charged,
              );
              const output = render && replicaOutputs.get(render.id)?.item;
              return {
                id: draft.creationId,
                creationId: draft.creationId,
                recordType: "CREATION",
                source: {
                  url: media("source", draft.sourceOperationId),
                  expired: false,
                },
                currentDraftId: draft.id,
                sourceOperationId: draft.sourceOperationId,
                latestPlanningOperationId: draft.copiedFromDraftId
                  ? null
                  : draft.sourceOperationId,
                renderOperationId: render?.id ?? null,
                operationId: render?.id ?? draft.sourceOperationId,
                createdAt: new Date().toISOString(),
                scriptDraft: draft,
                state: render
                  ? output?.status === "READY"
                    ? "COMPLETED"
                    : "PROCESSING"
                  : "DRAFT",
                ...(output?.asset
                  ? { asset: output.asset }
                  : output?.status === "READY"
                    ? { assetUnavailable: true }
                    : {}),
              };
            }),
          ),
        nextCursor: null,
      };
    if (
      tool === "viral-replication" &&
      parts[0] === "drafts" &&
      parts.length <= 3
    ) {
      const draft = replicaDrafts.get(parts[1]);
      assert(draft, "原稿不存在");
      if (parts[2] === "copy") {
        assert.equal(method, "POST");
        assert.equal(draft.status, "SUBMITTED");
        assert.equal(body.version, draft.version);
        assert.equal(body.digest, draft.digest);
        if (replicaDrafts.has(body.copyId))
          return replicaDrafts.get(body.copyId);
        const copied = {
          ...structuredClone(draft),
          id: body.copyId,
          creationId: randomUUID(),
          status: "DRAFT",
          submittedOperationId: null,
          copiedFromDraftId: draft.id,
        };
        replicaDrafts.set(copied.id, copied);
        return copied;
      }
      if (method === "PUT") {
        assert.equal(draft.status, "DRAFT");
        assert.equal(body.version, draft.version);
        assert.equal(body.digest, draft.digest);
        assert.deepEqual(
          body.script.shots.map(({ id, start, end }) => ({ id, start, end })),
          draft.script.shots.map(({ id, start, end }) => ({ id, start, end })),
        );
        draft.script = body.script;
        draft.version++;
        draft.creationRevision++;
        draft.digest = createHash("sha256")
          .update(JSON.stringify(body.script))
          .digest("hex");
      }
      return draft;
    }
    if (endpoint === "video/options")
      return {
        resolutions: ["720p", "1080p"],
        ratios: ["9:16", "3:4", "1:1"],
        rates: { "720p": 1, "1080p": 2 },
        segmentMaxSeconds: 10,
      };
    if (
      tool === "short-drama" &&
      method === "POST" &&
      parts[0] === "drafts" &&
      parts[2] === "copy"
    ) {
      assert.equal(parts[1], draft.id);
      assert.equal(draft.status, "SUBMITTED");
      assert.deepEqual(Object.keys(body), ["clientRequestId"]);
      let copy = dramaCopies.get(body.clientRequestId);
      if (!copy) {
        copy = {
          ...structuredClone(draft),
          id: randomUUID(),
          version: 1,
          status: "DRAFT",
        };
        dramaCopies.set(body.clientRequestId, copy);
      }
      return copy;
    }
    if (tool === "short-drama" && endpoint === "drafts") {
      if (method === "POST") {
        assert.deepEqual(Object.keys(body).sort(), [
          "assetIds",
          "brief",
          "scriptText",
        ]);
        assert(
          typeof body.scriptText === "string" &&
            body.scriptText.trim().length <= 3000,
        );
        assert(
          Number.isInteger(body.brief.durationSeconds) &&
            body.brief.durationSeconds >= 15 &&
            body.brief.durationSeconds <= 60,
        );
        const created = {
          id: randomUUID(),
          status: "DRAFT",
          source: "CUSTOM",
          version: 1,
          brief: body.brief,
          scriptText: body.scriptText,
          images: body.assetIds.map((assetId) => ({
            assetId,
            url: `${mediaOrigin}/image.png`,
          })),
        };
        customDramaDrafts.set(created.id, created);
        return created;
      }
      return {
        items: [draft, ...dramaCopies.values(), ...customDramaDrafts.values()]
          .filter((row) => row.status === "DRAFT")
          .map((row) => ({
            ...row,
            title: row.script?.title || row.brief?.productName || "待确认稿",
            productName: row.brief?.productName,
            durationSeconds: row.brief?.durationSeconds,
            createdAt: new Date().toISOString(),
          })),
        nextCursor: null,
      };
    }
    if (
      tool === "short-drama" &&
      parts[0] === "drafts" &&
      parts.length === 2 &&
      customDramaDrafts.has(parts[1])
    ) {
      const current = customDramaDrafts.get(parts[1]);
      if (method === "PUT") {
        assert.equal(body.version, current.version);
        current.version++;
        current.scriptText = body.scriptText;
      }
      return current;
    }
    if (method === "POST" && parts.at(-1) === "quote") {
      assert(
        body.clientRequestId &&
          !operations.some((q) => q.clientRequestId === body.clientRequestId),
      );
      let credits = endpoint === "scripts/quote" ? 5 : 40;
      let referenceDraftId;
      let analysis;
      let creationId;
      if (tool === "viral-replication") {
        if (endpoint === "script/quote") {
          assert(typeof body.source === "string" && body.source.length <= 500);
          assert(
            typeof body.productName === "string" &&
              body.productName.length <= 20,
          );
          credits = 2;
        } else if (parts[0] === "analyses" && parts[2] === "videos") {
          analysis = operations.find(
            (row) => row.id === parts[1] && row.exactStage === "ANALYSIS",
          );
          assert.equal(analysis?.state, "COMPLETED");
          assert(analysis.charged && analysis.approved);
          assert.notEqual(analysis.clientRequestId, body.clientRequestId);
          assert.deepEqual(Object.keys(body), ["clientRequestId"]);
          credits = 12;
        } else if (parts[0] === "v2" && parts[1] === "creations") {
          const source = [...replicaDrafts.values()].findLast(
            (d) => d.creationId === parts[2],
          );
          assert.equal(source?.status, "DRAFT");
          assert.equal(source.creationRevision, body.revision);
          assert.deepEqual(Object.keys(body).sort(), [
            "clientRequestId",
            "revision",
          ]);
          creationId = source.creationId;
          credits = 0;
        } else if (
          endpoint === "scripts/quote" ||
          endpoint === "v2/scripts/quote"
        ) {
          creationId = randomUUID();
          assert.equal(body.mode, "SIMILAR");
          assert.equal(body.audio, undefined);
          assert.equal(body.requirements, undefined);
          assert.equal(typeof body.subtitles.generateNew, "boolean");
          credits = 0;
        } else if (parts[0] === "drafts") {
          const draft = replicaDrafts.get(parts[1]);
          assert(draft);
          assert.equal(body.version, draft.version);
          assert.equal(body.digest, draft.digest);
          assert.deepEqual(Object.keys(body).sort(), [
            "clientRequestId",
            "digest",
            "version",
          ]);
          referenceDraftId = draft.id;
          credits = 24;
        } else {
          const mode = replicaOptions.find((item) => item.mode === body.mode);
          assert(mode?.recipes.includes(body.recipe));
          assert(Object.hasOwn(mode.rates, body.resolution));
          assert.equal(typeof body.audio?.replaceSpeech, "boolean");
          assert.equal(typeof body.subtitles?.removeOriginal, "boolean");
          assert.equal(typeof body.subtitles?.generateNew, "boolean");
          if (!body.audio.replaceSpeech) assert(!("script" in body.audio));
          if (body.subtitles.generateNew)
            assert(body.audio.replaceSpeech && body.subtitles.removeOriginal);
          credits =
            endpoint === "analyses/quote" ? 0 : 4 * mode.rates[body.resolution];
        }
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
        ...(creationId && {
          scriptReview: true,
          creationId,
          creationRevision: body.revision ?? 1,
        }),
        ...(endpoint === "analyses/quote" && { exactStage: "ANALYSIS" }),
        ...(analysis && {
          exactStage: "PRODUCTION",
          analysisOperationId: analysis.id,
          pricingBreakdown: {
            sourceDuration: 4,
            imageCount: 0,
            referenceSeconds: 4,
            billableVideoSeconds: 4,
            totalCredits: credits,
            items: [
              {
                stageCode: "RENDER",
                unit: "REQUEST",
                quantity: 0,
                unitCredits: 5,
                credits: 0,
              },
              {
                stageCode: "REFERENCE_VIDEO_INPUT",
                unit: "SECOND",
                quantity: 4,
                unitCredits: 1,
                credits: 4,
              },
              {
                stageCode: "REPLICATE_VIDEO",
                unit: "SECOND",
                quantity: 4,
                unitCredits: 2,
                credits: 8,
              },
            ],
          },
        }),
        ...(referenceDraftId && {
          referenceDraftId,
          pricingBreakdown: {
            sourceDuration: 4,
            imageCount: 1,
            billableVideoSeconds: 4,
            totalCredits: 24,
            items: [
              {
                stageCode: "PLANNING",
                quantity: 1,
                unitCredits: 5,
                credits: 5,
              },
              { stageCode: "RENDER", quantity: 1, unitCredits: 3, credits: 3 },
              {
                stageCode: "REPLICATE_VIDEO",
                quantity: 4,
                unitCredits: 4,
                credits: 16,
              },
            ],
          },
        }),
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
      if (q.tool === "viral-replication" && q.scriptReview) {
        replicaDrafts.set(q.id, {
          id: q.id,
          sourceOperationId: q.id,
          creationId: q.creationId,
          creationRevision: q.input.revision ? q.input.revision + 1 : 1,
          ...(q.endpoint.startsWith("v2/") && {
            timedDialogueShotIds: ["shot-1"],
          }),
          version: 1,
          digest: "b".repeat(64),
          status: "DRAFT",
          duration: 4,
          modelAudio: true,
          replaceSpeech: false,
          sceneCuts: [{ shotId: "shot-1", time: 2 }],
          submittedOperationId: null,
          script: {
            narration: "轻快自然的生活氛围",
            shots: [
              {
                id: "shot-1",
                start: 0,
                end: 4,
                picture: "商品在桌面上",
                action: "0–2秒：展示商品细节\n2秒切换画面\n2–4秒：展示商品使用",
                camera: "中景",
                dialogue: q.endpoint.startsWith("v2/")
                  ? "0.2–2秒｜主持人｜画外｜店员｜这只杯子多大？\n2.2–3.2秒｜店员｜画内｜主持人｜三百毫升。"
                  : "便携好用",
              },
            ],
          },
        });
      } else if (
        q.tool === "viral-replication" &&
        q.endpoint !== "script/quote" &&
        q.exactStage !== "ANALYSIS"
      ) {
        if (q.referenceDraftId) {
          const draft = replicaDrafts.get(q.referenceDraftId);
          draft.status = "SUBMITTED";
          draft.submittedOperationId = q.id;
        }
        replicaOutputs.set(q.id, {
          generation: "RUNNING",
          item: {
            id: randomUUID(),
            createdAt: new Date().toISOString(),
            status: "PROCESSING",
            phase: (
              operations.find((row) => row.id === q.analysisOperationId)
                ?.input ?? q.input
            ).audio?.replaceSpeech
              ? "SEPARATE"
              : "SEGMENTS",
            asset: null,
          },
        });
      }
      if (q.tool === "short-drama" && q.endpoint === "scripts/quote") {
        draft.brief = q.input.brief;
        draft.images = q.input.assetIds.map((assetId) => ({
          assetId,
          url: `${mediaOrigin}/image.png`,
        }));
      }
      if (q.tool === "short-drama" && q.endpoint.includes("/videos/quote"))
        draft.status = "SUBMITTED";
      q.charged = true;
      q.state = "ACCEPTED";
      return q;
    }
    assert.equal(method, "GET");
    if (q.tool === "viral-replication" && parts[0] === "script")
      return {
        id: q.id,
        state: "COMPLETED",
        credits: q.credits,
        script: "轻巧保温杯，随身带走温暖。",
        refund: { state: "NONE" },
      };
    if (
      q.tool === "viral-replication" &&
      parts[0] === q.id &&
      parts[1] === "inputs"
    ) {
      assert(q.charged);
      return {
        delivery: {
          audio: q.input.audio,
          subtitles: q.input.subtitles,
          aspectRatio: q.input.aspectRatio ?? "9:16",
        },
        detectedSubtitlePosition: "LOWER_THIRD",
        ratio: "9:16",
      };
    }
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
        const data = dispatch(
          url.pathname.slice("/api/v1/open/".length),
          init.method,
          body,
          init.body instanceof FormData ? init.body.get("file") : undefined,
          user,
        );
        if (
          loseDramaCopyResponse &&
          url.pathname.includes("/short-drama/drafts/") &&
          url.pathname.endsWith("/copy")
        ) {
          loseDramaCopyResponse = false;
          return Response.json({ message: "复制响应丢失" }, { status: 502 });
        }
        if (
          loseReplicaCopyResponse &&
          url.pathname.includes("/viral-replication/drafts/") &&
          url.pathname.endsWith("/copy")
        ) {
          loseReplicaCopyResponse = false;
          return Response.json({ message: "复制响应丢失" }, { status: 502 });
        }
        if (
          loseCustomDraftResponse &&
          init.method === "POST" &&
          url.pathname.endsWith("/short-drama/drafts")
        ) {
          loseCustomDraftResponse = false;
          return Response.json({ message: "保存响应丢失" }, { status: 502 });
        }
        return Response.json({ code: 0, data });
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
    replicaDrafts,
    dramaCopies,
    customDramaDrafts,
    failNextCustomDraft: () => {
      loseCustomDraftResponse = true;
    },
    failNextReplicaCopy: () => {
      loseReplicaCopyResponse = true;
    },
    failNextDramaCopy: () => {
      loseDramaCopyResponse = true;
    },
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
