import type { MusicWork, VideoAcceptance } from "../shared/studio.ts";
import {
  instruments,
  musicError,
  replacementModels,
} from "../shared/studio.ts";
import type { JsonObject, User } from "../shared/types.ts";
import { frozenOperation } from "./commerce.ts";
import { AppError, BusinessError, object, string, uuid } from "./errors.ts";
import type { MerchantClient } from "./merchant.ts";
import type { Operations } from "./operations.ts";
import { saleQuote } from "./sale-ledger.ts";
import { digest } from "./store.ts";
import { parseStudio } from "./studio-contract.ts";

function mismatch(
  message = "原单、身份或报价已变化，请核对原单后重新报价",
): never {
  throw new BusinessError("QUOTE_MISMATCH", message);
}
function only(value: JsonObject, keys: string[]) {
  if (Object.keys(value).some((k) => !keys.includes(k)))
    throw new AppError(400, "请求包含未支持的参数");
}
function uuid4(value: unknown) {
  const id = uuid(value);
  if (id[14] !== "4") throw new AppError(400, "请使用 UUID v4");
  return id;
}
function replacementInput(body: JsonObject, actor: string) {
  parseStudio.videoInput({ ...body, externalUserId: actor });
  only(body, [
    "clientRequestId",
    "workflowType",
    "modelId",
    "parameterSchemaVersion",
    "platform",
    "contentLanguage",
    "language",
    "prompt",
    "ratio",
    "resolution",
    "duration",
    "materials",
  ]);
  if (
    body.workflowType !== "COMMERCE_REPLACEMENT" ||
    typeof body.prompt !== "string" ||
    body.prompt.length > 25000 ||
    !Array.isArray(body.materials) ||
    body.materials.length < 2 ||
    body.materials.length > 5
  )
    throw new AppError(400, "请提供原片及至少一张模特图或商品图");
  let products = 0;
  return body.materials.map((item, index) => {
    const m = object(item);
    only(m, ["role", "assetId", "url"]);
    const assetId = uuid4(m.assetId);
    const expected =
      index === 0
        ? "REFERENCE_VIDEO"
        : index === 1 && m.role === "MODEL"
          ? "MODEL"
          : `PRODUCT_${++products}`;
    const raw = string(m.url, 2000);
    const url = URL.canParse(raw) ? new URL(raw) : undefined;
    if (
      m.role !== expected ||
      products > 3 ||
      url?.protocol !== "https:" ||
      url.username ||
      url.password
    )
      throw new AppError(400, "素材角色、顺序或地址错误，请使用上传返回的素材");
    return { assetId, url: raw, video: index === 0 };
  });
}
async function catalogue(api: MerchantClient, actor: string) {
  const rows = await api.request("/open/models", actor, {
    query: replacementModels,
  });
  if (!Array.isArray(rows)) throw new AppError(502, "授权模型目录格式不符");
  return rows.map((raw) => {
    const m = object(raw);
    if (
      m.modelType !== "video" ||
      !m.publicModelCode ||
      !m.parameterSchemaVersion
    )
      throw new AppError(502, "授权视频模型信息不完整");
    const caps = object(m.capabilities);
    if (
      !Number.isSafeInteger(caps.maxImageUploads) ||
      Number(caps.maxImageUploads) < 0
    )
      throw new AppError(502, "视频模型未返回有效图片数量上限");
    parseStudio.capabilities(caps.video);
    if (Object.hasOwn(m, "analysisCredit"))
      parseStudio.analysisCredit(m.analysisCredit);
    return m;
  });
}
async function checkReplacement(
  api: MerchantClient,
  actor: string,
  body: JsonObject,
  materials: ReturnType<typeof replacementInput>,
) {
  const model = (await catalogue(api, actor)).find(
    (m) =>
      m.publicModelCode === body.modelId &&
      m.parameterSchemaVersion === body.parameterSchemaVersion,
  );
  if (!model) mismatch("模型授权或版本已变化，请刷新目录");
  const caps = object(model.capabilities),
    video = parseStudio.capabilities(caps.video);
  if (
    !video.ratios.includes(String(body.ratio)) ||
    !video.resolutions.includes(String(body.resolution)) ||
    !video.durations.includes(String(body.duration)) ||
    materials.length - 1 < video.minImageUploads ||
    materials.length - 1 > Number(caps.maxImageUploads)
  )
    throw new AppError(400, "当前模型不支持所选视频规格或图片数量");
  await Promise.all(
    materials.map(async (m) => {
      const asset = parseStudio.material(
        await api.request(`/open/materials/${m.assetId}`, actor),
      );
      if (
        asset.assetId !== m.assetId ||
        asset.url !== m.url ||
        !asset.contentType.startsWith(m.video ? "video/" : "image/") ||
        Date.parse(asset.expiresAt) <= Date.now()
      )
        throw new AppError(409, "原素材不匹配或已过期，请重新上传");
    }),
  );
}
function accepted(value: unknown, id: string): VideoAcceptance {
  const result = parseStudio.video(value);
  const { submission: s } = result;
  if (
    s.kind !== "VIDEO_WORKFLOW" ||
    s.contextKey !== "COMMERCE_REPLACEMENT" ||
    s.clientRequestId !== id ||
    !/^GS[A-Za-z0-9-]{1,62}$/.test(s.submissionNo)
  )
    mismatch("受理类型、功能或请求号不符，请核对原单");
  return result;
}
function replay(saved: JsonObject, id: string) {
  return accepted({ existing: true, submission: saved.submission }, id);
}
function checkWork(work: MusicWork) {
  const positions = new Set(work.tracks.map((t) => t.position));
  if (positions.size !== work.tracks.length || musicError(work.input))
    throw new AppError(502, "配乐作品参数不符或曲目编号重复");
  return work;
}
function musicOperation(value: unknown, id: string, requestId?: string) {
  const q = parseStudio.music(value);
  if (
    q.id !== id ||
    q.featureCode !== "MUSIC_STUDIO" ||
    (requestId && q.clientRequestId !== requestId) ||
    (q.result && q.result.delivered > q.result.total)
  )
    mismatch();
  frozenOperation(q, uuid4(q.clientRequestId));
  return q;
}
const musicPath = "/open/music-studio";
async function musicOptions(api: MerchantClient, actor: string) {
  return parseStudio.options(await api.request(`${musicPath}/options`, actor));
}
async function checkMusicVersion(
  api: MerchantClient,
  actor: string,
  version: unknown,
  expected?: number,
) {
  const options = await musicOptions(api, actor);
  const variant = options.prices?.variants.find(
    (item) => item.parameterValue === version,
  );
  if (!options.available || variant?.memberUnitCredit == null)
    throw new AppError(409, "配乐版本未开放或未定价，请刷新版本");
  if (expected !== undefined && expected !== variant.memberUnitCredit)
    mismatch("配乐售价已变化，请重新报价");
}
async function readMusic(
  ops: Operations,
  user: User,
  id: string,
  requestId?: string,
) {
  const current = musicOperation(
    await ops.api.request(`${musicPath}/operations/${id}`, user.externalUserId),
    id,
    requestId,
  );
  const record = ops.store.requestForUser(user.id, current.clientRequestId);
  if (record?.operation === "musicQuote" && record.response) {
    const saved = object(record.response);
    if (
      digest(frozenOperation(current, current.clientRequestId)) !==
        digest(frozenOperation(saved, current.clientRequestId)) ||
      current.expiresAt !== saved.expiresAt
    )
      mismatch();
    if (
      record.status === "UNCONFIRMED" &&
      (current.charged || current.state !== "QUOTED")
    )
      ops.store.transitionRequest(
        user.id,
        current.clientRequestId,
        "UNCONFIRMED",
        "ACCEPTED",
        current,
      );
  }
  return current;
}

