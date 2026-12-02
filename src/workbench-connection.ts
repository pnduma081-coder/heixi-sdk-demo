import { type SdkWorkbench, setSdkWorkbench } from "./api.ts";

const stateKey = "merchant-workbench-session-v1";
const loopback = "http://127.0.0.1:3443";
const expiredMessage = "工作台授权已过期，请重新连接自己的商户。";
type Grant = { token: string; issuer: string };
async function post(
  backend: string,
  path: string,
  body?: object,
  token?: string,
) {
  const res = await fetch(`${backend}/merchant-workspace/${path}`, {
    method: "POST",
    credentials: backend === location.origin ? "same-origin" : "omit",
    redirect: "error",
    headers: {
      ...(body && { "Content-Type": "application/json" }),
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  return res;
}
async function activate(grant: Grant, backend: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(grant.token) || !grant.issuer)
    throw new Error("无效的商户授权");
  if (grant.issuer === document.documentElement.dataset.workbenchIssuer) {
    backend = location.origin;
    if (!(await post(backend, "activate", undefined, grant.token)).ok)
      throw new Error(expiredMessage);
  }
  const state = { backend, token: grant.token, merchant: backend };
  sessionStorage.setItem(stateKey, JSON.stringify(state));
  setSdkWorkbench(state);
}
export async function connectWorkbench(code?: string) {
  const backend = code ? location.origin : loopback;
  let response: Response;
  try {
    response = await post(
      backend,
      code ? "pair" : "connect",
      code ? { code } : undefined,
    );
  } catch {
    throw new Error(
      "未连接到你的商户服务。可在运行服务的电脑上执行 pnpm workbench:pair，再在这里输入配对码。",
    );
  }
  if (!response.ok)
    throw new Error(
      code
        ? "配对码无效或已过期，请使用新配对码。"
        : "本机服务未授权此工作台来源。请核对自己的商户配置，或使用配对码。",
    );
  await activate(await response.json(), backend);
}
export async function restoreWorkbench() {
  const stored = sessionStorage.getItem(stateKey);
  if (stored) {
    try {
      const state: SdkWorkbench = JSON.parse(stored);
      if (
        [location.origin, loopback].includes(state.backend) &&
        /^[A-Za-z0-9_-]{43}$/.test(state.token)
      ) {
        setSdkWorkbench(state);
        return true;
      }
    } catch {
      /* 旧版本或失效的浏览器状态重新连接 */
    }
    sessionStorage.removeItem(stateKey);
  }
  const res = await post(location.origin, "resume");
  if (res.status === 401 || res.status === 403 || res.status === 404)
    return false;
  if (!res.ok) throw new Error("无法读取商户会话，请稍后重试。");
  const grant: Grant = await res.json();
  await activate(grant, location.origin);
  return true;
}
export function forgetWorkbench() {
  sessionStorage.removeItem(stateKey);
  setSdkWorkbench(undefined);
}
export async function disconnectWorkbench(state: SdkWorkbench) {
  const response = await post(state.backend, "logout", undefined, state.token);
  if (!response.ok && response.status !== 401)
    throw new Error("退出商户身份失败，请重试。");
  forgetWorkbench();
}
