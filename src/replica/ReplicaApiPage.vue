<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  draftVideoPath,
  exactAnalysisPath,
  exactProductionPath,
  isReplicaScriptQuote,
  isReplicaVideoQuote,
  timedRegeneratePath,
  timedScriptPath,
} from "../../shared/commerce.ts";
import type { JsonObject, RequestRecord, User } from "../../shared/types.ts";
import { message } from "../api.ts";
import { asObject } from "../api-test.ts";
import {
  type CommerceQuote,
  createCommerceWorkflow,
  mediaUrl,
  ReplicaPollingPaused,
} from "../commerce-workflow.ts";
import ReplicaChoices from "./ReplicaChoices.vue";
import ReplicaScriptEditor from "./ReplicaScriptEditor.vue";
import ReplicaSlots from "./ReplicaSlots.vue";
import ReplicaSpeechTools from "./ReplicaSpeechTools.vue";
import {
  audioNoticeText,
  deliveredUrl,
  duplicateImage,
  imageDigest,
  type Media,
  type Mode,
  modeKeys,
  modes,
  type Reference,
  type ReplicaModeOption,
  release,
  replicaModeOptions,
  sampleUrl,
  selectedImage,
  selectedVideo,
  slotNames,
  sourceVideoHint,
  statusText,
  uploadFile,
} from "./replica-media.ts";
import { productionForAnalysis, replicaRecords } from "./replica-records.ts";
import { replicaPriceItems } from "./replica-script.ts";
import { useReplicaDraft } from "./use-replica-draft.ts";
import videoIcon from "./video.svg";
import "./replica.css";

const props = defineProps<{
  user: User;
  ready: boolean;
  requests: RequestRecord[];
}>();
const emit = defineEmits<{ refresh: [] }>();
const lifetime = new AbortController();
const flow = createCommerceWorkflow(
  "viral-replication",
  props.user.id,
  lifetime.signal,
);
const mode = ref<Mode>("SIMILAR");
const activeCase = computed(() => modes[mode.value]);
const catalogue = ref<ReplicaModeOption[]>([]);
const visibleModes = computed(() =>
  props.ready ? catalogue.value.map((row) => row.mode) : modeKeys,
);
const voiceCatalogue = ref<JsonObject[]>([]);
const voiceId = ref("");
const selectedVoice = computed(() =>
  voiceCatalogue.value.find((item) => item.id === voiceId.value),
);
const catalogueLoading = ref(false);
const catalogueError = ref("");
const selectedMode = computed(() =>
  catalogue.value.find((option) => option.mode === mode.value),
);
const quality = ref("");
const ratio = ref("9:16");
const subtitlePosition = ref("");
const subtitlePositions = [
  { value: "", label: "自动" },
  { value: "BOTTOM", label: "底部" },
  { value: "LOWER_THIRD", label: "偏下" },
  { value: "CENTER", label: "居中" },
  { value: "TOP", label: "顶部" },
];
const qualityOptions = computed(() =>
  Array.from(selectedMode.value?.resolutionRates ?? [], ([resolution]) => ({
    value: resolution.slice(0, -1),
    label: resolution.toUpperCase(),
  })),
);
watch(
  qualityOptions,
  (choices) => {
    if (!choices.some((o) => o.value === quality.value))
      quality.value = choices[0]?.value ?? "";
  },
  { flush: "sync" },
);
async function loadCatalogue() {
  if (!props.ready || catalogueLoading.value) return;
  catalogueLoading.value = true;
  catalogueError.value = "";
  try {
    const [options, voices] = await Promise.all([
      flow.read("options"),
      flow.read<unknown>("voices"),
    ]);
    catalogue.value = replicaModeOptions(options);
    voiceCatalogue.value = Array.isArray(voices) ? voices.map(asObject) : [];
    if (!selectedMode.value && catalogue.value.length)
      mode.value = catalogue.value[0].mode;
  } catch (cause) {
    catalogue.value = [];
    if (!lifetime.signal.aborted) catalogueError.value = message(cause);
  } finally {
    catalogueLoading.value = false;
  }
}
onMounted(loadCatalogue);

const pane = ref<"materials" | "settings">("materials");
const product = ref("");
const reference = ref<Reference | null>(null);
const slots = ref<Array<Media | null>>(slotNames.map(() => null));
const replaceSpeech = ref(false);
const voice = ref("随机"),
  clean = ref("是"),
  captions = ref("否"),
  script = ref("");
watch(
  [replaceSpeech, clean],
  () => {
    if (
      mode.value === "EXACT" &&
      (!replaceSpeech.value || clean.value !== "是")
    )
      captions.value = "否";
  },
  { flush: "sync" },
);
const scriptLength = computed(() => [...script.value.trim()].length);
const scriptTooLong = computed(
  () =>
    mode.value === "EXACT" && replaceSpeech.value && scriptLength.value > 500,
);
const choices = (values: string[]) =>
  values.map((value) => ({ value, label: value }));
const yesNo = choices(["是", "否"]),
  ratios = choices(["9:16", "3:4", "1:1", "16:9"]);
const dragging = ref(false),
  mediaLoading = ref(0);
let videoRevision = 0;
const slotRevisions = slotNames.map(() => 0);
const error = ref(""),
  notice = ref("");
const current = ref<CommerceQuote>(),
  currentName = ref(""),
  quotedReplaceSpeech = ref(false);
const audioSummary = computed(() =>
  mode.value === "EXACT" &&
  recordedSource.value !== null &&
  (analysis.value || current.value?.path === exactProductionPath)
    ? "沿用原分析的声音设置"
    : mode.value === "SIMILAR" && current.value?.path !== "quote"
      ? "按剧本生成声画"
      : (current.value ? quotedReplaceSpeech.value : replaceSpeech.value)
        ? "替换口播"
        : "保留原声",
);
const quoteLabel = computed(() => {
  const path = current.value?.path;
  if (path === exactAnalysisPath) return "分析";
  if (path === exactProductionPath) return "制作";
  return path && isReplicaScriptQuote(path) ? "剧本解析" : "成片";
});
const analysis = ref<{
  id: string;
  requestId: string;
  retryOf?: string;
  existing?: RequestRecord;
}>();
const stageNames = computed(() =>
  mode.value === "EXACT"
    ? ["准备素材", "分析原片", "确认制作", "查看成片"]
    : ["准备素材", "解析剧本", "编辑与报价", "查看成片"],
);
const step = computed(() => {
  if (
    resultUrl.value ||
    (submitted.value &&
      current.value &&
      isReplicaVideoQuote(current.value.path) &&
      !analysis.value &&
      (!draft.value || renderPending.value))
  )
    return 3;
  if (analysis.value || draft.value) return 2;
  return current.value || busy.value ? 1 : 0;
});
const priceItems = computed(() =>
  replicaPriceItems(current.value?.pricingBreakdown),
);
const submitted = ref(false),
  busy = ref(false);
