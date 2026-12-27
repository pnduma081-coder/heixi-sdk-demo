<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  documentationVersions,
  type MerchantVersion,
  onlineSdkVersion,
  sdkDocs,
  sdkScriptUrl,
} from "../shared/sdk-release.ts";
import type {
  ConnectionReport,
  DemoConfig,
  MerchantAccount,
  SessionState,
  StoredResult,
} from "../shared/types.ts";
import Icon from "./AppIcon.vue";
import { api, message, pretty } from "./api.ts";
import EventFailures from "./EventFailures.vue";
import { loadSdk } from "./sdk.ts";

import WorkbenchFile from "./WorkbenchFile.vue";

const props = defineProps<{
  section: string;
  session: SessionState;
  config: DemoConfig;
  busy: boolean;
}>();
const emit = defineEmits<{
  switchUser: [id: string];
  addUser: [name: string];
  recharge: [];
  refresh: [];
}>();
const name = ref(""),
  search = ref(""),
  filter = ref("all"),
  selected = ref<StoredResult>();
const checking = ref(false),
  connection = ref<ConnectionReport>(),
  connectionError = ref("");
const connectionLifetime = new AbortController();
const merchantAccount = ref<MerchantAccount>(),
  accountLoading = ref(false),
  accountError = ref(""),
  accountUpdatedAt = ref("");
const identity = ref(""),
  identityLoading = ref(false),
  identityError = ref("");
async function readMerchantIdentity() {
  if (identityLoading.value) return;
  identityLoading.value = true;
  identity.value = identityError.value = "";
  try {
    const data = await api<{ merchantId: string }>("/api/connection/identity", {
      body: {},
      userId: props.session.user.id,
      signal: connectionLifetime.signal,
    });
    identity.value = data.merchantId;
  } catch (cause) {
    if (!connectionLifetime.signal.aborted)
      identityError.value = message(cause);
  } finally {
    identityLoading.value = false;
  }
}
async function readMerchantAccount() {
  if (accountLoading.value) return;
  accountLoading.value = true;
  accountError.value = "";
  merchantAccount.value = undefined;
  accountUpdatedAt.value = "";
  try {
    const snapshot = await api<MerchantAccount>("/api/call", {
      body: { operation: "account", params: {} },
      userId: props.session.user.id,
      signal: connectionLifetime.signal,
    });
    if (!connectionLifetime.signal.aborted) {
      merchantAccount.value = snapshot;
      accountUpdatedAt.value = new Date().toLocaleString();
    }
  } catch (error) {
    if (!connectionLifetime.signal.aborted) accountError.value = message(error);
  } finally {
    accountLoading.value = false;
  }
}
const activeVersion = computed(
  () => props.config.sdkVersion ?? onlineSdkVersion,
);
const documentVersion = ref<MerchantVersion>(activeVersion.value);
const docs = computed(() => sdkDocs(documentVersion.value));
const sdkAddress = computed(
  () => props.config.sdkScriptUrl ?? sdkScriptUrl(activeVersion.value),
);
const sdkLoading = ref(false),
  sdkLoaded = ref(false),
  sdkLoadError = ref("");
