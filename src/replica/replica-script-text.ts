import type { ReplicaDraft, ReplicaScript } from "./replica-script.ts";

export type ReplicaEditorDraft = Pick<
  ReplicaDraft,
  | "script"
  | "modelAudio"
  | "replaceSpeech"
  | "sceneCuts"
  | "timedDialogueShotIds"
>;
type Draft = ReplicaEditorDraft;
const BEAT_LINE =
  /^(\d+(?:\.\d+)?)\s*[–—-]\s*(\d+(?:\.\d+)?)\s*秒[:：]\s*(\S.*)$/u;
const CUT_LINE = /^(\d+(?:\.\d+)?)\s*秒切换画面$/u;
const near = (a: number, b: number) => Math.abs(a - b) <= 0.0015;
export const replicaSeconds = (value: number) =>
  String(Number(value.toFixed(3)));
export const REPLICA_SCRIPT_LIMIT = 4000;

export type ReplicaBeatForm = { start: number; end: number; text: string };
export type ReplicaCutForm = { time: number; keep: boolean };
export type DialogueTurn = {
  time: string;
  speaker: string;
  presence: string;
  listener: string;
  text: string;
};
const role = /^[\p{L}\p{N}·、（）() -]{1,32}$/u;
const position = ["画内", "画外", "待确认"];
function validateTurn(turn: DialogueTurn) {
  if (
    !role.test(turn.speaker.trim()) ||
    !role.test(turn.listener.trim()) ||
    !position.includes(turn.presence)
  )
    throw new Error("说话人和对象各填 1–32 个字符，无法确认时填“待确认”。");
  if (/[\p{Cc}\p{Cf}\uD800-\uDFFF\u2028\u2029]/u.test(turn.text))
    throw new Error("一句台词只能写一行，删除台词可保留本句动作。");
}

// 只有平台明确列出的镜头才按行编辑。台词中的全角竖线仍属原文，时间部分保留原精度。
export function parseTurns(dialogue: string): DialogueTurn[] {
  if (!dialogue || dialogue.length > REPLICA_SCRIPT_LIMIT)
    throw new Error("分时对白不完整，请重新读取原稿。");
  return dialogue.split("\n").map((line) => {
    const [time, speaker, presence, listener, ...rest] = line.split("｜");
    const match = /^(\d{1,3}(?:\.\d{1,6})?)–(\d{1,3}(?:\.\d{1,6})?)秒$/u.exec(
      time,
    );
    if (
      !match ||
      Number(match[2]) > 60 ||
      Number(Number(match[1]).toFixed(3)) >=
        Number(Number(match[2]).toFixed(3)) ||
      !rest.length
    )
      throw new Error("发言时间或格式不完整，请重新读取原稿。");
    const turn = { time, speaker, presence, listener, text: rest.join("｜") };
    validateTurn(turn);
    return turn;
  });
}

function dialogueText(shot: ReplicaShotForm, initial: ReplicaShotForm) {
  if (!initial.turns && !shot.turns) return shot.dialogue;
  if (
    !shot.turns ||
    !initial.turns ||
    shot.turns.length !== initial.turns.length ||
    shot.dialogue !== initial.dialogue
  )
    throw new Error("请保留原来的发言行数、时间和顺序。");
  const originalLines = initial.dialogue.split("\n");
  return shot.turns
    .map((turn, i) => {
      const original = initial.turns?.[i];
      if (turn.time !== original?.time)
        throw new Error("不能更改原片的发言时段。");
      validateTurn(turn);
      if (JSON.stringify(original) === JSON.stringify(turn))
        return originalLines[i];
      return [
        turn.time,
        turn.speaker.trim(),
        turn.presence,
        turn.listener.trim(),
        turn.text.trim(),
      ].join("｜");
    })
    .join("\n");
}

export type ReplicaShotForm = {
  id: string;
  start: number;
  end: number;
  picture: string;
  camera: string;
  dialogue: string;
  turns?: DialogueTurn[];
  /** 按时间分句的动作；旧稿或已改成自由文字的动作没有分句，整段在 action。 */
  beats: ReplicaBeatForm[] | null;
  action: string;
  cuts: ReplicaCutForm[];
};
export type ReplicaScriptForm = { narration: string; shots: ReplicaShotForm[] };

function timeline(action: string, shot: { start: number; end: number }) {
  const cuts: number[] = [];
  const beats: ReplicaBeatForm[] = [];
  const rest: string[] = [];
  let timed = true;
  for (const raw of action.split("\n")) {
    const line = raw.trim();
    const cut = CUT_LINE.exec(line);
    if (cut) {
      cuts.push(Number(cut[1]));
      continue;
    }
    rest.push(raw);
    if (!line) continue;
    const beat = BEAT_LINE.exec(line);
    if (!beat) timed = false;
    else
      beats.push({
        start: Number(beat[1]),
        end: Number(beat[2]),
        text: beat[3].trim(),
      });
  }
  timed =
    timed &&
    beats.length > 0 &&
    near(beats[0].start, shot.start) &&
    near(beats[beats.length - 1].end, shot.end) &&
    beats.every(
      (beat, index) =>
        beat.end > beat.start &&
        (!index || near(beat.start, beats[index - 1].end)),
    );
  return { cuts, beats: timed ? beats : null, text: rest.join("\n") };
}

/**
 * 分镜编辑表单（用户 2026-12-04“改编辑器”）：每镜一张卡，时间段和每句动作的时间不能改，
 * “X秒切换画面”只能保留或去掉。整段文本框里删掉一行时间就会让整份剧本存不上，所以拆开。
 */