const resultAudioNotice = ref("");
const resultUrl = ref(""),
  recordedSource = ref<string | null>(null);
const monitor = ref<AbortController>();
const pollingPaused = ref(false);
const lastCheckedAt = ref<Date>();
function showProgress(row: JsonObject) {
  notice.value = statusText(row);
  lastCheckedAt.value = new Date();
}
const {
  draft,
  renderPending,
  draftDirty,
  scriptValidationError,
  regenerateScript,
  openPlannedDraft,
  installDraft,
  editDraft,
  saveScript,
  quoteReviewedVideo,
  copyDraft,
  clearDraft,
} = useReplicaDraft({
  flow,
  current,
  busy,
  error,
  notice,
  presentQuote,
  signal: lifetime.signal,
  refresh: () => emit("refresh"),
  clearResult: () => {
    resultUrl.value = "";
  },
});
const speechBusy = ref(false);
const locked = computed(
  () => busy.value || submitted.value || speechBusy.value,
);
let requestId: string = crypto.randomUUID();
function resetRun() {
  monitor.value?.abort();
  monitor.value = undefined;
  pollingPaused.value = false;
  lastCheckedAt.value = undefined;
  current.value = undefined;
  analysis.value = undefined;
  clearDraft();
  currentName.value = "";
  submitted.value = false;
  resultUrl.value = "";
  resultAudioNotice.value = "";
  recordedSource.value = null;
  error.value = "";
  notice.value = "";
  requestId = crypto.randomUUID();
}
watch(
  [
    mode,
    quality,
    ratio,
    voice,
    voiceId,
    replaceSpeech,
    clean,
    captions,
    subtitlePosition,
    script,
    product,
    () => reference.value?.url,
    () => slots.value.map((s) => s?.url).join("|"),
  ],
  resetRun,
  { flush: "sync" },
);
onBeforeUnmount(() => {
  lifetime.abort();
  monitor.value?.abort();
  release(reference.value);
  slots.value.forEach(release);
});
const missing = computed(() => [
  ...(!reference.value ? ["参考视频"] : []),
  ...(!product.value.trim() ? ["商品名称"] : []),
  ...(!slots.value.slice(0, 4).some(Boolean) ? ["商品图"] : []),
  ...(mode.value === "EXACT" && replaceSpeech.value && !selectedVoice.value
    ? ["配音音色"]
    : []),
]);
const estimate = computed(() => {
  if (!props.ready) return "示例素材只在本地预览。接入商户后才可上传和报价。";
  if (submitted.value) return "";
  return mode.value === "SIMILAR"
    ? "解析阶段不扣费；确认制作时按平台冻结报价统一扣费。"
    : "先核对分析费，再按分析结果查看制作费。两次分别确认。";
});
const info = computed(() => {
  if (!props.ready) return "连接自己的商户后即可获取报价。";
  if (mediaLoading.value) return "正在读取素材…";
  if (notice.value) return notice.value;
  if (scriptTooLong.value)
    return `口播文案共 ${scriptLength.value} 字，请缩短至 500 字以内。`;
  if (catalogueLoading.value) return "正在读取商户可用的模式和价格…";
  if (!qualityOptions.value.length) return "该商户暂无可用复刻规格。";
  return missing.value.length
    ? `还需添加${missing.value.join("、")}`
    : mode.value === "SIMILAR"
      ? "素材已齐，可先解析剧本。"
      : "素材已齐，可查看分析报价。";
});
async function chooseVideo(file?: File) {
  if (!file || locked.value) return;
  const version = ++videoRevision;
  mediaLoading.value++;
  error.value = "";
  try {
    const item = await selectedVideo(file);
    if (version !== videoRevision || lifetime.signal.aborted) {
      release(item);
      return;
    }
    if (
      reference.value?.sample &&
      script.value === modes[reference.value.sample].script
    )
      script.value = "";
    release(reference.value);
    reference.value = item;
  } catch (cause) {
    if (version === videoRevision && !lifetime.signal.aborted)
      error.value = message(cause);
  } finally {
    mediaLoading.value--;
  }
}
function videoInput(event: Event) {
  const input = event.target as HTMLInputElement;
  void chooseVideo(input.files?.[0]);
  input.value = "";
}
function drop(event: DragEvent) {
  dragging.value = false;
  void chooseVideo(event.dataTransfer?.files[0]);
}
async function chooseSlot(index: number, file: File) {
  if (locked.value) return;
  const version = ++slotRevisions[index];
  mediaLoading.value++;
  error.value = "";
  try {
    const image = await selectedImage(file);
    if (version !== slotRevisions[index] || lifetime.signal.aborted) {
      release(image);
      return;
    }
    if (
      duplicateImage(
        image,
        slots.value.filter((_, i) => i !== index),
      )
    ) {
      release(image);
      throw new Error("图片重复，请选择不同的商品图或模特图。");
    }
    release(slots.value[index]);
    slots.value[index] = image;
  } catch (cause) {
    if (version === slotRevisions[index] && !lifetime.signal.aborted)
      error.value = message(cause);
  } finally {
    mediaLoading.value--;
  }
}
function removeSlot(index: number) {
  if (locked.value) return;
  slotRevisions[index]++;
  release(slots.value[index]);
  slots.value[index] = null;
}

