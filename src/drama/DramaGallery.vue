<script setup lang="ts">
import { ref } from "vue";
import { cases } from "./drama-data.ts";

const active = ref(2);
const preview = ref<HTMLDialogElement>();
function show(index: number) {
  active.value = index;
  preview.value?.showModal();
}
</script>
<template>
  <section class="short-drama-preview-card">
    <div class="short-drama-preview-card__title"><strong>爆款案例</strong><span>点击卡片查看大图</span></div>
    <div class="short-drama-case-stage" aria-label="短剧案例轮播">
      <button v-for="([name, image],index) in cases" type="button" :key="name" :aria-label="name" class="short-drama-case" :class="{'is-active': active===index, 'is-side': active!==index, 'is-far': Math.abs(index-active)>1}" @click="show(index)"><img :src="image" alt="" /><span>{{ name }}</span></button>
    </div>
    <div class="short-drama-case-dots" aria-label="案例页码">
      <button v-for="(_, index) in cases" type="button" :key="index" :class="{'is-active':active===index}" :aria-pressed="active===index" :aria-label="`第${index+1}个案例`" @click="active=index"></button>
    </div>
    <div class="short-drama-benefits">
      <span><img src="/drama/video.svg" alt="" /><b>逐镜渲染</b><small>连贯呈现剧情</small></span>
      <span><img src="/drama/voice.svg" alt="" /><b>配音 + 音效</b><small>台词自动配音</small></span>
      <span><img src="/drama/ai.svg" alt="" /><b>商品植入</b><small>卖点融入剧情</small></span>
    </div>
    <dialog ref="preview" class="drama-modal" aria-labelledby="dramaPreviewTitle" @click.self="preview?.close()">
      <div class="short-drama-case-dialog__panel"><img :src="cases[active][1]" :alt="cases[active][0]" /><span><strong id="dramaPreviewTitle">{{ cases[active][0] }}</strong><small>案例预览</small><button type="button" class="ui-button ui-button--secondary" @click="preview?.close()">关闭预览</button></span></div>
    </dialog>
  </section>
</template>
