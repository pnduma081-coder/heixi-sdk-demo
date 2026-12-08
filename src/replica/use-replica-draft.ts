import { computed, type Ref, ref } from "vue";
import { message } from "../api.ts";
import type {
  CommerceQuote,
  createCommerceWorkflow,
} from "../commerce-workflow.ts";
import {
  parseReplicaDraft,
  type ReplicaDraft,
  type ReplicaScript,
  replicaDraftReference,
} from "./replica-script.ts";
export function useReplicaDraft({
  flow,
  current,
  busy,
  error,
  notice,
  openQuote,
  refresh,
  clearResult,
}: {
  flow: ReturnType<typeof createCommerceWorkflow>;
  current: Ref<CommerceQuote | undefined>;
  busy: Ref<boolean>;
  error: Ref<string>;
  notice: Ref<string>;
  openQuote: () => void;
  refresh: () => void;
  clearResult: () => void;
}) {
  const draft = ref<ReplicaDraft>();
  const savedScript = ref("");
  const renderPending = ref(false);
  let renderRequestId: string = crypto.randomUUID();
  const draftDirty = computed(
    () =>
      !!draft.value && JSON.stringify(draft.value.script) !== savedScript.value,
  );
  function installDraft(value: unknown, expectedId?: string) {
    const parsed = parseReplicaDraft(value);
    if (expectedId && parsed.id !== expectedId)
      throw new Error("平台稿件与当前记录不一致。");
    draft.value = parsed;
    savedScript.value = JSON.stringify(draft.value.script);
    renderPending.value = draft.value.status === "SUBMITTED";
    renderRequestId = crypto.randomUUID();
  }
  function editDraft(value: ReplicaScript) {
    if (
      !draft.value ||
      busy.value ||
      renderPending.value ||
      draft.value.status !== "DRAFT"
    )
      return;
    draft.value.script = value;
    if (current.value?.path === "drafts/{id}/videos/quote")
      current.value = undefined;
    renderRequestId = crypto.randomUUID();
  }
  async function saveReviewedDraft() {
    if (!draft.value || !draftDirty.value) return;
    const previous = replicaDraftReference(draft.value);
    const saved = parseReplicaDraft(
      await flow.update("drafts/{id}", {
        ...previous,
        script: draft.value.script,
      }),
    );
    if (
      saved.id !== previous.id ||
      saved.version < Number(previous.version) ||
      saved.status !== "DRAFT"
    )
      throw new Error("平台未返回本稿的最新保存版本，请重新读取原稿。");
    installDraft(saved, String(previous.id));
  }
  async function saveScript() {
    if (busy.value || renderPending.value || draft.value?.status !== "DRAFT")
      return;
    busy.value = true;
    error.value = "";
    try {
      await saveReviewedDraft();
      notice.value = "剧本修改已保存。";
    } catch (cause) {
      error.value = message(cause);
    } finally {
      busy.value = false;
    }
  }
  async function quoteReviewedVideo() {
    if (busy.value || renderPending.value || draft.value?.status !== "DRAFT")
      return;
    busy.value = true;
    error.value = "";
    try {
      await saveReviewedDraft();
      if (!draft.value) return;
      if (
        current.value?.path !== "drafts/{id}/videos/quote" ||
        Date.parse(current.value.expiresAt) <= Date.now()
      ) {
        if (current.value?.path === "drafts/{id}/videos/quote")
          renderRequestId = crypto.randomUUID();
        current.value = await flow.quote(
          "drafts/{id}/videos/quote",
          replicaDraftReference(draft.value),
          renderRequestId,
        );
      }
      openQuote();
    } catch (cause) {
      error.value = message(cause);
    } finally {
      busy.value = false;
    }
  }
  let copyAttempt: { source: string; copyId: string } | undefined;
  async function copyDraft() {
    if (busy.value || draft.value?.status !== "SUBMITTED") return;
    busy.value = true;
    error.value = "";
    try {
      const source = JSON.stringify(replicaDraftReference(draft.value));
      if (copyAttempt?.source !== source)
        copyAttempt = { source, copyId: crypto.randomUUID() };
      const sourceOperationId = draft.value.sourceOperationId;
      const copied = parseReplicaDraft(
        await flow.write("drafts/{id}/copy", {
          ...replicaDraftReference(draft.value),
          copyId: copyAttempt.copyId,
        }),
      );
      if (
        copied.status !== "DRAFT" ||
        copied.sourceOperationId !== sourceOperationId
      )
        throw new Error("平台副本与原稿不一致，请用原编号重试。");
      installDraft(copied, copyAttempt.copyId);
      copyAttempt = undefined;
      current.value = undefined;
      clearResult();
      notice.value = "已建立免费副本。编辑后重新获取制作报价。";
      refresh();
    } catch (cause) {
      error.value = message(cause);
    } finally {
      busy.value = false;
    }
  }

  function clearDraft() {
    draft.value = undefined;
    savedScript.value = "";
    renderPending.value = false;
    renderRequestId = crypto.randomUUID();
  }
  return {
    draft,
    renderPending,
    draftDirty,
    installDraft,
    editDraft,
    saveScript,
    quoteReviewedVideo,
    copyDraft,
    clearDraft,
  };
}