type DialogKind = "guide" | "cases" | "history" | "quote" | "play";
const modal = ref<HTMLDialogElement>();
const dialogKind = ref<DialogKind>("guide");
const playing = ref("");
const playingAudioNotice = ref("");
function openDialog(kind: DialogKind) {
  dialogKind.value = kind;
  if (!modal.value?.open) modal.value?.showModal();
}
function closeDialog() {
  modal.value?.close();
}
function useExample(key: Mode) {
  if (locked.value || !visibleModes.value.includes(key)) return;
  const item = modes[key];
  videoRevision++;
  release(reference.value);
  for (const i of slots.value.keys()) removeSlot(i);
  reference.value = {
    name: `${item.sample}-reference.mp4`,
    url: sampleUrl(key, "reference.mp4"),
    seconds: 6,
    sample: key,
    poster: sampleUrl(key, "before.jpg"),
    ratio: "9:16",
  };
  slots.value[0] = {
    name: `${item.sample}-after.jpg`,
    url: sampleUrl(key, "after.jpg"),
  };
  mode.value = key;
  product.value = item.name;
  script.value = item.script;
  pane.value = "materials";
  closeDialog();
}
async function asset(item: Media, type: "video" | "image") {
  if (!item.assetId) {
    const upload = await flow.uploadAsset(
      await uploadFile(item, lifetime.signal),
      type,
    );
    item.assetId = upload.id;
    item.assetUrl = upload.url;
  }
  return item.assetId;
}
const restoredQuote = computed(
  () => recordedSource.value !== null && !submitted.value && !!current.value,
);
async function getQuote() {
  if (restoredQuote.value && current.value && !busy.value && props.ready) {
    if (Date.parse(current.value.expiresAt) > Date.now()) openDialog("quote");
    else error.value = "原报价已过期，请重新准备素材和报价。";
    return;
  }
  const option = selectedMode.value;
  if (
    locked.value ||
    !option?.resolutionRates.has(`${quality.value}p`) ||
    missing.value.length ||
    scriptTooLong.value ||
    !props.ready ||
    !qualityOptions.value.length ||
    mediaLoading.value
  )
    return;
  if (
    current.value &&
    Date.parse(String(current.value.expiresAt)) > Date.now()
  ) {
    openDialog("quote");
    return;
  }
  if (current.value) resetRun();
  busy.value = true;
  error.value = "";
  notice.value = "正在上传素材…";
  try {
    const video = reference.value;
    if (!video) throw new Error("请选择参考视频。");
    // 示例图片也与用户选择的文件按字节去重，重试沿用同一素材和上传回执。
    const images = slots.value.filter((item): item is Media => item !== null);
    for (const [index, image] of images.entries()) {
      if (!image.digest) {
        image.file = await uploadFile(image, lifetime.signal);
        image.digest = await imageDigest(image.file);
      }
      if (duplicateImage(image, images.slice(0, index)))
        throw new Error("图片重复，请保留不同的商品图或模特图。");
    }
    const sourceAssetId = await asset(video, "video");
    const replacements = [];
    for (const [index, image] of slots.value.entries()) {
      if (!image) continue;
      const model = index === 4;
      const imageAssetId = await asset(image, "image");
      if (duplicateImage(image, slots.value.slice(0, index)))
        throw new Error("平台返回了重复的图片素材，请更换图片后重新报价。");
      replacements.push({
        kind: model ? "MODEL" : "PRODUCT",
        from: model ? "原片中的模特" : "原片中的商品",
        to: model ? "参考图中的模特" : product.value.trim(),
        imageAssetId,
      });
    }
    notice.value =
      mode.value === "SIMILAR" ? "正在获取剧本解析报价…" : "正在获取分析报价…";
    const quote = await flow.quote(
      mode.value === "SIMILAR" ? timedScriptPath : exactAnalysisPath,
      {
        mode: mode.value,
        recipe: option.recipe,
        resolution: `${quality.value}p`,
        sourceAssetId,
        replacements,
        ...(mode.value === "EXACT" && {
          requirements: "",
          audio: replaceSpeech.value
            ? {
                replaceSpeech: true,
                voiceId: voiceId.value,
                voiceGender: selectedVoice.value?.gender,
                ...(script.value.trim() && { script: script.value.trim() }),
              }
            : { replaceSpeech: false },
        }),
        subtitles: {
          removeOriginal: mode.value === "SIMILAR" || clean.value === "是",
          ...(mode.value === "EXACT" &&
          replaceSpeech.value &&
          clean.value === "是" &&
          captions.value === "是" &&
          subtitlePosition.value
            ? { position: subtitlePosition.value }
            : {}),
          generateNew:
            mode.value === "SIMILAR"
              ? captions.value === "是"
              : replaceSpeech.value &&
                clean.value === "是" &&
                captions.value === "是",
        },
        ...(mode.value === "SIMILAR" ? { aspectRatio: ratio.value } : {}),
      },
      requestId,
    );
    quotedReplaceSpeech.value = replaceSpeech.value;
    currentName.value = product.value.trim();
    presentQuote(quote);
  } catch (cause) {
    if (!lifetime.signal.aborted) {
      error.value = message(cause);
      notice.value = "";
    }
  } finally {
    busy.value = false;
  }
}
function presentQuote(quote: CommerceQuote) {
  current.value = quote;
  emit("refresh");
  if (quote.charged || quote.state !== "QUOTED") {
    submitted.value = true;
    if (quote.path === draftVideoPath || quote.path === timedRegeneratePath)
      renderPending.value = true;
    analysis.value = undefined;
    void follow(quote);
    return;
  }
  notice.value = "已报价，等待确认。";
  openDialog("quote");
}

// 分析与制作分别取得请求号。取消或网络中断保留当前轮次，只在报价过期或用户重做时换号。
function awaitProduction(id: string, retryOf?: string) {
  const existing =
    current.value?.path === exactProductionPath
      ? undefined
      : productionForAnalysis(localRecords.value, id, retryOf);
  analysis.value = {
    id,
    requestId: existing?.id ?? crypto.randomUUID(),
    retryOf,
    existing,
  };
  submitted.value = true;
  notice.value = existing
    ? "已有制作请求，请先核对原单。"
    : retryOf
      ? "上次制作已全退，可复用原分析重新报价。"
      : "分析完成，待确认制作。请查看本次制作明细。";
}
async function quoteExactProduction() {
  const a = analysis.value;
  if (!a || busy.value || !props.ready) return;
  if (a.existing) return restore(a.existing);
  const previous = current.value;
  if (
    previous?.path === exactProductionPath &&
    previous.analysisOperationId === a.id &&
    previous.id !== a.retryOf
  ) {
    if (Date.parse(previous.expiresAt) > Date.now()) {
      openDialog("quote");
      return;
    }
    a.requestId = crypto.randomUUID();
    current.value = undefined;
  }
  busy.value = true;
  error.value = "";
  try {
    const quote = await flow.quote(
      exactProductionPath,
      { id: a.id },
      a.requestId,
    );
    if (analysis.value !== a || lifetime.signal.aborted) return;
    presentQuote(quote);
  } catch (cause) {
    if (!lifetime.signal.aborted) error.value = message(cause);
  } finally {
    busy.value = false;
  }
}

