<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { RouterLink, useRoute } from "vue-router";
import type { OnlineSdkVersion } from "../shared/sdk-release.ts";
import Icon from "./AppIcon.vue";
import {
  accountPages,
  apiDebugPage,
  apiTestPage,
  commerceToolFor,
  localApiPages,
  type menuFor,
} from "./navigation.ts";

const props = defineProps<{
  items: ReturnType<typeof menuFor>;
  modern: boolean;
  version?: OnlineSdkVersion;
  mobileOpen: boolean;
}>();

type SectionId = "sdk" | "local" | "account";
type NavLink = { path: string; title: string; icon: string; group?: string };
type Branch = { title: string; links: NavLink[] };
type Section = { id: SectionId; title: string; branches: Branch[] };

// Empty section names are direct links. A new sequence starts when the heading
// changes, including when leaving a category for a direct SDK link.
const sections = computed<Section[]>(() => {
  const sdk: Branch[] = [];
  for (const item of props.items) {
    let branch = sdk.at(-1);
    if (!branch || branch.title !== item.section) {
      branch = { title: item.section, links: [] };
      sdk.push(branch);
    }
    branch.links.push(item);
  }
  return [
    {
      id: "local",
      title: "本地 API 测试",
      branches: [
        {
          title: "",
          links: [
            ...(props.modern ? localApiPages : []),
            apiTestPage,
            apiDebugPage,
          ],
        },
      ],
    },
    { id: "sdk", title: "SDK 创作页", branches: sdk },
    {
      id: "account",
      title: "我的空间",
      branches: [{ title: "", links: accountPages }],
    },
  ];
});

const route = useRoute();
const activeParent = computed<SectionId | undefined>(() => {
  if (route.meta.sdkPage) return "sdk";
  if (route.path === "/") return undefined;
  return sections.value.find((section) =>
    section.branches.some((branch) =>
      branch.links.some((link) => link.path === route.path),
    ),
  )?.id;
});
const sdkGroup = computed(() => {
  if (typeof route.meta.sdkPage !== "string") return "";
  return (
    (props.modern && commerceToolFor(route.meta.sdkPage)) || route.meta.group
  );
});
function isCurrent(link: NavLink) {
  return (
    route.path === link.path || (!!link.group && link.group === sdkGroup.value)
  );
}
const storageKey = "black-rhino.sidebar.collapsed";
type Collapsed = Partial<Record<SectionId, boolean>>;
function readCollapsed(): Collapsed {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) || "{}");
    return {
      sdk: stored?.sdk === true,
      local: stored?.local === true,
      account: stored?.account === true,
    };
  } catch {
    return {};
  }
}
const collapsed = ref<Collapsed>(readCollapsed());
const reveal = ref<SectionId>();
watch(
  [() => route.path, activeParent],
  () => {
    reveal.value = activeParent.value;
  },
  { immediate: true },
);
function expanded(id: SectionId) {
  return id === reveal.value || !collapsed.value[id];
}
function toggle(id: SectionId) {
  collapsed.value[id] = expanded(id);
  if (reveal.value === id) reveal.value = undefined;
  try {
    localStorage.setItem(storageKey, JSON.stringify(collapsed.value));
  } catch {
    /* Private browsing may block storage. */
  }
}
</script>

<template>
  <aside class="platform-sidebar" :class="{ 'platform-sidebar--open': mobileOpen }" aria-label="平台导航">
    <RouterLink class="brand" to="/">
      <span class="brand-mark">犀</span>
      <span>黑犀创作<span class="brand-subtitle">CREATIVE STUDIO</span></span>
    </RouterLink>
    <nav v-if="modern" class="business-nav sidebar-home" aria-label="工作台">
      <RouterLink to="/" :class="{ active: route.path === '/' }">
        <Icon name="home" />首页
      </RouterLink>
    </nav>
    <section v-for="section in sections" :key="section.id" class="nav-block">
      <h2 class="nav-block-title">
        <button type="button" :aria-expanded="expanded(section.id)"
          :aria-controls="'sidebar-' + section.id" @click="toggle(section.id)">
          {{ section.title }}
          <Icon name="chevron" class="section-chevron" />
        </button>
      </h2>
      <nav :id="'sidebar-' + section.id" v-show="expanded(section.id)"
        class="business-nav section-links" :aria-label="section.title">
        <div v-for="branch in section.branches" :key="branch.links[0].path"
          :class="{ 'nav-category': branch.title }">
          <h3 v-if="branch.title" class="category-title">{{ branch.title }}</h3>
          <ul :aria-label="branch.title || undefined">
            <li v-for="link in branch.links" :key="link.path">
              <RouterLink :to="link.path" :class="{ active: isCurrent(link) }"
                :aria-current="isCurrent(link) ? 'page' : undefined">
                <Icon :name="link.icon" />
                <span>{{ link.title }}</span>
              </RouterLink>
            </li>
          </ul>
        </div>
      </nav>
    </section>
    <div class="sidebar-foot">
      <span class="status-dot"></span>商户工作台<span v-if="version"> · {{ version }}</span>
    </div>
  </aside>
</template>

<style scoped>
.platform-sidebar { scrollbar-width: thin; }
.sidebar-home { margin-top:-12px; margin-bottom:10px; }
.nav-block { flex:none; }
.nav-block + .nav-block { margin-top:12px; padding-top:9px; border-top:1px solid #dedfe9; }
.nav-block-title { margin:0 0 3px; }
.nav-block-title button {
  display:flex; align-items:center; justify-content:space-between;
  width:100%; min-height:36px; padding:6px 10px;
  color:#39374b; background:transparent; border:0; border-radius:7px;
  font-size:13px; font-weight:700; text-align:left;
}
.nav-block-title button:hover { background:#e6e6f1; color:#29273c; }
.section-chevron { width:13px; height:13px; color:#65637b; }
button[aria-expanded="true"] .section-chevron { transform: rotate(90deg); }
.section-links { gap:2px; margin-left:9px; }
.section-links ul { margin:0; padding:0; list-style:none; }
.section-links a { min-height:34px; padding:6px 11px; gap:9px; font-size:13px; border-radius:7px; }
.section-links a .icon { width:17px;height:17px; }
.category-title { margin:0; padding:9px 10px 4px; color:#68647b; font-size:12px; font-weight:650; }
.nav-category ul { margin:0 0 4px 16px; padding-left:9px; border-left:2px solid #cfcbdd; }
.nav-category a { min-height:31px; padding:5px 7px; gap:7px; font-size:12px; }
.nav-category .icon { width:15px; height:15px; }
</style>
