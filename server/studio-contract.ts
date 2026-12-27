import Ajv, { type ValidateFunction } from "ajv";
import type {
  MusicOperation,
  MusicWork,
  VideoAcceptance,
  VideoGeneration,
} from "../shared/studio.ts";
import type { JsonObject } from "../shared/types.ts";
import { AppError } from "./errors.ts";
import schemas from "./studio-schemas.json" with { type: "json" };

const ajv = new Ajv({
  strict: true,
  formats: {
    uuid: /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,
    "date-time": (v: string) =>
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/i.test(
        v,
      ) && Number.isFinite(Date.parse(v)),
  },
});
// 仅编译使用到的规则，保持对 0.4.0 及其他流程的隔离。
function parser<T = JsonObject>(schema: object, status = 502) {
  let validate: ValidateFunction<T> | undefined;
  return (value: unknown): T => {
    validate ??= ajv.compile<T>(schema);
    if (!validate(value)) {
      const issue = validate.errors?.[0];
      throw new AppError(
        status,
        status === 400
          ? "请求不符合 0.6.0 参数合同"
          : "平台数据不符合 0.6.0 合同，请核对原单",
        {
          field: issue?.instancePath,
          rule: issue?.keyword,
          reason: issue?.message,
        },
      );
    }
    return value;
  };
}
export const parseStudio = {
  analysisCredit: parser<number>(schemas.analysisCredit),
  video: parser<VideoAcceptance>(schemas.video),
  recoverable: parser<{ items: JsonObject[] }>(schemas.recoverable),
  generation: parser<VideoGeneration>(schemas.generation),
  videoInput: parser(schemas.videoInput, 400),
  capabilities: parser<{
    ratios: string[];
    durations: string[];
    resolutions: string[];
    minImageUploads: number;
  }>(schemas.capabilities),
  material: parser<{
    assetId: string;
    url: string;
    contentType: string;
    expiresAt: string;
  }>(schemas.material),
  quote: parser(schemas.quote),
  approval: parser<{ approvalId: string }>(schemas.approval),
  options: parser<{
    available: boolean;
    prices: {
      variants: { parameterValue: string; memberUnitCredit: number | null }[];
    } | null;
  }>(schemas.options),
  music: parser<MusicOperation>(schemas.music),
  work: parser<MusicWork>(schemas.history.properties.items.items),
  history: parser<{ items: MusicWork[]; nextCursor: string | null }>(
    schemas.history,
  ),
};