async function follow(quote: CommerceQuote) {
  monitor.value?.abort();
  const controller = new AbortController();
  monitor.value = controller;
  pollingPaused.value = false;
  error.value = "";
  try {
    const finished = await flow.follow(quote, showProgress, controller.signal);
    if (controller.signal.aborted || lifetime.signal.aborted) return;
    if (quote.path === exactAnalysisPath) {
      awaitProduction(
        quote.id,
        typeof finished.retryProductionId === "string"
          ? finished.retryProductionId
          : undefined,
      );
      emit("refresh");
      return;
    }
    if (isReplicaScriptQuote(quote.path)) {
      await openPlannedDraft(quote, controller.signal);
      notice.value = "剧本已就绪。可免费编辑保存，再核对制作报价。";
      emit("refresh");
      return;
    }
    const url = deliveredUrl(finished);
    if (!url) throw new Error("平台尚未提供可用的成片地址。");
    resultAudioNotice.value =
      audioNoticeText(finished) ||
      (resultUrl.value === url ? resultAudioNotice.value : "");
    resultUrl.value = url;
    notice.value = "成片已就绪，可对照播放或下载。";
    emit("refresh");
  } catch (cause) {
    if (!controller.signal.aborted && !lifetime.signal.aborted) {
      if (cause instanceof ReplicaPollingPaused) {
        pollingPaused.value = true;
        if (cause.cause) error.value = message(cause.cause);
      } else {
        error.value = message(cause);
      }
    }
  } finally {
    if (monitor.value === controller) monitor.value = undefined;
  }
}
function newReplica() {
  resetRun();
  replaceSpeech.value = false;
}
function resumePolling() {
  if (pollingPaused.value && !monitor.value && submitted.value && current.value)
    void follow(current.value);
}
async function confirm() {
  const q = current.value;
  if (
    !q ||
    busy.value ||
    (submitted.value &&
      q.path !== draftVideoPath &&
      q.path !== timedRegeneratePath &&
      !(
        q.path === exactProductionPath &&
        q.analysisOperationId === analysis.value?.id &&
        analysis.value
      ))
  )
    return;
  closeDialog();
  busy.value = true;
  submitted.value = true;
  error.value = "";
  notice.value = "正在确认原单…";
  if (q.path === exactProductionPath) analysis.value = undefined;
  if (q.path === draftVideoPath || q.path === timedRegeneratePath)
    renderPending.value = true;
  try {
    const record = await flow.confirm(q);
    if (q.path === draftVideoPath && draft.value) {
      draft.value.status = "SUBMITTED";
      draft.value.submittedOperationId = q.id;
    }
    showProgress(record);
    emit("refresh");
    void follow(q);
  } catch (cause) {
    if (!lifetime.signal.aborted) {
      error.value = message(cause);
      notice.value = "请从作品记录核对原单状态。";
    }
  } finally {
    busy.value = false;
  }
}

async function openDraft(id: string, source = "", name = "复刻作品") {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  closeDialog();
  try {
    const result = await flow.read("drafts/{id}", { id });
    resetRun();
    mode.value = "SIMILAR";
    installDraft(result, id);
    recordedSource.value = source;
    currentName.value = name;
    submitted.value = true;
    notice.value =
      draft.value?.status === "SUBMITTED"
        ? "此稿已确认，可免费复制后编辑；制作另取报价。"
        : "已恢复原稿，可继续编辑并确认制作。";
  } catch (cause) {
    error.value = message(cause);
  } finally {
    busy.value = false;
  }
}
const localRecords = computed(() =>
  props.requests.filter((rec) => {
    const prefix = "viral-replication:POST:";
    if (!rec.operation.startsWith(prefix)) return false;
    const path = rec.operation.slice(prefix.length);
    return (
      isReplicaVideoQuote(path) ||
      isReplicaScriptQuote(path) ||
      path === exactAnalysisPath
    );
  }),
);
const history = ref<JsonObject[]>([]);
const historyCursor = ref(""),
  historyLoading = ref(false),
  historyError = ref("");
async function loadHistory(next = false) {
  if (historyLoading.value || !props.ready) return;
  historyLoading.value = true;
  historyError.value = "";
  try {
    for (const [path, list, cursor] of [
      ["creations", history, historyCursor],
    ] as const) {
      if (next && !cursor.value) continue;
      const page = await flow.read(path, next ? { cursor: cursor.value } : {});
      const items = Array.isArray(page.items) ? page.items.map(asObject) : [];
      list.value = next ? [...list.value, ...items] : items;
      cursor.value = typeof page.nextCursor === "string" ? page.nextCursor : "";
    }
  } catch (cause) {
    if (!lifetime.signal.aborted) historyError.value = message(cause);
  } finally {
    historyLoading.value = false;
  }
}
function openHistory() {
  openDialog("history");
  void loadHistory();
}
const records = computed(() =>
  replicaRecords(localRecords.value, history.value),
);
async function continueAnalysis(id: string, source: string, previous?: string) {
  if (busy.value || !props.ready) return;
  busy.value = true;
  closeDialog();
  error.value = "";
  try {
    const original = await flow.read("operations/{id}", { id });
    if (
      original.id !== id ||
      original.exactStage !== "ANALYSIS" ||
      original.state !== "COMPLETED" ||
      original.charged !== true ||
      original.retryProductionId !== previous
    )
      throw new Error("这次分析的状态已更新，请刷新记录后核对制作单。");
    if (lifetime.signal.aborted) return;
    resetRun();
    mode.value = "EXACT";
    recordedSource.value = source;
    currentName.value = "复用已确认的 1:1 分析";
    awaitProduction(id, previous);
  } catch (cause) {
    if (!lifetime.signal.aborted) error.value = message(cause);
  } finally {
    busy.value = false;
  }
}

