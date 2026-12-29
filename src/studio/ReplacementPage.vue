<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import {
  type ReplacementModel,
  type VideoGeneration,
  videoDefaults,
} from "../../shared/studio.ts";
import type { JsonObject, RequestRecord } from "../../shared/types.ts";
import { ApiError, api, pretty } from "../api.ts";
import { asObject, submissionNumber } from "../api-test.ts";
import { mediaUrl } from "../commerce-workflow.ts";
import { videoOptions } from "../model-options.ts";
import { requestStatusLabel } from "../request-status.ts";
import DebugExamples from "./DebugExamples.vue";
import {
  download,
  type StudioProps,
  states,
  useQuoteExpiry,
  useStudio,
} from "./use-studio.ts";
import "./studio.css";

const props = defineProps<StudioProps>();
const emit = defineEmits<{ refresh: [] }>();
const {
  resultPanel,
  alert,
  revealResult,
  call,
  run,
  track,
  busy,
  error,
  response,
  signal,
  polling,
} = useStudio(props.user, () => emit("refresh"));
type Asset = { assetId: string; url: string };
const source = ref<Asset>(),
  person = ref<Asset>(),
  products = ref<Asset[]>([]);
const models = ref<ReplacementModel[]>([]),
  modelId = ref(""),
  prompt = ref("");
const model = computed(() =>
  models.value.find((m) => m.publicModelCode === modelId.value),
);
const capability = computed(() =>
  asObject(asObject(model.value?.capabilities).video),
);
const specs = ref({ duration: "", ratio: "", resolution: "" });
const fields = [
  ["duration", "时长（秒）", "durations"],
  ["ratio", "比例", "ratios"],
  ["resolution", "清晰度", "resolutions"],
] as const;
function choices(key: string) {
  const values = capability.value[key];
  return Array.isArray(values)
    ? values.filter((v) => typeof v === "string" && v)
    : [];
}
function select() {
  specs.value = { duration: "", ratio: "", resolution: "" };
  if (!model.value) return;
  try {
    const { duration, ratio, resolution } = videoOptions(capability.value);
    specs.value = { duration, ratio, resolution };
    error.value = "";
  } catch {
    error.value = "此模型的规格不完整，请切换模型。";
  }
}
async function load() {
  models.value = [];
  modelId.value = "";
  const result = await call<ReplacementModel[]>("replacementModels");
  models.value = result.filter(
    (m) => m.publicModelCode && m.parameterSchemaVersion,
  );
  modelId.value = String(
    (models.value.find((m) => m.isDefault === true) ?? models.value[0])
      ?.publicModelCode ?? "",
  );
  select();
}
const analysisCredit = computed(() => model.value?.analysisCredit ?? 0);
const prices = computed(() => {
  const list = asObject(model.value?.pricing).variants;
  return Array.isArray(list)
    ? list.map(asObject).filter((v) => v.resolution === specs.value.resolution)
    : [];
});
const materialSlots = computed(() => {
  const slots = [
    { label: "原片（必填）", asset: source.value },
    { label: "模特图", asset: person.value },
    ...products.value.map((asset, i) => ({
      label: i === 0 ? "商品图 1 · 主图" : `商品图 ${i + 1}`,
      asset,
    })),
  ];
  if (products.value.length < 3)
    slots.push({ label: "添加商品图", asset: undefined });
  return slots;
});
function change(index: number, asset?: Asset) {
  if (index === 0) source.value = asset;
  else if (index === 1) person.value = asset;
  else if (asset) products.value.splice(index - 2, 1, asset);
  else products.value.splice(index - 2, 1);
}
function move(index: number, direction: number) {
  const [item] = products.value.splice(index, 1);
  products.value.splice(index + direction, 0, item);
}
function upload(event: Event, index: number) {
  const input = event.target as HTMLInputElement,
    file = input.files?.[0];
  if (!file) return;
  input.value = "";
  void run(async () => {
    const form = new FormData();
    form.set("file", file);
    const asset = await api<Asset>(
      index === 0 ? "/api/materials/video" : "/api/materials/image",
      { userId: props.user.id, form, signal },
    );
    signal.throwIfAborted();
    if (!asset.assetId || !mediaUrl(asset.url))
      throw new Error("上传未返回有效的素材编号和地址");
    change(index, { assetId: asset.assetId, url: asset.url });
    response.value = asset;
  });
}
const requestId = ref(crypto.randomUUID() as string);
const payload = computed(() => ({
  ...videoDefaults,
  clientRequestId: requestId.value,
  modelId: modelId.value,
  parameterSchemaVersion: model.value?.parameterSchemaVersion ?? "",
  prompt: prompt.value,
  ...specs.value,
  materials: [
    ...(source.value ? [{ role: "REFERENCE_VIDEO", ...source.value }] : []),
    ...(person.value ? [{ role: "MODEL", ...person.value }] : []),
    ...products.value.map((asset, i) => ({
      role: `PRODUCT_${i + 1}`,
      ...asset,
    })),
  ],
}));
const records = computed(() =>
  props.requests.filter((r) =>
    ["replacementDirect", "replacementQuote"].includes(r.operation),
  ),
);
const original = ref<JsonObject>(),
  quote = ref<JsonObject>(),
  result = ref<JsonObject>(),
  no = ref(""),
  status = ref("");