async function confirm(
  ops: Operations,
  user: User,
  music: boolean,
  params: JsonObject,
) {
  const { api, store } = ops,
    actor = user.externalUserId;
  const requestId = string(params.clientRequestId, 64);
  const record = store.requestForUser(user.id, requestId);
  if (
    !record?.response ||
    record.operation !== (music ? "musicQuote" : "replacementQuote")
  )
    throw new AppError(404, "找不到当前用户的原报价");
  const saved = object(record.response);
  const q = music ? frozenOperation(saved, requestId) : undefined;
  const expected = q
    ? { clientRequestId: requestId, ...q }
    : {
        clientRequestId: requestId,
        quoteId: saved.quoteId,
        estimatedCredits: saved.estimatedCredits,
      };
  if (digest(expected) !== digest(params)) mismatch();
  if (record.status === "ACCEPTED" && !q) return replay(saved, requestId);
  if (q) {
    const current = await readMusic(ops, user, q.id, requestId);
    if (current.charged || current.state !== "QUOTED") return current;
  }
  if (record.status !== "QUOTED")
    throw new AppError(409, "已尝试提交，请先查询原单，不要重复生成");
  if (!(Date.parse(String(saved.expiresAt)) > Date.now()))
    mismatch("原报价过期，请重新报价");
  if (q)
    await checkMusicVersion(
      api,
      actor,
      object(record.body.input).version,
      q.credits,
    );
  // 视频报价已经带有分项。配乐操作只返回总额，须按外层商户报价查分项。
  const snapshot = q
    ? parseStudio.quote(
        await api.request(
          `/open/sdk/generation-quotes/${q.merchantQuoteId}`,
          actor,
        ),
      )
    : saved;
  const sale = saleQuote(snapshot, user, requestId);
  if (
    snapshot.submitted === true ||
    Date.parse(sale.expiresAt) <= Date.now() ||
    (q &&
      (sale.quoteId !== q.merchantQuoteId ||
        sale.estimatedCredits !== q.credits ||
        snapshot.feature !== "MUSIC_STUDIO"))
  )
    mismatch();
  const frozen = q
    ? { quoteVersion: q.quoteVersion, inputDigest: q.inputDigest }
    : undefined;
  const path = `/open/generation-quotes/${sale.quoteId}`;
  const transition = (from: string, to: string, response?: unknown) =>
    store.transitionRequest(user.id, requestId, from, to, response);
  store.sales.freezeAudit(user, sale);
  transition("QUOTED", "APPROVING");
  try {
    const approval = parseStudio.approval(
      await api.request(
        q ? `/open/feature-operations/${q.id}/approve` : `${path}/approve`,
        actor,
        {
          body: {
            estimatedCredits: sale.estimatedCredits,
            ...(q
              ? { merchantQuoteId: q.merchantQuoteId, ...frozen }
              : { clientRequestId: requestId }),
          },
        },
      ),
    );
    uuid(approval.approvalId);
    transition("APPROVING", "SUBMITTING");
  } catch (error) {
    transition(
      "APPROVING",
      error instanceof AppError && error.code === "UPSTREAM_REJECTED"
        ? "REJECTED"
        : "UNCONFIRMED",
    );
    throw error;
  }
  try {
    const result =
      q && frozen
        ? musicOperation(
            await api.musicWrite(actor, frozen, q.id),
            q.id,
            requestId,
          )
        : accepted(
            await api.request(`${path}/submit`, actor, {
              body: {},
              expectedStatus: 202,
            }),
            requestId,
          );
    if (q && digest(frozenOperation(result, requestId)) !== digest(q))
      mismatch("确认响应和原配乐报价不符，请查原操作");
    transition(
      "SUBMITTING",
      "ACCEPTED",
      q
        ? result
        : {
            ...saved,
            submitted: true,
            existing: result.existing,
            submission: result.submission,
          },
    );
    return result;
  } catch (error) {
    transition(
      "SUBMITTING",
      error instanceof AppError && error.code === "UPSTREAM_REJECTED"
        ? "REJECTED"
        : "UNCONFIRMED",
    );
    throw error;
  }
}