async function checkSdkFile() {
  sdkLoading.value = true;
  sdkLoadError.value = "";
  try {
    await loadSdk(sdkAddress.value, props.config.sdkMode, activeVersion.value);
    sdkLoaded.value = true;
  } catch (error) {
    sdkLoadError.value =
      error instanceof Error ? error.message : "SDK 加载失败";
  } finally {
    sdkLoading.value = false;
  }
}
async function diagnose() {
  if (checking.value) return;
  checking.value = true;
  connection.value = undefined;
  connectionError.value = "";
  try {
    connection.value = await api<ConnectionReport>("/api/connection/check", {
      body: {},
      userId: props.session.user.id,
      signal: connectionLifetime.signal,
    });
  } catch (error) {
    if (!connectionLifetime.signal.aborted)
      connectionError.value = message(error);
  } finally {
    checking.value = false;
  }
}
const users = computed(() =>
  props.session.users.filter((user) =>
    `${user.name} ${user.externalUserId}`
      .toLowerCase()
      .includes(search.value.toLowerCase()),
  ),
);
const works = computed(() =>
  props.session.results.filter(
    (work) =>
      filter.value === "all" ||
      (work.source === "ORDER_VIDEO"
        ? filter.value === "video"
        : filter.value === "text"
          ? !work.files.length
          : work.files.some((file) =>
              file.contentType.startsWith(filter.value),
            )),
  ),
);
const types: Record<string, string> = {
  TOPUP: "测试充值",
  SALE_DEBIT: "生成消费（商户售价）",
  SALE_REFUND: "生成退款（原售价）",
  "credits.debited": "历史生成扣费",
  "credits.refunded": "历史生成退款",
  "credits.license_debited": "模板解锁",
};
const status: Record<string, string> = {
  SUCCEEDED: "已完成",
  COMPLETED: "已完成",
  PARTIAL: "部分完成",
  FAILED: "生成失败",
  APPLIED: "已应用",
};
function textOf(work: StoredResult) {
  if (work.source === "ORDER_VIDEO")
    return `视频订单 ${work.payload.operationId}`;
  const items =
    work.source === "APPLY" ? work.payload.items : work.payload.tasks;
  if (!Array.isArray(items)) return "已保存的创作内容";
  return (
    items
      .map((task) =>
        task && typeof task === "object" && typeof task.text === "string"
          ? task.text
          : "",
      )
      .filter(Boolean)
      .join("\n") || "已保存的创作内容"
  );
}
watch(
  () => props.session.users.length,
  (count, previous) => {
    if (count > previous) name.value = "";
  },
);
function closeOnEscape(event: KeyboardEvent) {
  if (event.key === "Escape") selected.value = undefined;
}
onMounted(() => document.addEventListener("keydown", closeOnEscape));
onBeforeUnmount(() => {
  connectionLifetime.abort();
  document.removeEventListener("keydown", closeOnEscape);
});
</script>

