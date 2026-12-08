import assert from "node:assert/strict";
import test from "node:test";
import { parseReplicaDraft } from "../src/replica/replica-script.ts";
import {
  type ReplicaEditorDraft,
  replicaActionRows,
  replicaScriptForm,
  replicaScriptFromForm,
} from "../src/replica/replica-script-text.ts";

function fixture(): ReplicaEditorDraft {
  return {
    modelAudio: true,
    replaceSpeech: false,
    sceneCuts: [{ shotId: "shot-1", time: 1.5 }],
    script: {
      narration: "轻快的背景音乐",
      shots: [
        {
          id: "shot-1",
          start: 0,
          end: 4,
          picture: "桌上的青绿色杯子",
          action:
            "0 – 1.5 秒：镜头推近杯柄\n1.5秒切换画面\n1.5–4秒：人物拿起杯子",
          camera: "缓慢推近",
          dialogue: "带上杯子，出发吧。",
        },
      ],
    },
  };
}

test("只读打开或未修改稿件保持原文字节与镜头时间", () => {
  const draft = fixture();
  assert.deepEqual(
    replicaScriptFromForm(replicaScriptForm(draft), draft),
    draft.script,
  );
});

test("动作分句仅编辑文字，切换点在同一时刻排在动作前", () => {
  const draft = fixture();
  const form = replicaScriptForm(draft);
  assert.equal(form.shots[0].beats?.length, 2);
  assert(form.shots[0].beats);
  form.shots[0].beats[1].text = "人物握住黄柄，再拿起杯子";
  const result = replicaScriptFromForm(form, draft);
  assert.equal(
    result.shots[0].action,
    "0–1.5秒：镜头推近杯柄\n1.5秒切换画面\n1.5–4秒：人物握住黄柄，再拿起杯子",
  );
  assert.equal(result.shots[0].start, 0);
  assert.equal(result.shots[0].end, 4);
  assert.deepEqual(
    replicaActionRows(form.shots[0]).map((row) => [row.time, row.order]),
    [
      [0, 1],
      [1.5, 0],
      [1.5, 1],
    ],
  );
});

test("去掉场景切换并保存后仍能按原候选恢复，不增加新切换时刻", () => {
  const draft = fixture();
  const form = replicaScriptForm(draft);
  form.shots[0].cuts[0].keep = false;
  const saved = replicaScriptFromForm(form, draft);
  assert(!saved.shots[0].action.includes("切换画面"));
  const reloaded = { ...draft, script: saved };
  const editing = replicaScriptForm(reloaded);
  assert.deepEqual(editing.shots[0].cuts, [{ time: 1.5, keep: false }]);
  editing.shots[0].cuts[0].keep = true;
  assert(
    replicaScriptFromForm(editing, reloaded).shots[0].action.includes(
      "1.5秒切换画面",
    ),
  );
});

test("空动作和拼接后超长动作均拒绝，不能用上一份有效稿替代当前修改", () => {
  const draft = fixture();
  const empty = replicaScriptForm(draft);
  assert(empty.shots[0].beats);
  empty.shots[0].beats[0].text = "";
  assert.throws(() => replicaScriptFromForm(empty, draft), /动作不能为空/);
  const long = replicaScriptForm(draft);
  assert(long.shots[0].beats);
  long.shots[0].beats[0].text = "字".repeat(2000);
  long.shots[0].beats[1].text = "字".repeat(2000);
  assert.throws(() => replicaScriptFromForm(long, draft), /动作太长/);
});

test("旧自由文字动作保持可编辑，原音稿的口播始终只读", () => {
  const draft = fixture();
  draft.modelAudio = false;
  draft.script.narration = "原片不可改的对白";
  draft.script.shots[0].action = "人物先拿起杯子，再离开房间";
  delete draft.script.shots[0].dialogue;
  draft.sceneCuts = [];
  const form = replicaScriptForm(draft);
  assert.equal(form.shots[0].beats, null);
  form.narration = "不能覆盖的改写";
  form.shots[0].action = "人物握住杯柄，随后离开房间";
  const result = replicaScriptFromForm(form, draft);
  assert.equal(result.narration, "原片不可改的对白");
  assert.equal(result.shots[0].action.trim(), "人物握住杯柄，随后离开房间");
  assert.equal(result.shots[0].dialogue, undefined);
});

test("新原生声画与旧配音稿遵循不同字数上限", () => {
  const draft = fixture();
  const native = replicaScriptForm(draft);
  native.narration = "声".repeat(501);
  assert.equal(replicaScriptFromForm(native, draft).narration.length, 501);
  draft.modelAudio = false;
  draft.replaceSpeech = true;
  assert.throws(() => replicaScriptFromForm(native, draft), /最多 500/);
  const visual = replicaScriptForm(fixture());
  visual.shots[0].picture = "图".repeat(4001);
  assert.throws(
    () => replicaScriptFromForm(visual, fixture()),
    /每项最多 4000/,
  );
});

test("镜头与动作分句的时间都不能在编辑转换时改变", () => {
  const draft = fixture();
  const frame = replicaScriptForm(draft);
  frame.shots[0].end = 5;
  assert.throws(() => replicaScriptFromForm(frame, draft), /时间范围/);
  const beat = replicaScriptForm(draft);
  assert(beat.shots[0].beats);
  beat.shots[0].beats[0].end = 2;
  assert.throws(() => replicaScriptFromForm(beat, draft), /时间固定/);
});

test("读取稿件保留切换候选及旧原音标志，旧回执缺字段沿原语义", () => {
  const draft = fixture();
  const row = {
    ...draft,
    id: "draft",
    version: 1,
    digest: "a".repeat(64),
    status: "DRAFT",
    duration: 4,
    sourceOperationId: "operation",
  };
  const parsed = parseReplicaDraft(row);
  assert.deepEqual(parsed.sceneCuts, draft.sceneCuts);
  assert.equal(parsed.replaceSpeech, false);
  const { sceneCuts: _cuts, replaceSpeech: _speech, ...legacy } = row;
  assert.deepEqual(parseReplicaDraft(legacy).sceneCuts, []);
  assert.equal(parseReplicaDraft(legacy).replaceSpeech, true);
  assert.throws(
    () =>
      parseReplicaDraft({
        ...row,
        sceneCuts: [{ shotId: "foreign", time: 2 }],
      }),
    /场景切换点/,
  );
});
