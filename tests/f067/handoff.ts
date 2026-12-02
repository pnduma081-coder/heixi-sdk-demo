import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

// 文件名与摘要取自 docs/中文验收回执.md，只读取点名的交付文件。
const workspace = resolve(import.meta.dirname, "../../..");
const directory =
  process.env.F067_HANDOFF_DIR ??
  resolve(
    workspace,
    "black-rhino-monorepo/.ai/tmp/F067-SDK-060-handoff/56dd74405/merchant-sdk",
  );
export const hostOrigin = "https://rhino-f067-host.laotangcode.shop";
export const platformOrigin = "https://rhino-f067-platform.laotangcode.shop";
export const callbackOrigin = "https://rhino-f067-callback.laotangcode.shop";
export const referencePages =
  process.env.F067_REFERENCE_DIR ??
  (existsSync(resolve(workspace, "参考项目/douzhanggui-shangpin/index.html"))
    ? resolve(workspace, "参考项目/douzhanggui-shangpin")
    : resolve(workspace, "douzhanggui-shangpin"));
const artifacts = {
  sdk: [
    resolve(directory, "0.6.0/black-rhino-sdk.iife.js"),
    "07146f97b7ef5e5860dc1344355df6f20dcee268d023750686d6292b1e12283d",
  ],
  openapi: [
    resolve(directory, "docs/0.6.0/openapi.json"),
    "3cac03b5def76e75048cc7fa4067aaca58c501575d804e6770145dc2b88366e1",
  ],
  html: [
    resolve(directory, "docs/0.6.0/api.html"),
    "53676c0329b1f456798928970966b01412d45d6505728c6c54006382292b1709",
  ],
  archive: [
    process.env.F067_OPENAPI_040 ??
      resolve(
        workspace,
        "black-rhino-monorepo/packages/sdk/docs/versions/0.4.0/openapi.json",
      ),
    "fcd342f2346f239b94fce6ad252aa4f4b673d8a0d1c158465fbe39c0db27237f",
  ],
} as const;

export async function readArtifact(
  kind: keyof typeof artifacts,
  path: string = artifacts[kind][0],
) {
  const bytes = await readFile(path);
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    artifacts[kind][1],
    `F067 验收文件 SHA-256 不符：${path}`,
  );
  return bytes;
}
