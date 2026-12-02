import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { object, uuid } from "../../server/errors.ts";
import type { MerchantClient } from "../../server/merchant.ts";
import type { JsonObject } from "../../shared/types.ts";

type Workflow = Parameters<MerchantClient["videoWorkflow"]>[0];

export class QuoteCancelled extends Error {}

async function poll<T>(
  read: () => Promise<T>,
  status: (item: T) => string,
  waitMs: number,
) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const result = await read();
    const state = status(result);
    if (state === "COMPLETED" || state === "READY") return result;
    if (
      ![
        "ACCEPTED",
        "RUNNING",
        "CONFIRMING",
        "PLANNING",
        "GENERATING",
        "PROCESSING",
        "SUBMITTING",
        "PREPARING",
      ].includes(state)
    )
      throw new Error(`原单状态需核对（${state}）`);
    await delay(waitMs);
  }
  throw new Error("轮询到期，请用原操作编号查询");
}

// 仅验收用。每一笔的批准决定由测试宿主传入，确认使用冻结字段。
export class CommerceJourney {
  api: MerchantClient;
  user: string;
  waitMs: number;
  decide: (quote: JsonObject) => Promise<boolean>;
  constructor(
    api: MerchantClient,
    user: string,
    decide: CommerceJourney["decide"],
    waitMs = 1000,
  ) {
    this.api = api;
    this.user = user;
    this.waitMs = waitMs;
    this.decide = decide;
  }
  async upload(path: string, file: File, field: "id" | "assetId") {
    return uuid(
      object(await this.api.request(path, this.user, { file }))[field],
    );
  }
  async stage(
    tool: Workflow,
    quotePath: string,
    input: JsonObject,
    confirm: string,
    read: string,
  ) {
    const clientRequestId = randomUUID();
    const q = object(
      await this.api.videoWorkflow(tool, quotePath, this.user, "POST", {
        ...input,
        clientRequestId,
      }),
    );
    const id = uuid(q.id);
    const merchantQuoteId = uuid(q.merchantQuoteId);
    assert.equal(q.clientRequestId, clientRequestId);
    assert.equal(q.state, "QUOTED");
    assert.equal(q.charged, false);
    assert(Number.isSafeInteger(q.credits) && Number(q.credits) >= 0);
    assert(Number.isSafeInteger(q.quoteVersion) && Number(q.quoteVersion) > 0);
    assert.match(String(q.inputDigest), /^[a-f0-9]{64}$/);
    if (!(await this.decide(q))) throw new QuoteCancelled("宿主已取消本次报价");
    const frozen = { quoteVersion: q.quoteVersion, inputDigest: q.inputDigest };
    const approval = object(
      await this.api.request(
        `/open/feature-operations/${id}/approve`,
        this.user,
        {
          body: { ...frozen, merchantQuoteId, estimatedCredits: q.credits },
        },
      ),
    );
    assert.equal(approval.approvalId, merchantQuoteId);
    await this.api.videoWorkflow(
      tool,
      confirm.replace("{id}", id),
      this.user,
      "POST",
      frozen,
    );
    const record = await poll(
      async () => {
        const data = object(
          await this.api.videoWorkflow(
            tool,
            read.replace("{id}", id),
            this.user,
          ),
        );
        assert.equal(data.id, id);
        return data;
      },
      (value) => String(value.phase ?? value.state),
      this.waitMs,
    );
    return { quote: q, record };
  }
  async replica(video: File, image: File, settings: JsonObject) {
    const tool = "viral-replication";
    const options = await this.api.videoWorkflow(tool, "options", this.user);
    const { mode, resolution, productName, ...extra } = settings;
    const recipe = mode === "EXACT" ? "direct-edit" : "first-frame";
    assert(
      Array.isArray(options) &&
        options.some(
          (o) =>
            o.mode === mode &&
            o.recipes.includes(recipe) &&
            o.resolutions.includes(resolution),
        ),
    );
    const sourceAssetId = await this.upload(
      "/open/materials/videos",
      video,
      "assetId",
    );
    const imageAssetId = await this.upload(
      "/open/video-workflows/viral-replication/images",
      image,
      "id",
    );
    const { record } = await this.stage(
      tool,
      "quote",
      {
        ...extra,
        mode,
        recipe,
        resolution,
        sourceAssetId,
        requirements: String(productName),
        replacements: [
          {
            kind: "PRODUCT",
            from: "原片中的商品",
            to: productName,
            imageAssetId,
          },
        ],
      },
      "operations/{id}/confirm",
      "operations/{id}",
    );
    const delivery = await poll(
      async () => {
        const { items } = object(
          await this.api.videoWorkflow(tool, "finished", this.user),
        );
        assert(Array.isArray(items));
        return items.find((row) => row.operationId === record.id);
      },
      (row) => row?.status ?? "PROCESSING",
      this.waitMs,
    );
    assert.equal(typeof delivery?.asset?.url, "string");
    return delivery.asset.url as string;
  }
  async dramaScript(image: File, brief: JsonObject) {
    const tool = "short-drama";
    const assetId = await this.upload(
      "/open/materials/images",
      image,
      "assetId",
    );
    const { record } = await this.stage(
      tool,
      "scripts/quote",
      { assetIds: [assetId], brief },
      "operations/{id}/confirm",
      "scripts/{id}",
    );
    const draftId = uuid(record.draftId);
    const draft = object(
      await this.api.videoWorkflow(tool, `drafts/${draftId}`, this.user),
    );
    assert.equal(draft.id, draftId);
    return draft;
  }
  async dramaVideo(
    draft: JsonObject,
    scriptText: string,
    resolution: string,
    ratio: string,
  ) {
    const tool = "short-drama";
    const options = object(
      await this.api.videoWorkflow(tool, "video/options", this.user),
    );
    assert(
      Array.isArray(options.resolutions) &&
        options.resolutions.includes(resolution),
    );
    assert(Array.isArray(options.ratios) && options.ratios.includes(ratio));
    const path = `drafts/${uuid(draft.id)}`;
    if (scriptText !== draft.scriptText) {
      const saved = object(
        await this.api.videoWorkflow(tool, path, this.user, "PUT", {
          version: draft.version,
          scriptText,
        }),
      );
      assert.equal(saved.id, draft.id);
      assert(Number(saved.version) > Number(draft.version));
      draft = saved;
    }
    const { record } = await this.stage(
      tool,
      `${path}/videos/quote`,
      { draftVersion: draft.version, resolution, ratio },
      "operations/{id}/confirm",
      "videos/{id}",
    );
    const { url } = object(record.result);
    assert.equal(typeof url, "string");
    return url;
  }
  async digitalHuman(portrait: File, templateName: string) {
    const tool = "digital-human";
    const assetId = await this.upload(
      "/open/materials/images",
      portrait,
      "assetId",
    );
    const stage = (kind: string, input: JsonObject) =>
      this.stage(
        tool,
        `${kind}/quote`,
        input,
        `${kind}/{id}/confirm`,
        `${kind}/{id}`,
      );
    const review = await stage("portrait-review", { assetId });
    assert.deepEqual(object(review.record.result).assetId, assetId);
    assert.equal(object(review.record.result).portraitApproved, true);
    const consent = object(
      await this.api.videoWorkflow(
        tool,
        "portrait-consents",
        this.user,
        "POST",
        {
          assetId,
          reviewId: review.record.id,
          subjectKind: "SYNTHETIC",
          statementVersion: "synthetic-v1",
          accepted: true,
        },
      ),
    );
    const presets = await this.api.videoWorkflow(tool, "presets", this.user);
    assert(Array.isArray(presets));
    let voice = presets.find((v) => v.status === "UNREGISTERED");
    assert(voice, "验收需要一项尚未就绪的系统音色");
    const preset = `presets/${encodeURIComponent(voice.id)}`;
    voice = object(
      await this.api.videoWorkflow(
        tool,
        `${preset}/prepare`,
        this.user,
        "POST",
      ),
    );
    if (voice.status !== "READY") {
      assert(["PREPARING", "SUBMITTING"].includes(voice.status));
      voice = await poll(
        async () => {
          await delay(this.waitMs);
          return object(
            await this.api.videoWorkflow(
              tool,
              `${preset}/refresh`,
              this.user,
              "POST",
            ),
          );
        },
        (v) => String(v.status),
        0,
      );
    }
    const templates = await this.api.videoWorkflow(
      tool,
      "script/templates",
      this.user,
    );
    assert(Array.isArray(templates));
    const template = templates.find((t) => t.name === templateName);
    assert(template);
    const script = await stage("script", {
      styleId: template.id,
      prompt: "介绍合成商品",
    });
    const speech = await stage("speech", {
      text: script.record.prompt,
      voiceId: voice.voiceId,
    });
    const video = await stage("video", {
      consentId: uuid(consent.id),
      speechId: speech.record.id,
      prompt: "自然口播",
    });
    const media = await this.api.videoWorkflow(
      tool,
      `video/${uuid(video.record.id)}/media`,
      this.user,
    );
    assert(media instanceof Blob && media.size > 0);
    return video.record;
  }
}
