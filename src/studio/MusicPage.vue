<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import {
  bitrates,
  instruments,
  type MusicOperation,
  type MusicWork,
  musicError,
  musicFields,
  sampleRates,
} from "../../shared/studio.ts";
import type { JsonObject, RequestRecord } from "../../shared/types.ts";
import { asObject } from "../api-test.ts";
import { requestStatusLabel } from "../request-status.ts";
import DebugExamples from "./DebugExamples.vue";
import TrackPlayer from "./TrackPlayer.vue";
import {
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
  busy,
  track,
  polling,
  error,
  response,
} = useStudio(props.user, () => emit("refresh"));
const variants = ref<{ parameterValue: string; memberUnitCredit: number }[]>(
  [],
);
const fields = reactive(
  Object.fromEntries(Object.keys(musicFields).map((k) => [k, ""])),
);
const version = ref(""),
  mode = ref("song"),
  voice = ref("auto"),
  custom = ref(false),
  lyrics = ref(""),
  lead = ref("");
const seconds = ref<number | "">(""),
  sampleRate = ref(44100),
  bitrate = ref(192);
const autoLyrics = computed(() => mode.value === "song" && !custom.value);
const input = computed(() => ({
  ...fields,
  mode: mode.value,
  version: version.value,
  instruments: instruments([lead.value]),
  seconds: autoLyrics.value || seconds.value === "" ? null : seconds.value,
  sampleRate: sampleRate.value,
  bitrate: bitrate.value,
  ...(mode.value === "song"
    ? { voice: voice.value, lyrics: autoLyrics.value ? null : lyrics.value }
    : {}),
}));
const requestId = ref(crypto.randomUUID() as string);
const payload = computed(() => ({
  clientRequestId: requestId.value,
  input: input.value,
}));
const records = computed(() =>
  props.requests.filter((r) => r.operation === "musicQuote"),
);
const order = ref<JsonObject>(),
  work = ref<MusicWork>(),
  locked = ref(false),
  canApprove = ref(false);
const refund = computed(() => asObject(order.value?.refund));
const history = ref<MusicWork[]>([]),
  cursor = ref(""),
  filter = ref(""),
  completed = ref(false);