export async function studioCall(
  ops: Operations,
  user: User,
  operation: string,
  params: JsonObject,
) {
  const { api } = ops,
    actor = user.externalUserId;
  if (api.auth.version !== "0.6.0")
    throw new AppError(400, "此功能需要 0.6.0 协议");
  if ("externalUserId" in params) throw new AppError(400, "身份由后端会话确定");
  switch (operation) {
    case "replacementModels":
      return catalogue(api, actor);
    case "replacementStatus": {
      const no = string(params.submissionNo, 64),
        id = string(params.clientRequestId, 64);
      if (!/^GS[A-Za-z0-9-]{1,62}$/.test(no))
        throw new AppError(400, "受理号格式错误");
      const result = parseStudio.generation(
        await api.request(`/open/generations/${no}`, actor),
      );
      if (
        result.kind !== "VIDEO_WORKFLOW" ||
        result.submissionNo !== no ||
        result.clientRequestId !== id
      )
        mismatch("平台查询结果和当前视频原单不符");
      return result;
    }
    case "replacementRecover": {
      const id = string(params.clientRequestId, 64);
      const record = ops.store.requestForUser(user.id, id);
      if (
        !record ||
        !["replacementQuote", "replacementDirect"].includes(record.operation)
      )
        throw new AppError(404, "未找到当前用户的带货替换请求");
      if (record.status === "ACCEPTED")
        return replay(object(record.response), id);
      if (!["UNCONFIRMED", "SUBMITTING", "PENDING"].includes(record.status))
        throw new AppError(409, "当前请求没有待核实的受理记录");
      const active = parseStudio.recoverable(
        await api.request("/open/history/submissions/recoverable", actor),
      );
      const row = active.items.find(
        (r) =>
          r.kind === "VIDEO_WORKFLOW" &&
          r.contextKey === "COMMERCE_REPLACEMENT" &&
          r.clientRequestId === id,
      );
      if (!row)
        throw new AppError(
          404,
          "活动受理中未找到原请求，请继续核对平台历史或已保存的作品，不要重复提交",
        );
      const result = accepted({ existing: true, submission: row }, id);
      if (record.status === "UNCONFIRMED") {
        ops.store.transitionRequest(user.id, id, record.status, "ACCEPTED", {
          ...(record.response ?? {}),
          ...result,
        });
      }
      return result;
    }
    case "replacementHistory":
      return api.request("/open/video-workflows", actor, {
        query: {
          workflowType: "COMMERCE_REPLACEMENT",
          ...(params.cursor ? { cursor: string(params.cursor, 2048) } : {}),
        },
      });
    case "musicOptions":
      return musicOptions(api, actor);
    case "musicHistory": {
      const query: JsonObject = {};
      if (params.clientRequestId)
        query.clientRequestId = uuid4(params.clientRequestId);
      if (params.cursor) query.cursor = uuid(params.cursor);
      if (params.completed === "1") query.completed = "1";
      const history = parseStudio.history(
        await api.request(musicPath, actor, { query }),
      );
      for (const row of history.items) {
        checkWork(row);
        if (
          query.clientRequestId &&
          row.clientRequestId !== query.clientRequestId
        )
          mismatch("历史结果不属于查询的请求号");
      }
      return history;
    }
    case "musicWork": {
      const id = uuid(params.id);
      const work = checkWork(
        parseStudio.work(await api.request(`${musicPath}/${id}`, actor)),
      );
      if (
        work.id !== id ||
        (params.clientRequestId &&
          work.clientRequestId !== params.clientRequestId)
      )
        mismatch();
      return work;
    }
    case "musicStatus":
      return readMusic(
        ops,
        user,
        uuid(params.id),
        params.clientRequestId ? uuid4(params.clientRequestId) : undefined,
      );
    case "musicConfirm":
    case "replacementSubmit": {
      const key = digest([user.id, operation, params]);
      const pending = ops.pending.get(key);
      if (pending) return pending;
      const work = confirm(
        ops,
        user,
        operation === "musicConfirm",
        params,
      ).finally(() => ops.pending.delete(key));
      ops.pending.set(key, work);
      return work;
    }
    case "musicQuote": {
      only(params, ["clientRequestId", "input"]);
      const id = uuid4(params.clientRequestId),
        input = object(params.input);
      const error = musicError(input);
      if (error) throw new AppError(400, error);
      const body = {
        clientRequestId: id,
        input: {
          ...input,
          instruments: instruments(input.instruments as string[]),
        },
      };
      return ops.saved(
        user,
        id,
        operation,
        body,
        async (send) => {
          await checkMusicVersion(api, actor, input.version);
          return send(async () => {
            const result = object(await api.musicWrite(actor, body));
            return musicOperation(result, uuid(result.id), id);
          });
        },
        "QUOTED",
      );
    }
    case "replacementDirect":
    case "replacementQuote": {
      const materials = replacementInput(params, actor);
      const id = string(params.clientRequestId, 64);
      const path = "/open/video-workflows";
      const direct = operation === "replacementDirect";
      const previous = ops.store.requestForUser(user.id, id);
      if (direct && previous?.status === "UNCONFIRMED")
        throw new AppError(409, "受理结果不明，请先查询原单");
      const response = await ops.saved(
        user,
        id,
        operation,
        params,
        async (send) => {
          await checkReplacement(api, actor, params, materials);
          return send(async () => {
            if (direct)
              return accepted(
                await api.request(path, actor, {
                  body: params,
                  expectedStatus: 202,
                }),
                id,
              );
            const result = parseStudio.quote(
              await api.request("/open/generation-quotes", actor, {
                body: { path, input: params },
              }),
            );
            saleQuote(result, user, id);
            return result;
          });
        },
        direct ? "ACCEPTED" : "QUOTED",
      );
      if (direct && previous?.response) return replay(object(response), id);
      return response;
    }
    default:
      throw new AppError(400, "未登记的操作");
  }
}