export function replicaScriptForm(draft: Draft): ReplicaScriptForm {
  return {
    narration: draft.script.narration,
    shots: draft.script.shots.map((shot) => {
      const parsed = timeline(shot.action, shot);
      // 去掉后保存的切换点不在稿件文字里，按服务端给的初稿切换点列出来，才能再打开。
      const known = (draft.sceneCuts ?? [])
        .filter((cut) => cut.shotId === shot.id)
        .map((cut) => cut.time);
      const times = [
        ...known,
        ...parsed.cuts.filter((time) => !known.some((k) => near(k, time))),
      ].sort((a, b) => a - b);
      return {
        id: shot.id,
        start: shot.start,
        end: shot.end,
        picture: shot.picture,
        camera: shot.camera,
        dialogue: shot.dialogue ?? "",
        ...(draft.modelAudio && draft.timedDialogueShotIds?.includes(shot.id)
          ? { turns: parseTurns(shot.dialogue ?? "") }
          : {}),
        beats: parsed.beats,
        action: parsed.beats ? "" : parsed.text,
        cuts: times.map((time) => ({
          time,
          keep: parsed.cuts.some((cut) => near(cut, time)),
        })),
      };
    }),
  };
}

/** 一镜内按时间排好的动作句和切换点；同一时刻切换点在前，与剧本文字的行序一致。 */
export function replicaActionRows(shot: ReplicaShotForm) {
  return [
    ...shot.cuts.map((cut) => ({ time: cut.time, order: 0, cut, beat: null })),
    ...(shot.beats ?? []).map((beat) => ({
      time: beat.start,
      order: 1,
      cut: null,
      beat,
    })),
  ].sort((a, b) => a.time - b.time || a.order - b.order);
}

function actionText(shot: ReplicaShotForm) {
  if (shot.beats)
    return replicaActionRows(shot)
      .filter((row) => row.beat || row.cut?.keep)
      .map((row) =>
        row.beat
          ? `${replicaSeconds(row.beat.start)}–${replicaSeconds(row.beat.end)}秒：${row.beat.text.replace(/\s*\n\s*/gu, " ").trim()}`
          : `${replicaSeconds(row.time)}秒切换画面`,
      )
      .join("\n");
  return [
    shot.action,
    ...shot.cuts
      .filter((cut) => cut.keep)
      .map((cut) => `${replicaSeconds(cut.time)}秒切换画面`),
  ].join("\n");
}

export function replicaScriptFromForm(
  form: ReplicaScriptForm,
  draft: Draft,
): ReplicaScript {
  const initial = replicaScriptForm(draft);
  const narrationLimit = draft.modelAudio ? REPLICA_SCRIPT_LIMIT : 500;
  if (
    (draft.modelAudio || draft.replaceSpeech) &&
    form.narration.length > narrationLimit
  )
    throw new Error(`声音文案最多 ${narrationLimit} 字。`);
  if (form.shots.length !== draft.script.shots.length)
    throw new Error("请保持原稿镜头数量与时间范围。");
  return {
    narration:
      draft.modelAudio || draft.replaceSpeech
        ? form.narration
        : draft.script.narration,
    shots: draft.script.shots.map((source, index) => {
      const shot = form.shots[index];
      if (
        !shot ||
        shot.id !== source.id ||
        shot.start !== source.start ||
        shot.end !== source.end
      )
        throw new Error("请保持原稿镜头身份与时间范围。");
      const previous = initial.shots[index];
      const originalBeats = previous.beats;
      const dialogue = dialogueText(shot, previous);
      if (
        originalBeats &&
        (!shot.beats ||
          shot.beats.length !== originalBeats.length ||
          shot.beats.some(
            (beat, i) =>
              beat.start !== originalBeats[i].start ||
              beat.end !== originalBeats[i].end,
          ))
      )
        throw new Error("每句动作的时间固定，只能修改文字。");
      // 没动过的镜头原样交回，不因为重新拼行改掉原稿的写法。
      if (JSON.stringify(shot) === JSON.stringify(previous))
        return { ...source };
      const name = `第 ${index + 1} 镜`;
      if (
        [
          shot.picture,
          shot.camera,
          ...(draft.modelAudio ? [dialogue] : []),
        ].some((value) => value.length > REPLICA_SCRIPT_LIMIT)
      )
        throw new Error(
          `${name}的画面、运镜与对白每项最多 ${REPLICA_SCRIPT_LIMIT} 字。`,
        );
      if (!shot.picture.trim()) throw new Error(`${name}的画面不能为空。`);
      const blank = shot.beats?.find((beat) => !beat.text.trim());
      if (blank)
        throw new Error(
          `${name} ${replicaSeconds(blank.start)}–${replicaSeconds(blank.end)} 秒的动作不能为空。`,
        );
      if (!shot.beats && !shot.action.trim())
        throw new Error(`${name}的动作不能为空。`);
      // 只改对白或画面时，动作里的时间精度、标点和分行保持原样。
      const action =
        shot.action === previous.action &&
        JSON.stringify(shot.beats) === JSON.stringify(previous.beats) &&
        JSON.stringify(shot.cuts) === JSON.stringify(previous.cuts)
          ? source.action
          : actionText(shot);
      if (action.length > REPLICA_SCRIPT_LIMIT)
        throw new Error(
          `${name}的动作太长，请精简到 ${REPLICA_SCRIPT_LIMIT} 字以内。`,
        );
      return {
        id: source.id,
        start: source.start,
        end: source.end,
        picture: shot.picture,
        action,
        camera: shot.camera,
        ...(draft.modelAudio ? { dialogue } : {}),
      };
    }),
  };
}
