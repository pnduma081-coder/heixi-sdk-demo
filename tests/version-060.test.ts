import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { sdkSignature } from "../server/connection.ts";
import { actor, Exchanges } from "./f067/exchanges.ts";
import { brief, dramaCase, movie, replicaCase } from "./f067/page-cases.ts";
import { CommerceJourney } from "./f067/workflows.ts";

const png = new File(["synthetic"], "fixture.png", { type: "image/png" });
const mp4 = new File(["synthetic"], "fixture.mp4", { type: "video/mp4" });
const replicaSettings = {
  productName: "合成茶杯",
  mode: "EXACT",
  resolution: "1080p",
  audio: { voiceGender: "FEMALE", script: "合成文案" },
  subtitles: { removeOriginal: true, generateNew: true },
  aspectRatio: "3:4",
};

for (const cancel of [true, false]) {
  test(
    "0.6 API 复刻整片 " +
      (cancel ? "取消后没有批准和确认" : "批准、原单轮询、成片归属"),
    async (t) => {
      const f = new Exchanges();
      t.after(() => f.done());
      replicaCase(f, cancel);
      const journey = new CommerceJourney(
        f.api,
        actor,
        async (q) => {
          assert.equal(q.credits, 12);
          return !cancel;
        },
        0,
      );
      const run = journey.replica(mp4, png, replicaSettings);
      if (cancel) await assert.rejects(run, /取消/);
      else assert.equal(await run, movie);
    },
  );
}

test("0.6 API 短剧剧本和视频分别批准，使用编辑后的稿件版本", async (t) => {
  const f = new Exchanges();
  t.after(() => f.done());
  const { script, video } = dramaCase(f);
  const prices: unknown[] = [];
  const journey = new CommerceJourney(
    f.api,
    actor,
    async (q) => {
      prices.push(q.credits);
      return true;
    },
    0,
  );
  const draft = await journey.dramaScript(png, brief);
  assert.equal(
    await journey.dramaVideo(draft, "修改后的合成剧本", "1080p", "1:1"),
    movie,
  );
  assert.deepEqual(prices, [5, 40]);
  assert.notEqual(script.clientRequestId, video.clientRequestId);
  assert.notEqual(script.id, video.id);
});

test("0.6 API 数字人审核、合成人物授权、系统音色准备、模板、配音、成片", async (t) => {
  const f = new Exchanges();
  t.after(() => f.done());
  const prefix = "video-workflows/digital-human/";
  const image = f.upload("materials/images", "image/png");
  const stage = (kind: string, credits: number, input: object, output = {}) => {
    const q = f.quote(`${prefix + kind}/quote`, credits, (value) =>
      assert.deepEqual(value, input),
    );
    const path = `${prefix + kind}/${q.id}`;
    f.accepted(q, `${path}/confirm`, path, output);
    return q.id;
  };
  const reviewId = stage(
    "portrait-review",
    0,
    { assetId: image },
    { result: { assetId: image, portraitApproved: true } },
  );
  const consentId = randomUUID();
  f.expect(
    "POST",
    `${prefix}portrait-consents`,
    ({ body }) => {
      assert.deepEqual(body, {
        assetId: image,
        reviewId,
        subjectKind: "SYNTHETIC",
        statementVersion: "synthetic-v1",
        accepted: true,
      });
      return { id: consentId };
    },
    201,
  );
  const preset = {
    id: "voice_0001",
    voiceId: "preset:voice_0001",
    name: "测试音色",
  };
  f.expect("GET", `${prefix}presets`, () => [
    { ...preset, status: "UNREGISTERED" },
  ]);
  for (const [step, state] of [
    ["prepare", "SUBMITTING"],
    ["refresh", "PREPARING"],
    ["refresh", "READY"],
  ]) {
    f.expect(
      "POST",
      `${prefix}presets/voice_0001/${step}`,
      ({ body }) => {
        assert.equal(body, undefined);
        return { ...preset, status: state };
      },
      step === "prepare" ? 202 : 200,
    );
  }
  f.expect("GET", `${prefix}script/templates`, () => [
    { id: "other", name: "其他" },
    { id: "showcase", name: "商品介绍" },
  ]);
  stage(
    "script",
    2,
    { styleId: "showcase", prompt: "介绍合成商品" },
    { prompt: "一只合成杯子" },
  );
  const speechId = stage("speech", 3, {
    voiceId: preset.voiceId,
    text: "一只合成杯子",
  });
  const videoId = stage("video", 10, {
    consentId,
    speechId,
    prompt: "自然口播",
  });
  f.expect(
    "GET",
    `${prefix}video/${videoId}/media`,
    () => new Blob(["fixture-media"], { type: "video/mp4" }),
  );
  const journey = new CommerceJourney(f.api, actor, async () => true, 0);
  assert.equal((await journey.digitalHuman(png, "商品介绍")).id, videoId);
});

test("0.6 测试签名绑定宿主来源，未授权的功能保留 403 且不降级", async (t) => {
  const f = new Exchanges();
  t.after(() => f.done());
  const host = "https://merchant.f067.test";
  f.expect("POST", "sdk/signature", ({ body }) => {
    assert.deepEqual(body, { parentOrigin: host, externalUserId: actor });
    return {
      signature: "fixture-only",
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    };
  });
  assert((await sdkSignature(f.api, actor, host)) === "fixture-only");
  f.expect("GET", "video-workflows/digital-human/presets", () => null, 403);
  await assert.rejects(f.api.videoWorkflow("digital-human", "presets", actor), {
    status: 403,
  });
});
