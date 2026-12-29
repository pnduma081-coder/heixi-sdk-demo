<script setup lang="ts">
import type { DramaScript, Shot } from "./drama-data.ts";

const script = defineModel<DramaScript>({ required: true });
defineProps<{ disabled: boolean }>();
function speakerOptions(current?: string) {
  return [
    ...new Set([
      ...script.value.characters
        .map((character) => character.name)
        .filter(Boolean),
      "旁白",
      ...(current ? [current] : []),
    ]),
  ];
}
function setSpeaker(shot: Shot, event: Event) {
  shot.speaker = (event.target as HTMLSelectElement).value;
  if (!shot.speaker) shot.line = "";
}
</script>

<template>
  <fieldset class="drama-script-fields" :disabled="disabled">
    <label>剧本标题<input v-model="script.title" class="ui-control" maxlength="24" /></label>
    <label>剧情梗概<textarea v-model="script.synopsis" class="ui-control ui-control--textarea" maxlength="80" /></label>
    <details><summary>发布文案与角色</summary>
      <label>发布标题<input v-model="script.douyinTitle" class="ui-control" maxlength="30" /></label>
      <label>评论引导<textarea v-model="script.commentGuide" class="ui-control ui-control--textarea" maxlength="120" /></label>
      <div v-for="(character, index) in script.characters" :key="index">
        <label>角色 {{ index+1 }} 名称<input v-model="character.name" class="ui-control" maxlength="12" /></label>
        <label>角色 {{ index+1 }} 外观<textarea v-model="character.appearance" class="ui-control ui-control--textarea" maxlength="80" /></label>
      </div>
    </details>
    <small>逐镜核对“谁说话、谁回答”。在画面中写明接话人的反应，检查上一镜结尾和下一镜开头的服装、动作能否接上。</small>
    <details v-for="(shot, index) in script.shots" :key="index" :open="index===0">
      <summary>镜头 {{ index+1 }} · {{ shot.start }}–{{ shot.end }} 秒 · {{ shot.beat }}</summary>
      <label>分镜 {{ index+1 }} 画面<textarea v-model="shot.visual" class="ui-control ui-control--textarea" maxlength="200" /></label>
      <label>台词<textarea v-model="shot.line" class="ui-control ui-control--textarea" maxlength="80" /></label>
      <label>说话人<select :value="shot.speaker" class="ui-control" @change="setSpeaker(shot,$event)"><option v-if="shot.speaker===undefined" :value="undefined">未指定（旧稿）</option><option value="">无台词</option><option v-for="name in speakerOptions(shot.speaker)" :key="name" :value="name">{{ name }}</option></select></label>
      <label>节拍<input v-model="shot.beat" class="ui-control" maxlength="12" /></label>
      <label>景别与运镜<input v-model="shot.camera" class="ui-control" maxlength="40" /></label>
      <label>语气<input v-model="shot.tone" class="ui-control" maxlength="20" /></label>
      <label>商品露出<select v-model="shot.productExposure" class="ui-control"><option value="NONE">无露出</option><option value="BACKGROUND">背景露出</option><option value="HANDHELD">手持展示</option></select></label>
    </details>
    <label>收尾口播<textarea v-model="script.closingLine" class="ui-control ui-control--textarea" maxlength="40" /></label>
  </fieldset>
</template>
