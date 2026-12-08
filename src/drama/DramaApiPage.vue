<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  toRaw,
} from "vue";
import type {
  JsonObject,
  MerchantAccount,
  RequestRecord,
  User,
} from "../../shared/types.ts";
import { ApiError, api, message } from "../api.ts";
import {
  type CommerceQuote,
  createCommerceWorkflow,
  mediaUrl,
} from "../commerce-workflow.ts";
import DramaBriefFields from "./DramaBriefFields.vue";
import DramaGallery from "./DramaGallery.vue";
import DramaScriptEditor from "./DramaScriptEditor.vue";
import {
  dramaBriefProblems,
  emptyDramaBrief,
  restoreDramaBrief,
  wireDramaBrief,
} from "./drama-brief.ts";
import {
  type Draft,
  type DraftSummary,
  type DramaScript,
  dramaRefundText,
  phaseLabel,
  products,
  settledDramaFailure,
  type VideoRecord,
  videoPhaseLabel,
} from "./drama-data.ts";
import "./drama.css";

const props = defineProps<{
  user: User;
  ready: boolean;
  requests: RequestRecord[];
}>();
const emit = defineEmits<{ refresh: [] }>();
const lifetime = new AbortController();
const flow = createCommerceWorkflow(
  "short-drama",
  props.user.id,
  lifetime.signal,
);
type ImageSlot = { name: string; url: string; file?: File; assetId?: string };
type Stage = "script" | "video";
const images = ref<(ImageSlot | null)[]>([null, null, null, null]);
const fileInput = ref<HTMLInputElement>();
const picker = ref<HTMLDialogElement>();
let slotIndex = 0;
const setup = ref(emptyDramaBrief());
const resolutions = ref<string[]>([]),
  ratios = ref<string[]>([]),
  rates = ref<Record<string, number>>({});
const resolution = ref(""),
  ratio = ref("");
const draft = ref<Draft>(),
  scriptText = ref(""),
  script = ref<DramaScript>();
const originalDraftContent = ref(""),
  draftSetup = ref("");
const busy = ref(false),
  error = ref(""),
  notice = ref("");
const optionsError = ref(""),
  historyError = ref(""),
  historyBusy = ref(false);
const history = ref<VideoRecord[]>([]),
  filter = ref("全部"),
  nextCursor = ref<string | null>(null);
const finishedVideo = ref<VideoRecord>();
const previewVideo = ref<VideoRecord>(),
  videoDialog = ref<HTMLDialogElement>();
const quote = ref<CommerceQuote>(),
  stage = ref<Stage>("script");
const verifyingOriginal = ref(false);
type Approval = {
  quote: CommerceQuote;
  kind: Stage;
  specs: string;
  restored: boolean;
  draftId?: string;
};
const approval = shallowRef<Approval>();
const approvalDialog = ref<HTMLDialogElement>(),
  cancelButton = ref<HTMLButtonElement>();

let poll: AbortController | undefined;
let attempt: { key: string; id: string } | undefined;
const copyAttempts = new Map<string, string>();
const balance = ref<number>(),
  balanceBusy = ref(false);
const ownedUrls = new Set<string>();
const records = computed(() =>
  props.requests.filter(
    (r) =>
      r.operation === "short-drama:POST:scripts/quote" ||
      r.operation === "short-drama:POST:drafts/{id}/videos/quote",
  ),
);
const imageCount = computed(() => images.value.filter(Boolean).length);
const draftSubmitted = computed(() => draft.value?.status === "SUBMITTED");
const brief = computed(() => wireDramaBrief(setup.value));
const missing = computed(() =>
  dramaBriefProblems(setup.value, imageCount.value),
);
const customMode = ref(false),
  customText = ref(""),
  customUnknown = ref(false);
const draftList = ref<DraftSummary[]>([]),
  draftCursor = ref<string | null>(null);
const draftListBusy = ref(false),
  draftListError = ref("");
