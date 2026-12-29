// 从指定的本地 OpenAPI 副本提取本项目使用的 0.6.0 校验规则。脚本不联网。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import Ajv from "ajv";

const {
  values,
  positionals: [path],
} = parseArgs({
  options: { write: { type: "boolean" } },
  allowPositionals: true,
});
const bytes = await readFile(path);
const sha256 = createHash("sha256").update(bytes).digest("hex");
assert.equal(
  sha256,
  "b0613b557981e6ccdfc01a9b9db642a31be1d1f3200ca57da03607d91b88cabd",
);
const spec = JSON.parse(bytes);
assert.equal(spec.info.version, "0.6.0");
const endpoint = (path) => spec.paths[`/open/${path}`];
const response = (path, method = "get", status = 200) =>
  endpoint(path)[method].responses[status].content["application/json"].schema
    .allOf[1].properties.data;
const submit = response("generation-quotes/{id}/submit", "post", 202);
const video = response("video-workflows", "post", 202);
const kind = submit.properties.submission.properties.kind;
assert.deepEqual(kind.enum, [
  "DESIGN_JOB",
  "APPAREL_WORKFLOW",
  "VIDEO_WORKFLOW",
  "AIGC_CANVAS",
]);
assert.deepEqual(video.properties.submission.properties.kind.enum, [
  "VIDEO_WORKFLOW",
]);
// 两条视频路径都只接受视频受理，其余字段须和统一提交一致。
const compared = structuredClone(video);
compared.properties.submission.properties.kind = kind;
assert.deepEqual(compared, submit);
const music = response("music-studio/quote", "post");
assert.deepEqual(music, response("music-studio/operations/{id}"));
assert.deepEqual(
  music,
  response("music-studio/operations/{id}/confirm", "post", 202),
);
const history = response("music-studio");
assert.deepEqual(history.properties.items.items, response("music-studio/{id}"));
const quote = response("generation-quotes", "post");
assert.deepEqual(quote, response("sdk/generation-quotes/{id}"));
const material = response("materials/{assetId}");
for (const type of ["videos", "images"])
  assert.deepEqual(material, response(`materials/${type}`, "post", 201));
const { MerchantAiModel, PublicAiModel } = spec.components.schemas;
const analysisCredit = MerchantAiModel.properties.analysisCredit;
assert.deepEqual(analysisCredit, PublicAiModel.properties.analysisCredit);
for (const model of [MerchantAiModel, PublicAiModel])
  assert(!model.required.includes("analysisCredit"));

// 只展开目录视频能力用到的本地引用，运行时不依赖完整 OpenAPI。
function component(ref) {
  const name = ref.$ref.split("/").at(-1);
  assert.deepEqual(ref, { $ref: `#/components/schemas/${name}` });
  assert(Object.hasOwn(spec.components.schemas, name));
  return structuredClone(spec.components.schemas[name]);
}
const capabilities = component(
  spec.components.schemas.PublicAiModelCapabilities.properties.video,
);
const audio = component(capabilities.properties.audioCapabilities);
audio.properties.referenceAudio = component(audio.properties.referenceAudio);
capabilities.properties.audioCapabilities = audio;
// Ajv strictRequired 要求在 anyOf 分支内声明必填属性，复用外层原规则。
for (const branch of audio.anyOf) {
  const [name] = branch.required;
  assert.deepEqual(branch, { required: [name] });
  assert(Object.hasOwn(audio.properties, name));
  branch.properties = {
    [name]: { $ref: `#/properties/audioCapabilities/properties/${name}` },
  };
}
new Ajv({ strict: true }).compile(capabilities);
const schemas = {
  analysisCredit,
  sha256,
  video,
  quote,
  material,
  music,
  history,
  videoInput:
    endpoint("video-workflows").post.requestBody.content["application/json"]
      .schema,
  capabilities,
  generation: response("generations/{submissionNo}"),
  recoverable: response("history/submissions/recoverable"),
  options: response("music-studio/options"),
  approval: response("feature-operations/{id}/approve", "post"),
};
assert.deepEqual(
  schemas.approval,
  response("generation-quotes/{id}/approve", "post"),
);
// 只移除说明性标注，保留所有校验关键词。
const json = JSON.stringify(
  schemas,
  (key, value) =>
    key === "description" || key === "example" ? undefined : value,
  2,
);
const file = new URL("../server/studio-schemas.json", import.meta.url);
if (values.write) await writeFile(file, `${json}\n`);
else
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), JSON.parse(json));
console.log(`Studio OpenAPI ${spec.info.version}  ${sha256}`);
