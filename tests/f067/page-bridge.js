// 仅由隔离页面测试加载。沿用参考页选材、表单校验与选项交互，在提交处替换演示生成。
(() => {
  const el = (id) => document.getElementById(id);
  const group = (name) =>
    [
      ...document.querySelectorAll(
        `#shortDramaPage [data-drama-group="${name}"] .is-selected`,
      ),
    ].map((b) => b.dataset.value);
  let reference, product, cover, draft;
  document.addEventListener(
    "change",
    (event) => {
      const input = event.target;
      if (input.id === "rpFile") reference = input.files[0];
      if (input.getAttribute("aria-label") === "选择主图 1")
        product = input.files[0];
      if (input.id === "shortDramaUploadInput") cover = input.files[0];
    },
    true,
  );
  async function submit(action, settings, files, output) {
    const form = new FormData();
    form.set("settings", JSON.stringify(settings));
    for (const [name, file] of Object.entries(files)) form.set(name, file);
    // Chrome 的路由拦截可能省略磁盘文件分段；显式序列化保留合成素材字节。
    const multipart = new Response(form);
    const response = await fetch(`/acceptance/${action}`, {
      method: "POST",
      headers: multipart.headers,
      body: await multipart.arrayBuffer(),
    });
    const result = await response.json();
    if (response.status === 409 && result.code === "QUOTE_CANCELLED") {
      output.textContent = result.message;
      return null;
    }
    if (!response.ok) throw new Error("验收请求失败");
    output.textContent = result.url ?? result.scriptText;
    return result;
  }
  document.addEventListener(
    "submit",
    async (event) => {
      const form = event.target;
      if (!["rpForm", "shortDramaForm"].includes(form.id)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (form.id === "rpForm") {
        const choice = (name) => form.elements.namedItem(name).value;
        await submit(
          "replica",
          {
            mode:
              document.querySelector(
                "#replicaPage [data-mode][aria-pressed=true]",
              ).dataset.mode === "match"
                ? "EXACT"
                : "SIMILAR",
            productName: el("rpName").value.trim(),
            resolution: `${choice("quality")}p`,
            aspectRatio: choice("ratio"),
            audio: {
              voiceGender: { 随机: "RANDOM", 男声: "MALE", 女声: "FEMALE" }[
                choice("voice")
              ],
              script: el("rpScript").value.trim(),
            },
            subtitles: {
              removeOriginal: choice("clean") === "是",
              generateNew: choice("captions") === "是",
            },
          },
          { video: reference, image: product },
          el("rpStatus"),
        );
      } else {
        const nextDraft = await submit(
          "script",
          {
            productName: el("shortDramaProductName").value.trim(),
            sellingPoints: el("shortDramaSellingPoints").value.trim(),
            audience: {
              gender: { 不限: "ANY", 女: "FEMALE", 男: "MALE" }[
                group("gender")[0]
              ],
              ageGroup: group("age")[0],
              tags: group("tags"),
            },
            storyStyle: group("style")[0],
            durationSeconds: 20,
          },
          { image: cover },
          el("shortDramaFormHint"),
        );
        if (!nextDraft) return;
        draft = nextDraft;
        el("shortDramaScriptEmpty").hidden = true;
        el("shortDramaScriptResult").hidden = false;
        el("shortDramaScriptEditor").value = draft.scriptText;
        el("shortDramaGenerateVideo").disabled = false;
      }
    },
    true,
  );
  document.addEventListener(
    "click",
    async (event) => {
      if (!event.target.closest("#shortDramaGenerateVideo")) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      await submit(
        "video",
        {
          draftId: draft.id,
          scriptText: el("shortDramaScriptEditor").value,
          resolution: group("quality")[0].toLowerCase(),
          ratio: group("ratio")[0],
        },
        {},
        el("shortDramaFormHint"),
      );
    },
    true,
  );
})();
