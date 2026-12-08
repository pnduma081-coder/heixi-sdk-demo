<script setup lang="ts">
import { computed, ref } from "vue";
import {
  type DramaBrief,
  dramaAgeGroups,
  dramaGenders,
  dramaStyleFields,
  dramaTagPresets,
} from "./drama-brief.ts";

const brief = defineModel<DramaBrief>({ required: true });
defineProps<{ disabled: boolean }>();
const customTag = ref("");
const tagError = ref("");
const tags = computed(() => [
  ...new Set([...dramaTagPresets, ...brief.value.audience.tags]),
]);
function toggleTag(tag: string) {
  tagError.value = "";
  const selected = brief.value.audience.tags;
  if (selected.includes(tag))
    brief.value.audience.tags = selected.filter((value) => value !== tag);
  else if (selected.length < 3) brief.value.audience.tags = [...selected, tag];
  else tagError.value = "核心人群标签最多选择 3 个。";
}
function addTag() {
  const tag = customTag.value.trim();
  if (!tag || Array.from(tag).length > 10) {
    tagError.value = "自定义标签须为 1–10 字。";
    return;
  }
  if (brief.value.audience.tags.includes(tag)) {
    tagError.value = "已选择这个标签。";
    return;
  }
  toggleTag(tag);
  if (!tagError.value) customTag.value = "";
}
</script>

<template>
  <label class="ui-field short-drama-field">
    <span class="ui-field__label">商品名称 <em>必填</em></span>
    <input id="shortDramaProductName" v-model="brief.productName" class="ui-control" aria-label="商品名称" :disabled="disabled" maxlength="40" placeholder="例如：自然浓密假睫毛" />
  </label>
  <label class="ui-field short-drama-field">
    <span class="ui-field__label">商品卖点 <small>剧情会围绕卖点自然植入</small></span>
    <textarea id="shortDramaSellingPoints" v-model="brief.sellingPoints" class="ui-control ui-control--textarea" aria-label="商品卖点" :disabled="disabled" maxlength="50" placeholder="例如：轻盈无感、免胶易贴、持妆一整天"></textarea>
    <span class="short-drama-counter"><b>{{ brief.sellingPoints.length }}</b>/50</span>
  </label>
  <fieldset class="short-drama-options" :disabled="disabled">
    <legend>主力购买人群 <small>决定角色设定和台词语气</small></legend>
    <div class="short-drama-option-line"><span>性别</span><div class="short-drama-segmented" data-drama-group="gender">
      <button v-for="(value, label) in dramaGenders" :key="value" :data-value="label" type="button" :aria-pressed="brief.audience.gender===value" :class="{'is-selected':brief.audience.gender===value}" @click="brief.audience.gender=value">{{ label }}</button>
    </div></div>
    <div class="short-drama-option-line"><span>年龄</span><div class="short-drama-chipset" data-drama-group="age">
      <button v-for="item in dramaAgeGroups" :key="item" :data-value="item" type="button" :aria-pressed="brief.audience.ageGroup===item" :class="{'is-selected':brief.audience.ageGroup===item}" @click="brief.audience.ageGroup=item">{{ item }}</button>
    </div></div>
    <div class="short-drama-option-line short-drama-option-line--wrap"><span>标签</span><div class="short-drama-chipset short-drama-chipset--tags" data-drama-group="tags">
      <button v-for="tag in tags" :key="tag" :data-value="tag" type="button" :aria-pressed="brief.audience.tags.includes(tag)" :class="{'is-selected':brief.audience.tags.includes(tag)}" @click="toggleTag(tag)">{{ tag }}</button>
    </div></div>
    <label class="ui-field short-drama-field"><span class="ui-field__label">自定义人群标签 <small>最多 3 个，每个最多 10 字</small></span><input v-model="customTag" class="ui-control" aria-label="自定义人群标签" maxlength="10" @keydown.enter.prevent="addTag" /></label>
    <div class="drama-draft-actions"><button class="ui-button ui-button--secondary" type="button" :disabled="!customTag.trim() || brief.audience.tags.length >= 3" @click="addTag">添加标签</button></div>
    <p v-if="tagError" class="drama-warning" role="alert">{{ tagError }}</p>
  </fieldset>
  <fieldset v-for="field in dramaStyleFields" :key="field.key" class="short-drama-options" :disabled="disabled">
    <legend>{{ field.label }} <small>{{ field.required ? '必填，选择预设或自己填写' : '选填，留空不指定' }}</small></legend>
    <div class="short-drama-chipset" :data-drama-group="field.key==='storyStyle' ? 'style' : field.key">
      <button v-for="item in field.presets" :key="item" :data-value="item" type="button" :aria-pressed="brief[field.key]===item" :class="{'is-selected':brief[field.key]===item}" @click="brief[field.key]=item">{{ item }}</button>
    </div>
    <label class="ui-field short-drama-field"><span class="ui-field__label">{{ field.label }}内容 <small>最多 20 字</small></span><input v-model="brief[field.key]" class="ui-control" :aria-label="field.label" maxlength="20" :placeholder="field.required ? '选择上方预设或填写自定义风格' : '选择预设或自定义；清空即不指定'" /></label>
  </fieldset>
  <fieldset class="short-drama-options" :disabled="disabled">
    <legend>成片时长 <small>15–60 秒，按整数填写</small></legend>
    <div class="short-drama-chipset" data-drama-group="duration"><button v-for="seconds in [15,20,30]" :key="seconds" :data-value="seconds" type="button" :aria-pressed="brief.durationSeconds===seconds" :class="{'is-selected':brief.durationSeconds===seconds}" @click="brief.durationSeconds=seconds">{{ seconds }} 秒</button></div>
    <label class="ui-field short-drama-field"><span class="ui-field__label">自定义时长（秒）</span><input id="shortDramaDuration" v-model.number="brief.durationSeconds" type="number" class="ui-control" aria-label="成片时长" min="15" max="60" step="1" required /></label>
  </fieldset>
</template>
