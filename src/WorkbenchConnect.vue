<script setup lang="ts">
import { onBeforeUnmount, ref } from "vue";
import { message } from "./api.ts";
import { connectWorkbench } from "./workbench-connection.ts";

const emit = defineEmits<{ connected: [] }>();
const dialog = ref<HTMLDialogElement>();
const code = ref(""),
  error = ref(""),
  busy = ref(false);
function open() {
  code.value = "";
  error.value = "";
  dialog.value?.showModal();
}
async function connect(pair = false) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await connectWorkbench(pair ? code.value.trim() : undefined);
    dialog.value?.close();
    emit("connected");
  } catch (cause) {
    error.value = message(cause);
  } finally {
    busy.value = false;
    code.value = "";
  }
}
defineExpose({ open });
onBeforeUnmount(() => dialog.value?.close());
</script>
<template>
  <dialog ref="dialog" class="connect-dialog" aria-labelledby="merchant-connection-heading">
    <div class="modal-heading"><h2 id="merchant-connection-heading">连接我的商户</h2><button class="icon-button" aria-label="关闭商户连接" @click="dialog?.close()">×</button></div>
    <p>在运行商户服务的电脑上，用本机已配置的身份进入工作台。</p>
    <button class="primary" :disabled="busy" @click="connect()">{{busy ? '连接中…' : '连接本机商户'}}</button>
    <form @submit.prevent="connect(true)">
      <label for="workbench-pair-code">使用配对码</label>
      <p>从其他设备访问时，在商户服务的电脑上运行 <code>pnpm workbench:pair</code> 获取一次性配对码。</p>
      <div><input id="workbench-pair-code" v-model="code" type="password" autocomplete="off" maxlength="256" placeholder="输入配对码"><button :disabled="busy || !code.trim()">配对</button></div>
    </form>
    <p v-if="error" class="error" role="alert">{{error}}</p>
  </dialog>
</template>
<style scoped>
.connect-dialog{width:min(440px,calc(100vw - 32px));padding:24px;border:1px solid var(--line);border-radius:16px;color:var(--text);background:white}
.connect-dialog::backdrop{background:#20203766}
.connect-dialog p{font-size:14px;line-height:1.65;color:var(--muted)}
.connect-dialog form{border-top:1px solid var(--line);padding-top:18px;margin-top:22px}
.connect-dialog form>div{display:flex;gap:8px}
.connect-dialog input{flex:1;min-width:0}
</style>