const canCreate = computed(
  () =>
    !original.value &&
    props.ready &&
    !busy.value &&
    model.value &&
    specs.value.duration &&
    source.value &&
    (person.value || products.value.length),
);
const expired = useQuoteExpiry(() => quote.value?.expiresAt);
const poller = track(
  async (submissionNo, abort) => {
    const data = await call<VideoGeneration>(
      "replacementStatus",
      { submissionNo, clientRequestId: requestId.value },
      abort,
    );
    if (
      data.kind !== "VIDEO_WORKFLOW" ||
      data.clientRequestId !== requestId.value ||
      data.submissionNo !== submissionNo
    )
      throw new Error("平台返回的受理号或请求号不匹配");
    return data;
  },
  (data) => {
    result.value = data;
    error.value = "";
    return data.terminal === true;
  },
);
const timing = ref<JsonObject>({});
const videos = computed(() => {
  if (
    result.value?.terminal !== true ||
    !["SUCCEEDED", "PARTIAL"].includes(String(result.value.status))
  )
    return [];
  const tasks = result.value?.tasks;
  return Array.isArray(tasks)
    ? tasks
        .filter((t) => t.role === "OUTPUT" && Array.isArray(t.results))
        .flatMap((t) => t.results)
        .filter((a) => a.type === "VIDEO" && a.available === true)
        .map((a) => mediaUrl(a.url))
        .filter(Boolean)
    : [];
});
function start(data: unknown) {
  const row = asObject(data);
  const submission = asObject(row.submission);
  timing.value = {};
  no.value = "";
  if (!submissionNumber(row)) return;
  if (
    submission.kind !== "VIDEO_WORKFLOW" ||
    submission.contextKey !== "COMMERCE_REPLACEMENT" ||
    submission.clientRequestId !== requestId.value ||
    submission.submissionNo !== submissionNumber(row)
  ) {
    error.value = "受理类型、功能或请求号与原单不一致，请查询平台历史。";
    return;
  }
  no.value = submissionNumber(row);
  timing.value = asObject(submission.generationTiming);
  result.value = submission;
  status.value = "ACCEPTED";
  poller.start(no.value);
}
function recover() {
  void run(async () => {
    start(
      await call("replacementRecover", { clientRequestId: requestId.value }),
    );
  }, true);
}
function restore(record: RequestRecord) {
  poller.stop();
  error.value = "";
  result.value = undefined;
  requestId.value = record.id;
  original.value = record.body;
  status.value = record.status;
  quote.value =
    record.operation === "replacementQuote" && record.response
      ? asObject(record.response)
      : undefined;
  start(record.response);
}
function reset(copy: boolean) {
  const saved = original.value;
  poller.stop();
  original.value = quote.value = result.value = undefined;
  timing.value = {};
  requestId.value = crypto.randomUUID();
  no.value = status.value = error.value = prompt.value = "";
  source.value = person.value = undefined;
  products.value = [];
  if (copy && saved) {
    prompt.value = String(saved.prompt ?? "");
    const list = Array.isArray(saved.materials) ? saved.materials : [];
    for (const { role, assetId, url } of list) {
      change(
        role === "REFERENCE_VIDEO"
          ? 0
          : role === "MODEL"
            ? 1
            : products.value.length + 2,
        { assetId, url },
      );
    }
    modelId.value = String(saved.modelId);
    if (
      model.value &&
      model.value.parameterSchemaVersion === saved.parameterSchemaVersion
    ) {
      const { duration, ratio, resolution } = videoOptions(
        capability.value,
        saved,
      );
      specs.value = { duration, ratio, resolution };
    } else {
      modelId.value = "";
      error.value = "原模型或版本已变化，请重新选择。";
    }
  } else select();
}
function create(direct: boolean) {
  if (
    !canCreate.value ||
    (direct &&
      !window.confirm(
        "直接生成将按实际参考输入、成片规格和本单分析费扣费，确定提交？",
      ))
  )
    return;
  void run(async () => {
    const body = payload.value;
    original.value = body;
    status.value = "UNCONFIRMED";
    const data = await call(
      direct ? "replacementDirect" : "replacementQuote",
      body,
    ).catch((cause) => {
      if (!direct || (cause instanceof ApiError && cause.status === 403))
        status.value = "REJECTED";
      throw cause;
    });
    revealResult();
    if (direct) start(data);
    else {
      quote.value = data;
      status.value = "QUOTED";
      start(data);
    }
  }, true);
}
function submit() {
  const q = quote.value;
  if (
    !q ||
    expired.value ||
    status.value !== "QUOTED" ||
    !window.confirm(`同意本次报价 ${q.estimatedCredits} 算力并生成视频？`)
  )
    return;
  void run(async () => {
    status.value = "UNCONFIRMED";
    start(
      await call("replacementSubmit", {
        quoteId: q.quoteId,
        clientRequestId: requestId.value,
        estimatedCredits: q.estimatedCredits,
      }),
    );
  }, true);
}
const history = ref<JsonObject[]>([]),
  cursor = ref("");
