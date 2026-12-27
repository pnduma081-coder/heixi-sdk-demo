export type SdkWorkbench = { merchant: string; backend: string; token: string };
export let sdkWorkbench: SdkWorkbench | undefined;
export function setSdkWorkbench(value: SdkWorkbench | undefined) {
  sdkWorkbench = value;
}
function workbenchFetch(path: string, init: RequestInit) {
  const headers = new Headers(init.headers);
  if (sdkWorkbench)
    headers.set("Authorization", `Bearer ${sdkWorkbench.token}`);
  return fetch((sdkWorkbench?.backend ?? "") + path, {
    ...init,
    headers,
    credentials: sdkWorkbench ? "omit" : "same-origin",
    redirect: "error",
  });
}
export async function fetchWorkbenchFile(
  path: string,
  signal: AbortSignal,
  userId?: string,
) {
  if (
    !/^\/files\/[a-f0-9]{64}$/.test(path) &&
    !/^\/api\/music-tracks\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/(?:[1-9]|1[0-6])$/i.test(
      path,
    ) &&
    !/^\/api\/commerce\/media\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(
      path,
    )
  )
    throw new Error("文件路径无效");
  const response = await workbenchFetch(path, {
    signal,
    headers: userId ? { "X-Demo-User": userId } : undefined,
  });
  if (!response.ok) throw new Error(`文件读取失败（HTTP ${response.status}）`);
  return response;
}
export async function api<T>(
  path: string,
  options: {
    body?: unknown;
    userId?: string;
    signal?: AbortSignal;
    form?: FormData;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.userId) headers["X-Demo-User"] = options.userId;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (!path.startsWith("/api/") || path.includes("\\"))
    throw new Error("商户接口路径无效");
  const response = await workbenchFetch(path, {
    method: options.body !== undefined || options.form ? "POST" : "GET",
    headers,
    body:
      options.form ||
      (options.body === undefined ? undefined : JSON.stringify(options.body)),
    signal: options.signal,
  });
  const value = await response.json();
  if (!response.ok)
    throw new ApiError(
      response.status,
      `${value.error || `HTTP ${response.status}`}${value.details ? `\n${JSON.stringify(value.details, null, 2)}` : ""}`,
      typeof value.businessCode === "string" ? value.businessCode : undefined,
      value.details,
    );
  return value;
}
export const pretty = (value: unknown) => JSON.stringify(value, null, 2);
export const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
export class ApiError extends Error {
  status: number;
  businessCode?: string;
  details?: unknown;
  constructor(
    status: number,
    message: string,
    businessCode?: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.businessCode = businessCode;
    this.details = details;
  }
}