<template>
  <div class="management-page">
    <template v-if="section === 'users'">
      <div class="page-heading"><div><h1>用户管理</h1><p>选择本地用户，体验各自独立的创作记录。</p></div><span class="count-badge">{{ session.users.length }} 位用户</span></div>
      <div class="surface"><div class="toolbar"><input v-model="search" placeholder="搜索用户名称" aria-label="搜索用户" /><form class="actions" @submit.prevent="emit('addUser', name)"><input v-model="name" placeholder="新用户名称" aria-label="新用户名称" maxlength="80" /><button class="primary" :disabled="busy || !name.trim()">新增用户</button></form></div>
        <table><thead><tr><th>用户</th><th>用户标识</th><th>历史演示余额</th><th>状态</th><th></th></tr></thead><tbody><tr v-for="user in users" :key="user.id"><td><span class="user-cell"><span class="avatar">{{ user.name.slice(-1) }}</span>{{ user.name }}</span></td><td class="muted mono">{{ user.externalUserId }}</td><td>{{ user.credits.toLocaleString() }}</td><td><span class="pill" :class="{ 'pill--green': user.id === session.user.id }">{{ user.id === session.user.id ? '当前账户' : '可切换' }}</span></td><td><button :disabled="busy || user.id === session.user.id" @click="emit('switchUser', user.id)">切换用户</button></td></tr></tbody></table><p v-if="!users.length" class="empty-caption">没有找到对应用户</p>
      </div>
    </template>
    <template v-else-if="section === 'credits'">
      <div class="page-heading"><div><h1>消耗与事件记录</h1><p>查看当前用户的商户成本和售价事件；本示例不提供用户充值或钱包。</p></div><button @click="emit('refresh')"><Icon name="refresh" />刷新记录</button></div>
      <p v-if="session.eventSyncError" class="error">{{ session.eventSyncError }}</p>
      <EventFailures :failures="session.eventFailures" :user-id="session.user.id" :issue="session.eventSyncError" @refresh="emit('refresh')" />
      <section class="surface"><h2>平台成本记录</h2><p class="hint">这里记录任务成本及退款，不是商户账户余额，也不会再次扣除本地用户余额。</p><table><thead><tr><th>时间</th><th>平台业务</th><th>成本变动</th></tr></thead><tbody><tr v-for="item in session.platformCosts || []" :key="item.eventId"><td>{{ new Date(item.createdAt).toLocaleString() }}</td><td>{{ item.kind }}</td><td>{{ item.delta }}</td></tr></tbody></table><p v-if="!session.platformCosts?.length" class="empty-caption">暂无平台成本记录</p></section>
      <section class="surface"><h2>售价事件记录</h2><p class="hint">新 SDK 请求只记录并核对售价事件。商户如需向自己的用户收费，应在自有系统实现计费策略。</p><table><thead><tr><th>时间 / 请求号</th><th>类型</th><th>金额</th><th>处理结果</th></tr></thead><tbody><tr v-for="item in session.saleRecords || []" :key="item.settlementId"><td>{{ new Date(item.createdAt).toLocaleString() }}<br />{{ item.requestId }}</td><td>{{ types[item.kind] || item.kind }}</td><td>{{ item.amount }}</td><td>{{ item.status === 'RECORDED' ? '已记录（未扣本地余额）' : item.status === 'APPLIED' ? '已按历史规则入账' : '等待报价或原扣款关联' }}</td></tr></tbody></table><p v-if="!session.saleRecords?.length" class="empty-caption">暂无售价事件记录</p></section>
      <details v-if="session.ledger.length || session.legacyReservations?.length" class="surface"><summary>历史演示账本（不作为新请求的余额门槛）</summary><p class="hint">历史演示余额 {{ session.user.credits }}。原始充值、扣退和预占记录保留，历史未完成请求按原规则恢复；新请求不使用这些额度。</p><table><thead><tr><th>时间</th><th>业务类型</th><th>变动</th><th>历史余额</th></tr></thead><tbody><tr v-for="item in session.ledger" :key="item.id"><td>{{ new Date(item.createdAt).toLocaleString() }}</td><td>{{ types[item.kind] || item.kind }}</td><td>{{ item.delta }}</td><td>{{ item.balance }}</td></tr></tbody></table><table v-if="session.legacyReservations?.length"><thead><tr><th>历史请求</th><th>未结算预占记录</th></tr></thead><tbody><tr v-for="item in session.legacyReservations" :key="item.quoteId"><td>{{ item.requestId }}</td><td>{{ item.amount }}</td></tr></tbody></table></details>
    </template>
    <template v-else-if="section === 'works'">
      <p class="hint">这里展示 API 生成及此前已保存的作品。SDK 新生成结果在创作页面内展示和恢复。</p>
      <div class="page-heading"><div><h1>我的作品</h1><p>已保存到当前平台的创作结果，按用户独立管理。</p></div><button @click="emit('refresh')"><Icon name="refresh" />刷新作品</button></div>
      <div class="tabs"><button v-for="[id, title] in [['all', '全部作品'], ['image', '图片'], ['video', '视频'], ['text', '文本']]" :key="id" :class="{ active: filter === id }" @click="filter = id">{{ title }}</button></div>
      <div v-if="works.length" class="works-grid"><article v-for="work in works" :key="work.id" class="work-card"><button class="work-preview" @click="selected = work"><WorkbenchFile v-if="work.files[0]?.contentType.startsWith('image/')" v-slot="{ url }" :path="`/files/${work.files[0].id}`" kind="image" thumbnail><img :src="url" alt="作品预览" loading="lazy" /></WorkbenchFile><span v-else-if="work.files[0]?.contentType.startsWith('video/')" class="video-preview"><Icon name="video" />视频作品</span><span v-else class="text-preview">{{ textOf(work) }}</span></button><div class="work-info"><strong>{{ work.source === 'APPLY' ? '已应用作品' : '生成作品' }}</strong><span class="pill">{{ status[work.status] || work.status }}</span><small>{{ new Date(work.createdAt).toLocaleString() }}</small><button @click="selected = work">查看作品 <Icon name="arrow" /></button></div></article></div>
      <div v-else class="empty-state"><span class="state-symbol"><Icon name="folder" /></span><h2>开始你的第一份创作</h2><p>生成并保存后，作品会出现在这里。</p><RouterLink class="button primary" to="/create/main-image">去创作 <Icon name="arrow" /></RouterLink></div>
      <Teleport to="body"><div v-if="selected" class="modal-backdrop" @click.self="selected = undefined"><section class="modal work-modal" role="dialog" aria-modal="true" aria-labelledby="work-title"><div class="modal-heading"><h2 id="work-title">作品详情</h2><button class="icon-button" aria-label="关闭作品详情" @click="selected = undefined"><Icon name="close" /></button></div><div v-for="file in selected.files" :key="file.id" class="work-file"><WorkbenchFile v-slot="{ url }" :path="`/files/${file.id}`" :kind="file.contentType.startsWith('image/') ? 'image' : 'video'">
        <img v-if="file.contentType.startsWith('image/')" :src="url" :alt="file.name" />
        <video v-else :src="url" controls preload="metadata"><track kind="captions" /></video>
        <a :href="url" target="_blank" rel="noreferrer">打开文件 · {{ Math.ceil(file.bytes / 1024) }} KiB</a>
      </WorkbenchFile></div><p class="text-content" v-if="!selected.files.length">{{ textOf(selected) }}</p><details><summary>记录详情</summary><pre>{{ pretty(selected.payload) }}</pre></details></section></div></Teleport>
    </template>
    <template v-else>
      <div class="page-heading"><div><h1>平台接入</h1><p>查看本平台与黑犀创作服务的连接配置。</p></div><button class="primary" :disabled="checking||config.quoteOnly" @click="diagnose">{{ checking ? '正在检测…' : '检测接入' }}</button></div>
      <p v-if="connectionError" class="error" role="alert">{{ connectionError }}</p>
      <section class="surface" aria-label="商户账户" aria-live="polite" :aria-busy="accountLoading">
        <div class="toolbar"><h2>商户算力与会员</h2><button :disabled="config.quoteOnly || accountLoading || !config.apiReady || config.sdkMode === 'f065-local'" @click="readMerchantAccount">{{ accountLoading ? '正在查询…' : '查询商户账户' }}</button></div>
        <p class="hint">查询当前商户的可用算力和会员状态。手动更新，生成时仍以平台的实时额度与权益检查为准。</p>
        <div v-if="activeVersion==='0.6.0'" class="actions">
          <button :disabled="identityLoading||!config.apiReady" @click="readMerchantIdentity">{{ identityLoading?'正在核对…':'核对商户编号' }}</button>
          <span v-if="identity" role="status">商户编号 {{ identity }}</span>
          <span v-if="identityError" class="error" role="alert">{{ identityError }}</span>
        </div>
        <p v-if="accountError" class="error" role="alert">{{ accountError }}</p>
        <dl v-if="merchantAccount">
          <dt>商户可用算力</dt><dd>{{ merchantAccount.credit.toLocaleString() }}</dd>
          <dt>会员状态</dt><dd>{{ merchantAccount.membershipActive ? '有效' : '无有效会员' }}</dd>
          <dt>会员名称 / 等级</dt><dd>{{ merchantAccount.membershipName ?? '未提供' }} / {{ merchantAccount.membershipLevel ?? '未提供' }}</dd>
          <dt>会员到期时间</dt><dd>{{ merchantAccount.membershipExpireTime ? new Date(merchantAccount.membershipExpireTime).toLocaleString() : '未提供' }}</dd>
          <dt>查询时间</dt><dd>{{ accountUpdatedAt }}</dd>
        </dl>
      </section>
      <section v-if="connection" class="surface connection-report" aria-label="接入检测结果" aria-live="polite"><h2>接入检测结果</h2><p class="hint">后端 API：{{ connection.apiOrigin }} · SDK 来源：{{ connection.parentOrigin }}</p><article v-for="check in connection.checks" :key="check.name"><h3><span class="pill" :class="{ 'pill--green': check.status === 'passed' }">{{ check.status === 'passed' ? '通过' : '未通过' }}</span> {{ check.name }}</h3><p>{{ check.message }}</p><details v-if="check.details"><summary>平台错误与 traceId</summary><pre>{{ pretty(check.details) }}</pre></details></article></section>
      <div class="integration-grid">
        <div class="surface">
          <h2>接入状态</h2>
          <div class="setting-row"><span>接入环境</span><span>{{ config.sdkMode === 'f065-local' ? '本地' : '正式' }} SDK {{ activeVersion }}</span></div>
          <div class="setting-row"><span>商户 AK / SK</span><span class="pill" :class="{ 'pill--green': config.apiReady }">{{ config.apiReady ? '已配置，待检测' : '待配置' }}</span></div>
          <div class="setting-row"><span>SDK 组件</span><span class="pill" :class="{ 'pill--green': sdkLoaded }">{{ sdkLoaded ? '本页已加载' : 'CDN 地址已配置，待浏览器加载' }}</span></div>
          <p class="hint">AK / SK 在本项目 .env.local 中填写，保存后由用户重启本项目。回调验签配置仅由服务端获取。</p>
          <p class="hint">当前宿主使用 {{ activeVersion }} 产物。嵌入页面由平台授权响应确定；同版本重新发布后请刷新页面。</p>
          <p v-for="issue in config.configurationIssues" :key="issue" class="hint">{{ issue }}</p>
          <button :disabled="sdkLoading || !config.sdkReady" @click="checkSdkFile">{{ sdkLoading ? '正在加载组件…' : '检测 SDK 文件加载' }}</button>
          <p v-if="sdkLoadError" class="error" role="alert">{{ sdkLoadError }}</p>
          <p v-if="sdkLoaded" class="hint">脚本已加载；签名、嵌入握手与功能授权仍需实际打开 SDK 验证。</p>
        </div>
        <div class="surface"><h2>连接地址</h2><dl>
          <dt>后端 API origin</dt><dd><code>{{ config.apiOrigin || config.sdkApiOrigin }}</code></dd>
          <dt>SDK 使用的 API origin</dt><dd><code>{{ config.sdkApiOrigin }}</code></dd>
          <dt>SDK 资源</dt><dd><code>{{ sdkAddress }}</code></dd>
          <dt>宿主页 / SDK 允许来源</dt><dd><code>{{ config.hostOrigin }}</code></dd>
          <dt>算力变动回调</dt><dd><code>{{ config.callbackOrigin || config.hostOrigin }}/webhooks/credits</code></dd>
          <dt>生成结果回调</dt><dd><code>{{ config.callbackOrigin || config.hostOrigin }}/webhooks/generation</code></dd>
        </dl></div>
      </div>
      <div class="surface integration-help"><h2>连接前检查</h2><ol>
        <li>当前环境的商户已启用，所属站点有效，并获得对应创作功能授权。</li>
        <li>SDK 需在黑犀平台保存实际 HTTPS 宿主页 origin 和回调配置；纯 API 可选配回调。回调域名不等于宿主页入口。</li>
        <li>通过上方 HTTPS 宿主页打开 SDK；页面代理与回调使用不同域名，本机继续使用 HTTP 回源。</li>
        <li>检测不会发起生成或充值；真实线上生成会消耗商户余额，由用户明确执行。</li>
      </ol><div class="actions"><label>文档版本 <select v-model="documentVersion"><option v-for="version in documentationVersions" :key="version" :value="version">{{ version }}</option></select></label><a class="button" :href="docs.sdkDocsUrl" target="_blank" rel="noreferrer">SDK 文档</a><a class="button" :href="docs.apiDocsUrl" target="_blank" rel="noreferrer">API 文档</a><a :href="docs.sdkMarkdownUrl" target="_blank" rel="noreferrer">SDK Markdown</a><a :href="docs.apiMarkdownUrl" target="_blank" rel="noreferrer">API Markdown</a><a :href="docs.openApiUrl" target="_blank" rel="noreferrer">OpenAPI JSON</a></div></div>
    </template>
  </div>
</template>
