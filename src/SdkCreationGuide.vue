<script setup lang="ts">
import { computed, ref } from "vue";
import { sdkDocs } from "../shared/sdk-release.ts";
import Icon from "./AppIcon.vue";

const props = defineProps<{ page: string; title: string }>();
type Guide = {
  apiSection: string;
  steps: [title: string, detail: string][];
  tip: string;
};

const exact: Guide = {
  apiSection: "replica-actions",
  steps: [
    [
      "上传原片和商品图",
      "选「1:1 复刻」，填商品名、选清晰度。要换人时再加模特图。",
    ],
    [
      "选择声音",
      "多人对白建议保留默认原声。换声时打开「替换口播」并选音色，识别出每句的起止时间后，点「编辑」逐句修改。",
    ],
    [
      "点「分析原片并查看报价」",
      "分析与制作分两次报价。每次都要宿主批准、嵌入页确认，0 算力也一样。分析完成不会自动开拍。",
    ],
    [
      "核对报价并确认制作",
      "核对出图、参考视频输入和输出费用，出图可为 0 张。点上箭头确认后，在原记录查看进度和成片。",
    ],
  ],
  tip: "在创作记录中打开原分析，核对中栏报价，再点右下角算力旁的圆形上箭头。无需重新分析。",
};
const similar: Guide = {
  apiSection: "replica-actions",
  steps: [
    [
      "点「解析并生成剧本」",
      "选「爆款复刻」，上传参考视频和替换图。剧本解析为 0 算力，仍需宿主批准、嵌入页确认。",
    ],
    [
      "点「修改剧本」",
      "有发言时段的镜头可逐句改说话人、位置、对象和台词。保留原时间和顺序，清空一句只去掉这句台词。其他镜头按整镜修改。",
    ],
    [
      "点「保存修改」",
      "等保存完成，再核对最新稿件的画面、声音要求和制作明细。保存不会开拍。",
    ],
    [
      "点「确认制作」",
      "制作报价需要单独批准和确认。开拍后回到原记录看进度和成片。",
    ],
  ],
  tip: "报价没显示时，按页面提示点「重新读取报价」。已提交的稿件可从记录查看，要另做一版时按提示复制。",
};
const guides: Partial<Record<string, Guide>> = {
  "video:VIRAL_REPLICATION": exact,
  "video:COMMERCE_REPLACEMENT": {
    apiSection: "replacement",
    steps: [
      [
        "上传原片，选择替换目标",
        "只换人就放一张模特图，只换商品就放商品图，最多三张，首张定款。两类图都放时默认同时替换。",
      ],
      ["写清要保留的内容", "例如「保留原视频中的人物，只替换手中的杯子」。"],
      [
        "核对整单报价再生成",
        "选择可用模型，核对时长、比例、清晰度和总算力。生成后在原记录查看进度和成片。",
      ],
    ],
    tip: "素材分析费按单计入总额，0 算力时免费。宿主只批准一次整单报价，无需另行批准分析。",
  },
  "video:SHORT_DRAMA_COMMERCE": {
    apiSection: "drama-steps",
    steps: [
      [
        "准备商品和剧本",
        "按顺序上传商品图，填写卖点和受众。可以自填剧本，也可以确认报价后让 AI 写剧本。",
      ],
      [
        "检查并保存修改",
        "核对角色、谁问谁答，以及相邻片段的服装和动作能否接上。等待最新修改保存完成。",
      ],
      [
        "点「生成视频」",
        "选择清晰度和画幅，核对成片报价后确认。AI 剧本和成片需要分别批准。",
      ],
    ],
    tip: "定妆、分段和拼接都在同一成片单内继续。处理过程中查看原单进度，无需单独重发片段。",
  },
  music_studio: {
    apiSection: "music-studio",
    steps: [
      [
        "选择版本与模式",
        "查看 V6 标准版或 V6 Mini 的每次售价，选用已开通的版本，再选人声歌曲或纯音乐。",
      ],
      [
        "填写创作要求",
        "描述曲风、情绪或主奏乐器。人声歌曲可自动作词或自填歌词，自动作词时由平台决定时长。",
      ],
      [
        "确认报价，试听曲目",
        "核对本次算力后确认生成。完成后逐首试听，下载需要的曲目。",
      ],
    ],
    tip: "一次可生成多首，交付一首或多首都按次计费。试听无需重新提交，全部失败按原单退款。",
  },
};

const docs = sdkDocs("0.6.0");
const dialog = ref<HTMLDialogElement>();
const showSimilar = ref(false);
function openGuide() {
  dialog.value?.showModal();
  // 上次可能滚动到了接入说明，再次打开先显示操作步骤和模式切换。
  dialog.value?.scrollTo(0, 0);
}
const replica = computed(() => props.page === "video:VIRAL_REPLICATION");
const guide = computed(() =>
  replica.value && showSimilar.value ? similar : guides[props.page],
);
</script>

