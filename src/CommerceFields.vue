<script setup lang="ts">
import { computed } from "vue";
import {
  type CommerceAction,
  exactAnalysisPath,
  exactProductionPath,
  isReplicaScriptQuote,
} from "../shared/commerce.ts";
import type { JsonObject } from "../shared/types.ts";
import { asObject } from "./api-test.ts";

const props = defineProps<{
  modelValue: string;
  action: CommerceAction;
  disabled: boolean;
  modes: JsonObject[];
  specs: JsonObject;
  voices: JsonObject[];
  templates: JsonObject[];
}>();
const emit = defineEmits<{ "update:modelValue": [value: string] }>();
type Field = {
  key: string;
  path: (string | number)[];
  label: string;
  value: string | number | boolean;
};
const input = computed(
  () => JSON.parse(props.modelValue || "{}") as JsonObject,
);
const labels: Record<string, string> = {
  mode: "复刻方式",
  resolution: "清晰度",
  ratio: "视频比例",
  aspectRatio: "视频比例",
  requirements: "画面要求",
  replaceSpeech: "替换口播",
  voiceGender: "配音声音（旧请求兼容）",
  position: "字幕位置",
  source: "原口播文案",
  gender: "受众性别",
  tags: "人群标签",
  visualStyle: "画面风格",
  characterStyle: "人物风格",
  script: "口播文案",
  removeOriginal: "消除原字幕",
  generateNew: "生成新口播字幕",
  from: "原片中的商品或人物",
  to: "替换成",
  kind: "替换类型",
  sourceAssetId: "参考视频编号",
  imageAssetId: "替换图编号",
  assetId: "人物图编号",
  assetIds: "商品图编号",
  productName: "商品名称",
  sellingPoints: "商品卖点",
  ageGroup: "目标年龄段",
  storyStyle: "剧情风格",
  durationSeconds: "成片时长（秒）",
  version: "当前稿件版本",
  revision: "当前创作版本",
  draftVersion: "稿件版本",
  digest: "稿件摘要（按原稿返回）",
  copyId: "副本编号（新的 UUID）",
  scriptText: "剧本正文",
  reviewId: "人物审核操作编号",
  subjectKind: "形象类型",
  accepted: "我有权使用该形象并同意本次授权",
  styleId: "口播模板",
  prompt: "创作要求",
  text: "口播文案",
  voiceId: "配音音色",
  consentId: "人物授权编号",
  speechId: "配音操作编号",
};
const idLabel = computed(() =>
  props.action.path.startsWith("presets/")
    ? "系统音色"
    : props.action.path === exactProductionPath
      ? "分析操作编号"
      : props.action.path.includes("creations/")
        ? "创作编号"
        : props.action.path.startsWith("drafts/")
          ? "稿件编号"
          : "操作编号",
);
const fields = computed(() => {
  const list: Field[] = [];
  function collect(obj: object, path: (string | number)[]) {
    for (const [k, v] of Object.entries(obj)) {
      if (
        [
          "clientRequestId",
          "recipe",
          "statementVersion",
          "__proto__",
          "constructor",
          "prototype",
        ].includes(k)
      )
        continue;
      const next = [...path, Array.isArray(obj) ? Number(k) : k];
      if (
        k === "tags" &&
        Array.isArray(v) &&
        props.action.tool === "short-drama"
      ) {
        for (let index = 0; index < 3; index++)
          list.push({
            key: "tags",
            path: [...next, index],
            value: typeof v[index] === "string" ? v[index] : "",
            label: `人群标签 ${index + 1}（选填，最多10字）`,
          });
        continue;
      }
      if (v !== null && typeof v === "object") {
        collect(v, next);
        continue;
      }
      if (
        typeof v !== "string" &&
        typeof v !== "boolean" &&
        typeof v !== "number"
      )
        continue;
      const key = Array.isArray(obj) ? String(path.at(-1)) : k;
      list.push({
        key,
        path: next,
        value: v,
        label: key === "id" ? idLabel.value : (labels[key] ?? key),
      });
    }
  }
  collect(input.value, []);
  if (
    props.action.tool === "viral-replication" &&
    (props.action.path === "quote" || props.action.path === exactAnalysisPath)
  ) {
    const audio = asObject(input.value.audio);
    // 旧单省略开关时按原来的替换行为展示，只有亲自修改开关才写入 JSON。
    if (!("replaceSpeech" in audio))
      list.push({
        key: "replaceSpeech",
        path: ["audio", "replaceSpeech"],
        value: true,
        label: labels.replaceSpeech,
      });
    if (audio.replaceSpeech !== false && !("voiceId" in audio))
      list.push({
        key: "voiceId",
        path: ["audio", "voiceId"],
        value: "",
        label: labels.voiceId,
      });
    const subtitles = asObject(input.value.subtitles);
    if (
      audio.replaceSpeech !== false &&
      subtitles.removeOriginal === true &&
      subtitles.generateNew === true &&
      !("position" in subtitles)
    )
      list.push({
        key: "position",
        path: ["subtitles", "position"],
        value: "",
        label: labels.position,
      });
    if (audio.replaceSpeech === false)
      return list.filter(
        (f) =>
          ![
            "voiceGender",
            "voiceId",
            "script",
            "generateNew",
            "position",
          ].includes(f.key),
      );
  }
  return list.filter(
    (f) =>
      f.key !== "position" ||
      ((props.action.path === "quote" ||
        props.action.path === exactAnalysisPath) &&
        asObject(input.value.audio).replaceSpeech !== false &&
        asObject(input.value.subtitles).removeOriginal === true &&
        asObject(input.value.subtitles).generateNew === true),
  );
});
const materialKeys = new Set([
  "sourceAssetId",
  "assetId",
  "imageAssetId",
  "assetIds",
]);
const materials = computed(() =>
  fields.value.filter((f) => materialKeys.has(f.key)),
);
const businessFields = computed(() =>
  fields.value.filter((f) => !materialKeys.has(f.key)),
);
const modeInfo = computed(() =>
  props.modes.find((m) => m.mode === input.value.mode),
);
type Choice = { value: string; label: string };
const strings = (values: unknown): Choice[] =>
  Array.isArray(values)
    ? values
        .filter((v): v is string => typeof v === "string")
        .map((v) => ({ value: v, label: v }))
    : [];