const selectedPrice = computed(
  () =>
    variants.value.find((v) => v.parameterValue === version.value)
      ?.memberUnitCredit,
);
async function options() {
  variants.value = [];
  const options = await call("musicOptions");
  const prices = asObject(options.prices).variants;
  if (options.available === true && Array.isArray(prices)) {
    variants.value = prices.filter(
      (v) =>
        ["v6", "v6-mini"].includes(v.parameterValue) &&
        Number.isSafeInteger(v.memberUnitCredit) &&
        v.memberUnitCredit >= 0,
    );
  }
  if (!locked.value && selectedPrice.value === undefined)
    version.value = variants.value[0]?.parameterValue ?? "";
}
const expired = useQuoteExpiry(() => order.value?.expiresAt);
const poller = track(
  async (id, signal) => {
    const params = { id, clientRequestId: requestId.value };
    const current = await call<MusicOperation>("musicStatus", params, signal);
    const delivery =
      current.state === "COMPLETED"
        ? await call<MusicWork>("musicWork", params, signal)
        : undefined;
    return { current, delivery };
  },
  ({ current, delivery }) => {
    order.value = current;
    work.value = delivery;
    if (current.state !== "QUOTED" || current.charged) canApprove.value = false;
    return (
      !delivery?.transferring &&
      ["QUOTED", "COMPLETED", "FAILED"].includes(String(current.state)) &&
      !["PENDING", "RECONCILIATION_REQUIRED"].includes(current.refund.state)
    );
  },
);
function check() {
  const id = order.value?.id;
  if (typeof id === "string") poller.start(id);
}
function edit(copy: boolean) {
  poller.stop();
  if (!copy) {
    for (const key of Object.keys(fields)) fields[key] = "";
    mode.value = "song";
    voice.value = "auto";
    custom.value = false;
    lyrics.value = lead.value = seconds.value = "";
    sampleRate.value = 44100;
    bitrate.value = 192;
  }
  requestId.value = crypto.randomUUID();
  locked.value = canApprove.value = false;
  order.value = work.value = undefined;
  error.value = "";
  if (!copy) version.value = variants.value[0]?.parameterValue ?? "";
}
function fill(data: JsonObject) {
  for (const key of Object.keys(fields)) fields[key] = String(data[key] ?? "");
  mode.value = String(data.mode);
  version.value = String(data.version);
  custom.value = typeof data.lyrics === "string";
  voice.value = String(data.voice ?? "auto");
  lyrics.value = String(data.lyrics ?? "");
  lead.value = Array.isArray(data.instruments)
    ? data.instruments.join("、")
    : "";
  seconds.value = typeof data.seconds === "number" ? data.seconds : "";
  sampleRate.value = Number(data.sampleRate);
  bitrate.value = Number(data.bitrate);
}
function restore(r: RequestRecord) {
  edit(false);
  locked.value = true;
  requestId.value = r.id;
  fill(asObject(r.body.input));
  if (!r.response) {
    filter.value = r.id;
    error.value = "未收到报价响应，可按原请求号查询已受理作品。";
    return;
  }
  order.value = asObject(r.response);
  canApprove.value =
    r.status === "QUOTED" &&
    order.value.state === "QUOTED" &&
    !order.value.charged;
  check();
}
function openWork(row: MusicWork) {
  edit(false);
  locked.value = true;
  requestId.value = row.clientRequestId;
  fill(row.input);
  work.value = row;
  order.value = { id: row.id, state: row.state };
  check();
}
function list(next = false) {
  void run(async () => {
    const data = await call<{ items: MusicWork[]; nextCursor: string | null }>(
      "musicHistory",
      {
        ...(filter.value.trim()
          ? { clientRequestId: filter.value.trim() }
          : {}),
        ...(completed.value ? { completed: "1" } : {}),
        ...(next ? { cursor: cursor.value } : {}),
      },
    );
    history.value = next ? [...history.value, ...data.items] : data.items;
    cursor.value = data.nextCursor ?? "";
    if (!history.value.length) error.value = "未找到已受理作品。";
  });
}
function quote() {
  if (locked.value || selectedPrice.value === undefined) return;
  void run(async () => {
    const reason = musicError(input.value);
    if (reason) throw new Error(reason);
    locked.value = true;
    order.value = await call<MusicOperation>("musicQuote", payload.value);
    canApprove.value =
      order.value.state === "QUOTED" && order.value.charged === false;
    revealResult();
    if (!canApprove.value) check();
  }, true);
}
function confirmOrder() {
  const q = order.value;
  if (
    !q ||
    expired.value ||
    props.quoteOnly ||
    !canApprove.value ||
    !window.confirm(`同意本次报价 ${q.credits} 算力并生成配乐？`)
  )
    return;
  void run(async () => {
    poller.stop();
    canApprove.value = false;
    try {
      const {
        clientRequestId,
        id,
        merchantQuoteId,
        credits,
        quoteVersion,
        inputDigest,
      } = q;
      order.value = await call<MusicOperation>("musicConfirm", {
        clientRequestId,
        id,
        merchantQuoteId,
        credits,
        quoteVersion,
        inputDigest,
      });
    } finally {
      check();
    }
  }, true);
}
onMounted(() => {
  if (!props.ready) return;
  if (records.value[0] && !props.debug && !props.quoteOnly)
    restore(records.value[0]);
  void run(options);
});
</script>

