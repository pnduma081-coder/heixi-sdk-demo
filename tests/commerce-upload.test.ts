import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { resolveConfig } from "../server/config.ts";
import { createHandler } from "../server/http.ts";
import { MerchantClient } from "../server/merchant.ts";
import { Operations } from "../server/operations.ts";
import { ResultService } from "../server/results.ts";
import { Store } from "../server/store.ts";

for (const version of ["0.4.0", "0.6.0"] as const) {
  test(`${version} 视频上传仅限既有版本入口与 MP4/MOV 的 50MB 边界`, async () => {
    const store = new Store(":memory:");
    const forwarded: { type: string; size: number }[] = [];
    const api = new MerchantClient(
      "https://fixture.example.test",
      "fixture-only",
      async (url, init) => {
        assert.equal(
          new URL(String(url)).pathname,
          "/api/v1/open/materials/videos",
        );
        assert.equal(
          new Headers(init?.headers).get("X-Merchant-Version"),
          "0.6.0",
        );
        const file = (init?.body as FormData).get("file") as File;
        forwarded.push({ type: file.type, size: file.size });
        return Response.json({
          code: 0,
          data: { assetId: "11111111-1111-4111-8111-111111111111" },
        });
      },
      { version, accessKey: `ak-${"a".repeat(32)}` },
    );
    const config = resolveConfig({
      sdkVersion: version,
      env: {
        BLACK_RHINO_ACCESS_KEY: `ak-${"a".repeat(32)}`,
        BLACK_RHINO_API_KEY: `sk-${"s".repeat(43)}`,
      },
    });
    let handler: ReturnType<typeof createHandler>;
    const server = createServer((req, res) => {
      void handler(req, res);
    });
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    const address = server.address();
    assert(address && typeof address === "object");
    const origin = `http://127.0.0.1:${address.port}`;
    config.public.hostOrigin = origin;
    handler = createHandler(
      config,
      store,
      api,
      new Operations(api, store),
      new ResultService(store, api, {
        save: async () => assert.fail("不应存储媒体"),
      }),
    );
    try {
      const session = await fetch(`${origin}/api/session`);
      const cookie = session.headers.get("set-cookie")?.split(";")[0] ?? "";
      await session.arrayBuffer();
      const upload = async (type: string, size: number) => {
        const form = new FormData();
        form.set(
          "file",
          new File(
            [new Uint8Array(size)],
            type === "video/quicktime" ? "fixture.mov" : "fixture.mp4",
            { type },
          ),
        );
        const response = await fetch(`${origin}/api/materials/video`, {
          method: "POST",
          headers: { cookie, origin, "X-Demo-User": "demo-a" },
          body: form,
        });
        await response.arrayBuffer();
        return response.status;
      };
      if (version === "0.4.0") {
        assert((await upload("video/mp4", 64)) >= 400);
        assert((await upload("video/quicktime", 64)) >= 400);
        assert.deepEqual(forwarded, []);
      } else {
        assert.equal(await upload("video/mp4", 64), 200);
        assert.equal(await upload("video/quicktime", 50_000_000), 200);
        assert.equal(await upload("video/quicktime", 50_000_001), 400);
        assert.equal(await upload("application/octet-stream", 64), 400);
        assert.deepEqual(forwarded, [
          { type: "video/mp4", size: 64 },
          { type: "video/quicktime", size: 50_000_000 },
        ]);
      }
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      store.close();
    }
  });
}