function historyPage(next = false) {
  void run(async () => {
    const data = await call(
      "replacementHistory",
      next ? { cursor: cursor.value } : {},
    );
    const rows = Array.isArray(data.items) ? data.items.map(asObject) : [];
    history.value = next ? [...history.value, ...rows] : rows;
    cursor.value = String(data.nextCursor ?? "");
  });
}
function historyId(item: JsonObject) {
  return String(
    item.clientRequestId ??
      asObject(item.submission).clientRequestId ??
      asObject(item.request).clientRequestId ??
      "",
  );
}
function openHistory(item: JsonObject) {
  const id = historyId(item);
  reset(false);
  requestId.value = id;
  original.value = asObject(item.request);
  // 历史项不是 202 受理响应。只取历史标识，状态和媒体由当前用户的原单查询返回。
  no.value = submissionNumber(item);
  status.value = "ACCEPTED";
  poller.start(no.value);
}
function save(url: string) {
  void run(async () => {
    const media = await fetch(url, {
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
    });
    if (
      !media.ok ||
      !/^video\/(mp4|quicktime|webm)(;|$)/i.test(
        media.headers.get("content-type") ?? "",
      )
    )
      throw new Error("未取得成片，可打开原片地址保存。");
    const blob = await media.blob();
    signal.throwIfAborted();
    const objectUrl = URL.createObjectURL(blob);
    download(
      objectUrl,
      `${no.value}.${blob.type === "video/webm" ? "webm" : blob.type === "video/quicktime" ? "mov" : "mp4"}`,
    );
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  });
}
onMounted(() => {
  if (!props.ready) return;
  if (records.value[0] && !props.debug && !props.quoteOnly)
    restore(records.value[0]);
  void run(load);
});
</script>

