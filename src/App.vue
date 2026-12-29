<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { RouterLink, RouterView, useRoute, useRouter } from "vue-router";
import {
  latestSdkVersion,
  onlineApiOrigin,
  resolveSdkVersion,
} from "../shared/sdk-release.ts";
import type { DemoConfig, SessionState } from "../shared/types.ts";
import Icon from "./AppIcon.vue";
import { ApiError, api, message, sdkWorkbench } from "./api.ts";
import MerchantEmbedLink from "./MerchantEmbedLink.vue";
import { menuFor, toolsFor, usePage } from "./navigation.ts";
import PagePlaceholder from "./PagePlaceholder.vue";
import SdkCreationGuide from "./SdkCreationGuide.vue";
import { SessionRefresh } from "./session-refresh.ts";
import WorkbenchConnect from "./WorkbenchConnect.vue";
import WorkspaceSidebar from "./WorkspaceSidebar.vue";
import {
  disconnectWorkbench,
  forgetWorkbench,
  restoreWorkbench,
} from "./workbench-connection.ts";

const tunnel = Boolean(document.documentElement.dataset.workbenchIssuer);
const guest = ref(false);
const connectDialog = ref<{ open: () => void }>();
const config = ref<DemoConfig>(),
  session = ref<SessionState>(),
  error = ref("");
const busy = ref(false),
  switching = ref(false),
  mobileMenu = ref(false);
const tools = computed(() => toolsFor(config.value?.sdkVersion));
const modern = computed(() => config.value?.sdkVersion === "0.6.0");
const menu = computed(() => menuFor(tools.value, config.value?.sdkVersion));
const locationOrigin = location.origin;
const router = useRouter();
const page = usePage(tools),
  route = useRoute();
const subtools = computed(() =>
  tools.value.filter((tool) => tool.group === page.value.group),
);
const pageAvailable = computed(() =>
  tools.value.some((t) => t.page === page.value.sdkPage),
);
const breadcrumb = computed(() => {
  if (page.value.sdkPage) return "SDK 创作页";
  if (["local-api", "api-test", "api"].includes(page.value.section))
    return "本地 API 测试";
  return page.value.section === "home" ? "创作工作台" : "我的空间";
});
watch(
  [() => route.path, () => config.value],
  ([path, c]) => {
    if (path === "/" && c && c.sdkVersion !== "0.6.0")
      void router.replace("/create/main-image");
  },
  { immediate: true },
);
watch(
  () => page.value.title,
  (title) => {
    document.title = `${title} · 黑犀创作平台`;
  },
  { immediate: true },
);
let generation = 0;
const lifetime = new AbortController();
const sessionRefresh = new SessionRefresh(async () => {
  const version = generation;
  const state = await api<SessionState>("/api/session", {
    signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(15000)]),
  });
  if (version !== generation || lifetime.signal.aborted) return;
  session.value = state;
});
function refresh() {
  return sessionRefresh.refresh();
}
function requestRefresh() {
  if (guest.value) return;
  void refresh().catch((cause) => {
    if (!lifetime.signal.aborted) error.value = message(cause);
  });
}
function showGuest() {
  generation++;
  guest.value = true;
  session.value = {
    user: { id: "", externalUserId: "", name: "访客", credits: 0 },
    users: [],
    requests: [],
    ledger: [],
    results: [],
  };
  config.value = {
    sdkVersion: resolveSdkVersion(
      document.documentElement.dataset.sdkVersion || latestSdkVersion,
    ),
    hostOrigin: location.origin,
    sdkApiOrigin: onlineApiOrigin,
    apiReady: false,
    sdkReady: true,
    callbacksReady: false,
    missing: [],
  };
}
async function initialize() {
  if (tunnel && !sdkWorkbench && !(await restoreWorkbench())) {
    showGuest();
    return;
  }
  try {
    // Mount the tool after both identity and permissions are known, including a guest connecting in place.
    const [current, state] = await Promise.all([
      api<DemoConfig>("/api/config", { signal: lifetime.signal }),
      api<SessionState>("/api/session", { signal: lifetime.signal }),
    ]);
    config.value = current;
    session.value = state;
    guest.value = false;
  } catch (cause) {
    if (
      tunnel &&
      cause instanceof ApiError &&
      (cause.status === 401 || cause.status === 403)
    ) {
      forgetWorkbench();
      showGuest();
      return;
    }
    throw cause;
  }
}
async function logout() {
  if (!sdkWorkbench) return;
  await disconnectWorkbench(sdkWorkbench);
  showGuest();
}
async function run(work: () => Promise<void>) {
  busy.value = true;
  error.value = "";
  try {
    await work();
  } catch (cause) {
    if (!lifetime.signal.aborted) error.value = message(cause);
  } finally {
    busy.value = false;
  }
}
async function switchUser(id: string) {
  if (id === session.value?.user.id) return;
  await run(async () => {
    switching.value = true;
    generation++;
    try {
      await api("/api/session", {
        body: { userId: id },
        signal: lifetime.signal,
      });
      await refresh();
    } finally {
      switching.value = false;
    }
  });
}
function chooseUser(event: Event) {
  void switchUser((event.target as HTMLSelectElement).value);
}
async function createUser(name: string) {
  await run(async () => {
    await api("/api/users", {
      body: { name },
      userId: session.value?.user.id,
      signal: lifetime.signal,
    });
    await refresh();
  });
}
function showBillingInfo() {
  error.value =
    "本示例不提供用户充值。生成会消耗平台商户算力；商户账户充值请在黑犀后台操作。";
}
function handleEscape(event: KeyboardEvent) {
  if (event.key === "Escape") {
    mobileMenu.value = false;
  }
}
watch(
  () => route.fullPath,
  () => {
    mobileMenu.value = false;
    error.value = "";
    // 进入本地数据页时读取一次，后台完成的结果也可通过手动刷新查看。
    if (
      session.value &&
      config.value &&
      !switching.value &&
      !page.value.sdkPage
    )
      requestRefresh();
  },
);
onMounted(async () => {
  document.addEventListener("keydown", handleEscape);
  await run(initialize);
});
onBeforeUnmount(() => {
  sessionRefresh.stop();
  lifetime.abort();
  document.removeEventListener("keydown", handleEscape);
});
</script>

