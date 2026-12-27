<script setup lang="ts">
import { computed, ref } from "vue";
import { replacementModels } from "../../shared/studio.ts";
import type { JsonObject } from "../../shared/types.ts";
import { pretty } from "../api.ts";

const props = defineProps<{
  music?: boolean;
  body: JsonObject;
  quote?: JsonObject;
  submissionNo?: string;
  response: unknown;
  position?: number;
  workId?: string;
}>();
const index = ref(0);
const examples = computed(() => {
  const q = props.quote ?? {},
    externalUserId = "<登录用户映射>",
    user = { externalUserId };
  const id = props.workId || q.id || "{id}",
    quote = q.quoteId || "{quoteId}";
  const frozen = {
    quoteVersion: q.quoteVersion ?? "<原版本>",
    inputDigest: q.inputDigest ?? "<原摘要>",
  };
  const path = "/open/video-workflows",
    music = "/open/music-studio";
  const input = props.body;
  const list: [string, unknown][] = props.music
    ? [
        [`GET ${music}/options`, user],
        [`POST ${music}/quote`, { query: user, body: input }],
        [
          `POST /open/feature-operations/${id}/approve`,
          {
            externalUserId,
            merchantQuoteId: q.merchantQuoteId ?? "<商户报价编号>",
            estimatedCredits: q.credits ?? "<本次算力>",
            ...frozen,
          },
        ],
        [
          `POST ${music}/operations/${id}/confirm`,
          { query: user, body: frozen },
        ],
        [`GET ${music}/operations/${id}`, user],
        [
          `GET ${music}`,
          {
            externalUserId,
            clientRequestId: input.clientRequestId,
            cursor: "<可选，上一页 nextCursor>",
            completed: "1（可选）",
          },
        ],
        [`GET ${music}/${id}`, user],
        [`GET ${music}/${id}/tracks/${props.position ?? "{position}"}`, user],
      ]
    : [
        ["GET /open/models", { ...user, ...replacementModels }],
        [
          "POST /open/materials/videos",
          { query: user, multipart: { file: "原片" } },
        ],
        [
          "POST /open/materials/images",
          { query: user, multipart: { file: "模特图或商品图" } },
        ],
        ["GET /open/materials/{assetId}", user],
        [`POST ${path}`, { externalUserId, ...input }],
        ["POST /open/generation-quotes", { externalUserId, path, input }],
        [
          `POST /open/generation-quotes/${quote}/approve`,
          {
            externalUserId,
            clientRequestId: input.clientRequestId,
            estimatedCredits: q.estimatedCredits ?? "<报价总额>",
          },
        ],
        [`POST /open/generation-quotes/${quote}/submit`, user],
        [
          `GET /open/generations/${props.submissionNo || "{submissionNo}"}`,
          user,
        ],
        ["GET /open/history/submissions/recoverable", user],
        [
          `GET ${path}`,
          { externalUserId, workflowType: "COMMERCE_REPLACEMENT" },
        ],
      ];
  return list;
});
</script>
<template>
  <section class="surface">
    <h2>调用示例</h2>
    <p class="hint">以下接口使用 /api/v1 前缀。参数随表单和原单更新，身份由后端注入。通过表单执行调用，批准仅在同意报价后执行。</p>
    <label>接口<select aria-label="接口" v-model="index"><option v-for="([path],i) in examples" :key="path" :value="i">{{ path }}</option></select></label>
    <div class="two-columns">
      <div>请求参数<pre class="response">{{ pretty(examples[index][1]) }}</pre></div>
      <div>最近一次调用响应<pre class="response">{{ pretty(response) || "等待调用" }}</pre></div>
    </div>
  </section>
</template>