<template>
  <div class="studio" :class="{'management-page':!debug}">
    <header class="page-heading"><div><h1>配乐工作室</h1><p>先选版本并核对每次的算力。一次创作可交付多首曲目，逐首试听后再下载。至少一首成功按次计费，全部失败按原单退款。</p></div></header>
    <p v-if="!ready" class="error">请先连接商户并完成 API 配置。</p>
    <p v-if="error" ref="alert" class="error" role="alert">{{ error }}</p>
    <div class="api-test-layout">
      <form class="surface" @submit.prevent="quote">
        <div class="toolbar"><h2>创作参数</h2><button type="button" :disabled="busy||!ready" @click="run(options)">刷新版本与价格</button></div>
        <fieldset :disabled="busy||!ready||locked" class="fields">
          <label>版本<select v-model="version">
            <option v-if="!variants.length&&!locked" disabled value="">暂无可用版本</option>
            <option v-if="locked&&selectedPrice===undefined" :value="version">{{ version }}（原单）</option>
            <option v-for="v in variants" :key="v.parameterValue" :value="v.parameterValue">{{ v.parameterValue==='v6'?'V6 标准版':'V6 Mini' }} · {{ v.memberUnitCredit }} 算力/次</option>
          </select></label>
          <label>创作模式<select v-model="mode"><option value="song">人声歌曲</option><option value="instrumental">纯音乐</option></select></label>
          <template v-if="mode==='song'">
            <label>作词方式<select v-model="custom"><option :value="false">自动作词</option><option :value="true">自填歌词</option></select></label>
            <label>人声<select v-model="voice"><option value="auto">自动</option><option value="m">男声</option><option value="f">女声</option></select></label>
            <label v-if="custom" class="wide">歌词<textarea v-model="lyrics" maxlength="4000" required placeholder="最多 4000 字"></textarea></label>
          </template>
          <label v-for="([label,max],key) in musicFields" :key="key" :class="{wide:['brief','title','negative'].includes(key)}">{{ label }}
            <textarea v-if="key==='brief'" v-model="fields[key]" :maxlength="max" placeholder="描述画面、主题或希望听到的音乐"></textarea>
            <input v-else v-model="fields[key]" :maxlength="max">
          </label>
          <label>主奏乐器<input v-model="lead" placeholder="用逗号或顿号分隔"></label>
          <label>目标时长（秒）<input v-model.number="seconds" type="number" min="10" max="360" step="1" :disabled="autoLyrics" placeholder="自动" v-if="!autoLyrics"><input v-else value="自动" disabled></label>
          <label>采样率（Hz）<select v-model="sampleRate"><option v-for="v in sampleRates" :key="v" :value="v">{{ v }}</option></select></label>
          <label>码率（kbps）<select v-model="bitrate"><option v-for="v in bitrates" :key="v" :value="v">{{ v }}</option></select></label>
        </fieldset>
        <p class="hint">描述、曲风、用途、情绪、主奏乐器和自填歌词至少填一项。{{ autoLyrics?'自动作词由平台确定时长。':'时长可留空或填写 10–360 的整数秒。' }}</p>
        <div v-if="locked" class="actions"><button type="button" :disabled="busy" @click="edit(true)">修改并重新报价</button><button type="button" :disabled="busy" @click="edit(false)">新建创作</button></div>
        <button v-else class="primary" :disabled="busy||!ready||selectedPrice===undefined">获取报价</button>
      </form>
      <div class="stack">
        <section class="surface" ref="resultPanel" aria-live="polite">
          <div class="toolbar"><h2>本次创作</h2><button v-if="order && !quoteOnly" :disabled="busy" @click="check">刷新原单</button></div>
          <p v-if="locked" class="hint">请求号 {{ requestId }}</p>
          <template v-if="order">
            <strong v-if="order.credits!=null" class="price">本次报价 {{ order.credits }} 算力</strong>
            <p>操作编号 {{ order.id }}<br>{{ states[String(order.state)] || order.state }} {{ order.charged?'· 已扣费':'' }} {{ order.failureCode }}</p>
            <p v-if="order.merchantQuoteId" class="hint">商户报价 {{ order.merchantQuoteId }}<br>版本 {{ order.quoteVersion }} · 有效至 {{ new Date(String(order.expiresAt)).toLocaleString() }}</p>
            <template v-if="canApprove && !quoteOnly">
              <button v-if="!expired" class="primary" :disabled="busy||selectedPrice!==order.credits" @click="confirmOrder">同意报价并生成</button>
              <p v-else class="error">报价已过期，请重新报价。</p>
              <p v-if="selectedPrice!==order.credits" class="error">当前售价与报价不符或无授权，请刷新后重新报价。</p>
            </template>
            <p v-if="refund.state" class="hint">退款 {{ refund.state==='COMPLETED'?'已完成':states[String(refund.state)] }} · 已扣 {{ refund.chargedCredits }} · 已退 {{ refund.refundedCredits }}</p>
            <p v-if="polling==='paused'">自动查询暂停，请刷新原单。</p>
            <p v-if="order.result" class="hint">已交付 {{ asObject(order.result).delivered }} / {{ asObject(order.result).total }} 首</p>
            <TrackPlayer v-if="work" :key="work.id" :work="work" :user-id="user.id" />
          </template>
          <p v-else class="hint">{{ locked?'结果未确认，请按原请求号查单。':'获取报价后请核对算力，确认后才会提交。' }}</p>
        </section>
        <section v-if="!quoteOnly" class="surface">
          <h2>作品历史</h2>
          <label>按原请求号查询<input v-model="filter" placeholder="留空查询全部已受理作品" @input="cursor=''"></label>
          <div class="actions"><button :disabled="busy||!ready" @click="list()">查询作品</button><button v-if="cursor" :disabled="busy" @click="list(true)">下一页</button><label class="check"><input type="checkbox" v-model="completed" @change="cursor=''">只看成功</label></div>
          <div v-for="row in history" :key="row.id" class="entry">
            <span>{{ row.input.title || '未命名' }} · {{ states[row.state] }}<small>{{ row.clientRequestId }} · {{ row.credits }} 算力 {{ row.refunded?'已退款':'' }}</small></span>
            <button :disabled="busy" @click="openWork(row);revealResult()">查看作品</button>
          </div>
          <h3 style="margin-top:20px">近期请求</h3>
          <div v-for="r in records" :key="r.id" class="entry">
            <span>{{ asObject(r.body.input).title || '未命名' }} · {{ requestStatusLabel(r.status) }}<small>{{ r.id }}</small></span>
            <button :disabled="busy" @click="restore(r);revealResult()">恢复原单</button>
          </div>
        </section>
      </div>
    </div>
    <DebugExamples v-if="debug" music :body="payload" :quote="order" :position="work?.tracks[0]?.position" :work-id="work?.id" :response="response" />
  </div>
</template>