<template>
  <div class="platform-shell">
    <WorkbenchConnect v-if="tunnel" ref="connectDialog" @connected="run(initialize)" />
    <button v-if="mobileMenu" class="sidebar-scrim" aria-label="关闭导航" @click="mobileMenu = false"></button>
    <WorkspaceSidebar :items="menu" :modern="modern" :version="config?.sdkVersion" :mobile-open="mobileMenu"/>
    <div class="platform-body">
      <header class="platform-topbar">
        <div class="page-breadcrumb">
          <button class="icon-button mobile-menu-toggle" aria-label="展开导航" @click="mobileMenu = !mobileMenu"><Icon name="menu" /></button>
          <span>{{ breadcrumb }}</span><Icon name="chevron" /><strong>{{ page.title }}</strong>
          <SdkCreationGuide v-if="modern && pageAvailable && page.sdkPage" :key="page.sdkPage" :page="page.sdkPage" :title="page.title" />
        </div>
        <div v-if="guest" class="account-actions"><button class="primary" @click="connectDialog?.open()">连接我的商户</button></div>
        <div v-else-if="session" class="account-actions"><button class="icon-button" aria-label="刷新账户数据" title="刷新账户数据" :disabled="busy || switching" @click="run(refresh)"><Icon name="refresh"/></button><RouterLink class="button" to="/credits">消耗记录</RouterLink><span class="topbar-divider"></span><span class="avatar">{{ session.user.name.slice(-1) }}</span><select :value="session.user.id" :disabled="busy" aria-label="当前用户" @change="chooseUser"><option v-for="user in session.users" :key="user.id" :value="user.id">{{ user.name }}</option></select><button v-if="tunnel" :disabled="busy" @click="run(logout)">退出</button></div>
      </header>
      <div v-if="config?.quoteOnly" class="app-alert" role="status">核价模式 · 只核对商户编号、带货替换模型、配乐版本及报价，已禁止提交生成。</div>
      <div v-if="error" class="app-alert" role="alert"><Icon name="warning" /><span>{{ error }}</span><button class="icon-button" aria-label="关闭提示" @click="error = ''"><Icon name="close" /></button></div>
      <main class="platform-main" :class="{ 'platform-main--creation': page.sdkPage }">
        <div v-if="page.sdkPage && subtools.length > 1" class="tool-tabs" :aria-label="`${page.title}功能导航`"><RouterLink v-for="tool in subtools" :key="tool.page" :to="tool.path" :class="{ active: page.sdkPage === tool.page }">{{ tool.title }}</RouterLink></div>
        <template v-if="!session || !config || switching"><div v-if="error" class="workspace-state" role="alert"><p>暂时无法进入工作台，请重试。</p><button @click="run(initialize)">重试</button></div><PagePlaceholder v-else :label="switching ? '正在切换账户…' : '正在进入工作台…'" /></template>
        <RouterView v-else v-slot="{ Component }">
          <component v-if="page.section==='home' && modern" :is="Component" :items="menu" />
          <PagePlaceholder v-else-if="page.section==='home'" />
          <div v-else-if="guest && page.section!=='local-api'" class="workspace-state"><h2>{{ page.title }}</h2><p>连接自己的商户身份即可使用此功能。</p><button class="primary" @click="connectDialog?.open()">连接商户</button></div>
          <div v-else-if="page.sdkPage && !pageAvailable" class="workspace-state" role="status"><h2>当前 SDK 版本没有此嵌入页</h2><p>宿主使用 {{ config.sdkVersion || '0.4.0' }}。可从创作菜单选择此版本支持的页面。</p><RouterLink class="button" to="/api">打开 API 调试</RouterLink></div>
          <div v-else-if="page.section==='local-api' && !modern" class="workspace-state" role="status"><h2>此 API 工作流需要 0.6.0</h2><p>运行 <code>pnpm dev</code> 后即可使用本地测试页面。</p></div>
          <div v-else-if="page.section==='local-api' && route.meta.tool==='digital-human'" class="commerce-local management-page"><header class="page-heading"><h1>{{ page.title }}</h1></header><component :is="Component" :key="session.user.id" workspace-tool="digital-human" :user="session.user" :ready="config.apiReady" :requests="session.requests" @refresh="requestRefresh"/></div>
          <component v-else-if="page.section==='local-api'" :is="Component" :key="`${route.path}:${session.user.id}`" :user="session.user" :quote-only="config.quoteOnly" :ready="config.apiReady" :requests="session.requests" @refresh="requestRefresh" />
          <div v-else-if="page.sdkPage && config.sdkMode !== 'f065-local' && config.hostOrigin.startsWith('https://') && locationOrigin !== config.hostOrigin" class="workspace-state">
            <Icon name="layout"/><h2>{{ page.title }}</h2><p>使用当前商户身份，在已登记的 HTTPS 工作台中打开此 SDK 创作页。</p><MerchantEmbedLink :config="config" />
          </div>
          <component v-else-if="page.sdkPage" :is="Component" :key="`sdk-${session.user.id}`" :user="session.user" :config="config" :page="page.sdkPage" :title="page.title" :resource-id="page.resourceId" @refresh="requestRefresh" @recharge="showBillingInfo" />
          <component v-else-if="page.section === 'api-test'" :is="Component" :key="`api-test-${session.user.id}`" :session="session" :ready="config.apiReady" @refresh="requestRefresh" />
          <div v-else-if="page.section === 'api'" class="management-page"><div class="page-heading"><div><h1>API 调试</h1><p>用于开发联调的接口示例与请求记录。</p></div></div><component :is="Component" :key="session.user.id" :user="session.user" :ready="config.apiReady" :version="config.sdkVersion" :quote-only="config.quoteOnly" :requests="session.requests" @refresh="requestRefresh" /></div>
          <component v-else :is="Component" :key="`${page.section}-${session.user.id}`" :section="page.section" :session="session" :config="config" :busy="busy" @switch-user="switchUser" @add-user="createUser" @recharge="showBillingInfo" @refresh="requestRefresh" />
        </RouterView>
      </main>
    </div>

  </div>
</template>

<style scoped>
.commerce-local {
  max-width: 1100px;
  margin: 0 auto;
}
/* 指南放在原顶栏内，窄屏把入口排到标题下，保持 SDK 可用高度。 */
@media (max-width: 980px) {
  .platform-topbar:has(.guide-trigger) {
    gap: 6px;
    padding-inline: 12px;
  }
  .platform-topbar:has(.guide-trigger) .account-actions {
    min-width: 0;
    gap: 4px;
  }
  .platform-topbar:has(.guide-trigger) .account-actions select {
    min-width: 0;
    text-overflow: ellipsis;
  }
}
@media (max-width: 490px) {
  .page-breadcrumb:has(.guide-trigger) {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 1px 4px;
  }
  .page-breadcrumb:has(.guide-trigger) .mobile-menu-toggle {
    grid-row: span 2;
  }
  .platform-topbar:has(.guide-trigger) .account-actions :is(button, a) {
    padding-inline: 5px;
    font-size: 12px;
  }
}
</style>
