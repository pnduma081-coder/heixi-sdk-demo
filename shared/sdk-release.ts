export const localSdkPath = "/f065-sdk/black-rhino-sdk.iife.js";
export const onlineApiOrigin = "https://api.heixi.com";
export const onlineSdkVersion = "0.4.0";
export type OnlineSdkVersion = "0.4.0" | "0.6.0";
export const documentationVersions = ["0.6.0", "0.4.0", "0.3.0"] as const;
export const latestSdkVersion = documentationVersions[0];
export function startupSdkVersion(
  args: readonly string[],
): OnlineSdkVersion | undefined {
  if (args.includes("--sdk-040")) return "0.4.0";
  if (args.includes("--sdk-060")) return "0.6.0";
  if (args.includes("--sdk-latest")) return latestSdkVersion;
  return undefined;
}
export type MerchantVersion = (typeof documentationVersions)[number];
export function resolveSdkVersion(
  value: unknown = onlineSdkVersion,
): OnlineSdkVersion {
  if (value === "0.4.0" || value === "0.6.0") return value;
  throw new Error("宿主 SDK 版本须为 0.4.0 或 0.6.0");
}
export function sdkScriptUrl(version: OnlineSdkVersion) {
  return `https://cdn.heixi.com/online/merchant-sdk/${resolveSdkVersion(version)}/black-rhino-sdk.iife.js`;
}
export const onlineSdkUrl = sdkScriptUrl(onlineSdkVersion);
export function sdkDocs(version: MerchantVersion = onlineSdkVersion) {
  if (!documentationVersions.includes(version))
    throw new Error("不支持的文档版本");
  const base = `https://cdn.heixi.com/online/merchant-sdk/docs/${version}`;
  return {
    sdkDocsUrl: `${base}/sdk.html`,
    apiDocsUrl: `${base}/api.html`,
    sdkMarkdownUrl: `${base}/sdk.md`,
    apiMarkdownUrl: `${base}/api.md`,
    openApiUrl: `${base}/openapi.json`,
  };
}