async function restore(rec: RequestRecord) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  closeDialog();
  try {
    // 丢失报价回执时仅重试原编号、原参数的报价。批准仍需新的显式确认。
    let original = rec;
    if (!original.response) {
      const receipt = await flow.quote(
        rec.operation.slice("viral-replication:POST:".length),
        rec.body,
        rec.id,
      );
      original = { ...rec, response: receipt };
      emit("refresh");
    }
    const recovered = await flow.recover(original);
    const stage = recovered.quote.path;
    const restoredDraft =
      stage === draftVideoPath && typeof rec.body.id === "string"
        ? await flow.read("drafts/{id}", { id: rec.body.id })
        : undefined;
    const analysisInput =
      stage === exactProductionPath
        ? localRecords.value.find(
            (row) =>
              row.operation === "viral-replication:POST:analyses/quote" &&
              asObject(row.response).id === rec.body.id,
          )?.body
        : undefined;
    const source = analysisInput ?? rec.body;
    resetRun();
    // 旧报价省略 replaceSpeech 意味着替换口播。此处仅回显，恢复始终沿用原冻结请求。
    if (stage === exactProductionPath || stage === exactAnalysisPath)
      mode.value = "EXACT";
    else if (isReplicaScriptQuote(stage)) mode.value = "SIMILAR";
    else if (rec.body.mode === "EXACT" || rec.body.mode === "SIMILAR")
      mode.value = rec.body.mode;
    if (
      typeof source.resolution === "string" &&
      /^\d+p$/.test(source.resolution)
    )
      quality.value = source.resolution.slice(0, -1);
    if (ratios.some((option) => option.value === source.aspectRatio))
      ratio.value = String(source.aspectRatio);
    const originalAudio = asObject(source.audio);
    const originalSubtitles = asObject(source.subtitles);
    replaceSpeech.value =
      stage === exactAnalysisPath || stage === exactProductionPath
        ? originalAudio.replaceSpeech === true
        : stage === "quote" && originalAudio.replaceSpeech !== false;
    voiceId.value =
      typeof originalAudio.voiceId === "string" ? originalAudio.voiceId : "";
    voice.value =
      originalAudio.voiceGender === "MALE"
        ? "男声"
        : originalAudio.voiceGender === "FEMALE"
          ? "女声"
          : "随机";
    script.value =
      typeof originalAudio.script === "string" ? originalAudio.script : "";
    clean.value = originalSubtitles.removeOriginal === false ? "否" : "是";
    captions.value =
      (isReplicaScriptQuote(stage) || replaceSpeech.value) &&
      clean.value === "是" &&
      originalSubtitles.generateNew === true
        ? "是"
        : "否";
    subtitlePosition.value = subtitlePositions.some(
      (item) => item.value === originalSubtitles.position,
    )
      ? String(originalSubtitles.position)
      : "";
    if (
      (stage === "quote" ||
        stage === exactAnalysisPath ||
        stage === exactProductionPath) &&
      recovered.current.charged === true &&
      originalSubtitles.generateNew === true
    ) {
      const inputs = await flow.read("{id}/inputs", { id: recovered.quote.id });
      const delivery = asObject(inputs.delivery),
        subtitles = asObject(delivery.subtitles);
      const position = subtitles.position ?? inputs.detectedSubtitlePosition;
      if (
        !subtitlePosition.value &&
        subtitlePositions.some((item) => item.value === position)
      )
        subtitlePosition.value = String(position);
    }
    quotedReplaceSpeech.value = replaceSpeech.value;
    if (restoredDraft) {
      mode.value = "SIMILAR";
      installDraft(restoredDraft, String(rec.body.id));
    }
    requestId = recovered.quote.clientRequestId;
    current.value = recovered.quote;
    currentName.value = String(source.requirements || "复刻作品");
    const matching = records.value.find((row) => row.local?.id === rec.id);
    if (stage === exactProductionPath) {
      if (
        !recovered.quote.analysisOperationId ||
        recovered.quote.analysisOperationId !== rec.body.id
      )
        throw new Error("无法核对原分析编号。");
    }
    if (matching?.url) {
      resultUrl.value = matching.url;
      resultAudioNotice.value = matching.audioNotice;
    }
    recordedSource.value =
      matching?.source ||
      (stage === exactProductionPath
        ? records.value.find((r) => r.operationId === rec.body.id)?.source
        : "") ||
      "";
    showProgress(recovered.current);
    if (
      recovered.current.state === "QUOTED" &&
      recovered.current.charged === false
    ) {
      if (
        stage === exactProductionPath &&
        recovered.quote.analysisOperationId
      ) {
        awaitProduction(recovered.quote.analysisOperationId);
        if (Date.parse(recovered.quote.expiresAt) <= Date.now()) {
          current.value = undefined;
          notice.value = "制作报价已过期，请从原分析重新获取报价。";
          return;
        }
      }
      if (Date.parse(String(recovered.quote.expiresAt)) <= Date.now()) {
        resetRun();
        throw new Error("原报价已过期，请重新准备素材和报价。");
      }
      openDialog("quote");
    } else {
      submitted.value = true;
      void follow(recovered.quote);
    }
  } catch (cause) {
    if (!lifetime.signal.aborted) error.value = message(cause);
  } finally {
    busy.value = false;
  }
}
const downloading = ref("");
const downloadError = ref("");
const fallbackUrl = ref("");
async function download(url: string, name: string) {
  if (downloading.value || !mediaUrl(url)) return;
  downloading.value = url;
  downloadError.value = "";
  fallbackUrl.value = "";
  try {
    const response = await fetch(url, {
      credentials: "omit",
      signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(120000)]),
    });
    if (!response.ok) throw new Error("成片媒体暂不可读");
    const blob = await response.blob();
    if (!blob.size) throw new Error("成片文件为空");
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = `${name}-复刻.mp4`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  } catch {
    if (!lifetime.signal.aborted) {
      downloadError.value = "未能直接下载，可打开成片后通过播放器保存。";
      fallbackUrl.value = url;
    }
  } finally {
    downloading.value = "";
  }
}
function play(url: string, audioNotice: string) {
  playing.value = url;
  playingAudioNotice.value = audioNotice;
  openDialog("play");
}
const reviewingExact = computed(
  () =>
    recordedSource.value !== null &&
    mode.value === "EXACT" &&
    (analysis.value ||
      current.value?.path === exactProductionPath ||
      current.value?.path === exactAnalysisPath),
);
const beforeUrl = computed(() =>
  recordedSource.value !== null
    ? recordedSource.value
    : reference.value?.url || sampleUrl(mode.value, "reference.mp4"),
);
const sampleView = computed(
  () => !reference.value && !current.value && recordedSource.value === null,
);
const afterUrl = computed(
  () =>
    resultUrl.value ||
    (sampleView.value ? sampleUrl(mode.value, "result.mp4") : ""),
);
const outputRatio = computed(() => {
  const [w, h] = (
    mode.value === "EXACT" ? reference.value?.ratio || "9:16" : ratio.value
  )
    .split(":")
    .map(Number);
  return w / h;
});
</script>

