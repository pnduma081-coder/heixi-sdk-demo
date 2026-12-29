<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  type CommerceTool,
  commerceActions,
  commerceTools,
  draftVideoPath,
  exactAnalysisPath,
  exactProductionPath,
  isReplicaScriptQuote,
  isReplicaVideoQuote,
  timedRegeneratePath,
} from "../shared/commerce.ts";
import type { JsonObject, RequestRecord, User } from "../shared/types.ts";
import { api, message, pretty } from "./api.ts";
import { asObject } from "./api-test.ts";
import CommerceFields from "./CommerceFields.vue";
import {
  createCommerceWorkflow,
  createReplicaReader,
  parseCommerceQuote,
  readyReplicaUrl,
  replicaTrackingComplete,
} from "./commerce-workflow.ts";
import { GenerationPoller, type PollingState } from "./generation-poller.ts";

import WorkbenchFile from "./WorkbenchFile.vue";

const props = defineProps<{
  user: User;
  ready: boolean;
  requests: RequestRecord[];
  workspaceTool?: CommerceTool;
}>();
const emit = defineEmits<{ refresh: [] }>();
const tool = ref<CommerceTool>(props.workspaceTool ?? "viral-replication"),
  actionId = ref(""),
  editor = ref(""),
  response = ref<unknown>(),
  error = ref(""),
  busy = ref(false);
const displayed = ref<JsonObject>(),
  canConfirm = ref(false);
const actions = computed(() =>
  commerceActions.filter((a) => a.tool === tool.value),
);
const action = computed(
  () => actions.value.find((a) => a.id === actionId.value) ?? actions.value[0],
);
const records = computed(() =>
  props.requests.filter((r) =>
    actions.value.some((a) => a.confirmPath && a.id === r.operation),
  ),
);
const uploads = ref<Array<{ name: string; id: string; video: boolean }>>([]);
const polling = ref<PollingState>("idle");
const lifetime = new AbortController();
const replicaFlow = createCommerceWorkflow(
  "viral-replication",
  props.user.id,
  lifetime.signal,
);
let readReplica: ReturnType<typeof createReplicaReader> | undefined;
const queriedExportId = ref("");
const modes = ref<JsonObject[]>([]),
  specs = ref<JsonObject>({}),
  voices = ref<JsonObject[]>([]),
  templates = ref<JsonObject[]>([]);
const catalogueReady = ref(false);
const restoredRequest = ref(false);
const consentId = ref("");
function normalizeSpecs(input: JsonObject) {
  if (restoredRequest.value || !props.workspaceTool || !catalogueReady.value)
    return;
  if (tool.value === "viral-replication" && "mode" in input) {
    const requestedMode = isReplicaScriptQuote(action.value.path)
      ? "SIMILAR"
      : action.value.path === "quote" || action.value.path === exactAnalysisPath
        ? "EXACT"
        : input.mode;
    const mode = modes.value.find((m) => m.mode === requestedMode);
    if (!mode) return;
    input.mode = mode.mode;
    input.recipe = mode.mode === "EXACT" ? "direct-edit" : "first-frame";
    if (
      Array.isArray(mode.resolutions) &&
      !mode.resolutions.includes(input.resolution)
    )
      input.resolution = mode.resolutions[0];
  } else if (tool.value === "short-drama" && "resolution" in input) {
    if (
      Array.isArray(specs.value.resolutions) &&
      !specs.value.resolutions.includes(input.resolution)
    )
      input.resolution = specs.value.resolutions[0];
    if (
      Array.isArray(specs.value.ratios) &&
      !specs.value.ratios.includes(input.ratio)
    )
      input.ratio = specs.value.ratios[0];
  }
}
function fillAssets(input: JsonObject) {
  if (restoredRequest.value) return;
  const imageIds = uploads.value
    .filter((item) => !item.video)
    .map((item) => item.id);
  const video = uploads.value.findLast((item) => item.video);
  if (video && input.sourceAssetId === "") input.sourceAssetId = video.id;
  if (!imageIds.length) return;
  if (input.assetId === "") input.assetId = imageIds.at(-1);
  if (Array.isArray(input.assetIds) && input.assetIds.every((id) => !id))
    input.assetIds = imageIds.slice(0, 4);
  if (Array.isArray(input.replacements))
    input.replacements.forEach((r, i) => {
      if (r.imageAssetId === "" && imageIds[i]) r.imageAssetId = imageIds[i];
    });
}
function reset() {
  restoredRequest.value = false;
  readReplica = undefined;
  queriedExportId.value = "";
  const input = JSON.parse(JSON.stringify(action.value.params));
  if (action.value.confirmPath) input.clientRequestId = crypto.randomUUID();
  fillAssets(input);
  normalizeSpecs(input);
  if (props.workspaceTool && input.consentId === "")
    input.consentId = consentId.value;
  editor.value = pretty(input);
  response.value = undefined;
  displayed.value = undefined;
  canConfirm.value = false;
  error.value = "";
}
async function run(work: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await work();
  } catch (e) {
    if (!lifetime.signal.aborted) error.value = message(e);
  } finally {
    busy.value = false;
  }
}
const call = (operation: string, params: unknown, signal = lifetime.signal) =>
  api<JsonObject>("/api/commerce", {
    body: { operation, params },
    userId: props.user.id,
    signal,
  });
