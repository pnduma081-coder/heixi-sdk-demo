// Run on the merchant's own computer. This endpoint is never served through the tunnel.
const origin = process.argv.includes("--https")
  ? "https://127.0.0.1:3443"
  : "http://127.0.0.1:3443";
try {
  const response = await fetch(`${origin}/merchant-workspace/pair-code`, {
    method: "POST",
    headers: { Origin: origin },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok)
    throw new Error("请确认本机工作台正在运行，且已配置商户身份和 HTTPS 宿主");
  const { code, expiresAt } = await response.json();
  if (typeof code !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(code))
    throw new Error("本机工作台未签发配对码");
  console.info(
    `商户工作台一次性配对码：${code}\n到期时间：${new Date(expiresAt).toLocaleTimeString("zh-CN")}。请只在自己的设备输入。`,
  );
} catch (error) {
  console.error(
    error instanceof TypeError
      ? "未能连接本机工作台，请先启动 pnpm dev。"
      : error.message,
  );
  process.exitCode = 1;
}