const setupKey = computed(() =>
  JSON.stringify([
    brief.value,
    images.value.filter(Boolean).map((i) => i?.assetId || i?.url),
  ]),
);
const contentKey = computed(() =>
  JSON.stringify(script.value ?? scriptText.value),
);
const dirty = computed(() =>
  Boolean(draft.value && contentKey.value !== originalDraftContent.value),
);
const setupChanged = computed(() =>
  Boolean(draft.value && draftSetup.value !== setupKey.value),
);
const step = computed(() =>
  stage.value === "video" && quote.value
    ? 3
    : draft.value || customMode.value
      ? 2
      : 1,
);
const visibleVideos = computed(() =>
  history.value.filter(
    (v) =>
      filter.value === "全部" ||
      (filter.value === "已完成"
        ? v.phase === "READY"
        : v.phase !== "READY" && v.phase !== "FAILED"),
  ),
);
const videoEnabled = computed(
  () =>
    props.ready &&
    draft.value &&
    !draftSubmitted.value &&
    !customMode.value &&
    !setupChanged.value &&
    (script.value || scriptText.value.trim()) &&
    resolution.value &&
    ratio.value,
);
function notifyError(cause: unknown) {
  if (!lifetime.signal.aborted) error.value = message(cause);
}
async function run(work: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  notice.value = "";
  error.value = "";
  try {
    await work();
  } catch (cause) {
    notifyError(cause);
  } finally {
    busy.value = false;
  }
}
async function readOptions() {
  optionsError.value = "";
  try {
    const data = await flow.read<{
      resolutions: string[];
      ratios: string[];
      rates?: Record<string, number>;
    }>("video/options");
    resolutions.value = data.resolutions;
    ratios.value = data.ratios;
    rates.value = data.rates ?? {};
    if (!resolutions.value.includes(resolution.value))
      resolution.value = resolutions.value.includes("720p")
        ? "720p"
        : (resolutions.value[0] ?? "");
    if (!ratios.value.includes(ratio.value))
      ratio.value = ratios.value.includes("9:16")
        ? "9:16"
        : (ratios.value[0] ?? "");
    if (!resolution.value || !ratio.value)
      optionsError.value = "当前商户暂无可用成片规格。";
  } catch (cause) {
    if (!lifetime.signal.aborted) optionsError.value = message(cause);
  }
}
async function readHistory(more = false) {
  if (historyBusy.value || !props.ready) return;
  historyBusy.value = true;
  historyError.value = "";
  try {
    const data = await flow.read<{ items: VideoRecord[]; nextCursor?: string }>(
      "videos",
      more && nextCursor.value ? { cursor: nextCursor.value } : {},
    );
    const rows = new Map(
      (more ? history.value : []).map((row) => [row.id, row]),
    );
    for (const row of data.items) rows.set(row.id, row);
    history.value = [...rows.values()];
    nextCursor.value = data.nextCursor || null;
  } catch (cause) {
    if (!lifetime.signal.aborted) historyError.value = message(cause);
  } finally {
    historyBusy.value = false;
  }
}
async function readBalance() {
  if (balanceBusy.value || !props.ready) return;
  balanceBusy.value = true;
  try {
    const account = await api<MerchantAccount>("/api/call", {
      userId: props.user.id,
      body: { operation: "account", params: {} },
      signal: lifetime.signal,
    });
    balance.value = account.credit;
  } catch (cause) {
    notifyError(cause);
  } finally {
    balanceBusy.value = false;
  }
}
function chooseImage(index: number) {
  slotIndex = index;
  fileInput.value?.click();
}
function release(slot?: ImageSlot | null) {
  if (slot && ownedUrls.delete(slot.url)) URL.revokeObjectURL(slot.url);
}
function installImage(index: number, slot: ImageSlot | null) {
  release(images.value[index]);
  images.value[index] = slot;
}
function addedFiles(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  input.value = "";
  if (!files.length) return;
  if (files.some((f) => !f.type.startsWith("image/"))) {
    error.value = "请选择图片文件。";
    return;
  }
  const free = [
    slotIndex,
    ...images.value
      .map((item, index) => (!item && index !== slotIndex ? index : -1))
      .filter((i) => i !== -1),
  ];
  if (files.length > free.length) {
    error.value = "最多 4 张商品图，请减少所选图片。";
    return;
  }
  error.value = "";
  files.forEach((file, i) => {
    const url = URL.createObjectURL(file);
    ownedUrls.add(url);
    installImage(free[i], { file, name: file.name, url });
  });
}
function chooseProduct(item: (typeof products)[number]) {
  setup.value.productName = item.name;
  installImage(0, { name: item.name, url: item.image });
  picker.value?.close();
}
async function uploadImages() {
  const assetIds: string[] = [];
  for (const image of images.value) {
    if (!image) continue;
    if (!image.assetId) {
      let file = image.file;
      if (!file) {
        if (!products.some((item) => item.image === image.url))
          throw new Error("商品原图已失效，请重新上传。");
        const source = await fetch(image.url, {
          signal: lifetime.signal,
          credentials: "same-origin",
        });
        if (!source.ok) throw new Error("示例商品图读取失败，请重新选择商品。");
        file = new File([await source.blob()], `${image.name}.jpg`, {
          type: "image/jpeg",
        });
      }
      image.assetId = await flow.upload(file, "image");
    }
    assetIds.push(image.assetId);
  }
  return assetIds;
}
function makePrimary(index: number) {
  if (!images.value[index] || index === 0 || busy.value) return;
  const first = images.value[0];
  images.value[0] = images.value[index];
  images.value[index] = first;
}
function setDraft(value: Draft, restoreSetup = false) {
  if (
    !value ||
    typeof value.id !== "string" ||
    !Number.isInteger(value.version) ||
    !(
      typeof value.scriptText === "string" ||
      (value.script &&
        Array.isArray(value.script.shots) &&
        Array.isArray(value.script.characters))
    )
  )
    throw new Error("平台尚未返回可编辑的剧本稿，请查询原单。");
  draft.value = value;
  customMode.value = false;
  customUnknown.value = false;
  customText.value = "";
  script.value = value.script
    ? structuredClone(toRaw(value.script))
    : undefined;
  scriptText.value = value.scriptText ?? "";
  originalDraftContent.value = contentKey.value;
  if (restoreSetup && value.brief) {
    setup.value = restoreDramaBrief(value.brief);
    if (value.images) {
      images.value.forEach(release);
      images.value = Array.from({ length: 4 }, (_, i) => {
        const img = value.images?.[i];
        return img
          ? {
              assetId: img.assetId,
              url: mediaUrl(img.url),
              name: `商品图 ${i + 1}`,
            }
          : null;
      });
    }
  }
  draftSetup.value = setupKey.value;
}
async function saveDraft() {
  if (!draft.value || !dirty.value) return;
  if (draftSubmitted.value)
    throw new Error("该剧本已提交成片，只能查看；请使用复制稿继续编辑。");
  const { id, version } = draft.value;
  const saved = await flow.update("drafts/{id}", {
    id,
    version,
    ...(script.value
      ? { script: toRaw(script.value) }
      : { scriptText: scriptText.value }),
  });
  if (saved.id !== id || Number(saved.version) <= version)
    throw new Error("未确认剧本的保存版本，请重新读取稿件。");
  const unchangedSetup = draftSetup.value;
  setDraft(saved as Draft);
  draftSetup.value = unchangedSetup;
  notice.value = "剧本修改已保存。";
  void readDraftList();
}
async function copySubmittedDraft(sourceId: string, video?: VideoRecord) {
  if (!leaveDraftConfirmed()) return;
  await run(async () => {
    // 复制响应丢失时保留同一请求号，重试回读同一副本，不再新增稿件。
    const clientRequestId = copyAttempts.get(sourceId) ?? crypto.randomUUID();
    copyAttempts.set(sourceId, clientRequestId);
    const copied = await flow.write("drafts/{id}/copy", {
      id: sourceId,
      clientRequestId,
    });
    if (copied.id === sourceId || copied.status !== "DRAFT")
      throw new Error("平台未返回可编辑的剧本副本，请重试复制原稿。");
    setDraft(copied as Draft, true);
    if (video) {
      const originalResolution = video.resolution ?? "";
      const originalRatio = video.ratio ?? "";
      resolution.value = resolutions.value.includes(originalResolution)
        ? originalResolution
        : "";
      ratio.value = ratios.value.includes(originalRatio) ? originalRatio : "";
    }
    copyAttempts.delete(sourceId);
    void readDraftList();
    quote.value = undefined;
    attempt = undefined;
    verifyingOriginal.value = false;
    finishedVideo.value = undefined;
    stage.value = "script";
    videoDialog.value?.close();
    notice.value = "已免费复制剧本。修改后重新获取成片报价，原稿与原订单不变。";
    if (!resolution.value || !ratio.value)
      notice.value += "原成片规格已不可用，请重新选择清晰度和比例。";
  });
}
async function readDraftList(more = false) {
  if (!props.ready || draftListBusy.value) return;
  draftListBusy.value = true;
  draftListError.value = "";
  try {
    const data = await flow.read<{
      items: DraftSummary[];
      nextCursor?: string;
    }>(
      "drafts",
      more && draftCursor.value ? { cursor: draftCursor.value } : {},
    );
    const rows = new Map(
      (more ? draftList.value : []).map((row) => [row.id, row]),
    );
    for (const row of data.items) rows.set(row.id, row);
    draftList.value = [...rows.values()];
    draftCursor.value = data.nextCursor ?? null;
  } catch (cause) {
    if (!lifetime.signal.aborted) draftListError.value = message(cause);
  } finally {
    draftListBusy.value = false;
  }
}
function leaveDraftConfirmed() {
  return (
    !(dirty.value || customText.value.trim()) ||
    window.confirm("当前内容尚未保存，继续打开其他稿件？")
  );
}
function openPendingDraft(id: string) {
  if (!leaveDraftConfirmed()) return;
  void run(async () => {
    await loadDraft(id, true);
    quote.value = undefined;
    attempt = undefined;
    finishedVideo.value = undefined;
    stage.value = "script";
    notice.value = "已读取待确认剧本，商品、受众、风格和时长已回填。";
  });
}
function beginCustomDraft() {
  if (customMode.value || verifyingOriginal.value) return;
  void run(async () => {
    if (dirty.value) await saveDraft();
    customText.value = "";
    customMode.value = true;
    notice.value =
      "填写自己的剧本，保存不调用模型、不收剧本费。原稿保留在创作记录中。";
  });
}
function cancelCustomDraft() {
  if (customText.value.trim() && !window.confirm("放弃尚未保存的自填剧本？"))
    return;
  customMode.value = false;
  customText.value = "";
}
async function createCustomDraft() {
  if (customUnknown.value) return;
  await run(async () => {
    if (missing.value.length) throw new Error(missing.value.join("；"));
    const text = customText.value.trim();
    if (!text || text.length > 3000)
      throw new Error("自填剧本须为 1–3000 字。");
    const assetIds = await uploadImages();
    // 自填创建没有客户端幂等键；未知响应必须先查稿件，不能自动重建。
    customUnknown.value = true;
    let created: JsonObject;
    try {
      created = await flow.write("drafts", {
        assetIds,
        brief: brief.value,
        scriptText: text,
      });
    } catch (cause) {
      if (
        cause instanceof ApiError &&
        cause.status >= 400 &&
        cause.status < 500
      )
        customUnknown.value = false;
      void readDraftList();
      throw cause;
    }
    if (created.status !== "DRAFT")
      throw new Error("未确认自填稿创建结果，请读取待确认剧本核对。");
    setDraft(created as Draft, true);
    quote.value = undefined;
    attempt = undefined;
    finishedVideo.value = undefined;
    stage.value = "script";
    notice.value = "自填剧本已免费保存，可以获取成片报价。";
    void readDraftList();
  });
}
function allowCustomRetry() {
  if (
    window.confirm(
      "请先核对待确认剧本。仅在确认上次没有创建稿件后重试，否则可能建立重复稿件。继续吗？",
    )
  )
    customUnknown.value = false;
}
async function loadDraft(id: string, restoreSetup = false) {
  const loaded = await flow.read<Draft>("drafts/{id}", { id });
  if (loaded.id !== id) throw new Error("剧本稿与当前请求不匹配。");
  setDraft(loaded, restoreSetup);
}
function reloadDraft() {
  if (
    !draft.value ||
    (dirty.value &&
      !window.confirm("重新读取平台稿件将替换尚未保存的修改，继续吗？"))
  )
    return;
  const id = draft.value.id;
  void run(() => loadDraft(id, true));
}
function mergeVideo(row: VideoRecord) {
  history.value = [row, ...history.value.filter((item) => item.id !== row.id)];
}
async function track(q: CommerceQuote, kind: Stage, restored = false) {
  verifyingOriginal.value = true;
  poll = new AbortController();
  notice.value = kind === "script" ? "正在查询剧本原单…" : "正在查询成片原单…";
  const result = await flow.follow(
    q,
    (current) => {
      if (kind === "video" && settledDramaFailure(current as VideoRecord)) {
        verifyingOriginal.value = false;
        mergeVideo(current as VideoRecord);
      }
      notice.value =
        (kind === "script" ? "剧本" : "成片") +
        " · " +
        (kind === "video"
          ? videoPhaseLabel(current as VideoRecord)
          : phaseLabel(String(current.state ?? "")));
    },
    poll.signal,
  );
  if (kind === "script") {
    if (typeof result.draftId !== "string")
      throw new Error("原单尚未返回剧本编号，请继续查询。");
    await loadDraft(result.draftId, restored);
    notice.value = "剧本已生成，可以编辑后生成视频。";
    void readDraftList();
  } else {
    mergeVideo(result as VideoRecord);
    finishedVideo.value = result as VideoRecord;
    notice.value = "成片已就绪，可在创作记录中查看。";
    void readDraftList();
  }
  verifyingOriginal.value = false;
  attempt = undefined;
  poll = undefined;
  emit("refresh");
}
function quoteSpecs(kind: Stage, params: JsonObject) {
  if (kind === "video")
    return `稿件版本 ${params.draftVersion} · ${String(params.resolution).toUpperCase()} · ${params.ratio}`;
  const input = params.brief as typeof brief.value;
  return [
    input.productName,
    input.storyStyle,
    input.visualStyle,
    input.characterStyle,
    input.audience?.ageGroup,
    `${input.durationSeconds} 秒`,
  ]
    .filter(Boolean)
    .join(" · ");
}
async function showQuote(
  q: CommerceQuote,
  kind: Stage,
  params: JsonObject,
  restored = false,
) {
  if (Date.parse(q.expiresAt) <= Date.now())
    throw new Error("原报价已过期，请按当前参数重新获取报价。");
  const pending = {
    quote: q,
    kind,
    specs: quoteSpecs(kind, params),
    restored,
    draftId:
      kind === "video" && typeof params.id === "string" ? params.id : undefined,
  };
  approval.value = pending;
  await nextTick();
  if (
    lifetime.signal.aborted ||
    approval.value !== pending ||
    !approvalDialog.value?.isConnected
  )
    return;
  approvalDialog.value.showModal();
  cancelButton.value?.focus();
}
function dismissQuote() {
  if (!approval.value) return;
  approval.value = undefined;
  approvalDialog.value?.close();
  notice.value = "已取消本次报价确认。";
}
function approveQuote() {
  const pending = approval.value;
  if (
    !pending ||
    !approvalDialog.value?.open ||
    busy.value ||
    !props.ready ||
    lifetime.signal.aborted
  )
    return;
  // 先消费当前确认动作，再发送原单。连点、关闭弹窗和组件销毁都无法再次批准。
  approval.value = undefined;
  approvalDialog.value.close();
  void run(async () => {
    const q = pending.quote;
    if (Date.parse(q.expiresAt) <= Date.now())
      throw new Error("原报价已过期，请按当前参数重新获取报价。");
    verifyingOriginal.value = true;
    await flow.confirm(q);
    if (pending.draftId && draft.value?.id === pending.draftId) {
      draft.value = { ...draft.value, status: "SUBMITTED" };
      void readDraftList();
    }
    emit("refresh");
    if (balance.value !== undefined) void readBalance();
    await track(q, pending.kind, pending.restored);
  });
}
async function create(kind: Stage) {
  if (approval.value || customMode.value) return;
  if (verifyingOriginal.value && quote.value) {
    notice.value = "请先查询原单，或点击新建创作开始另一笔。";
    return;
  }
  await run(async () => {
    let params: JsonObject;
    const path =
      kind === "script" ? "scripts/quote" : "drafts/{id}/videos/quote";
    if (kind === "script") {
      if (missing.value.length) throw new Error(missing.value.join("；"));
      params = { assetIds: await uploadImages(), brief: brief.value };
    } else {
      if (!draft.value || !videoEnabled.value)
        throw new Error("请确认当前剧本和成片规格。");
      await saveDraft();
      params = {
        id: draft.value.id,
        draftVersion: draft.value.version,
        resolution: resolution.value,
        ratio: ratio.value,
      };
    }
    const key = JSON.stringify([path, params]);
    if (
      attempt?.key !== key ||
      (quote.value && Date.parse(quote.value.expiresAt) <= Date.now())
    )
      attempt = { key, id: crypto.randomUUID() };
    if (kind === "video") finishedVideo.value = undefined;
    stage.value = kind;
    quote.value = undefined;
    const q = await flow.quote(path, params, attempt.id);
    quote.value = q;
    emit("refresh");
    if (q.state === "QUOTED" && q.charged === false)
      await showQuote(q, kind, params);
    else {
      if (kind === "video" && draft.value) {
        draft.value = { ...draft.value, status: "SUBMITTED" };
        void readDraftList();
      }
      await track(q, kind);
    }
  });
}
async function restore(row: RequestRecord) {
  if (
    (dirty.value || customText.value.trim()) &&
    !window.confirm("当前修改尚未保存，继续打开原单？")
  )
    return;
  await run(async () => {
    let saved = row;
    if (!row.response) {
      const restored = await flow.quote(
        row.operation.slice("short-drama:POST:".length),
        row.body,
        row.id,
      );
      saved = { ...row, response: restored };
      emit("refresh");
    }
    const recovery = await flow.recover(saved);
    const kind =
      row.operation === "short-drama:POST:scripts/quote" ? "script" : "video";
    stage.value = kind;
    quote.value = recovery.quote;
    if (
      recovery.current.state === "QUOTED" &&
      recovery.current.charged === false
    ) {
      verifyingOriginal.value = false;
      await showQuote(recovery.quote, kind, row.body, true);
    } else await track(recovery.quote, kind, true);
  });
}
function checkOriginal() {
  const q = quote.value;
  if (!q) return;
  const record = props.requests.find((row) => row.id === q.clientRequestId);
  if (record) {
    void restore(record);
    return;
  }
  // 本机列表刷新尚未返回，也只查询已知的原单。
  void run(() => track(q, stage.value));
}
function newCreation() {
  if (
    (dirty.value || customText.value.trim() || verifyingOriginal.value) &&
    !window.confirm(
      "新建创作会离开当前稿件，已提交的任务可在创作记录中查询。继续吗？",
    )
  )
    return;
  images.value.forEach(release);
  images.value = [null, null, null, null];
  setup.value = emptyDramaBrief();
  customMode.value = false;
  customText.value = "";
  customUnknown.value = false;
  draft.value = undefined;
  finishedVideo.value = undefined;
  script.value = undefined;
  scriptText.value = "";
  quote.value = undefined;
  dismissQuote();
  verifyingOriginal.value = false;
  stage.value = "script";
  attempt = undefined;
  resolution.value = resolutions.value.includes("720p")
    ? "720p"
    : (resolutions.value[0] ?? "");
  ratio.value = ratios.value.includes("9:16")
    ? "9:16"
    : (ratios.value[0] ?? "");
  error.value = "";
  notice.value = "已新建空白创作。";
}
async function inspectVideo(row: VideoRecord) {
  await run(async () => {
    const data = await flow.read<VideoRecord>("videos/{id}", { id: row.id });
    if (data.id !== row.id) throw new Error("成片记录编号不匹配。");
    mergeVideo(data);
    previewVideo.value = data;
    videoDialog.value?.showModal();
  });
}
onMounted(() => {
  window.addEventListener("pagehide", dismissQuote);
  if (props.ready) {
    void readOptions();
    void readHistory();
    void readDraftList();
  }
});
onBeforeUnmount(() => {
  lifetime.abort();
  window.removeEventListener("pagehide", dismissQuote);
  dismissQuote();
  poll?.abort();
  images.value.forEach(release);
});
</script>
<template>
  <section id="shortDramaPage" class="short-drama-page" aria-label="短剧带货本地 API 工作台">
    <header class="short-drama-toolbar">
      <div class="short-drama-toolbar__title"><span class="short-drama-toolbar__icon"><img src="/drama/tool.svg" alt="" /></span><span><h1>短剧带货</h1><small>AI 剧情种草视频</small></span></div>
      <button id="shortDramaReset" class="short-drama-reset ui-button ui-button--secondary" type="button" :disabled="busy" @click="newCreation">新建创作</button>
      <span class="short-drama-toolbar__divider" aria-hidden="true"></span>
      <button type="button" class="short-drama-credit" :disabled="!ready || balanceBusy" @click="readBalance"><img src="/drama/credits.png" alt="" />{{ balanceBusy ? '查询中…' : balance===undefined ? '查询商户算力' : '商户算力' }} <strong v-if="balance!==undefined">{{ balance }}</strong></button>
      <span class="short-drama-toolbar__hint">本地 API · 0.6.0</span>
    </header>
    <div v-if="!ready" class="drama-alert" role="status">连接自己的商户后即可上传商品图、获取报价和查询原单。</div>
    <div v-if="error" class="drama-alert" role="alert">{{ error }}</div>
    <div v-if="notice || verifyingOriginal" class="drama-notice" role="status">
      {{ notice }} <span v-if="quote">本次报价 {{ quote.credits }} 算力</span>
      <button v-if="verifyingOriginal && !busy" type="button" class="ui-button ui-button--secondary" @click="checkOriginal">查询原单</button>
      <button v-if="busy && verifyingOriginal && poll" type="button" class="ui-button ui-button--secondary" @click="poll.abort()">暂停查询</button>
    </div>
    <div class="short-drama-board">
      <section class="short-drama-step short-drama-step--setup" :class="{'is-active':step===1,'is-complete':step>1}">
        <header class="short-drama-step__header"><span class="short-drama-step__icon"><img src="/drama/setup.svg" alt="" /></span><span class="short-drama-step__copy"><span><b>1</b> 第一步</span><strong>设置商品</strong><small>选择商品，补充卖点与目标人群</small></span><img class="short-drama-step__arrow" src="/drama/arrow.svg" alt="" /></header>
        <form id="shortDramaForm" class="short-drama-form" autocomplete="off" @submit.prevent="create('script')">
          <div class="short-drama-form__scroll">
            <section class="short-drama-fieldset">
              <div class="short-drama-fieldset__title"><strong>商品图</strong><span>{{ imageCount }}/4 · 至少 1 张 · 第 1 张为封面</span></div>
              <div class="short-drama-upload-grid">
                <div v-for="(img,i) in images" :key="i" class="drama-slot">
                  <button class="short-drama-upload-slot" :class="{'is-primary':i===0,'has-image':img}" type="button" :disabled="busy" :aria-label="i===0 ? '选择封面图' : '选择第'+(i+1)+'张商品图'" @click="chooseImage(i)"><img v-if="img?.url" :src="img.url" :alt="img.name" /><span>{{ i===0 ? '封面' : i+1 }}</span></button>
                  <button v-if="img && i>0" class="ui-button ui-button--secondary" :disabled="busy" type="button" :aria-label="'将第'+(i+1)+'张图设为封面'" @click="makePrimary(i)">设为封面</button>
                  <button v-if="img" class="drama-remove" :disabled="busy" type="button" :aria-label="'移除第'+(i+1)+'张商品图'" @click="installImage(i,null)">×</button>
                </div>
              </div>
              <div class="short-drama-product-actions">
                <button id="shortDramaChooseProduct" class="ui-button ui-button--secondary" type="button" :disabled="busy" @click="picker?.showModal()"><img src="/drama/shop.png" alt="" />选择商品</button>
                <button class="ui-button ui-button--secondary" type="button" :disabled="busy" @click="chooseImage(Math.max(0,images.findIndex(item=>!item)))"><img src="/drama/upload.svg" alt="" />本地上传</button>
                <input id="shortDramaUploadInput" ref="fileInput" type="file" accept="image/*" multiple hidden @change="addedFiles" />
              </div>
            </section>
            <DramaBriefFields v-model="setup" :disabled="busy" />
          </div>
          <footer class="short-drama-form__footer"><button id="shortDramaGenerateScript" type="submit" class="ui-button ui-button--primary" :disabled="busy || !ready || missing.length>0 || verifyingOriginal || customMode"><img src="/drama/ai.svg" alt="" />获取剧本报价</button><p id="shortDramaFormHint">{{ missing.length ? missing.join('；') : '先获取平台报价，确认后提交生成。' }}</p></footer>
        </form>
      </section>
      <section class="short-drama-step short-drama-step--script" :class="{'is-active':step===2,'is-complete':step>2}">
        <header class="short-drama-step__header"><span class="short-drama-step__icon"><img src="/drama/script.svg" alt="" /></span><span class="short-drama-step__copy"><span><b>2</b> 第二步</span><strong>生成剧本</strong><small>AI 写分镜，你可以继续编辑</small></span><img class="short-drama-step__arrow" src="/drama/arrow.svg" alt="" /></header>
        <div class="short-drama-script-body">
          <div class="drama-draft-actions"><button v-if="!customMode" id="shortDramaOwnScript" class="ui-button ui-button--secondary" type="button" :disabled="busy || !ready || verifyingOriginal" @click="beginCustomDraft">填入自己的剧本</button></div>
          <div v-if="customMode" class="short-drama-script-result">
            <strong>填入自己的剧本</strong>
            <p>成片按左侧 {{ setup.durationSeconds }} 秒生成，请按这个秒数写剧本：内容超出时可能只拍到前面一部分，结尾会被截掉。</p>
            <textarea id="shortDramaOwnScriptText" v-model="customText" class="ui-control ui-control--textarea" aria-label="自填剧本" rows="12" maxlength="3000" :disabled="busy"></textarea>
            <small>{{ customText.length }}/3000 · 保存免费，成片另行报价</small>
            <p v-if="customUnknown" class="drama-warning" role="alert">上次保存结果未确认，请先在右侧待确认剧本中查找原稿，不要直接重复保存。</p>
            <div v-if="customUnknown" class="drama-draft-actions"><button class="ui-button ui-button--secondary" type="button" :disabled="busy || draftListBusy" @click="readDraftList()">刷新待确认剧本</button><button class="ui-button ui-button--secondary" type="button" :disabled="busy" @click="allowCustomRetry">已核对未创建，允许重试</button></div>
            <div class="drama-draft-actions"><button class="ui-button ui-button--secondary" type="button" :disabled="busy" @click="cancelCustomDraft">取消</button><button id="shortDramaSaveOwnScript" class="ui-button ui-button--primary" type="button" :disabled="busy || !ready || customUnknown || !!missing.length || !customText.trim() || customText.trim().length>3000" @click="createCustomDraft">免费保存剧本</button></div>
          </div>
          <div v-else-if="!draft" class="short-drama-script-empty"><span class="short-drama-script-empty__visual"><img src="/drama/script.svg" alt="" /></span><strong>故事，从你的商品开始</strong><p>AI 会把商品卖点写进有钩子、有反转的短剧分镜，生成后还可以继续编辑。</p><span class="short-drama-script-empty__badge"><img src="/drama/ai.svg" alt="" />智能植入卖点与口播</span></div>
          <div v-else class="short-drama-script-result">
            <div class="short-drama-script-result__heading"><span><strong>{{ script?.title || draft.brief?.productName || setup.productName || '短剧剧本' }}</strong><small>版本 {{ draft.version }} · {{ draftSubmitted?'已提交 · 只读':dirty?'有未保存修改':'已保存' }}</small></span><button class="ui-button ui-button--secondary" type="button" :disabled="busy || !ready || !!missing.length || verifyingOriginal" @click="create('script')">重新获取剧本报价</button></div>
            <p v-if="setupChanged" class="drama-warning">商品、受众、风格或时长已修改。请重新生成剧本，或新建自填剧本；已保存稿件的原设置不变。</p>
            <DramaScriptEditor v-if="script" v-model="script" :disabled="busy || draftSubmitted" />
            <textarea v-else id="shortDramaScriptEditor" v-model="scriptText" :disabled="busy || draftSubmitted" aria-label="短剧剧本" maxlength="3000" class="ui-control ui-control--textarea"></textarea>
            <div class="drama-draft-actions"><button v-if="draftSubmitted" class="ui-button ui-button--secondary" type="button" :disabled="busy || !ready || verifyingOriginal" @click="copySubmittedDraft(draft.id)">免费复制剧本再编辑</button><button class="ui-button ui-button--secondary" type="button" :disabled="busy || draftSubmitted || !dirty || !ready" @click="run(saveDraft)">保存修改</button><button type="button" class="ui-button ui-button--secondary" :disabled="busy || !ready" @click="reloadDraft">重新读取稿件</button></div>
          </div>
        </div>
        <div class="short-drama-output-settings">
          <p v-if="optionsError" class="drama-warning" role="alert">{{ optionsError }} <button type="button" @click="readOptions">刷新规格</button></p>
          <div class="short-drama-setting-row"><span><strong>清晰度</strong><small>成片画质</small></span><div class="short-drama-setting-options" data-drama-group="quality"><button v-for="value in resolutions" type="button" :key="value" :data-value="value.toUpperCase()" :disabled="busy" :aria-pressed="value===resolution" :class="{'is-selected':value===resolution}" @click="resolution=value">{{ value.toUpperCase() }}</button><small v-if="!resolutions.length">等待商户规格</small></div></div>
          <div class="short-drama-setting-row"><span><strong>画面比例</strong><small>成片尺寸</small></span><div class="short-drama-setting-options" data-drama-group="ratio"><button v-for="value in ratios" type="button" :key="value" :data-value="value" :disabled="busy" :aria-pressed="value===ratio" :class="{'is-selected':value===ratio}" @click="ratio=value">{{ value }}</button></div></div>
          <div class="short-drama-setting-row"><span><strong>生成速度</strong></span><div class="short-drama-setting-options"><small>常规 · 商户 API 尚未开放极速</small></div></div>
          <div class="short-drama-cost"><span><strong>{{ rates[resolution] ?? '—' }}</strong> 算力／秒<small>{{ draft?.brief?.durationSeconds ?? setup.durationSeconds }} 秒 · 实付以本次报价为准</small></span><button id="shortDramaGenerateVideo" type="button" class="ui-button ui-button--primary" :disabled="busy || !videoEnabled || verifyingOriginal" @click="create('video')"><img src="/drama/video.svg" alt="" />获取成片报价</button></div>
        </div>
      </section>
      <section class="short-drama-step short-drama-step--preview" :class="{'is-active':step===3}">
        <header class="short-drama-step__header"><span class="short-drama-step__icon"><img src="/drama/video.svg" alt="" /></span><span class="short-drama-step__copy"><span><b>3</b> 第三步</span><strong>生成视频</strong><small>确认剧本后，AI 自动合成成片</small></span></header>
        <section v-if="finishedVideo" class="short-drama-preview-card drama-delivery">
          <div class="short-drama-preview-card__title"><strong>生成成片</strong><button type="button" class="ui-button ui-button--secondary" @click="finishedVideo=undefined">查看案例</button></div>
          <video controls playsinline preload="metadata" :src="mediaUrl(finishedVideo.result?.url)" aria-label="短剧成片"></video>
          <a :href="mediaUrl(finishedVideo.result?.url)" target="_blank" rel="noreferrer">打开成片</a>
        </section>
        <DramaGallery v-else />
        <section class="short-drama-history-card">
          <header><span><img src="/drama/history.svg" alt="" /><strong>创作记录</strong><b>{{ history.length + draftList.length }}</b></span><div class="short-drama-history-tabs" data-drama-group="history"><button v-for="item in ['全部','进行中','已完成']" :key="item" type="button" :class="{'is-selected':item===filter}" :aria-pressed="item===filter" @click="filter=item">{{ item }}</button></div></header>
          <div class="drama-history-scroll">
            <p v-if="historyError" class="drama-warning" role="alert">{{ historyError }}</p>
            <div v-if="!visibleVideos.length" class="short-drama-history-empty"><img src="/drama/empty.svg" alt="" /><span>{{ historyBusy ? '正在读取创作记录…' : historyError ? '未能读取创作记录' : !ready ? '配置商户后可查询创作记录' : '暂无'+(filter==='全部'?'':filter)+'成片记录' }}</span></div>
            <div v-else class="short-drama-history-list"><button v-for="row in visibleVideos" :key="row.id" type="button" class="short-drama-history-item" :aria-label="'查看成片记录：'+(row.productName||row.title||row.id)" :disabled="busy" @click="inspectVideo(row)"><img :src="mediaUrl(row.images?.[0]?.url) || '/drama/empty.svg'" alt="" /><span><strong>{{ row.productName || row.title || '短剧成片' }}</strong><small>{{ [row.durationSeconds && row.durationSeconds+' 秒',row.resolution,row.ratio].filter(Boolean).join(' · ') }}</small></span><b>{{ videoPhaseLabel(row) }}</b></button></div>
            <div class="drama-record-actions"><button type="button" :disabled="!ready || historyBusy" @click="readHistory()">刷新记录</button><button v-if="nextCursor" type="button" :disabled="historyBusy" @click="readHistory(true)">加载更多</button></div>
            <details class="drama-recovery" data-drama-drafts open>
              <summary>待确认剧本 · {{ draftList.length }}</summary>
              <p v-if="draftListError" class="drama-warning" role="alert">{{ draftListError }}</p>
              <p v-else-if="!draftList.length">{{ draftListBusy ? '正在读取…' : '暂无待确认剧本' }}</p>
              <button v-for="item in draftList" :key="item.id" type="button" :aria-label="'打开待确认剧本：'+(item.title || item.productName)" :disabled="busy || verifyingOriginal" @click="openPendingDraft(item.id)"><span>{{ item.title || item.productName }} · {{ item.source==='CUSTOM'?'自填':'AI' }}</span><small>{{ item.durationSeconds }} 秒 · 版本 {{ item.version }}</small></button>
              <div class="drama-record-actions"><button type="button" :disabled="!ready || draftListBusy" @click="readDraftList()">刷新待确认剧本</button><button v-if="draftCursor" type="button" :disabled="draftListBusy" @click="readDraftList(true)">加载更多剧本</button></div>
            </details>
            <details v-if="records.length" class="drama-recovery"><summary>本机原单 · {{ records.length }}</summary><button v-for="row in records" :key="row.id" type="button" :disabled="busy" @click="restore(row)"><span>{{ row.operation.includes('scripts/quote') ? '剧本' : '成片' }} · {{ row.id }}</span><small>{{ row.response ? '查看原单' : '恢复原报价' }}</small></button></details>
          </div>
        </section>
      </section>
    </div>
    <dialog ref="approvalDialog" class="drama-modal" aria-labelledby="dramaQuoteTitle" aria-describedby="dramaQuoteSummary" @cancel.prevent="dismissQuote" @click.self="dismissQuote">
      <div v-if="approval" class="drama-video-detail drama-approval">
        <h2 id="dramaQuoteTitle">{{ approval.kind === 'script' ? '确认剧本报价' : '确认成片报价' }}</h2>
        <p id="dramaQuoteSummary">本次官方报价 <strong>{{ approval.quote.credits }} 算力</strong></p>
        <p>{{ approval.specs }}</p>
        <small>操作编号 {{ approval.quote.id }}</small>
        <small>有效至 <time :datetime="approval.quote.expiresAt">{{ new Date(approval.quote.expiresAt).toLocaleString('zh-CN') }}</time></small>
        <div class="drama-draft-actions">
          <button ref="cancelButton" type="button" class="ui-button ui-button--secondary" @click="dismissQuote">取消</button>
          <button type="button" class="ui-button ui-button--primary" :disabled="busy" @click="approveQuote">批准并确认生成</button>
        </div>
      </div>
    </dialog>
    <dialog ref="picker" class="drama-modal" aria-labelledby="dramaProductTitle" @click.self="picker?.close()">
      <div class="short-drama-product-picker__panel"><header><span><strong id="dramaProductTitle">选择商品</strong><small>参考项目示例商品，选择后带入主图和名称</small></span><button class="ui-button ui-button--secondary" @click="picker?.close()">取消</button></header><div class="short-drama-product-picker__grid"><button v-for="item in products" :key="item.name" type="button" @click="chooseProduct(item)"><img :src="item.image" alt="" /><span><strong>{{ item.name }}</strong></span></button></div></div>
    </dialog>
    <dialog ref="videoDialog" class="drama-modal" aria-label="成片记录" @close="previewVideo=undefined" @click.self="videoDialog?.close()">
      <div v-if="previewVideo" class="drama-video-detail"><strong>{{ previewVideo.productName || previewVideo.title || '短剧成片' }}</strong><p>{{ videoPhaseLabel(previewVideo) }}<span v-if="previewVideo.segments?.total"> · {{ previewVideo.segments.done ?? 0 }}/{{ previewVideo.segments.total }} 段</span></p>
        <template v-if="previewVideo.phase==='READY' && !previewVideo.result?.expired && mediaUrl(previewVideo.result?.url)"><video controls playsinline preload="metadata" :src="mediaUrl(previewVideo.result?.url)"></video><a :href="mediaUrl(previewVideo.result?.url)" target="_blank" rel="noreferrer">打开成片</a></template><p v-else-if="previewVideo.phase==='READY'">成片地址已失效或暂不可用。</p>
        <p v-if="previewVideo.failureCode">{{ previewVideo.failureCode === 'VIDEO_PLAN_TIMEOUT' ? '剧本拆分超时，请核对原单退款状态。' : previewVideo.failureCode }}</p><p v-if="dramaRefundText(previewVideo.refund)">{{ dramaRefundText(previewVideo.refund) }}</p>
        <button v-if="previewVideo.draftId && (previewVideo.phase==='READY' || previewVideo.phase==='FAILED')" type="button" class="ui-button ui-button--secondary" :disabled="busy || !ready || verifyingOriginal" @click="copySubmittedDraft(previewVideo.draftId, previewVideo)">免费复制剧本再编辑</button>
        <button type="button" class="ui-button ui-button--secondary" @click="videoDialog?.close()">关闭</button>
      </div>
    </dialog>
  </section>
</template>
