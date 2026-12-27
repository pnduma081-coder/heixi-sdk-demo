import {
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from "vue";
import type { JsonObject, RequestRecord, User } from "../../shared/types.ts";
import { api, message } from "../api.ts";
import { GenerationPoller, type PollingState } from "../generation-poller.ts";

export type StudioProps = {
  user: User;
  ready: boolean;
  requests: RequestRecord[];
  debug?: boolean;
  quoteOnly?: boolean;
};
export function useQuoteExpiry(expiresAt: () => unknown) {
  const expired = ref(false);
  watch(
    expiresAt,
    (value, _, onCleanup) => {
      const remaining = Date.parse(String(value)) - Date.now();
      expired.value = !(remaining > 0);
      if (expired.value) return;
      const timer = setTimeout(() => {
        expired.value = true;
      }, remaining);
      onCleanup(() => clearTimeout(timer));
    },
    { immediate: true },
  );
  return expired;
}
export function useStudio(user: User, refresh: () => void) {
  const lifetime = new AbortController();
  const resultPanel = ref<HTMLElement>();
  const alert = ref<HTMLElement>();
  function revealResult() {
    void nextTick(() => resultPanel.value?.scrollIntoView({ block: "start" }));
  }
  const busy = ref(false),
    error = ref(""),
    response = shallowRef<unknown>(),
    polling = ref<PollingState>("idle");
  const signal = lifetime.signal;
  async function call<T = JsonObject>(
    operation: string,
    params: JsonObject = {},
    abort = signal,
  ) {
    const data = await api<T>("/api/call", {
      body: { operation, params },
      userId: user.id,
      signal: abort,
    });
    abort.throwIfAborted();
    response.value = data;
    return data;
  }
  async function run(work: () => Promise<void>, write = false) {
    if (busy.value) return;
    busy.value = true;
    error.value = "";
    try {
      await work();
    } catch (cause) {
      if (!signal.aborted) {
        error.value = message(cause);
        void nextTick(() => alert.value?.scrollIntoView({ block: "nearest" }));
      }
    } finally {
      busy.value = false;
      if (write && !signal.aborted) refresh();
    }
  }
  function track<T>(
    read: (key: string, signal: AbortSignal) => Promise<T>,
    apply: (value: T) => boolean,
  ) {
    const poller = new GenerationPoller<T>({
      read,
      apply,
      hidden: () => document.hidden,
      error: (cause) => {
        error.value = message(cause);
      },
      state: (state) => {
        polling.value = state;
      },
    });
    const visibility = () => poller.visibilityChanged();
    onMounted(() => document.addEventListener("visibilitychange", visibility));
    onBeforeUnmount(() => {
      poller.dispose();
      document.removeEventListener("visibilitychange", visibility);
    });
    return poller;
  }
  onBeforeUnmount(() => lifetime.abort());
  return {
    resultPanel,
    alert,
    revealResult,
    call,
    run,
    track,
    signal,
    busy,
    error,
    response,
    polling,
  };
}
export const states: Record<string, string> = {
  QUOTED: "已报价",
  ACCEPTED: "已受理",
  PREPARING: "准备中",
  HANDED_OFF: "已进入生成队列",
  QUEUED: "排队中",
  RUNNING: "生成中",
  COMPLETED: "已完成",
  SUCCEEDED: "生成成功",
  PARTIAL: "部分交付",
  FAILED: "生成失败",
  REFUND_PENDING: "退款中",
  PENDING: "处理中",
  MANUAL_REVIEW: "待人工核对",
  RECONCILIATION_REQUIRED: "待核对",
  REFUNDED: "已退款",
  PARTIAL_REFUND: "部分退款",
  CHARGED: "已扣费",
  NONE: "无",
};
export function download(url: string, name: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
}
