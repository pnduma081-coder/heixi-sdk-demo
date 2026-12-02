// pnpm test:f067:pages [参考页目录] [候选 OpenAPI 文件]
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import Ajv from "ajv";
import { chromium } from "playwright-core";
import { object } from "../../server/errors.ts";
import type { JsonObject } from "../../shared/types.ts";
import { actor, Exchanges } from "./exchanges.ts";
import { hostOrigin as host, readArtifact, referencePages } from "./handoff.ts";
import { dramaCase, movie, replicaCase, scriptText } from "./page-cases.ts";
import { CommerceJourney, QuoteCancelled } from "./workflows.ts";

const [reference = referencePages, contract] = process.argv.slice(2);
const sample = (name: string) => join(import.meta.dirname, "../fixtures", name);

test("参考页实际表单 → 同源验收后端 → 0.6.0 商户 API 线协议", {
  timeout: 60000,
}, async (t) => {
  const spec = await readArtifact("openapi", contract);
  const { paths, info } = JSON.parse(spec.toString());
  assert.equal(info.version, "0.6.0");
  const ajv = new Ajv({
    strict: false,
    formats: { uuid: /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i },
  });
  const f = new Exchanges();
  f.inspect = (path, method, body) => {
    const template = path.replace(
      /\b[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\b/g,
      "{id}",
    );
    const operation = paths[template]?.[method.toLowerCase()];
    assert(operation, `合同中缺少 ${method} ${template}`);
    const schema = operation.requestBody?.content["application/json"]?.schema;
    if (schema) assert(ajv.validate(schema, body), ajv.errorsText());
  };
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const context = await browser.newContext({
    serviceWorkers: "block",
    viewport: { width: 1600, height: 1000 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const prompts: string[] = [];
  page.on("dialog", async (d) => {
    prompts.push(d.message());
    if (prompts.length === 1) await d.dismiss();
    else await d.accept();
  });
  const journey = new CommerceJourney(
    f.api,
    actor,
    (q) =>
      page.evaluate(
        (credits) => window.confirm(`批准本次报价 ${credits} 算力？`),
        Number(q.credits),
      ),
    0,
  );
  const sources = new Set([
    "index.html",
    "app.js",
    "replica.js",
    "styles.css",
    "ui-system.css",
    "replica.css",
  ]);
  let draft: JsonObject | undefined;
  let failure: unknown;
  await context.route("**/*", async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (url.href === movie && req.method() === "GET")
      return route.fulfill({
        path: sample("f067-synthetic.mp4"),
        contentType: "video/mp4",
        headers: { "Access-Control-Allow-Origin": host },
      });
    if (url.origin !== host) return route.abort();
    const file = url.pathname.slice(1) || "index.html";
    if (sources.has(file))
      return route.fulfill({ path: join(reference, file) });
    if (!file.startsWith("acceptance/"))
      return route.fulfill({ status: 404, body: "" });
    try {
      assert.equal(req.method(), "POST");
      assert.equal(req.headers().origin, host);
      const form = await new Response(
        new Uint8Array(req.postDataBuffer() ?? []),
        { headers: { "Content-Type": req.headers()["content-type"] } },
      ).formData();
      const settings = object(JSON.parse(String(form.get("settings"))));
      const image = form.get("image"),
        video = form.get("video");
      let result: JsonObject;
      if (file === "acceptance/replica") {
        assert(image instanceof File && video instanceof File);
        result = { url: await journey.replica(video, image, settings) };
      } else if (file === "acceptance/script") {
        assert(image instanceof File);
        draft = await journey.dramaScript(image, settings);
        result = draft;
      } else {
        assert.equal(file, "acceptance/video");
        assert(draft && draft.id === settings.draftId);
        result = {
          url: await journey.dramaVideo(
            draft,
            String(settings.scriptText),
            String(settings.resolution),
            String(settings.ratio),
          ),
        };
      }
      await route.fulfill({ json: result });
    } catch (error) {
      if (error instanceof QuoteCancelled)
        return route.fulfill({
          status: 409,
          json: { code: "QUOTE_CANCELLED", message: error.message },
        });
      failure = f.errors[0] ?? error;
      await route.fulfill({ status: 500, json: { error: "验收步骤失败" } });
    }
  });
  async function verifyDelivery(selector: string) {
    const output = page.locator(selector).filter({ hasText: movie });
    await output.waitFor();
    const sha = await output.evaluate(async (el) => {
      const response = await fetch(el.textContent.trim());
      if (!response.ok || response.headers.get("Content-Type") !== "video/mp4")
        throw new Error("成片交付失败");
      const hash = await crypto.subtle.digest(
        "SHA-256",
        await response.arrayBuffer(),
      );
      return [...new Uint8Array(hash)]
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    });
    assert.equal(
      sha,
      createHash("sha256")
        .update(await readFile(sample("f067-synthetic.mp4")))
        .digest("hex"),
    );
  }
  await context.addInitScript({
    path: join(import.meta.dirname, "page-bridge.js"),
  });
  try {
    replicaCase(f, true);
    await page.goto(`${host}/#video-replica`);
    await page.locator('[data-mode="match"]').click();
    await page.locator("#rpFile").setInputFiles(sample("f067-synthetic.mp4"));
    await page.locator("#rpName").fill("合成茶杯");
    await page
      .getByLabel("选择主图 1", { exact: true })
      .setInputFiles(sample("api-test-product.png"));
    await page.locator("#rpEditSettings").click();
    for (const [name, value] of [
      ["voice", "女声"],
      ["quality", "1080"],
      ["ratio", "3:4"],
      ["captions", "是"],
    ])
      await page
        .locator(`label:has(input[name="${name}"][value="${value}"])`)
        .click();
    await page.locator("#rpScript").fill("合成文案");
    await page.locator("#rpRun").click();
    await page
      .locator("#rpStatus")
      .filter({ hasText: "宿主已取消本次报价" })
      .waitFor();
    f.done();
    replicaCase(f);
    await page.locator("#rpRun").click();
    await verifyDelivery("#rpStatus");
    f.done();
    dramaCase(f);
    // 复用原应用菜单的监听器打开短剧页面。
    await page
      .locator("#shortDramaMenuLink")
      .evaluate((el) => (el as HTMLElement).click());
    await page
      .locator("#shortDramaUploadInput")
      .setInputFiles(sample("api-test-product.png"));
    await page.locator("#shortDramaProductName").fill("合成保温杯");
    await page.locator("#shortDramaSellingPoints").fill("便携保温");
    for (const [group, value] of [
      ["gender", "女"],
      ["age", "24-30"],
      ["tags", "新锐白领"],
      ["style", "家庭温情"],
    ])
      await page
        .locator(`[data-drama-group="${group}"] [data-value="${value}"]`)
        .click();
    await page.locator("#shortDramaGenerateScript").click();
    await page.locator("#shortDramaScriptEditor").waitFor();
    assert.equal(
      await page.locator("#shortDramaScriptEditor").inputValue(),
      scriptText,
    );
    await page.locator("#shortDramaScriptEditor").fill("修改后的合成剧本");
    for (const [group, value] of [
      ["quality", "1080P"],
      ["ratio", "1:1"],
    ])
      await page
        .locator(`[data-drama-group="${group}"] [data-value="${value}"]`)
        .click();
    await page.locator("#shortDramaGenerateVideo").click();
    await verifyDelivery("#shortDramaFormHint");
    assert.deepEqual(
      prompts,
      [12, 12, 5, 40].map((c) => `批准本次报价 ${c} 算力？`),
    );
    f.done();
  } catch (error) {
    throw failure ?? error;
  }
});
