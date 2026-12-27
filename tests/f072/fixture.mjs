import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MerchantClient } from "../../server/merchant.ts";

export const actor = "demo-user-a",
  mediaOrigin = "https://media.example.test";
export const modelCode = `pm_${"1".repeat(24)}`;
export const musicInput = {
  mode: "song",
  version: "v6",
  title: "晨光",
  brief: "广告歌曲",
  voice: "auto",
  lyrics: null,
  genre: "",
  use: "",
  mood: "",
  tempo: "",
  drums: "",
  structure: "",
  negative: "",
  instruments: [],
  seconds: null,
  sampleRate: 44100,
  bitrate: 192,
};
function material(assetId, url, contentType) {
  return {
    assetId,
    url,
    contentType,
    fileSize: "1234",
    contentSha256: "d".repeat(64),
    objectVersion: "fixture-v1",
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
  };
}
const seeded = [
  "REFERENCE_VIDEO",
  "MODEL",
  "PRODUCT_1",
  "PRODUCT_2",
  "PRODUCT_3",
  "PRODUCT_4",
].map((role, i) => ({
  role,
  assetId: `10000000-0000-4000-8000-00000000000${i + 1}`,
  url: `${mediaOrigin}/${role}`,
}));
export const videoInput = (roles = ["REFERENCE_VIDEO", "MODEL"]) => ({
  clientRequestId: randomUUID(),
  workflowType: "COMMERCE_REPLACEMENT",
  modelId: modelCode,
  parameterSchemaVersion: "test-v1",
  prompt: "",
  platform: "DOUYIN_SHOP",
  contentLanguage: "zh-CN",
  language: "zh-CN",
  ratio: "1:1",
  resolution: "720p",
  duration: "7",
  materials: roles.map((role) => ({
    ...seeded.find((item) => item.role === role),
  })),
});
export function sale(clientRequestId, estimatedCredits, feature) {
  return {
    externalUserId: actor,
    clientRequestId,
    quoteId: randomUUID(),
    feature,
    estimatedCredits,
    submitted: false,
    context: null,
    outputCount: 1,
    saleItems: [{ itemId: randomUUID(), credits: estimatedCredits }],
    expiresAt: new Date(Date.now() + 300000).toISOString(),
  };
}
export function fixture() {
  const sales = new Map(),
    operations = new Map(),
    works = new Map(),
    videos = new Map(),
    uploads = [],
    assets = new Map(
      seeded.map(({ assetId, role, url }) => [
        assetId,
        material(
          assetId,
          url,
          role === "REFERENCE_VIDEO" ? "video/mp4" : "image/png",
        ),
      ]),
    ),
    calls = [],
    errors = [];
  const flags = {
    denied: false,
    lost: false,
    failed: false,
    track: undefined,
    blocked: false,
  };
  const count = (pattern) => calls.filter((c) => pattern.test(c)).length;
  const api = new MerchantClient(
    "https://platform.invalid",
    "synthetic-sk",
    async (url, init) => {
      const path = url.pathname.slice("/api/v1/open/".length);
      const method = init.method;
      const body =
        typeof init.body === "string" ? JSON.parse(init.body) : undefined;
      const query = url.searchParams;
      const writeIdentity =
        method === "POST" &&
        !path.startsWith("music-studio/") &&
        !path.startsWith("materials/");
      const reply = (data, status = 200) => {
        const result = flags.mutate?.(path, data) ?? data;
        if (status < 400) flags.inspectResponse?.(path, method, status, result);
        return Response.json(
          {
            code: status < 400 ? 0 : status * 100,
            data: result,
            message: "",
            messageKey: "",
            traceId: "fixture",
          },
          { status },
        );
      };
      calls.push(`${method} ${path}`);
      if (flags.denied) return reply({}, 403);
      if (
        (writeIdentity ? body.externalUserId : query.get("externalUserId")) !==
        actor
      )
        return reply({}, 404);
      try {
        flags.inspect?.(path, body);
        assert.equal(init.redirect, "error");
        assert.equal(
          new Headers(init.headers).get("X-Merchant-Version"),
          "0.6.0",
        );
        if (writeIdentity) assert(!query.has("externalUserId"));
        else assert(!body?.externalUserId);
        if (path === "sdk/bootstrap") {
          assert.deepEqual(body, {
            externalUserId: actor,
            parentOrigin: "https://embed.example.test",
          });
          return reply({
            merchantId: "10000000-0000-4000-8000-123456789012",
            bootstrapToken: "synthetic-not-for-ui",
            expiresAt: new Date(Date.now() + 60000).toISOString(),
          });
        }
        if (path === "history/submissions/recoverable")
          return reply({
            items: [...videos.values()].map(
              ({ submission: { generationTiming, ...row } }) => row,
            ),
          });
        if (path === "models") {
          assert.equal(query.get("capability"), "video:COMMERCE_REPLACEMENT");
          assert.equal(
            query.get("configKey"),
            "video_tool_commerce_replacement",
          );
          return reply(
            [1, 2, 3].map((n) => ({
              ...(n === 1
                ? { analysisCredit: 0 }
                : n === 2
                  ? { analysisCredit: 4 }
                  : {}),
              id: `pm_${String(n + 2).repeat(24)}`,
              modelType: "video",
              description: "合成视频模型",
              isDefault: n === 1,
              parameterContract: {
                compatibility: "BACKWARD_COMPATIBLE",
                parameters: [],
              },
              featureDefaults: [],
              publicModelCode: `pm_${String(n).repeat(24)}`,
              modelName: `合成模型 ${n}`,
              parameterSchemaVersion: `test-v${n}`,
              capabilities: {
                maxImageUploads: 4,
                video: {
                  minImageUploads: 1,
                  durationCostMultiplier: true,
                  orientations: [],
                  supportsReferenceVideo: true,
                  ratios: n === 1 ? ["1:1"] : ["9:16"],
                  resolutions: n === 1 ? ["720p"] : ["1080p"],
                  durations: n === 1 ? ["7"] : ["8", "9"],
                },
              },
              pricing: {
                schemaVersion: "3.0",
                variants: [
                  {
                    unit: "SECOND",
                    key: "test",
                    unitCredit: 3,
                    referenceVideoInputUnitCredit: 2,
                    referenceVideoUnitCredit: 5,
                    resolution: n === 1 ? "720p" : "1080p",
                  },
                ],
              },
            })),
          );
        }
        if (path.startsWith("materials/") && method === "GET") {
          const item = assets.get(path.split("/")[1]);
          return item ? reply(item) : reply({}, 404);
        }
        if (path.startsWith("materials/")) {
          assert.deepEqual([...init.body.keys()], ["file"]);
          assert(init.body.get("file").size > 0);
          const assetId = randomUUID();
          const item = {
            assetId,
            url:
              mediaOrigin +
              "/" +
              assetId +
              (path.endsWith("videos") ? ".mp4" : ".png"),
          };
          uploads.push(item);
          const record = material(
            assetId,
            item.url,
            init.body.get("file").type,
          );
          assets.set(assetId, record);
          return reply(record, 201);
        }
        if (path === "music-studio/options")
          return reply({
            available: true,
            prices: {
              unit: "REQUEST",
              pricingMode: "PARAMETERIZED",
              parameterCode: "version",
              parameterStageCode: "COMPOSE",
              variants: [
                { parameterValue: "v6", memberUnitCredit: 19 },
                { parameterValue: "v6-mini", memberUnitCredit: 0 },
              ],
            },
          });
        if (path === "music-studio/quote") {
          const price = sale(
            body.clientRequestId,
            body.input.version === "v6" ? 19 : 0,
            "MUSIC_STUDIO",
          );
          const q = {
            id: randomUUID(),
            clientRequestId: body.clientRequestId,
            featureCode: "MUSIC_STUDIO",
            merchantQuoteId: price.quoteId,
            quoteVersion: 2,
            inputDigest: "a".repeat(64),
            state: "QUOTED",
            credits: price.estimatedCredits,
            charged: false,
            unit: "REQUEST",
            quantity: 1,
            failureCode: null,
            result: null,
            expiresAt: price.expiresAt,
            refund: { state: "NONE", chargedCredits: 0, refundedCredits: 0 },
          };
          sales.set(price.quoteId, { price, input: body.input });
          operations.set(q.id, q);
          return reply(q);
        }
        if (path === "generation-quotes") {
          assert.equal(body.path, "/open/video-workflows");
          assert(!body.input.externalUserId);
          const price = sale(
            body.input.clientRequestId,
            33,
            "COMMERCE_REPLACEMENT",
          );
          sales.set(price.quoteId, { price, input: body.input });
          return reply(price);
        }
        const parts = path.split("/");
        if (path.startsWith("sdk/generation-quotes/"))
          return reply(sales.get(parts[2]).price);
        if (path.endsWith("/approve")) {
          if (flags.blocked) return reply({}, 409);
          const id = body.merchantQuoteId ?? parts[1],
            item = sales.get(id);
          assert(!item.approved);
          assert.equal(item.price.estimatedCredits, body.estimatedCredits);
          if (body.merchantQuoteId) {
            const q = operations.get(parts[1]);
            assert.equal(body.merchantQuoteId, q.merchantQuoteId);
            assert.equal(body.quoteVersion, q.quoteVersion);
            assert.equal(body.inputDigest, q.inputDigest);
          } else assert.equal(item.price.clientRequestId, body.clientRequestId);
          item.approved = true;
          return reply({ approvalId: id });
        }
        if (path.startsWith("music-studio/operations/")) {
          const q = operations.get(parts[2]);
          if (!q) return reply({}, 404);
          if (method === "GET") return reply(q);
          const item = sales.get(q.merchantQuoteId);
          assert(item.approved);
          assert.deepEqual(body, {
            quoteVersion: q.quoteVersion,
            inputDigest: q.inputDigest,
          });
          assert.equal(q.state, "QUOTED");
          q.charged = true;
          q.state = flags.failed ? "FAILED" : "COMPLETED";
          q.failureCode = flags.failed ? "SYNTHETIC_FAILURE" : null;
          q.result = flags.failed ? null : { total: 4, delivered: 3 };
          q.refund = {
            state: flags.failed ? "COMPLETED" : "NONE",
            chargedCredits: q.credits,
            refundedCredits: flags.failed ? q.credits : 0,
          };
          works.set(q.id, {
            time: new Date().toISOString(),
            id: q.id,
            input: item.input,
            clientRequestId: q.clientRequestId,
            state: q.state,
            credits: flags.failed ? 0 : q.credits,
            refunded: flags.failed,
            transferring: false,
            partial: !flags.failed,
            expired: false,
            tracks: flags.failed
              ? []
              : ["mp3", "m4a", "wav"].map((format, i) => ({
                  position: [2, 5, 9][i],
                  format,
                  expired: false,
                  durationMs: 2000,
                })),
          });
          if (flags.lost) return Promise.reject(new Error("lost"));
          return reply(q, 202);
        }
        if (path === "music-studio")
          return reply({
            items: [...works.values()].filter(
              (w) =>
                !query.has("clientRequestId") ||
                query.get("clientRequestId") === w.clientRequestId,
            ),
            nextCursor: null,
          });
        if (path.startsWith("music-studio/")) {
          if (parts[2] === "tracks") return flags.track(Number(parts[3]));
          return works.has(parts[1])
            ? reply(works.get(parts[1]))
            : reply({}, 404);
        }
        if (path === "video-workflows" && method === "GET")
          return reply({ items: [...videos.values()], nextCursor: null });
        if (path === "video-workflows" || path.endsWith("/submit")) {
          const item = sales.get(parts[1]);
          if (item) {
            assert(item.approved);
            assert.deepEqual(body, { externalUserId: actor });
          }
          const input = item?.input ?? body;
          const existing = [...videos.values()].find(
            (v) => v.submission.clientRequestId === input.clientRequestId,
          );
          if (existing)
            return reply(
              { existing: true, submission: existing.submission },
              202,
            );
          const submissionNo = `GS${randomUUID()}`;
          const now = new Date().toISOString();
          const submission = {
            submissionNo,
            clientRequestId: input.clientRequestId,
            contextKey: "COMMERCE_REPLACEMENT",
            kind: "VIDEO_WORKFLOW",
            status: "ACCEPTED",
            stage: "ACCEPTED",
            createdAt: now,
            updatedAt: now,
            generationTiming: {
              status: "IN_PROGRESS",
              version: null,
              acceptedAt: now,
              firstTerminalAt: null,
              durationMs: null,
              outcome: null,
              reason: null,
            },
          };
          videos.set(submissionNo, { submission, request: input });
          if (flags.lost) return Promise.reject(new Error("lost"));
          return reply({ existing: false, submission }, 202);
        }
        if (path.startsWith("generations/")) {
          const video = videos.get(parts[1]);
          if (!video) return reply({}, 404);
          const { submissionNo, clientRequestId, kind, createdAt, updatedAt } =
            video.submission;
          const status = flags.videoState ?? "SUCCEEDED",
            done = ["SUCCEEDED", "FAILED"].includes(status),
            success = status === "SUCCEEDED";
          const failure =
            status === "FAILED"
              ? {
                  code: "VIDEO_FAILED",
                  message: "合成视频失败",
                  failureStage: "GENERATION",
                }
              : null;
          const refunded = status === "FAILED" ? 33 : 0;
          return reply({
            submissionNo,
            clientRequestId,
            kind,
            createdAt,
            updatedAt,
            context: null,
            submission: { status: "HANDED_OFF", stage: "GENERATING" },
            generationId: null,
            jobNo: null,
            status,
            terminal: done,
            failure,
            credits: {
              net: 33 - refunded,
              charged: 33,
              refunded,
              status: refunded
                ? "REFUNDED"
                : status === "REFUND_PENDING"
                  ? "REFUND_PENDING"
                  : "CHARGED",
            },
            tasks: [
              {
                taskNo: "T-fixture",
                role: "OUTPUT",
                status,
                terminal: done,
                createdAt,
                updatedAt,
                finishedAt: done ? updatedAt : null,
                credits: {},
                failure,
                text: null,
                refundDisposition: null,
                results: success
                  ? [
                      {
                        assetId: randomUUID(),
                        fileAssetId: null,
                        type: "VIDEO",
                        available: true,
                        url: `${mediaOrigin}/video.mp4`,
                        mediaExpiresAt: null,
                        urlExpiresAt: null,
                      },
                    ]
                  : [],
              },
            ],
          });
        }
        assert.fail(path);
      } catch (error) {
        errors.push(error);
        throw error;
      }
    },
    { version: "0.6.0", accessKey: `ak-${"a".repeat(32)}` },
  );
  return {
    api,
    sales,
    operations,
    videos,
    works,
    calls,
    count,
    errors,
    uploads,
    assets,
    flags,
  };
}
