<script setup lang="ts">
import { computed, ref, shallowRef, toRaw, watch } from "vue";
import ReplicaChoices from "./ReplicaChoices.vue";
import type { ReplicaScript } from "./replica-script.ts";
import {
  REPLICA_SCRIPT_LIMIT,
  type ReplicaEditorDraft,
  replicaActionRows,
  replicaScriptForm,
  replicaScriptFromForm,
  replicaSeconds,
} from "./replica-script-text.ts";

const props = defineProps<{
  modelValue: ReplicaScript;
  disabled: boolean;
  modelAudio: boolean;
  replaceSpeech?: boolean;
  timedDialogueShotIds?: string[];
  sceneCuts?: { shotId: string; time: number }[];
}>();
const emit = defineEmits<{
  "update:modelValue": [value: ReplicaScript];
  "validation-change": [error: string];
}>();
const original = shallowRef<ReplicaEditorDraft>({
  script: props.modelValue,
  modelAudio: props.modelAudio,
  replaceSpeech: props.replaceSpeech !== false,
  sceneCuts: props.sceneCuts ?? [],
  timedDialogueShotIds: props.timedDialogueShotIds,
});
const form = ref(replicaScriptForm(original.value));
const error = ref("");
let emitted: ReplicaScript | undefined;
const keepChoices = [
  { value: "keep", label: "保留" },
  { value: "remove", label: "去掉" },
];
watch(
  () =>
    [
      props.modelValue,
      props.sceneCuts,
      props.modelAudio,
      props.replaceSpeech,
      props.timedDialogueShotIds,
    ] as const,
  (
    [script, sceneCuts, modelAudio, replaceSpeech, timedDialogueShotIds],
    previous,
  ) => {
    // 自身输入回流不重建表单；服务端重新读取或切换稿件才替换本地编辑状态。
    if (
      toRaw(script) === emitted &&
      previous &&
      sceneCuts === previous[1] &&
      modelAudio === previous[2] &&
      replaceSpeech === previous[3] &&
      timedDialogueShotIds === previous[4]
    )
      return;
    original.value = {
      script: structuredClone(toRaw(script)),
      modelAudio,
      replaceSpeech: replaceSpeech !== false,
      sceneCuts: sceneCuts ?? [],
      timedDialogueShotIds,
    };
    form.value = replicaScriptForm(original.value);
    error.value = "";
    emit("validation-change", "");
  },
  { immediate: true },
);
const narrationEditable = computed(
  () =>
    Boolean(original.value.script.narration) &&
    (original.value.modelAudio || original.value.replaceSpeech),
);
function publish() {
  if (props.disabled) return;
  try {
    const script = replicaScriptFromForm(form.value, original.value);
    error.value = "";
    emit("validation-change", "");
    emitted = script;
    emit("update:modelValue", script);
  } catch (cause) {
    error.value =
      cause instanceof Error ? cause.message : "请检查剧本内容后保存。";
    emit("validation-change", error.value);
  }
}
function chooseCut(cut: { keep: boolean } | null, value: string) {
  if (!cut) return;
  cut.keep = value === "keep";
  publish();
}
</script>
<template>
  <fieldset class="rp-fields" :disabled="disabled">
    <p class="rp-sound-detail">镜头和每句动作的时间固定，只改文字；场景切换可保留或去掉。保存不会开始制作，费用以本次报价为准。</p>
    <template v-if="narrationEditable">
      <label class="rp-label" for="rpDraftSound">{{ modelAudio ? '声音与配乐风格' : '口播文案' }}</label>
      <textarea id="rpDraftSound" v-model="form.narration" :maxlength="modelAudio ? REPLICA_SCRIPT_LIMIT : 500" rows="3" @input="publish" />
    </template>
    <p v-else-if="!modelAudio && !original.replaceSpeech && original.script.narration" class="rp-sound-detail">原片对白（保留原声）：{{ original.script.narration }}</p>
    <section v-for="(shot,index) in form.shots" :key="shot.id" class="rp-settings-group">
      <h3>镜头 {{ index+1 }} · {{ replicaSeconds(shot.start) }}–{{ replicaSeconds(shot.end) }} 秒</h3>
      <label class="rp-label" :for="'rpShotPicture'+index">画面</label><textarea :id="'rpShotPicture'+index" v-model="shot.picture" :maxlength="REPLICA_SCRIPT_LIMIT" rows="3" @input="publish" />
      <template v-if="!shot.beats"><label class="rp-label" :for="'rpShotAction'+index">动作</label><textarea :id="'rpShotAction'+index" v-model="shot.action" :maxlength="REPLICA_SCRIPT_LIMIT" rows="4" @input="publish" /></template>
      <template v-for="row in replicaActionRows(shot)" :key="row.order+'-'+row.time">
        <label v-if="row.beat" class="rp-label">动作 {{ replicaSeconds(row.beat.start) }}–{{ replicaSeconds(row.beat.end) }} 秒<textarea v-model="row.beat.text" :aria-label="'第 '+(index+1)+' 镜 '+replicaSeconds(row.beat.start)+'–'+replicaSeconds(row.beat.end)+' 秒动作'" :maxlength="REPLICA_SCRIPT_LIMIT" rows="2" @input="publish" /></label>
        <ReplicaChoices v-else-if="row.cut" :label="replicaSeconds(row.time)+'秒切换画面'" :name="'rpCut-'+index+'-'+row.time" :model-value="row.cut.keep?'keep':'remove'" :options="keepChoices" @update:model-value="chooseCut(row.cut,$event)" />
      </template>
      <label class="rp-label" :for="'rpShotCamera'+index">镜头</label><textarea :id="'rpShotCamera'+index" v-model="shot.camera" :maxlength="REPLICA_SCRIPT_LIMIT" rows="2" @input="publish" />
      <template v-if="shot.turns">
        <p class="rp-label">逐句对白 · 发言时间固定</p>
        <small>修改某一句不改变其他时段。清空台词可保留该段动作。</small>
        <div v-for="(turn,line) in shot.turns" :key="line" class="rp-turn" role="group" :aria-label="'第 '+(index+1)+' 镜第 '+(line+1)+' 句'">
          <strong>{{ turn.time }}</strong>
          <div class="rp-roles">
            <label>说话人<input v-model="turn.speaker" maxlength="32" @input="publish"></label>
            <label>位置<select v-model="turn.presence" @change="publish"><option>画内</option><option>画外</option><option>待确认</option></select></label>
            <label>对象<input v-model="turn.listener" maxlength="32" @input="publish"></label>
          </div>
          <label>台词<textarea v-model="turn.text" :maxlength="REPLICA_SCRIPT_LIMIT" rows="2" @input="publish" /></label>
        </div>
      </template>
      <template v-else-if="modelAudio"><label class="rp-label" :for="'rpShotDialogue'+index">对白</label><textarea :id="'rpShotDialogue'+index" v-model="shot.dialogue" :maxlength="REPLICA_SCRIPT_LIMIT" rows="2" @input="publish" /></template>
    </section>
    <p v-if="error" class="rp-error" role="alert">{{ error }}</p>
  </fieldset>
</template>