function loadCatalogue() {
  return run(async () => {
    const get = (path: string) => call(`${tool.value}:GET:${path}`, {});
    if (tool.value === "viral-replication") {
      const [rows, voiceRows] = await Promise.all([
        get("options"),
        get("voices"),
      ]);
      modes.value = Array.isArray(rows) ? rows.map(asObject) : [];
      voices.value = Array.isArray(voiceRows) ? voiceRows.map(asObject) : [];
    } else if (tool.value === "short-drama")
      specs.value = await get("video/options");
    else {
      const [v, t] = await Promise.all([
        get("presets"),
        get("script/templates"),
      ]);
      voices.value = Array.isArray(v) ? v.map(asObject) : [];
      templates.value = Array.isArray(t) ? t.map(asObject) : [];
    }
    catalogueReady.value = true;
    if (!displayed.value) {
      const input = JSON.parse(editor.value);
      normalizeSpecs(input);
      editor.value = pretty(input);
    }
  });
}
onMounted(() => {
  if (props.workspaceTool && props.ready) void loadCatalogue();
});
function showQuote(q: JsonObject) {
  readReplica = undefined;
  displayed.value = q;
  canConfirm.value =
    q.state === "QUOTED" &&
    q.charged === false &&
    Date.parse(String(q.expiresAt)) > Date.now();
}
function execute() {
  return run(async () => {
    const input = JSON.parse(editor.value);
    poller.stop();
    displayed.value = undefined;
    canConfirm.value = false;
    queriedExportId.value = "";
    response.value = await call(action.value.id, input);
    if (
      tool.value === "viral-replication" &&
      action.value.path === "{id}/exports" &&
      typeof input.id === "string"
    )
      queriedExportId.value = input.id;
    if (
      props.workspaceTool &&
      action.value.path === "portrait-consents" &&
      typeof asObject(response.value).id === "string"
    )
      consentId.value = String(asObject(response.value).id);
    if (
      props.workspaceTool === "digital-human" &&
      action.value.path.startsWith("presets/{id}/")
    ) {
      const changed = asObject(response.value);
      voices.value = voices.value.map((v) =>
        v.id === changed.id ? { ...v, ...changed } : v,
      );
    }
    if (action.value.confirmPath) {
      showQuote(response.value as JsonObject);
      emit("refresh");
    }
  });
}
function restore(r: RequestRecord) {
  actionId.value = r.operation;
  restoredRequest.value = true;
  editor.value = pretty(r.body);
  response.value = r.response;
  error.value = "";
  displayed.value = undefined;
  canConfirm.value = false;
  if (r.response && typeof r.response === "object") {
    displayed.value = r.response as JsonObject;
    void query();
  }
}
function applyStatus(current: JsonObject) {
  const q = displayed.value;
  if (!q) return true;
  response.value = current;
  canConfirm.value =
    current.state === "QUOTED" &&
    current.charged === false &&
    current.id === q.id &&
    current.merchantQuoteId === q.merchantQuoteId &&
    current.quoteVersion === q.quoteVersion &&
    current.inputDigest === q.inputDigest &&
    current.credits === q.credits &&
    Date.parse(String(current.expiresAt)) > Date.now();
  if (
    tool.value === "viral-replication" &&
    isReplicaVideoQuote(action.value.path)
  )
    return replicaTrackingComplete(current);
  if (current.verificationPending === true) return false;
  return !["ACCEPTED", "RUNNING", "REFUND_PENDING"].includes(
    String(current.state),
  );
}
const poller = new GenerationPoller<JsonObject>({
  read: (clientRequestId, signal) => {
    if (
      tool.value === "viral-replication" &&
      isReplicaVideoQuote(action.value.path) &&
      typeof displayed.value?.id === "string"
    ) {
      readReplica ??= createReplicaReader(
        { id: displayed.value.id, clientRequestId },
        replicaFlow.read,
      );
      return readReplica(signal);
    }
    return call("status", { clientRequestId }, signal);
  },
  apply: applyStatus,
  error: (cause) => {
    error.value = message(cause);
  },
  state: (state) => {
    polling.value = state;
  },
  hidden: () => document.hidden,
});
function visibility() {
  poller.visibilityChanged();
}
onMounted(() => document.addEventListener("visibilitychange", visibility));
onBeforeUnmount(() => {
  lifetime.abort();
  poller.dispose();
  document.removeEventListener("visibilitychange", visibility);
});
function query() {
  return run(async () => {
    if (!displayed.value) return;
    const clientRequestId = String(displayed.value.clientRequestId);
    if (
      tool.value === "viral-replication" &&
      isReplicaVideoQuote(action.value.path)
    )
      poller.start(clientRequestId);
    else await poller.refresh(clientRequestId);
  });
}
function confirm() {
  return run(async () => {
    const q = displayed.value;
    if (
      !q ||
      !canConfirm.value ||
      !window.confirm(`确认这笔报价并提交生成？本次售价为 ${q.credits} 算力。`)
    )
      return;
    canConfirm.value = false;
    const current =
      tool.value === "viral-replication" &&
      isReplicaVideoQuote(action.value.path)
        ? await replicaFlow.confirm(
            parseCommerceQuote(q, action.value.path, String(q.clientRequestId)),
          )
        : await call("confirm", {
            clientRequestId: q.clientRequestId,
            id: q.id,
            quoteVersion: q.quoteVersion,
            inputDigest: q.inputDigest,
            credits: q.credits,
          });
    if (!applyStatus(current)) poller.start(String(q.clientRequestId));
    emit("refresh");
  });
}
async function upload(event: Event, video = false) {
  const input = event.target as HTMLInputElement,
    file = input.files?.[0];
  if (!file) return;
  await run(async () => {
    const replica = tool.value === "viral-replication";
    const target = video ? "video" : replica ? "replica-image" : "image";
    const form = new FormData();
    form.set("file", file);
    const data = await api<JsonObject>(`/api/materials/${target}`, {
      form,
      userId: props.user.id,
      signal: lifetime.signal,
    });
    const id = replica && !video ? data.id : data.assetId;
    if (typeof id !== "string") throw new Error("上传响应缺少素材编号");
    if (!uploads.value.some((item) => item.id === id))
      uploads.value.push({ name: file.name, id, video });
    if (!displayed.value && action.value.confirmPath) {
      try {
        const input = JSON.parse(editor.value);
        if (props.workspaceTool) {
          if (video && "sourceAssetId" in input) input.sourceAssetId = id;
          else if (!video && "assetId" in input) input.assetId = id;
          else if (!video && Array.isArray(input.assetIds)) {
            const selected = input.assetIds.filter(Boolean);
            if (!selected.includes(id) && selected.length < 4)
              selected.push(id);
            input.assetIds = selected;
          }
        }
        fillAssets(input);
        editor.value = pretty(input);
      } catch {
        /* 保留正在编辑的 JSON，上传编号也显示在表单旁。 */
      }
    }
  });
  input.value = "";
}
const deliveries = computed(() => {
  const data = asObject(response.value);
  if (
    tool.value === "digital-human" &&
    (action.value.path === "video/{id}" ||
      action.value.path === "video/quote") &&
    data.state === "COMPLETED" &&
    typeof data.id === "string"
  )
    return [
      {
        id: data.id,
        url: `/api/commerce/media/${encodeURIComponent(data.id)}`,
      },
    ];
  if (tool.value === "viral-replication") {
    const rows =
      action.value.path === "finished" && Array.isArray(data.items)
        ? data.items
        : action.value.path === "{id}/exports" &&
            Array.isArray(response.value) &&
            queriedExportId.value
          ? response.value.map((item) => ({
              operationId: queriedExportId.value,
              ...asObject(item),
            }))
          : [data];
    return rows.flatMap((item) => {
      const row = asObject(item),
        url = readyReplicaUrl(row);
      return url &&
        (!queriedExportId.value || row.operationId === queriedExportId.value)
        ? [{ id: String(row.operationId), url, audioNotice: row.audioNotice }]
        : [];
    });
  }
  const items =
    tool.value === "short-drama" &&
    action.value.path === "videos/{id}" &&
    data.phase === "READY"
      ? [data]
      : [];
  return items.flatMap((item) => {
    const url = asObject(item.asset ?? item.result).url;
    if (typeof url !== "string" || !URL.canParse(url)) return [];
    const target = new URL(url);
    return target.protocol === "https:" && !target.username && !target.password
      ? [{ id: String(item.operationId ?? item.id), url }]
      : [];
  });
});
watch(
  editor,
  () => {
    poller.stop();
    readReplica = undefined;
    queriedExportId.value = "";
    displayed.value = undefined;
    canConfirm.value = false;
    response.value = undefined;
  },
  { flush: "sync" },
);
watch(
  tool,
  () => {
    actionId.value =
      (props.workspaceTool
        ? actions.value.find((a) => a.confirmPath)
        : undefined
      )?.id ?? actions.value[0].id;
    uploads.value = [];
    consentId.value = "";
  },
  { flush: "sync", immediate: true },
);
watch(action, reset, { flush: "sync", immediate: true });
const summary = computed(() => {
  const d = asObject(response.value);
  const values: Record<string, string> = {
    state: "订单状态",
    phase: "制作进度",
    status: "状态",
    credits: "报价算力",
    draftId: "剧本稿编号",
    creationId: "创作编号",
    analysisOperationId: "分析操作编号",
    exactStage: "1:1 阶段",
    version: "稿件版本",
    id: "编号",
    prompt: "口播文案",
    scriptText: "剧本正文",
    failureCode: "失败原因",
  };
  const fields = Object.entries(values)
    .filter(([k]) => typeof d[k] === "string" || typeof d[k] === "number")
    .map(([k, label]) => ({ label, value: String(d[k]) }));
  if (Array.isArray(d.ratios))
    fields.push({ label: "视频比例", value: d.ratios.join("、") });
  for (const [resolution, rate] of Object.entries(asObject(d.rates)))
    if (typeof rate === "number")
      fields.push({ label: resolution, value: `${rate} 算力/秒` });
  return fields;
});
const rows = computed(() =>
  Array.isArray(response.value)
    ? response.value
    : Array.isArray(asObject(response.value).items)
      ? (asObject(response.value).items as unknown[])
      : [],
);
type NextStep = {
  path: string;
  method: "GET" | "POST" | "PUT";
  label: string;
  values: JsonObject;
};
const nextSteps = computed(() => {
  const d = asObject(response.value),
    p = action.value.path;
  const steps: NextStep[] = [];
  if (
    tool.value === "short-drama" &&
    p === "scripts/quote" &&
    d.state === "COMPLETED" &&
    !d.draftId
  )
    steps.push({
      path: "scripts/{id}",
      method: "GET",
      label: "读取剧本结果",
      values: { id: d.id },
    });
  if (typeof d.draftId === "string" && tool.value === "short-drama")
    steps.push({
      path: "drafts/{id}",
      method: "GET",
      label: "打开剧本稿",
      values: { id: d.draftId },
    });
  if (
    tool.value === "short-drama" &&
    p === "drafts/{id}" &&
    typeof d.id === "string" &&
    typeof d.version === "number"
  ) {
    steps.push(
      {
        path: "drafts/{id}",
        method: "PUT",
        label: "编辑剧本",
        values: {
          id: d.id,
          version: d.version,
          scriptText: d.scriptText ?? "",
        },
      },
      {
        path: "drafts/{id}/videos/quote",
        method: "POST",
        label: "设置成片",
        values: { id: d.id, draftVersion: d.version },
      },
    );
  }
  if (
    tool.value === "short-drama" &&
    p === "drafts/{id}/videos/quote" &&
    d.state === "COMPLETED"
  )
    steps.push({
      path: "videos/{id}",
      method: "GET",
      label: "查看成片",
      values: { id: d.id },
    });
  if (
    tool.value === "viral-replication" &&
    d.state === "COMPLETED" &&
    typeof d.id === "string"
  ) {
    if (d.exactStage === "ANALYSIS") {
      steps.push({
        path: exactProductionPath,
        method: "POST",
        label: "按此分析获取制作报价",
        values: { id: d.id },
      });
    } else if (d.scriptReview === true) {
      const creation =
        d.creationId ??
        (displayed.value?.id === d.id ? displayed.value.creationId : undefined);
      steps.push(
        typeof creation === "string"
          ? {
              path: "creations/{id}",
              method: "GET",
              label: "读取当前创作",
              values: { id: creation },
            }
          : {
              path: "drafts/{id}",
              method: "GET",
              label: "读取剧本",
              values: { id: d.id },
            },
      );
    } else if (p !== "script/quote" && p !== "script/{id}") {
      const id = p === "creations/{id}" ? d.renderOperationId : d.id;
      if (typeof id === "string" && id)
        steps.push(
          {
            path: "{id}/generation",
            method: "GET",
            label: "查看本单制作详情",
            values: { id },
          },
          {
            path: "{id}/exports",
            method: "GET",
            label: "查看本单成片",
            values: { id },
          },
        );
    }
  }
  if (
    tool.value === "digital-human" &&
    p === "portrait-consents" &&
    typeof d.id === "string"
  )
    steps.push({
      path: "speech/quote",
      method: "POST",
      label: "设置配音",
      values: {},
    });
  if (tool.value === "digital-human" && d.state === "COMPLETED") {
    const result = asObject(d.result);
    if (p.startsWith("portrait-review/") && result.portraitApproved === true)
      steps.push({
        path: "portrait-consents",
        method: "POST",
        label: "填写形象授权",
        values: { assetId: result.assetId, reviewId: d.id },
      });
    if (p.startsWith("script/") && typeof d.prompt === "string")
      steps.push({
        path: "speech/quote",
        method: "POST",
        label: "设置配音",
        values: { text: d.prompt },
      });
    if (p.startsWith("speech/"))
      steps.push({
        path: "video/quote",
        method: "POST",
        label: "设置成片",
        values: { speechId: d.id },
      });
  }
  if (tool.value === "viral-replication") {
    const draft = p === "creations/{id}" ? asObject(d.draft) : d;
    if (
      draft.status === "DRAFT" &&
      typeof draft.id === "string" &&
      typeof draft.version === "number" &&
      typeof draft.digest === "string"
    ) {
      const ref = {
        id: draft.id,
        version: draft.version,
        digest: draft.digest,
      };
      steps.push(
        {
          path: "drafts/{id}",
          method: "PUT",
          label: "修改剧本",
          values: { ...ref, script: draft.script },
        },
        {
          path: draftVideoPath,
          method: "POST",
          label: "按此稿获取制作报价",
          values: ref,
        },
      );
      if (
        p === "creations/{id}" &&
        typeof d.id === "string" &&
        typeof d.revision === "number"
      )
        steps.push({
          path: timedRegeneratePath,
          method: "POST",
          label: "重新获取逐句剧本报价",
          values: { id: d.id, revision: d.revision },
        });
    }
  }
  return steps;
});
function nextStep(step: NextStep) {
  actionId.value = `${tool.value}:${step.method}:${step.path}`;
  editor.value = pretty({ ...JSON.parse(editor.value), ...step.values });
  if (step.method === "GET") void execute();
}
</script>
<template>
<section :class="{'commerce-workspace':workspaceTool}">
  <p v-if="!workspaceTool" class="hint">填入平台返回的素材和操作编号。取得报价后可核对售价、批准并确认，或按原单查询进度。</p>
  <div class="toolbar">
    <select v-if="!workspaceTool" v-model="tool" :disabled="busy" aria-label="电商视频功能"><option v-for="(label,key) in commerceTools" :key="key" :value="key">{{ label }}</option></select>
    <select v-model="actionId" :disabled="busy" aria-label="电商视频操作"><option v-for="a in actions" :key="a.id" :value="a.id">{{ a.label }}</option></select>
    <button v-if="!workspaceTool" :disabled="busy || !ready" @click="execute">{{ action.confirmPath ? '获取报价' : action.label }}</button>
    <button v-if="workspaceTool && !catalogueReady" :disabled="busy || !ready" @click="loadCatalogue">刷新功能配置</button>
    <button :disabled="busy" @click="reset">{{ action.confirmPath ? '新报价模板' : '重置模板' }}</button>
  </div>
  <p v-if="!workspaceTool" class="hint">{{ action.method }} /open/video-workflows/{{ tool }}/{{ action.path }}</p>
  <div v-if="!workspaceTool || action.confirmPath && ('assetId' in action.params || 'assetIds' in action.params || 'sourceAssetId' in action.params)" class="toolbar">
    <label>{{ tool==='viral-replication'?'上传替换图':tool==='short-drama'?'上传商品图':'上传人物图' }} <input type="file" accept="image/*" :disabled="busy || !ready" @change="upload($event)" /></label>
    <label v-if="tool==='viral-replication'">上传参考 MP4 <input type="file" accept="video/mp4" :disabled="busy || !ready" @change="upload($event,true)" /></label>
  </div>
  <p v-for="item in uploads" :key="item.id" class="hint">{{ item.name }} · <code>{{ item.id }}</code></p>
  <p v-if="error" role="alert" class="error">{{ error }}</p>
  <div v-if="workspaceTool" class="commerce-form">
    <CommerceFields v-model="editor" :action="action" :disabled="busy" :modes="modes" :specs="specs" :voices="voices" :templates="templates" />
    <button class="primary" :disabled="busy || !ready || (!!action.confirmPath && !catalogueReady)" @click="execute">{{ busy?'处理中…':action.confirmPath?'获取报价':action.label }}</button>
  </div>
  <div v-else class="two-columns"><label>请求 JSON<textarea v-model="editor" spellcheck="false" :disabled="busy" /></label><div>API 响应<pre class="response">{{ response===undefined?'等待调用':pretty(response) }}</pre></div></div>
  <div v-if="displayed" class="surface">
    <strong>本次报价 {{ displayed.credits }} 算力</strong><p>操作编号 <code>{{ displayed.id }}</code></p>
    <div class="toolbar"><button v-if="canConfirm" :disabled="busy || !ready" @click="confirm">批准并确认生成</button><button :disabled="busy || !ready" @click="query">查询原单状态</button><button v-if="polling==='running'" @click="poller.stop()">停止轮询</button><button v-if="polling==='paused'" :disabled="busy || !ready" @click="poller.start(String(displayed.clientRequestId))">继续轮询</button></div>
  </div>
  <div v-if="!workspaceTool && tool==='viral-replication' && nextSteps.length" class="toolbar" aria-label="复刻后续操作">
    <button v-for="step in nextSteps" :key="step.label" :disabled="busy || !ready" @click="nextStep(step)">{{ step.label }}</button>
  </div>
  <section v-if="workspaceTool && response!==undefined" class="commerce-result" aria-live="polite">
    <h2>操作结果</h2>
    <dl v-if="summary.length"><template v-for="r in summary" :key="r.label"><dt>{{ r.label }}</dt><dd>{{ r.value }}</dd></template></dl>
    <ul v-if="rows.length"><li v-for="(row,index) in rows" :key="index">{{ asObject(row).name ?? asObject(row).title ?? asObject(row).mode ?? asObject(row).id }} {{ asObject(row).status ?? '' }}</li></ul>
    <p v-if="Array.isArray(response) && !rows.length || Array.isArray(asObject(response).items) && !rows.length">暂无记录</p>
    <div v-if="nextSteps.length" class="actions"><button v-for="step in nextSteps" :key="step.label" :disabled="busy" @click="nextStep(step)">{{ step.label }}</button></div>
    <details><summary>查看响应详情</summary><pre>{{ pretty(response) }}</pre></details>
  </section>
  <div v-for="item in deliveries" :key="item.id" class="commerce-delivery">
    <WorkbenchFile v-if="item.url.startsWith('/api/commerce/media/')" v-slot="{ url, remote }" :path="item.url" kind="video">
      <video v-if="remote" :src="url" controls playsinline preload="metadata" aria-label="数字人成片"><track kind="captions" /></video>
      <a :href="url" target="_blank" rel="noreferrer">打开成片 · {{ item.id }}</a>
    </WorkbenchFile>
    <a v-else :href="item.url" target="_blank" rel="noreferrer">打开成片 · {{ item.id }}</a>
    <p v-if="'audioNotice' in item && item.audioNotice === 'BACKGROUND_SEPARATION_TIMEOUT'" role="status">原片背景音分离超时，本次成片仅保留新口播。</p>
  </div>
  <div v-if="records.length" class="surface"><h2>近期报价请求</h2><div v-for="r in records" :key="r.id" class="setting-row"><code>{{ r.id }}</code><button :disabled="busy" @click="restore(r)">恢复请求</button></div></div>
</section>
</template>

<style scoped>
.commerce-delivery { margin: 12px 0; }
.commerce-delivery video { display: block; max-width: 100%; max-height: 70vh; }
.commerce-workspace > .toolbar {
  justify-content: flex-start;
}
.commerce-result h2 { font-size:17px; }
.commerce-result,
.commerce-workspace > .surface {
  margin: 18px 0 0;
}
.commerce-result dl {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 8px 15px;
}
.commerce-result dd {
  margin: 0;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.commerce-result ul {
  padding-left: 20px;
  max-height: 250px;
  overflow: auto;
}
.commerce-result details {
  margin-top: 12px;
}
.commerce-result pre {
  max-height: 320px;
  overflow: auto;
}
</style>
