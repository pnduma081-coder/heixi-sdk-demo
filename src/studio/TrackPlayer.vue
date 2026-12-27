<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from "vue";
import { audioExtension, type MusicWork } from "../../shared/studio.ts";
import { fetchWorkbenchFile, message } from "../api.ts";
import { download } from "./use-studio.ts";

const props = defineProps<{ work: MusicWork; userId: string }>();
const current = ref<number>(),
  url = ref(""),
  player = ref<HTMLAudioElement>();
const pending = ref(false),
  error = ref("");
const lifetime = new AbortController();
function available(position: number) {
  return (
    !props.work.expired &&
    props.work.tracks.some(
      (track) => track.position === position && !track.expired,
    )
  );
}
function release() {
  player.value?.pause();
  if (url.value) URL.revokeObjectURL(url.value);
  current.value = undefined;
  url.value = "";
}
watch(
  () => props.work,
  () => {
    if (current.value !== undefined && !available(current.value)) release();
  },
);
async function load(position: number, save = false) {
  if (pending.value) return;
  pending.value = true;
  error.value = "";
  try {
    if (!save) player.value?.pause();
    const signal = AbortSignal.any([
      lifetime.signal,
      AbortSignal.timeout(90000),
    ]);
    const response = await fetchWorkbenchFile(
      `/api/music-tracks/${props.work.id}/${position}`,
      signal,
      props.userId,
    );
    const extension = audioExtension(
      response.headers
        .get("content-type")
        ?.split(";")[0]
        .trim()
        .toLowerCase() ?? "",
    );
    if (!extension) throw new Error("音频格式不受支持");
    const blob = await response.blob();
    signal.throwIfAborted();
    if (!available(position)) throw new Error("曲目已过期或不可用");
    if (!blob.size) throw new Error("曲目为空");
    const src = URL.createObjectURL(blob);
    if (save) {
      download(src, `music-${props.work.id}-${position}.${extension}`);
      setTimeout(() => URL.revokeObjectURL(src), 1000);
    } else {
      if (url.value) URL.revokeObjectURL(url.value);
      current.value = position;
      url.value = src;
      await nextTick();
      await player.value?.play();
    }
  } catch (cause) {
    if (!lifetime.signal.aborted) error.value = message(cause);
  } finally {
    pending.value = false;
  }
}
onBeforeUnmount(() => {
  lifetime.abort();
  release();
});
</script>
<template>
  <p v-if="work.transferring">音频转存中</p>
  <p v-if="work.partial">部分交付，已交付 {{ work.tracks.length }} 首，按次计费。</p>
  <p v-if="work.expired">作品已过期</p>
  <template v-else>
    <div v-for="track in work.tracks" :key="track.position" class="entry">
      <span>曲目 {{ track.position }} <small>{{ track.format.toUpperCase() }} · {{ (track.durationMs/1000).toFixed(1) }} 秒</small></span>
      <small v-if="track.expired">已过期</small>
      <template v-else>
        <button :disabled="pending" @click="load(track.position)">试听</button>
        <button :disabled="pending" @click="load(track.position,true)">下载</button>
      </template>
    </div>
    <p v-if="pending">正在读取曲目…</p>
    <p v-if="error" role="alert" class="error">{{ error }}</p>
    <template v-if="url"><strong>当前曲目 {{ current }}</strong><audio ref="player" :src="url" controls></audio></template>
  </template>
</template>