<template>
  <div class="studio" :class="{'management-page':!debug}">
    <header class="page-heading"><div><h1>带货替换</h1><p>只换人、只换商品或同时替换。视频按实际参考输入和成片规格计费，素材分析费每单只计一次。</p></div></header>
    <p v-if="!ready" class="error">请先连接商户并完成 API 配置。</p>
    <p v-if="error" ref="alert" class="error" role="alert">{{ error }}</p>
    <div class="api-test-layout">
      <section class="surface">
        <div class="toolbar"><h2>{{ original?'原单参数':'替换设置' }}</h2><button :disabled="busy||!ready" @click="run(load)">刷新模型</button></div>
        <template v-if="original">
          <div class="actions"><button :disabled="busy" @click="reset(false)">新建创作</button><button v-if="original.materials" :disabled="busy" @click="reset(true)">复制参数修改</button></div>
          <p class="hint">原单已锁定。结果不明时，请先查询原单。</p>
          <pre class="response">{{ pretty(original) }}</pre>
        </template>
        <fieldset v-else :disabled="busy||!ready">
          <label>视频模型<select v-model="modelId" @change="select"><option value="" disabled>{{ models.length?'请选择模型':'暂无授权模型' }}</option><option v-for="m in models" :key="String(m.publicModelCode)" :value="m.publicModelCode">{{ m.modelName || m.publicModelCode }}</option></select></label>
          <div class="api-test-options">
            <label v-for="[key,label,values] in fields" :key="key">{{ label }}<select v-model="specs[key]"><option v-for="v in choices(values)" :key="v">{{ v }}</option></select></label>
          </div>
          <div class="api-test-estimate"><strong>当前规格目录价</strong>
            <p v-for="v in prices" :key="String(v.key)" class="hint">生成 {{ v.referenceVideoUnitCredit ?? v.unitCredit }} 算力 / {{ v.unit==='SECOND'?'秒':'次' }}<span v-if="v.referenceVideoInputUnitCredit!=null">，参考输入 {{ v.referenceVideoInputUnitCredit }} 算力 / 秒</span></p>
            <p v-if="model" class="hint">素材分析 {{ analysisCredit }} 算力 / 单{{ analysisCredit===0?'（免费）':'（已计入整单报价）' }}</p>
            <p class="hint">重试不重复收取分析费。分析失败且未创建视频时不单独扣费。最终以平台报价、扣费为准。</p>
          </div>
          <template v-if="!quoteOnly"><h3>原片和替换素材</h3><p class="hint">添加一条 MP4 / MOV 原片。只换人就放模特图，只换商品就放商品图。商品图最多三张，第一张定款，其余补充细节。</p>
          <div v-for="(slot,i) in materialSlots" :key="i" class="entry">
            <video v-if="i===0 && slot.asset" controls :src="slot.asset.url" preload="metadata"></video>
            <img v-else-if="slot.asset" :src="slot.asset.url" :alt="slot.label" width="68" height="68" style="object-fit:contain">
            <span><label>{{ slot.label }}{{ slot.asset?' · 更换':'' }}<input type="file" :accept="i===0?'video/mp4,video/quicktime':'image/png,image/jpeg,image/webp'" @change="upload($event,i)"></label></span>
            <template v-if="slot.asset">
              <button v-if="i>2" @click="move(i-2,-1)">前移</button>
              <button v-if="i>=2 && i-2<products.length-1" @click="move(i-2,1)">后移</button>
              <button @click="change(i)">移除</button>
            </template>
          </div>
          <p v-if="person && products.length" class="hint" role="status">默认同时更换模特和商品。“其余不变”会保留其他内容。若只换商品，请明确写“保留原人物，只替换手中的商品”。</p>
          <label>补充要求（选填）<textarea v-model="prompt" maxlength="25000" placeholder="例如，保留原片运镜和背景"></textarea></label>
          <div class="actions"><button class="primary" :disabled="!canCreate" @click="create(false)">报价试算</button><button :disabled="!canCreate" @click="create(true)">直接生成</button></div>
          <p class="hint">报价试算不扣费，须另行同意后才会生成。直接生成会提交收费任务。</p></template>
        </fieldset>
      </section>
      <div v-if="!quoteOnly" class="stack">
        <section class="surface" ref="resultPanel" aria-live="polite">
          <div class="toolbar"><h2>报价与成片</h2><button v-if="no" :disabled="busy" @click="poller.start(no)">刷新原单</button></div>
          <p v-if="!original" class="hint">填写表单后，报价或受理结果会显示在这里。</p>
          <p v-else>请求号 {{ requestId }} · {{ requestStatusLabel(status) }}</p>
          <template v-if="quote">
            <strong class="price">本次报价 {{ quote.estimatedCredits }} 算力</strong>
            <p class="hint">整单报价已包含适用的分析费，无需另行支付。</p>
            <p class="hint">报价编号 {{ quote.quoteId }}<br>有效至 {{ new Date(String(quote.expiresAt)).toLocaleString() }}</p>
            <template v-if="status==='QUOTED'">
              <button v-if="!expired" class="primary" :disabled="busy||!ready" @click="submit">同意报价并生成</button>
              <p v-else class="error">报价已过期，请复制参数重新报价。</p>
            </template>
          </template>
          <div v-if="!no && ['PENDING','SUBMITTING','UNCONFIRMED'].includes(status)" class="actions"><button :disabled="busy" @click="recover">核对原请求号</button><small>先查活动受理和平台历史，请勿换号重提。</small></div>
          <p v-if="no">受理号 {{ no }} · {{ states[String(result?.status)] || result?.status }}</p>
          <p v-if="polling==='paused'">自动查询暂停，请刷新原单。</p>
          <p v-if="timing.acceptedAt || timing.durationMs!=null" class="hint"><span v-if="timing.acceptedAt">受理时间 {{ new Date(String(timing.acceptedAt)).toLocaleString() }}</span><span v-if="timing.durationMs!=null"> · 耗时 {{ Number(timing.durationMs)/1000 }} 秒</span></p>
          <p v-if="result?.failure" class="error">{{ asObject(result.failure).message }} <span v-if="asObject(result.failure).failureStage"> · 失败阶段 {{ asObject(result.failure).failureStage }}</span></p>
          <p v-if="result?.credits" class="hint">扣费 {{ asObject(result.credits).charged }} · 退款 {{ asObject(result.credits).refunded }} · 净消费 {{ asObject(result.credits).net }} · {{ states[String(asObject(result.credits).status)] }}</p>
          <div v-for="url in videos" :key="url">
            <video controls :src="url" preload="metadata"></video>
            <div class="actions"><button :disabled="busy" @click="save(url)">下载成片</button><a :href="url" target="_blank" rel="noopener noreferrer">打开成片</a></div>
          </div>
          <p v-if="result?.terminal && !videos.length && result.status!=='FAILED'">成片已过期或暂不可用，请核对我的作品。</p>
        </section>
        <section class="surface">
          <h2>近期请求</h2>
          <div v-for="r in records" :key="r.id" class="entry">
            <span>{{ r.operation==='replacementQuote'?'报价生成':'直接生成' }} · {{ requestStatusLabel(r.status) }}<small>{{ r.id }}</small></span>
            <button :disabled="busy" @click="restore(r);revealResult()">恢复原单</button>
          </div>
          <div class="actions"><button :disabled="!ready||busy" @click="historyPage()">查询平台历史</button><button v-if="cursor" :disabled="busy" @click="historyPage(true)">下一页</button></div>
          <div v-for="(row,i) in history" :key="i" class="entry"><span>{{ historyId(row) }}<small>{{ submissionNumber(row) }}</small></span>
            <button v-if="historyId(row)&&submissionNumber(row)" :disabled="busy" @click="openHistory(row);revealResult()">查询原单</button>
            <details v-else><summary>历史详情</summary><pre class="response">{{ pretty(row) }}</pre></details>
          </div>
        </section>
      </div>
    </div>
    <DebugExamples v-if="debug" :body="original??payload" :quote="quote" :submission-no="no" :response="response" />
  </div>
</template>