<template>
  <template v-if="guide">
    <button type="button" class="guide-trigger" aria-haspopup="dialog" @click="openGuide">
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
        <circle cx="12" cy="12" r="9.5"/>
        <path d="M9 9a3 3 0 1 1 5 2.2c-1.4 1.1-2 1.5-2 2.8m0 3h.01"/>
      </svg>
      操作指南
    </button>
    <dialog ref="dialog" class="creation-guide" aria-labelledby="guide-title" closedby="any">
      <header class="modal-heading">
        <h2 id="guide-title">{{ title }}操作指南</h2>
        <button type="button" class="icon-button" aria-label="关闭操作指南" @click="dialog?.close()"><Icon name="close"/></button>
      </header>
      <div class="guide-content">
        <div v-if="replica" role="group" aria-label="选择复刻模式查看步骤" class="guide-modes">
          <button type="button" :aria-pressed="!showSimilar" @click="showSimilar=false">1:1 复刻</button>
          <button type="button" :aria-pressed="showSimilar" @click="showSimilar=true">爆款复刻（同款）</button>
        </div>
        <div v-if="guide===exact" class="guide-tip pending-tip">
          <svg aria-hidden="true" width="28" height="28" viewBox="0 0 28 28">
            <circle cx="14" cy="14" r="14" fill="var(--accent)"/>
            <path d="M14 20V8m-5 5 5-5 5 5" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <div><h3>停在「待确认制作」？</h3>{{ guide.tip }}</div>
        </div>
        <ol>
          <li v-for="[label,detail] in guide.steps" :key="label">
            <h3>{{ label }}</h3>
            <p>{{ detail }}</p>
          </li>
        </ol>
        <p v-if="guide!==exact" class="guide-tip">{{ guide.tip }}</p>
        <p class="recovery">断线或超时先查原单。已受理或退款中，请等待结果，避免重复提交。</p>
        <details>
          <summary>商户接入说明</summary>
          <p>嵌入页负责报价和确认。宿主按每次回调的顶层 <code>quoteId</code> 核对本次报价。若有 <code>featureConfirmation</code>，按其中的操作编号和版本、摘要批准。0 算力也要返回 <code>approvalId</code>。请勿再从 Open API 提交同一笔操作。</p>
          <p v-if="replica">1:1 复刻的逐句口播编辑仅在官方嵌入页提供。自建 Open API 页面用 <code>audio.script</code> 提交整稿。同款的分时对白在剧本中修改。</p>
          <div class="actions">
            <a :href="docs.sdkDocsUrl + '#video-walkthrough'" target="_blank" rel="noopener noreferrer">SDK 页面操作</a>
            <a :href="docs.apiDocsUrl + '#' + guide.apiSection" target="_blank" rel="noopener noreferrer">Open API 调用步骤</a>
          </div>
        </details>
      </div>
    </dialog>
  </template>
</template>

<style scoped>
.guide-trigger {
  min-height: 32px;
  padding: 6px 10px;
  gap: 5px;
  color: #554ac8;
  background: #eeecff;
  border-color: transparent;
  font-size: 12px;
  font-weight: 550;
}
.creation-guide {
  width: min(540px, calc(100vw - 24px));
  max-width: none;
  max-height: min(90dvh, 780px);
  padding: 0;
  border: 0;
  border-radius: 16px;
  color: inherit;
  background: #fff;
  white-space: normal;
  box-shadow: 0 18px 65px #17194133;
  overscroll-behavior: contain;
}
.creation-guide::backdrop { background: #20203766; }
.modal-heading {
  position: sticky;
  top: 0;
  background: white;
  margin: 0;
  padding: 14px 18px 14px 24px;
  border-bottom: 1px solid var(--line);
}
.guide-content { padding: 20px 24px 24px; }
.guide-modes {
  display: flex;
  padding: 4px;
  margin-bottom: 20px;
  background: #f2f3f7;
  border-radius: 10px;
}
.guide-modes button {
  flex: 1;
  padding: 6px;
  font-size: 13px;
  background: transparent;
  border: 0;
}
.guide-modes [aria-pressed="true"] {
  color: #554ac8;
  background: white;
  font-weight: 600;
  box-shadow: 0 1px 4px #1719411a;
}
ol { margin: 0; padding-left: 1.5em; }
li { padding-left: 4px; margin-bottom: 16px; }
li::marker { color: var(--accent); font-weight: 650; }
h3 { margin-bottom: 4px; font-size: 14px; }
p { margin-bottom: 0; color: #585d70; font-size: 13px; }
.guide-tip {
  padding: 12px 14px;
  border-radius: 10px;
  color: #433b9c;
  background: #f3f1ff;
}
.pending-tip {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  margin-bottom: 18px;
  font-size: 13px;
  line-height: 1.6;
}
.pending-tip svg { flex: none; }
.recovery { margin-top: 12px; }
details {
  margin-top: 16px;
  border-top: 1px solid var(--line);
  padding-top: 14px;
  font-size: 13px;
}
summary { cursor: pointer; color: var(--accent); font-weight: 550; }
details p, details .actions { margin-top: 10px; }
@media (max-width: 760px) {
  .guide-content { padding: 16px; }
  .modal-heading { padding: 10px 10px 10px 16px; }
  .guide-trigger { padding: 2px 4px; font-size: 12px; min-height: 28px; }
  .guide-trigger svg { display: none; }
}
</style>
