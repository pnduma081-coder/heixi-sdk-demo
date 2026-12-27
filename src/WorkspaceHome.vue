<script setup lang="ts">
import { computed } from "vue";
import { RouterLink } from "vue-router";
import Icon from "./AppIcon.vue";
import { localApiPages, type menuFor } from "./navigation.ts";

const props = defineProps<{
  items: ReturnType<typeof menuFor>;
}>();
const sections = computed(() => [
  {
    title: "电商视频",
    items: props.items.filter((item) => item.section === "电商视频"),
  },
  {
    title: "电商生图",
    items: props.items.filter((item) => item.section === "电商生图"),
  },
  { title: "其他创作工具", items: props.items.filter((item) => !item.section) },
]);
const descriptions: Record<string, string> = {
  "viral-replication": "用参考视频和替换图复刻整片",
  "commerce-replacement": "替换原片中的人物、商品或两者",
  "music-studio": "创作人声歌曲或纯音乐，逐首试听",
  "short-drama": "编写商品剧本，再生成带货视频",
  "digital-human": "使用授权形象与配音合成口播视频",
};
</script>
<template>
  <div class="workspace-home">
    <header class="page-heading"><h1>创作工作台</h1></header>
    <section class="home-section local-section" aria-labelledby="home-local">
      <h2 id="home-local">本地 API 测试</h2>
      <div class="home-grid local-grid">
        <RouterLink v-for="item in localApiPages" :key="item.path" :to="item.path" class="home-link local-link">
          <Icon :name="item.icon"/><span><strong>{{ item.title }}</strong><small>{{ descriptions[item.tool] }}</small></span><Icon name="arrow"/>
        </RouterLink>
      </div>
    </section>
    <section class="home-section sdk-section" aria-labelledby="home-sdk">
      <h2 id="home-sdk">SDK 创作页</h2>
      <div v-for="section in sections" :key="section.title" class="sdk-group">
        <h3>{{ section.title }}</h3>
        <div class="home-grid"><RouterLink v-for="item in section.items" :key="item.path" :to="item.path" class="home-link sdk-link">
          <Icon :name="item.icon"/><strong>{{ item.title }}</strong><Icon name="chevron"/>
        </RouterLink></div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.workspace-home {
  width: min(100%, 1160px);
  margin: 0 auto;
  padding: clamp(18px, 3.5vw, 48px);
}
.home-section {
  margin: 0 0 26px;
}
.home-section h2 {
  font-size: 17px;
}
.home-section h2 { margin: 0 0 14px; }
.sdk-group + .sdk-group { margin-top: 16px; }
.sdk-group h3 { font-size: 13px; font-weight: 550; color: var(--muted); margin: 0 0 8px; }
.local-link { min-height: 90px; }
.local-link .icon:first-child { box-sizing: content-box; padding: 9px; background: #eeebfc; border-radius: 10px; }
.sdk-link { padding-block: 12px; }
.local-grid { grid-template-columns: repeat(auto-fit, minmax(min(230px, 100%), 1fr)); }
.home-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(210px, 100%), 1fr));
  gap: 12px;
}
.home-link {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding: 18px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: white;
  color: inherit;
  text-decoration: none;
}
.home-link:hover,
.home-link:focus-visible {
  border-color: var(--accent);
}
.home-link > .icon:first-child {
  color: var(--accent);
  width: 25px;
  height: 25px;
}
.home-link > .icon:last-child {
  margin-left: auto;
  width: 14px;
  color: var(--muted);
}
.home-link strong,
.home-link small {
  display: block;
}
.home-link small {
  margin-top: 5px;
  line-height: 1.5;
}
</style>
