<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { fetchWorkbenchFile, message, sdkWorkbench } from "./api.ts";

const props = defineProps<{
  path: string;
  kind: "image" | "video";
  thumbnail?: boolean;
}>();
// 同源文件由浏览器直接读取，保留视频 Range 请求。跨源文件使用当前商户授权。
const remote = Boolean(
  sdkWorkbench && sdkWorkbench.backend !== location.origin,
);
const objectUrl = ref("");
const readyUrl = computed(() => (remote ? objectUrl.value : props.path));
const pending = ref(false),
  error = ref("");
let request: AbortController | undefined;
const mediaTypes = {
  image: ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"],
  video: ["video/mp4", "video/webm", "video/quicktime"],
};
function release() {
  request?.abort();
  request = undefined;
  pending.value = false;
  error.value = "";
  if (objectUrl.value) URL.revokeObjectURL(objectUrl.value);
  objectUrl.value = "";
}
async function load() {
  if (!remote || pending.value || objectUrl.value) return;
  const active = new AbortController();
  request = active;
  pending.value = true;
  error.value = "";
  try {
    const response = await fetchWorkbenchFile(props.path, active.signal);
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`商户文件读取失败（HTTP ${response.status}）`);
    }
    const mime =
      response.headers
        .get("content-type")
        ?.split(";")[0]
        ?.trim()
        .toLowerCase() ?? "";
    if (!mediaTypes[props.kind].includes(mime)) {
      await response.body?.cancel();
      throw new Error("商户文件返回的媒体类型不符。");
    }
    const blob = await response.blob();
    active.signal.throwIfAborted();
    objectUrl.value = URL.createObjectURL(blob);
  } catch (cause) {
    if (!active.signal.aborted) error.value = message(cause);
  } finally {
    if (request === active) pending.value = false;
  }
}
watch(
  [() => props.path, () => props.kind],
  () => {
    release();
    if (props.kind === "image") void load();
  },
  { immediate: true, flush: "sync" },
);
onBeforeUnmount(release);
</script>
<template>
  <slot v-if="readyUrl" :url="readyUrl" :remote="remote" />
  <span v-else-if="thumbnail" role="status">{{ pending ? "正在加载预览…" : error }}</span>
  <span v-else-if="pending" role="status">正在读取商户文件…</span>
  <span v-else>
    <span v-if="error" class="error" role="alert">{{ error }}</span>
    <button type="button" @click="load">{{ error ? "重新读取文件" : "加载视频" }}</button>
  </span>
</template>
