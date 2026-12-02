import { readdir, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, resolve } from "node:path";
import vue from "@vitejs/plugin-vue";
import { build } from "vite";
import {
  latestSdkVersion,
  type OnlineSdkVersion,
} from "../shared/sdk-release.ts";
import { root } from "./config.ts";
import { sendFile } from "./file-response.ts";

export function isForwarded(req: IncomingMessage) {
  return Object.keys(req.headers).some(
    (key) =>
      key === "forwarded" ||
      key.startsWith("x-forwarded-") ||
      key === "cf-ray" ||
      key === "cf-connecting-ip",
  );
}
const types: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
};
// Serve the same workbench build on every page. Only compiled files and the two shipped sample libraries are public.
export async function createPublicHost(
  issuer: string,
  version: OnlineSdkVersion = latestSdkVersion,
) {
  const output = await build({
    root,
    configFile: false,
    envDir: false,
    publicDir: false,
    plugins: [
      vue({ template: { transformAssetUrls: { includeAbsolute: false } } }),
    ],
    logLevel: "silent",
    build: { write: false },
  });
  const bundle = Array.isArray(output) ? output[0] : output;
  if (!("output" in bundle)) throw new Error("工作台构建失败");
  const assets = new Map(
    bundle.output.map((item) => [
      `/${item.fileName}`,
      item.type === "chunk" ? item.code : item.source,
    ]),
  );
  const index = assets.get("/index.html");
  if (typeof index !== "string") throw new Error("缺少工作台首页");
  const html = index.replace(
    '<html lang="zh-CN">',
    `<html lang="zh-CN" data-workbench-issuer="${issuer}" data-sdk-version="${version}">`,
  );
  assets.delete("/index.html");
  const samples = new Map<
    string,
    { path: string; name: string; bytes: number; contentType: string }
  >();
  for (const group of ["drama", "replica-cases"]) {
    const dir = resolve(root, "public", group);
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const contentType = types[extname(entry.name)];
      if (
        !entry.isFile() ||
        !(contentType?.startsWith("image/") || contentType === "video/mp4")
      )
        continue;
      const path = resolve(dir, entry.name);
      samples.set(`/${group}/${entry.name}`, {
        path,
        name: entry.name,
        bytes: (await stat(path)).size,
        contentType,
      });
    }
  }
  return async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(404).end();
      return;
    }
    const path = (req.url ?? "/").split("?")[0];
    const sample = samples.get(path);
    if (sample) {
      sendFile(req, res, sample.path, { ...sample, id: path });
      return;
    }
    const asset = assets.get(path);
    const page =
      [
        "/",
        "/index.html",
        "/works",
        "/users",
        "/credits",
        "/integration",
        "/api",
        "/api-test",
      ].includes(path) ||
      /^\/(?:create|local-api)\/[a-z0-9-]+(?:\/[a-z0-9-]+)?\/?$/.test(path);
    if (!page && asset === undefined) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": page
        ? "text/html; charset=utf-8"
        : (types[extname(path)] ?? "application/octet-stream"),
      "Cache-Control": page ? "no-store" : "public,max-age=31536000,immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; script-src 'self' https://cdn.heixi.com; connect-src 'self' https://api.heixi.com http://127.0.0.1:* https://127.0.0.1:* http://localhost:* https://localhost:*; frame-src https:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' blob: https:; font-src 'self' data:",
    });
    res.end(req.method === "HEAD" ? undefined : page ? html : asset);
  };
}