<template>
  <section id="replicaPage" class="replica" aria-label="爆款复刻 API 工作区">
    <header class="rp-header"><h1>爆款复刻</h1><div><button id="rpGuide" @click="openDialog('guide')">新手指南</button><button id="rpHistory" @click="openHistory">作品记录 <span v-if="records.length">{{ records.length }}</span></button></div></header>
    <ol class="rp-steps" aria-label="复刻步骤">
      <li v-for="(label,index) in stageNames" :key="label" :aria-current="index===step?'step':undefined" :class="{done:index<step}">
        <span>{{ index+1 }}</span>{{ label }}
      </li>
    </ol>
    <div class="rp-body">
      <section class="rp-modes" aria-label="复刻方式">
        <button v-for="key in visibleModes" :key="key" type="button" :data-mode="key==='SIMILAR'?'story':'match'" :aria-pressed="mode===key" :disabled="locked" @click="mode=key">
          <strong>{{ modes[key].title }}</strong><small>{{ modes[key].description }}</small>
        </button>
      </section>
      <form v-if="!draft" id="rpForm" class="rp-card" @submit.prevent="getQuote">
        <header>
          <strong v-if="reviewingExact || restoredQuote">原单详情</strong>
          <div v-else class="rp-sections" aria-label="创作面板"><button type="button" data-pane="Materials" aria-controls="rpMaterials" :aria-pressed="pane==='materials'" @click="pane='materials'">{{ pane==='settings'?'← 返回准备素材':'准备素材' }}</button><button type="button" data-pane="Settings" aria-controls="rpSettings" :aria-pressed="pane==='settings'" @click="pane='settings'">高级设置</button></div>
          <button v-if="pane==='materials' && recordedSource===null" id="rpExample" class="rp-text" type="button" :disabled="locked || !visibleModes.includes(mode)" @click="useExample(mode)">使用示例素材</button>
        </header>
        <div v-if="reviewingExact" class="rp-fields">
          <h3 class="rp-label">1:1 复刻 · 原单设置</h3>
          <p>沿用这次分析的原片、替换图和声音设置，无需重新上传。</p>
          <p v-if="restoredQuote" class="rp-hint">本次只确认分析。分析结束后，可另行查看制作报价。</p>
          <p v-if="captions==='是'" class="rp-label">字幕位置 · {{ subtitlePositions.find(item=>item.value===subtitlePosition)?.label }}</p>
          <small class="rp-order">分析编号 {{ analysis?.id || current?.analysisOperationId || current?.id }}</small>
          <small v-if="current?.path===exactProductionPath" class="rp-order">制作编号 {{ current.id }}</small>
          <div v-if="analysis" class="rp-hint">查看报价不会开始制作。只有确认制作后，才会按这次的报价生成视频。</div>
        </div>
        <div v-else-if="restoredQuote && current" class="rp-fields">
          <h3 class="rp-label">原单{{ quoteLabel }}报价</h3>
          <p>核对原单的报价后再决定是否确认。如需更换素材，请新建复刻。</p>
          <small class="rp-order">操作编号 {{ current.id }}</small>
        </div>
        <div v-else v-show="pane==='materials'" id="rpMaterials" class="rp-fields" :inert="locked">
          <label class="rp-label" for="rpFile">参考视频 <i>必填</i></label>
          <label id="rpDrop" class="rp-drop" :class="{drag:dragging}" @dragover.prevent="dragging=!locked" @dragleave="dragging=false" @drop.prevent="drop">
            <img :src="videoIcon" alt=""><span><b id="rpFileLabel">{{ reference?.name || '选择或拖入参考视频' }}</b><small id="rpFileHint">{{ reference ? Math.ceil(reference.seconds)+' 秒 · 点击更换视频' : sourceVideoHint }}</small></span>
            <input id="rpFile" type="file" accept="video/mp4,video/quicktime,.mp4,.mov" :disabled="locked" @change="videoInput">
          </label>
          <label class="rp-label" for="rpName">商品名称 <i>必填</i></label><input id="rpName" v-model="product" type="text" maxlength="50" placeholder="例如：燕麦色日常针织衫" autocomplete="off">
          <div class="rp-label">商品主图 <i>主图和细节图共 1–4 张</i></div><ReplicaSlots id="rpMain" :slots="slots" :indices="[0,1]" @choose="chooseSlot" @remove="removeSlot" />
          <small class="rp-image-tip">建议上传清晰、背景干净的主图，细节图与主图保持同色。</small>
          <details><summary>补充商品图片 <small>细节图、模特图 · 选填</small></summary><ReplicaSlots id="rpExtras" :slots="slots" :indices="[2,3,4]" @choose="chooseSlot" @remove="removeSlot" /></details>
        </div>
        <div v-if="!reviewingExact && !restoredQuote" v-show="pane==='settings'" id="rpSettings" class="rp-fields" :inert="locked">
          <section v-if="mode==='EXACT'" class="rp-settings-group"><h3>声音与字幕</h3>
            <label class="rp-speech-switch"><input id="rpReplaceSpeech" v-model="replaceSpeech" type="checkbox" aria-describedby="rpSpeechHint">替换口播</label>
            <small id="rpSpeechHint">多人对话、轮流说话或重叠人声，建议关闭口播替换，避免声音与人物错位。</small>
            <small v-if="!replaceSpeech" class="rp-sound-detail">保留原片的对白、音乐和环境音。原片没有音轨时，成片保持静音。</small>
            <label v-if="replaceSpeech" class="rp-label" for="rpVoice">配音音色</label><select v-if="replaceSpeech" id="rpVoice" v-model="voiceId"><option value="" disabled>请选择音色</option><option v-for="item in voiceCatalogue" :key="String(item.id)" :value="String(item.id)">{{ item.name }} · {{ item.description }}</option></select><audio v-if="replaceSpeech && mediaUrl(selectedVoice?.sampleUrl)" :key="voiceId" :src="mediaUrl(selectedVoice?.sampleUrl)" controls preload="none" aria-label="音色试听" />
            <ReplicaChoices v-model="clean" label="消除原字幕" name="clean" :options="yesNo" />
            <div v-if="replaceSpeech" class="rp-script-label"><label for="rpScript">口播文案</label><small>{{ scriptLength }}/500</small></div>
            <textarea v-if="replaceSpeech" id="rpScript" v-model="script" :aria-invalid="scriptTooLong" aria-describedby="rpScriptTip" placeholder="输入或粘贴口播文案，字数尽量接近原片。"></textarea>
            <small v-if="replaceSpeech" id="rpScriptTip">示例自带文案，上传自己的视频时可手动填写。</small>
            <ReplicaSpeechTools v-if="replaceSpeech" :flow="flow" :source="reference" :product="product" :script="script" :image="slots[0]" :disabled="busy||submitted" :requests="requests" :upload="asset" @apply="script=$event" @busy="speechBusy=$event" @refresh="emit('refresh')" />
            <ReplicaChoices v-if="replaceSpeech && clean==='是'" v-model="captions" label="生成新口播字幕" name="captions" :options="yesNo" />
            <ReplicaChoices v-if="replaceSpeech && clean==='是' && captions==='是'" v-model="subtitlePosition" label="字幕位置" name="subtitlePosition" :options="subtitlePositions" />
          </section>
          <p v-if="mode==='SIMILAR'" class="rp-sound-detail">爆款复刻根据剧本生成声画。解析完成后编辑各镜头的画面、动作、对白和声音风格。</p>
          <ReplicaChoices v-if="mode==='SIMILAR'" v-model="captions" label="需要字幕" name="captions" :options="yesNo" />
          <section class="rp-settings-group"><h3>画面输出</h3>
            <ReplicaChoices v-model="quality" label="清晰度" name="quality" :options="qualityOptions" />
            <ReplicaChoices v-if="mode==='SIMILAR'" v-model="ratio" label="视频比例" name="ratio" :options="ratios" /><p v-else class="rp-sound-detail">1:1 成片跟随原片比例{{ reference?.ratio ? '（'+reference.ratio+'）' : '' }}。</p>
          </section>
        </div>
        <footer class="rp-submit">
          <div v-if="recordedSource===null" class="rp-output-summary"><strong>{{ quality ? quality+'P · ' : '' }}{{ mode==='EXACT' ? reference?.ratio || '原片比例' : ratio }} · {{ audioSummary }}</strong><button v-if="pane==='materials'" type="button" id="rpEditSettings" class="rp-text" @click="pane='settings'">进入高级设置</button></div>
          <small v-if="estimate">{{ estimate }}</small>
          <button v-if="!submitted" id="rpRun" type="submit" class="rp-primary" :disabled="busy || !ready || (!restoredQuote && (!!missing.length || scriptTooLong || !!mediaLoading || !qualityOptions.length))">{{ busy ? '正在获取报价…' : current ? '查看'+quoteLabel+'报价' : mode==='SIMILAR' ? '获取剧本解析报价' : '获取分析报价' }}</button>
          <button v-if="analysis" id="rpProduction" type="button" class="rp-primary" :disabled="busy || !ready" @click="quoteExactProduction">{{ busy ? '读取报价中…' : analysis.existing ? '查看已有制作单' : analysis.retryOf ? '重新获取制作报价' : '查看制作报价' }}</button>
          <div v-if="submitted || restoredQuote" class="rp-actions"><button type="button" :disabled="busy" @click="newReplica">新建复刻</button><button type="button" @click="openHistory">查看原单</button></div>
          <small :id="draft ? undefined : 'rpStatus'" role="status">{{ info }}<template v-if="lastCheckedAt"> · 上次查询 <time :datetime="lastCheckedAt.toISOString()">{{ lastCheckedAt.toLocaleString('zh-CN', {hour12:false}) }}</time></template></small>
          <div v-if="pollingPaused" class="rp-refresh-paused" role="status">
            <small>页面自动刷新已暂停，可继续查询这笔订单。</small>
            <button type="button" class="rp-text" @click="resumePolling">继续查询原单</button>
          </div>
          <p v-if="catalogueError || error" class="rp-error" role="alert">{{ error || catalogueError }}</p>
          <button v-if="ready && !qualityOptions.length" type="button" class="rp-text" :disabled="catalogueLoading" @click="loadCatalogue">重新读取可用规格</button>
        </footer>
      </form>
      <section v-if="draft" class="rp-card rp-script-review" aria-label="爆款剧本确认">
        <header><h2>确认剧本</h2><span>{{ draft.duration }} 秒 · 版本 {{ draft.version }}</span><button type="button" :disabled="busy" @click="newReplica">新建复刻</button></header>
        <ReplicaScriptEditor :model-value="draft.script" :timed-dialogue-shot-ids="draft.timedDialogueShotIds" :disabled="busy || renderPending || draft.status==='SUBMITTED'" :model-audio="draft.modelAudio" :scene-cuts="draft.sceneCuts" :replace-speech="draft.replaceSpeech" @update:model-value="editDraft" @validation-change="scriptValidationError=$event" />
        <footer class="rp-submit"><small id="rpStatus" role="status">{{ notice }}</small><p v-if="error" class="rp-error" role="alert">{{ error }}</p><button v-if="pollingPaused" type="button" class="rp-text" @click="resumePolling">继续查询原单</button><div v-if="draft.status==='DRAFT'" class="rp-actions"><button type="button" :disabled="busy || renderPending || !draftDirty || !!scriptValidationError" @click="!scriptValidationError && saveScript()">保存剧本修改</button><button v-if="draft.creationId && draft.creationRevision" type="button" :disabled="busy || renderPending || draftDirty || !!scriptValidationError" @click="regenerateScript">重新解析剧本</button><button id="rpQuoteVideo" type="button" class="rp-primary" :disabled="busy || renderPending || !!scriptValidationError" @click="!scriptValidationError && quoteReviewedVideo()">确认剧本并获取制作报价</button></div><button v-else type="button" :disabled="busy" @click="copyDraft">免费复制剧本再编辑</button></footer>
      </section>
      <section class="rp-card rp-preview">
        <header><h2 id="rpPreviewTitle">{{ sampleView ? '案例对比' : '作品预览' }}</h2><span>{{ sampleView ? '案例 · 9:16' : recordedSource!==null ? '作品记录' : [quality && quality+'P',mode==='EXACT' ? reference?.ratio || '原片比例' : ratio].filter(Boolean).join(' · ') }}</span></header>
        <div class="rp-stage">
          <figure><div id="rpBefore" class="rp-frame"><video v-if="beforeUrl" :key="beforeUrl" :src="beforeUrl" :poster="recordedSource===null ? reference?.poster || (!reference ? sampleUrl(mode,'before.jpg') : undefined) : undefined" aria-label="参考原片" controls playsinline preload="metadata"></video><span v-else>原单素材请从作品记录核对</span></div><figcaption>参考原片</figcaption></figure>
          <figure :style="{'--frame-ratio': sampleView || recordedSource!==null ? 9/16 : outputRatio}"><div id="rpAfter" class="rp-frame"><video v-if="afterUrl" :key="afterUrl" :src="afterUrl" :poster="sampleView ? sampleUrl(mode,'after.jpg') : undefined" aria-label="复刻视频" controls playsinline preload="metadata"></video><span v-else>{{ analysis ? '分析已完成，确认制作后生成成片' : draft && !renderPending ? '保存剧本后核对制作报价' : '生成后可在这里播放' }}</span></div><figcaption>{{ sampleView ? '复刻示例' : '复刻成片' }}</figcaption></figure>
        </div>
        <div class="rp-preview-foot"><div><strong>{{ sampleView ? activeCase.caption : currentName || product || '参考视频已就绪' }}</strong><small v-if="resultUrl && resultAudioNotice" class="rp-audio-notice" role="status">{{ resultAudioNotice }}</small><small>{{ sampleView ? activeCase.tip : resultUrl ? '可在作品记录中查看与下载。' : '生成后，可与参考原片对照播放。' }}</small></div><button id="rpCases" type="button" @click="openDialog('cases')">案例库</button></div>
      </section>
    </div>
    <dialog ref="modal" id="rpDialog" aria-labelledby="rpDialogTitle" @close="playing=''">
      <header><h2 id="rpDialogTitle">{{ {guide:'第一次使用爆款复刻',cases:'案例库',history:'作品记录',quote:'确认'+quoteLabel+'报价',play:'播放成片'}[dialogKind] }}</h2><button id="rpClose" type="button" @click="closeDialog">关闭</button></header>
      <div id="rpDialogBody">
        <template v-if="dialogKind==='guide'">
          <p>选模式后点「使用示例素材」，可以先看准备方式。接入真实商户后，只有明确批准并确认才会受理，实际生成可能计费。</p>
          <h3>1:1 视频复刻</h3>
          <ol>
            <li>上传原片和商品图。默认保留原声，要换声请在高级设置选具体音色、填写整稿。逐句换声请使用官方 SDK 嵌入页。</li>
            <li>点「获取分析报价」，核对本次分析费并批准。分析结束后会显示「待确认制作」。</li>
            <li>点「查看制作报价」，核对图片、参考输入、视频输出和总价。批准制作后才出片。取消时可以稍后回到作品记录继续。</li>
          </ol>
          <h3>爆款视频复刻</h3>
          <ol>
            <li>获取并批准 0 算力的剧本解析报价。按镜头修改画面、动作、对白和声音要求。</li>
            <li>有发言时段时，逐句修改说话人、位置、对象和台词。清空一句保留动作。旧稿仍可整镜修改。</li>
            <li>保存后获取制作报价，确认金额后再批准。网络中断先查原单，处理中和退款中不要重复提交。</li>
          </ol>
        </template>
        <template v-else-if="dialogKind==='cases'">
          <div v-for="key in modeKeys" :key="key" class="rp-case"><img :src="sampleUrl(key,'before.jpg')" alt=""><div>{{ modes[key].caption }}<small>{{ modes[key].title }} · 6 秒</small></div><button type="button" :disabled="locked || !visibleModes.includes(key)" @click="useExample(key)">试用案例</button></div>
        </template>
        <template v-else-if="dialogKind==='quote' && current">
          <p>{{ currentName }} · {{ audioSummary }}</p>
          <p v-if="current.path===exactAnalysisPath" class="rp-hint">这次只分析原片。完成后会显示制作报价入口，视频需单独确认。</p>
          <p v-if="current.path===exactProductionPath" class="rp-hint">本次只收制作费，不重复收取分析费。<small class="rp-order">分析编号 {{ current.analysisOperationId }}</small></p>
          <p v-if="isReplicaScriptQuote(current.path)" class="rp-hint">本次只生成可编辑的剧本。确认制作时再按保存后的内容报价。</p><p class="rp-price">本次{{ quoteLabel }}报价 <strong>{{ current.credits }} 算力</strong></p><small class="rp-order">操作编号 {{ current.id }}</small>
          <div v-for="item in priceItems" :key="item.label" class="rp-price-row">
            <span>{{ item.label }}：{{ item.credits }} 算力</span>
            <small v-if="item.quantity!==undefined">{{ item.quantity }} {{ item.unit }}<template v-if="item.quantity && item.rate!==undefined"> × {{ item.rate }} 算力</template></small>
          </div>
          <small>有效至 {{ new Date(String(current.expiresAt)).toLocaleString('zh-CN') }}</small>
          <div class="rp-actions"><button type="button" @click="closeDialog">取消</button><button type="button" class="rp-primary" :disabled="busy" @click="confirm">{{ current.path===exactAnalysisPath ? '批准并确认分析' : current.path===exactProductionPath ? '批准并确认制作' : isReplicaScriptQuote(current.path) ? '批准并解析剧本' : '批准并确认生成' }}</button></div>
        </template>
        <template v-else-if="dialogKind==='history'">
          <div class="rp-history-head"><small>{{ user.name }}</small><button type="button" :disabled="historyLoading || !ready" @click="loadHistory()">刷新记录</button></div>
          <p v-if="historyLoading" role="status">正在读取作品记录…</p><p v-if="historyError" role="alert" class="rp-error">{{ historyError }}</p>
          <p v-if="!historyLoading && !historyError && !records.length">还没有复刻记录。</p>
          <div v-for="r in records" :key="r.key" :data-record-id="r.id" class="rp-record"><div><strong>{{ r.name }}</strong><small>{{ r.state }}<template v-if="r.date"> · {{ new Date(r.date).toLocaleString('zh-CN') }}</template></small><small v-if="r.settings">{{ r.settings }}</small><small v-if="r.audioNotice" class="rp-audio-notice">{{ r.audioNotice }}</small><small class="rp-order">{{ r.id }}</small><small v-if="r.operationId!==r.id" class="rp-order">原操作 {{ r.operationId }}</small></div>
            <button v-if="r.analysisId && (r.retryOf || (!r.local && r.operationId===r.analysisId))" type="button" :disabled="busy" @click="continueAnalysis(r.analysisId,r.source,r.retryOf)">{{ r.retryOf ? '复用分析重做' : '继续制作' }}</button>
            <button v-if="r.draftId" type="button" :disabled="busy" @click="openDraft(r.draftId,r.source,r.name)">查看剧本</button>
            <button v-if="r.local" type="button" :disabled="busy" @click="restore(r.local)">{{ !r.local.response ? '重试原报价' : r.analysisId===r.operationId && !r.retryOf ? '继续制作' : '查询原单' }}</button>
            <button v-if="r.url" type="button" @click="play(r.url,r.audioNotice)">播放</button>
            <button v-if="r.url" type="button" :disabled="!!downloading" @click="download(r.url,r.name)">{{ downloading===r.url ? '下载中…' : '下载' }}</button>
          </div>
          <p v-if="downloadError" role="alert">{{ downloadError }} <a :href="fallbackUrl" target="_blank" rel="noreferrer">打开成片</a></p>
          <button v-if="historyCursor" type="button" :disabled="historyLoading" @click="loadHistory(true)">更多记录</button>
        </template>
        <template v-else-if="dialogKind==='play' && playing"><video class="rp-player" :src="playing" controls playsinline></video><p v-if="playingAudioNotice" class="rp-audio-notice">{{ playingAudioNotice }}</p></template>
      </div>
    </dialog>
  </section>
</template>
