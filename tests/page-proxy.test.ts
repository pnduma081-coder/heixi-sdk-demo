import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { resolveConfig } from "../server/config.ts";
import { startDemo } from "../server/index.ts";
import { SdkWorkbench } from "../server/sdk-workbench.ts";
import { Store } from "../server/store.ts";

test("公网工作台按发行商户会话授权业务和媒体，隔离窄授权、本机回源与回调", async () => {
  const directory = await mkdtemp(join(tmpdir(), "rhino-page-proxy-"));
  const config = resolveConfig({
    directory,
    appOrigin: "https://demo.example",
    callbackOrigin: "https://callbacks.example",
    env: {
      BLACK_RHINO_ACCESS_KEY: `ak-${"a".repeat(32)}`,
      BLACK_RHINO_API_KEY: `sk-${"x".repeat(43)}`,
    },
  });
  config.listenOrigin = "http://127.0.0.1:0";
  const fileId = "f".repeat(64);
  const media = join(config.dataDir, "media");
  await mkdir(media, { recursive: true });
  await writeFile(join(media, fileId), "abc");
  const seed = new Store(join(config.dataDir, "demo.sqlite"));
  seed.saveResult(
    seed.user("demo-a"),
    "API",
    "fixture-row",
    { status: "SUCCEEDED" },
    [{ id: fileId, bytes: 3, name: "result.mp4", contentType: "video/mp4" }],
  );
  seed.close();
  const demo = await startDemo(config);
  assert(demo.address && typeof demo.address === "object");
  const port = demo.address.port;
  const get = (
    path: string,
    body?: object,
    headers: Record<string, string> = {},
    method = body ? "POST" : "GET",
  ) =>
    new Promise<{
      status: number | undefined;
      body: string;
      cookie: string;
      cors?: string;
      privateAccess?: string;
    }>((resolve, reject) => {
      const req = request(
        {
          hostname: "127.0.0.1",
          port,
          path,
          method,
          headers: {
            host: "demo.example",
            ...headers,
            ...(body ? { "content-type": "application/json" } : {}),
          },
        },
        (res) => {
          let text = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => {
            text += chunk;
          });
          res.on("end", () =>
            resolve({
              status: res.statusCode,
              body: text,
              cors: String(res.headers["access-control-allow-origin"] ?? ""),
              privateAccess: String(
                res.headers["access-control-allow-private-network"] ?? "",
              ),
              cookie: res.headers["set-cookie"]?.[0] || "",
            }),
          );
        },
      );
      req.on("error", reject);
      req.end(body ? JSON.stringify(body) : undefined);
    });
  try {
    for (const path of [
      "/",
      "/create/video/short-drama-commerce",
      "/local-api/viral-replication",
      "/local-api/short-drama",
      "/works",
      "/credits",
      "/api",
      "/api-test",
      "/users",
      "/integration",
    ]) {
      const page = await get(path);
      assert.equal(page.status, 200);
      assert.match(page.body, /<html[\s>]/i);
      assert.equal(page.cookie, "");
    }
    const mainScript = /<script[^>]*src="([^"]+)"/.exec(
      (await get("/")).body,
    )?.[1];
    assert(typeof mainScript === "string");
    assert(mainScript.startsWith("/"));
    assert.equal((await get(mainScript)).status, 200);
    for (const path of [
      "/api/session",
      "/api/config",
      "/api/call",
      "/files/demo",
      "/@vite/client",
      "/src/App.vue",
      "/.env.local",
      "/server/config.ts",
    ]) {
      const result = await get(path);
      assert.equal(result.status, 404, path);
      assert.equal(result.cookie, "");
    }
    for (const path of [
      "/api/session",
      "/api/sdk/signature",
      "/api/sdk/approve",
      "/webhooks/credits",
    ]) {
      assert.equal(
        (await get(path, {}, { origin: "https://demo.example" })).status,
        404,
        path,
      );
    }
    const local = { host: "127.0.0.1:0" };
    const localSession = await get("/api/session", undefined, local);
    assert.equal(localSession.status, 200);
    assert.doesNotMatch(localSession.cookie, /Secure/);
    const localCookie = localSession.cookie.split(";")[0];
    const privateHeaders = {
      ...local,
      cookie: localCookie,
      origin: "http://127.0.0.1:0",
      "x-demo-user": "demo-a",
    };
    const publicHeaders = { origin: "https://demo.example" };
    assert.equal(
      (
        await get(
          "/api/sdk/workspace",
          {},
          { ...publicHeaders, cookie: localCookie },
        )
      ).status,
      404,
    );
    assert.equal(
      (
        await get(
          "/merchant-workspace/session",
          {},
          { ...publicHeaders, cookie: localCookie },
        )
      ).status,
      401,
    );
    const issued = await get("/api/sdk/workspace", {}, privateHeaders);
    assert.equal(issued.status, 200);
    const auth = (key: string) => ({
      ...publicHeaders,
      authorization: `Bearer ${key}`,
    });
    const ticket = JSON.parse(issued.body).code;
    assert.equal(
      (await get("/merchant-workspace/session", {}, auth(ticket))).status,
      401,
    );
    const redeemed = await get("/merchant-workspace/redeem", {}, auth(ticket));
    assert.equal(redeemed.status, 200);
    assert.equal(
      (await get("/merchant-workspace/redeem", {}, auth(ticket))).status,
      401,
    );
    const access = auth(JSON.parse(redeemed.body).token);
    assert.equal(
      (
        await get(
          "/merchant-workspace/session",
          {},
          { ...access, origin: "https://foreign.example" },
        )
      ).status,
      403,
    );
    const self = JSON.parse(
      (await get("/merchant-workspace/session", {}, access)).body,
    );
    assert.deepEqual(self.users, [{ id: "demo-a", name: "测试用户 A" }]);
    assert.equal((await get("/api/session", {}, access)).status, 401);
    assert.equal(
      (
        await get(
          "/api/session",
          { userId: "demo-b" },
          { ...local, cookie: localCookie, origin: "http://127.0.0.1:0" },
        )
      ).status,
      200,
    );
    assert.equal(
      (await get("/merchant-workspace/session", {}, access)).status,
      401,
    );
    assert.equal(
      (
        await get(
          "/api/session",
          { userId: "demo-a" },
          { ...local, cookie: localCookie, origin: "https://demo.example" },
        )
      ).status,
      403,
    );
    assert.equal(
      (await get("/webhooks/credits", {}, { host: "127.0.0.1:0" })).status,
      401,
    );
    assert.equal(
      (await get("/api/session", undefined, { host: "foreign.example" }))
        .status,
      403,
    );
    for (const path of ["/", "/api/session", "/api/call", "/@vite/client"]) {
      assert.equal(
        (
          await get(path, undefined, {
            ...local,
            "cf-ray": "test",
            cookie: localCookie,
          })
        ).status,
        404,
      );
    }
    for (const path of [
      "/api/session",
      "/api/sdk/approve",
      "/api/sdk/signature",
    ]) {
      assert.equal(
        (
          await get(
            path,
            {},
            {
              host: "demo.example",
              cookie: localCookie,
              origin: "https://demo.example",
            },
          )
        ).status,
        404,
      );
    }
    assert.equal(
      (await get("/webhooks/credits", {}, { ...local, "cf-ray": "test" }))
        .status,
      401,
    );
    const open = "/merchant-workspace/connect";
    const pairCode = "/merchant-workspace/pair-code";
    const pair = "/merchant-workspace/pair";
    const activate = "/merchant-workspace/activate";
    const resume = "/merchant-workspace/resume";
    const logout = "/merchant-workspace/logout";
    const ownOrigin = { ...local, origin: "http://127.0.0.1:0" };
    const localClient = { ...local, ...publicHeaders };
    for (const target of [open, pairCode]) {
      assert.equal((await get(target, {}, publicHeaders)).status, 404);
      assert.equal(
        (await get(target, {}, { ...localClient, "cf-ray": "fixture" })).status,
        404,
      );
    }
    assert.equal(
      (await get(open, {}, { ...local, origin: "https://foreign.example" }))
        .status,
      403,
    );
    assert.equal((await get(pairCode, {}, localClient)).status, 403);
    const preflight = await get(open, undefined, localClient, "OPTIONS");
    assert.equal(preflight.status, 204);
    assert.equal(preflight.cors, publicHeaders.origin);
    assert.equal(preflight.privateAccess, "true");
    const operator = JSON.parse((await get(open, {}, localClient)).body);
    assert.equal(operator.issuer, JSON.parse(issued.body).issuer);
    const credential = auth(operator.token);
    const another = JSON.parse((await get(open, {}, localClient)).body);
    const secondCredential = auth(another.token);
    const who = async (headers: Record<string, string>) =>
      JSON.parse((await get("/api/session", undefined, headers)).body).user.id;
    assert.equal(await who({ ...local, ...credential }), "demo-a");
    assert.equal(await who(secondCredential), "demo-a");
    assert.equal(
      (await get("/api/session", { userId: "demo-b" }, credential)).status,
      200,
    );
    assert.equal(await who(credential), "demo-b");
    assert.equal(await who(secondCredential), "demo-a");
    assert.equal(
      (
        await get("/api/session", undefined, {
          ...credential,
          origin: "https://foreign.example",
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await get("/api/config", undefined, {
          ...local,
          "cf-ray": "fixture",
          ...credential,
        })
      ).status,
      404,
    );
    assert.equal((await get("/api/sdk/workspace", {}, credential)).status, 403);
    assert.equal((await get(activate, {}, access)).status, 401);
    const onDevice = await get(activate, {}, secondCredential);
    assert.equal(onDevice.status, 200);
    assert.match(onDevice.cookie, /; HttpOnly; Secure; SameSite=Strict;/);
    const device = { cookie: onDevice.cookie.split(";")[0] };
    assert.equal(await who(device), "demo-a");
    assert.equal(
      (
        await get("/api/config", undefined, {
          ...device,
          authorization: "Bearer invalid",
        })
      ).status,
      401,
    );
    assert.equal(
      (await get("/api/session", { userId: "demo-b" }, device)).status,
      403,
    );
    assert.equal(
      (
        await get(
          "/api/session",
          { userId: "demo-b" },
          { ...device, origin: "https://foreign.example" },
        )
      ).status,
      403,
    );
    assert.equal((await get(resume, {}, device)).status, 403);
    assert.equal((await get(resume, {}, credential)).status, 401);
    const renewed = await get(resume, {}, { ...device, ...publicHeaders });
    assert.equal(renewed.status, 200);
    assert.equal(JSON.parse(renewed.body).issuer, operator.issuer);
    assert.equal(
      (await get(`/files/${fileId}`, undefined, credential)).status,
      404,
    );
    assert.equal(
      (await get(`/files/${fileId}`, undefined, device)).body,
      "abc",
    );
    assert.equal(
      (
        await get(`/files/${fileId}`, undefined, {
          ...device,
          "sec-fetch-site": "cross-site",
        })
      ).status,
      403,
    );
    const code1 = JSON.parse((await get(pairCode, {}, ownOrigin)).body).code;
    const code2 = JSON.parse((await get(pairCode, {}, ownOrigin)).body).code;
    assert.equal((await get(pair, { code: code1 }, publicHeaders)).status, 401);
    assert.equal(
      (await get(pair, { code: ticket }, publicHeaders)).status,
      401,
    );
    const mobile = await get(pair, { code: code2 }, publicHeaders);
    assert.equal(mobile.status, 200);
    assert.equal((await get(pair, { code: code2 }, publicHeaders)).status, 401);
    assert.equal(await who(auth(JSON.parse(mobile.body).token)), "demo-a");
    assert.equal(
      (await get(logout, {}, { ...device, ...publicHeaders })).status,
      200,
    );
    assert.equal((await get("/api/session", undefined, device)).status, 401);
    assert.equal(
      (await get("/api/session", undefined, secondCredential)).status,
      401,
    );
    assert.equal(await who(credential), "demo-b");
    assert.equal((await get("/@vite/client", undefined, local)).status, 200);
  } finally {
    await demo.stop();
    await rm(directory, { recursive: true, force: true });
  }
});

test("跨实例配对拒绝重复使用、过期码和过期工作台授权", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const first = new SdkWorkbench(),
    other = new SdkWorkbench();
  const issued = first.issuePairCode();
  assert.throws(() => other.consumePairCode(issued.code), { status: 401 });
  t.mock.timers.tick(5 * 60_000);
  assert.throws(() => first.consumePairCode(issued.code), { status: 401 });
  const grant = first.issueOperator("synthetic-session");
  assert.throws(() => other.operator(grant.token), { status: 401 });
  t.mock.timers.tick(4 * 3600_000);
  assert.throws(() => first.operator(grant.token), { status: 401 });
});
