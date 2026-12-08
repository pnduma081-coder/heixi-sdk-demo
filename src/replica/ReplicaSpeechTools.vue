<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { RequestRecord } from "../../shared/types.ts";
import { message } from "../api.ts";
import type {
  CommerceQuote,
  createCommerceWorkflow,
} from "../commerce-workflow.ts";
import type { Media, Reference } from "./replica-media.ts";

const props = defineProps<{
  flow: ReturnType<typeof createCommerceWorkflow>;
  source: Reference | null;
  product: string;
  script: string;
  image: Media | null;
  disabled: boolean;
  requests: RequestRecord[];
  upload: (media: Media, kind: "video" | "image") => Promise<string>;
}>();
const emit = defineEmits<{
  apply: [text: string];
  busy: [value: boolean];
  refresh: [];
}>();
const rewriteName = ref("");
let nameInitialized = false;
const busy = ref(false),
  error = ref(""),
  notice = ref(""),
  recognized = ref("");
const quote = ref<CommerceQuote>(),
  accepted = ref(false),
  result = ref("");
const dialog = ref<HTMLDialogElement>();
const rewriteOpen = ref(false);
function openDialog() {
  rewriteOpen.value = true;
  dialog.value?.showModal();
}
let attempt: { key: string; requestId: string } | undefined;
const records = computed(() =>
  props.requests.filter(
    (row) => row.operation === "viral-replication:POST:script/quote",
  ),
);
watch(
  () => props.source?.url,
  () => {
    recognized.value = "";
    notice.value = "";
  },
);
async function run(work: () => Promise<void>) {
  if (busy.value || props.disabled) return;
  busy.value = true;
  emit("busy", true);
  error.value = "";
  try {
    await work();
  } catch (cause) {
    error.value = message(cause);
  } finally {
    busy.value = false;
    emit("busy", false);
  }
}
function recognize() {
  return run(async () => {
    if (!props.source) throw new Error("请先选择参考视频。");
    const sourceAssetId = await props.upload(props.source, "video");
    const row = await props.flow.write("source-speech", { sourceAssetId });
    if (row.state === "PENDING") {
      notice.value = "识别仍在处理中，可再次点击查询同一原片。";
      return;
    }
    if (row.state !== "COMPLETED" || typeof row.text !== "string")
      throw new Error("识别回执无效，请保留原片稍后查询。");
    recognized.value = row.text;
    if (!props.script.trim() && row.text) emit("apply", row.text);
    notice.value = row.text
      ? "原片口播已识别。可恢复识别稿，或继续编辑现有文案。"
      : "没有识别出原片口播，可以自行填写文案。";
  });
}
function getQuote() {
  return run(async () => {
    if (accepted.value && !result.value) {
      openDialog();
      return;
    }
    if (!nameInitialized) {
      rewriteName.value = props.product;
      nameInitialized = true;
    }
    openDialog();
    const source = recognized.value.trim() || props.script.trim();
    const productName = rewriteName.value.trim();
    if (!productName || [...productName].length > 20)
      throw new Error("口播改写使用的商品名称须为1–20字。");
    if (!/[\p{L}\p{N}]/u.test(source) || [...source].length > 500)
      throw new Error("请先识别或填写500字以内的原口播。");
    const body = {
      productName,
      source,
      ...(props.image
        ? { imageAssetId: await props.upload(props.image, "image") }
        : {}),
    };
    const key = JSON.stringify(body);
    if (
      attempt?.key !== key ||
      (quote.value && Date.parse(quote.value.expiresAt) <= Date.now())
    ) {
      attempt = { key, requestId: crypto.randomUUID() };
      quote.value = undefined;
    }
    attempt ??= { key, requestId: crypto.randomUUID() };
    quote.value ??= await props.flow.quote(
      "script/quote",
      body,
      attempt.requestId,
    );
    accepted.value = false;
    result.value = "";
    emit("refresh");
    openDialog();
  });
}
async function follow() {
  if (!quote.value) return;
  const row = await props.flow.follow(quote.value, (current) => {
    notice.value =
      current.state === "RECONCILIATION_REQUIRED"
        ? "改写结果待核对，请保留原单。"
        : "正在查询口播改写原单…";
  });
  if (typeof row.script !== "string") throw new Error("原单未返回改写文案。");
  result.value = row.script;
  notice.value = "口播改写已完成，可预览后应用。";
}
function confirm() {
  return run(async () => {
    if (!quote.value || accepted.value) return;
    const row = await props.flow.confirm(quote.value);
    if (
      row.charged !== true &&
      !["ACCEPTED", "RUNNING", "COMPLETED"].includes(String(row.state))
    )
      throw new Error("原单尚未确认受理，请核对状态。");
    accepted.value = true;
    emit("refresh");
    await follow();
  });
}
function query() {
  return run(async () => {
    if (!quote.value) return;
    const row = await props.flow.status(quote.value);
    if (row.state === "QUOTED" && row.charged === false) {
      accepted.value = false;
      notice.value = "原单仍待批准，未重新发起生成。";
      return;
    }
    accepted.value = true;
    await follow();
  });
}
function restore(record: RequestRecord) {
  return run(async () => {
    const recovered = await props.flow.recover(record);
    quote.value = recovered.quote;
    rewriteName.value =
      typeof record.body.productName === "string"
        ? record.body.productName
        : "";
    nameInitialized = true;
    accepted.value = recovered.current.charged === true;
    result.value = "";
    openDialog();
    if (accepted.value) await follow();
  });
}
function editName(event: Event) {
  rewriteName.value = (event.target as HTMLInputElement).value;
  if (!accepted.value) {
    quote.value = undefined;
    attempt = undefined;
    error.value = "";
  }
}
function applyResult() {
  if (result.value) {
    emit("apply", result.value);
    dialog.value?.close();
  }
}
</script>
<template>
 <div class="rp-speech-tools">
  <div class="rp-actions"><button type="button" :disabled="disabled||busy||!source" @click="recognize">识别／查询原片口播</button><button v-if="recognized" type="button" :disabled="disabled||busy" @click="emit('apply',recognized)">恢复识别口播</button><button type="button" :disabled="disabled||busy||!source||!script.trim()" @click="getQuote">获取口播改写报价</button></div>
  <small>识别与改写仅在点击后调用；AI改写按独立报价批准。</small>
  <small v-if="notice" role="status">{{ notice }}</small><p v-if="error" class="rp-error" role="alert">{{ error }}</p>
  <details v-if="records.length"><summary>本机口播改写记录</summary><button v-for="record in records" :key="record.id" type="button" :disabled="disabled||busy||!record.response" @click="restore(record)">读取改写原单 {{ record.id }}</button></details>
  <dialog ref="dialog" class="rp-speech-dialog" aria-label="口播改写报价与结果" @close="rewriteOpen=false"><header><h2>口播改写</h2><button type="button" @click="dialog?.close()">关闭</button></header><div v-if="rewriteOpen" class="rp-fields"><label class="rp-label" for="rpRewriteName">口播改写商品名称（最多20字）</label><input id="rpRewriteName" type="text" :value="rewriteName" maxlength="20" :disabled="busy||accepted" @input="editName" /><button v-if="!quote" type="button" :disabled="busy||disabled||!rewriteName.trim()||[...rewriteName.trim()].length>20" @click="getQuote">获取改写报价</button><p v-if="quote">本次改写报价 <strong>{{ quote.credits }} 算力</strong></p><small v-if="quote" class="rp-order">原操作 {{ quote.id }}</small><textarea v-if="result" :value="result" readonly aria-label="改写口播预览" rows="5"/><small v-if="notice" role="status">{{ notice }}</small><p v-if="error" class="rp-error" role="alert">{{ error }}</p><div class="rp-actions"><button v-if="quote&&!accepted" type="button" :disabled="disabled||busy" @click="confirm">批准并确认改写</button><button v-if="accepted&&!result" type="button" :disabled="disabled||busy" @click="query">查询改写原单</button><button v-if="result" type="button" :disabled="disabled||busy" @click="applyResult">使用改写口播</button></div></div></dialog>
 </div>
</template>
<style scoped>
.rp-speech-tools { display:grid; gap:8px; margin-top:10px; }
.rp-speech-dialog { width:min(620px,calc(100vw - 28px)); border:1px solid #d7e0ea; border-radius:11px; padding:0; color:inherit; }
.rp-speech-dialog > header { padding:14px 18px; }
.rp-speech-dialog textarea { height:auto; }
.rp-speech-dialog::backdrop { background:#20203766; }
</style>