function options(f: Field): Choice[] | undefined {
  if (f.key === "mode")
    return props.modes
      .filter((m) =>
        isReplicaScriptQuote(props.action.path)
          ? m.mode === "SIMILAR"
          : props.action.path === "quote" ||
              props.action.path === exactAnalysisPath
            ? m.mode === "EXACT" || m.mode === input.value.mode
            : true,
      )
      .map((m) => ({
        value: String(m.mode),
        label: m.mode === "EXACT" ? "1:1 复刻" : "同款复刻",
      }));
  if (f.key === "resolution")
    return strings(
      (props.action.tool === "viral-replication" ? modeInfo.value : props.specs)
        ?.resolutions,
    );
  if (f.key === "ratio") return strings(props.specs.ratios);
  if (f.key === "aspectRatio") return strings(["9:16", "3:4", "1:1", "16:9"]);
  if (f.key === "position")
    return [
      { value: "", label: "跟随原片" },
      { value: "BOTTOM", label: "底部" },
      { value: "LOWER_THIRD", label: "偏下" },
      { value: "CENTER", label: "居中" },
      { value: "TOP", label: "顶部" },
    ];
  if (f.key === "gender")
    return [
      { value: "ANY", label: "不限" },
      { value: "MALE", label: "男" },
      { value: "FEMALE", label: "女" },
    ];
  if (f.key === "voiceGender")
    return [
      { value: "RANDOM", label: "随机" },
      { value: "MALE", label: "男声" },
      { value: "FEMALE", label: "女声" },
    ];
  if (f.key === "ageGroup")
    return strings(["18-23", "24-30", "31-40", "41-49", "50+"]);
  if (f.key === "kind")
    return [
      { value: "PRODUCT", label: "商品" },
      { value: "MODEL", label: "模特" },
    ];
  if (f.key === "subjectKind")
    return [
      { value: "SYNTHETIC", label: "合成形象" },
      { value: "REAL_PERSON", label: "真人形象" },
    ];
  if (f.key === "styleId")
    return props.templates.map((t) => ({
      value: String(t.id),
      label: String(t.name),
    }));
  if (
    f.key === "voiceId" ||
    (f.key === "id" && props.action.path.startsWith("presets/"))
  ) {
    return props.voices
      .filter(
        (v) =>
          props.action.tool === "viral-replication" ||
          f.key !== "voiceId" ||
          v.status === "READY",
      )
      .map((v) => ({
        value: String(
          props.action.tool === "viral-replication" || f.key === "id"
            ? v.id
            : v.voiceId,
        ),
        label: String(v.name) + (f.key === "id" ? ` · ${v.status}` : ""),
      }));
  }
}
function update(f: Field, e: Event) {
  const el = e.target as HTMLInputElement;
  const value =
    typeof f.value === "boolean"
      ? el.checked
      : el.type === "number" && el.value !== ""
        ? el.valueAsNumber
        : el.value;
  const next = JSON.parse(props.modelValue);
  if (f.key === "replaceSpeech") next.audio ??= {};
  let node = next;
  for (const part of f.path.slice(0, -1)) node = node[part];
  node[f.path[f.path.length - 1]] = value;
  if (f.key === "tags")
    next.brief.audience.tags = next.brief.audience.tags
      .filter((tag: unknown) => typeof tag === "string" && tag.trim())
      .map((tag: string) => tag.trim());
  if (f.key === "replaceSpeech") {
    next.subtitles ??= { removeOriginal: true, generateNew: false };
    if (value === false) {
      delete next.audio.voiceGender;
      delete next.audio.voiceId;
      delete next.audio.script;
      next.subtitles.generateNew = false;
    } else {
      next.audio.voiceGender ??= "RANDOM";
      next.audio.voiceId ??= "";
      next.audio.script ??= "";
    }
  }
  if (f.key === "removeOriginal" && value === false)
    next.subtitles.generateNew = false;
  if (f.key === "position" && value === "") delete next.subtitles.position;
  if (
    next.subtitles &&
    (next.audio?.replaceSpeech === false ||
      next.subtitles.removeOriginal !== true ||
      next.subtitles.generateNew !== true)
  )
    delete next.subtitles.position;
  if (f.key === "mode") {
    const m = props.modes.find((m) => m.mode === value);
    next.recipe = value === "EXACT" ? "direct-edit" : "first-frame";
    const allowed = strings(asObject(m).resolutions);
    if (!allowed.some((o) => o.value === next.resolution))
      next.resolution = allowed[0]?.value ?? "";
  }
  if (f.key === "subjectKind") {
    next.statementVersion =
      value === "REAL_PERSON" ? "real-person-v1" : "synthetic-v1";
    next.accepted = false;
  }
  emit("update:modelValue", JSON.stringify(next, null, 2));
}
</script>
<template>
 <div v-if="businessFields.length" class="commerce-fields">
   <label v-for="f in businessFields" :key="f.path.join('.')" :class="{'commerce-field-wide':['prompt','requirements','scriptText','text','accepted','sellingPoints'].includes(f.key)}">
     <template v-if="typeof f.value==='boolean'"><span><input type="checkbox" :checked="f.value" :disabled="disabled || (f.key==='generateNew' && asObject(input.subtitles).removeOriginal===false)" @change="update(f,$event)" /> {{ f.label }}</span></template>
     <template v-else>
       <span>{{ f.label }}</span>
       <select v-if="options(f)" :value="f.value" :disabled="disabled" @change="update(f,$event)">
         <option v-if="f.key!=='position'" disabled value="">请选择</option><option v-for="o in options(f)" :key="o.value" :value="o.value">{{ o.label }}</option>
       </select>
       <textarea v-else-if="['text','requirements','script','scriptText','prompt','source'].includes(f.key)" :value="String(f.value)" :disabled="disabled" rows="3" @input="update(f,$event)" />
       <input v-else :type="['durationSeconds','draftVersion','version','revision'].includes(f.key)?'number':'text'" :value="f.value" :disabled="disabled" :maxlength="f.key==='tags'?10:undefined" @input="f.key!=='tags' && update(f,$event)" @change="f.key==='tags' && update(f,$event)" />
     </template>
   </label>
 </div>
 <details v-if="materials.length" class="commerce-material-ids"><summary>使用已有素材编号</summary>
   <div class="commerce-fields"><label v-for="f in materials" :key="f.path.join('.')"><span>{{ f.label }}</span><input :value="f.value" :disabled="disabled" @input="update(f,$event)" /></label></div>
 </details>
</template>

<style scoped>
.commerce-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr));
  gap: 16px;
  margin: 12px 0;
}
.commerce-fields label {
  display: grid;
  align-content: start;
  gap: 7px;
  min-width: 0;
  font-size: 13px;
}
.commerce-fields input:not([type="checkbox"]),
.commerce-fields select,
.commerce-fields textarea {
  width: 100%;
  min-width: 0;
  min-height: 36px;
  padding: 8px 10px;
  border: 1px solid #dfe2e9;
  border-radius: 7px;
  background: #fff;
  font: inherit;
}
.commerce-fields textarea {
  resize: vertical;
  min-height: 72px;
}
.commerce-field-wide {
  grid-column: 1 / -1;
}
.commerce-material-ids {
  margin: 14px 0;
  color: var(--muted);
}
</style>
