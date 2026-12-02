import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { type Exchanges, origin } from "./exchanges.ts";

const replica = "video-workflows/viral-replication";
const drama = "video-workflows/short-drama";
export const movie = `${origin}/media/fixture-result.mp4`;
export const scriptText = "合成剧本：在家展示杯子";
export const brief = {
  productName: "合成保温杯",
  sellingPoints: "便携保温",
  audience: { gender: "FEMALE", ageGroup: "24-30", tags: ["新锐白领"] },
  storyStyle: "家庭温情",
  durationSeconds: 20,
};

export function replicaCase(f: Exchanges, cancel = false) {
  f.expect("GET", `${replica}/options`, () => [
    {
      mode: "EXACT",
      recipes: ["direct-edit"],
      resolutions: ["1080p"],
      rates: { "1080p": 3 },
    },
  ]);
  const video = f.upload("materials/videos", "video/mp4");
  const image = f.upload(`${replica}/images`, "image/png", "id");
  const q = f.quote(`${replica}/quote`, 12, (input) =>
    assert.deepEqual(input, {
      mode: "EXACT",
      recipe: "direct-edit",
      resolution: "1080p",
      requirements: "合成茶杯",
      sourceAssetId: video,
      replacements: [
        {
          kind: "PRODUCT",
          imageAssetId: image,
          from: "原片中的商品",
          to: "合成茶杯",
        },
      ],
      audio: { voiceGender: "FEMALE", script: "合成文案" },
      subtitles: { removeOriginal: true, generateNew: true },
      aspectRatio: "3:4",
    }),
  );
  if (!cancel) {
    f.accepted(
      q,
      `${replica}/operations/${q.id}/confirm`,
      `${replica}/operations/${q.id}`,
    );
    f.expect("GET", `${replica}/finished`, () => ({
      items: [{ operationId: q.id, status: "PROCESSING", asset: null }],
      nextCursor: null,
    }));
    f.expect("GET", `${replica}/finished`, () => ({
      items: [
        {
          operationId: randomUUID(),
          status: "READY",
          asset: { url: `${origin}/other` },
        },
        { operationId: q.id, status: "READY", asset: { url: movie } },
      ],
      nextCursor: null,
    }));
  }
  return q;
}

export function dramaCase(f: Exchanges) {
  const image = f.upload("materials/images", "image/png");
  const script = f.quote(`${drama}/scripts/quote`, 5, (input) =>
    assert.deepEqual(input, { assetIds: [image], brief }),
  );
  const draftId = randomUUID();
  f.accepted(
    script,
    `${drama}/operations/${script.id}/confirm`,
    `${drama}/scripts/${script.id}`,
    { draftId },
  );
  const draftPath = `${drama}/drafts/${draftId}`;
  f.expect("GET", draftPath, () => ({ id: draftId, version: 2, scriptText }));
  f.expect("GET", `${drama}/video/options`, () => ({
    resolutions: ["1080p"],
    ratios: ["1:1"],
    rates: { "1080p": 2 },
    segmentMaxSeconds: 10,
  }));
  f.expect("PUT", draftPath, ({ body }) => {
    assert.deepEqual(body, { version: 2, scriptText: "修改后的合成剧本" });
    return { id: draftId, version: 3, scriptText: body.scriptText };
  });
  const video = f.quote(`${draftPath}/videos/quote`, 40, (input) =>
    assert.deepEqual(input, {
      draftVersion: 3,
      resolution: "1080p",
      ratio: "1:1",
    }),
  );
  f.accepted(
    video,
    `${drama}/operations/${video.id}/confirm`,
    `${drama}/videos/${video.id}`,
    { phase: "READY", result: { url: movie } },
  );
  return { script, video };
}
