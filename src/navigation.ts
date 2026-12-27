import { type ComputedRef, computed } from "vue";
import { useRoute } from "vue-router";
import { type CommerceTool, commerceTools } from "../shared/commerce.ts";
import { pages } from "../shared/examples.ts";
import {
  type OnlineSdkVersion,
  onlineSdkVersion,
} from "../shared/sdk-release.ts";

export type ToolPage = {
  page: string;
  title: string;
  path: string;
  group: string;
  onlyVersion?: OnlineSdkVersion;
};
const legacyOnly = new Set<string>([
  "video:MODEL_SELLING",
  "video:PRODUCT_REPLACEMENT",
  "apparel:APPAREL_TRY_ON",
  "apparel:SHOES_TRY_ON",
]);
const newPages = [
  ["creative_image", "创意生图"],
  ["video:VIRAL_REPLICATION", "爆款复刻"],
  ["video:COMMERCE_REPLACEMENT", "带货替换"],
  ["music_studio", "配乐工作室"],
  ["video:SHORT_DRAMA_COMMERCE", "短剧带货"],
  ["video:DIGITAL_HUMAN", "AI 数字人"],
] as const;
// 这里的三个工具使用独立的电商接口。带货替换单独分组，仍走普通视频。
const commerceTargets: Readonly<Record<string, CommerceTool | undefined>> = {
  "video:VIRAL_REPLICATION": "viral-replication",
  "video:SHORT_DRAMA_COMMERCE": "short-drama",
  "video:DIGITAL_HUMAN": "digital-human",
};
export function commerceToolFor(page: string | null) {
  return page ? commerceTargets[page] : undefined;
}
const modernTitles: Readonly<Record<string, string>> = {
  creative_image: "自由生图",
  main_image: "爆款首图",
  detail_page: "A+详情",
  translation: "图文翻译",
  aigc: "灵感广场",
  "video:PRODUCT_REPLACE": "图生视频",
};
function tool(
  page: string,
  title: string,
  onlyVersion?: OnlineSdkVersion,
): ToolPage {
  return {
    page,
    title,
    onlyVersion,
    path: `/create/${page.replace(":", "/").toLowerCase().replaceAll("_", "-")}`,
    group:
      page === "video:COMMERCE_REPLACEMENT"
        ? "commerce-replacement"
        : page.startsWith("apparel:")
          ? "apparel"
          : page.startsWith("video:")
            ? "video"
            : page,
  };
}
export const routeTools = [
  ...pages.map(([page, title]) =>
    tool(page, title, legacyOnly.has(page) ? "0.4.0" : undefined),
  ),
  ...newPages.map(([page, title]) => tool(page, title, "0.6.0")),
];
export function toolsFor(version: OnlineSdkVersion = onlineSdkVersion) {
  return routeTools
    .filter((t) => !t.onlyVersion || t.onlyVersion === version)
    .map((t) =>
      version === "0.6.0"
        ? {
            ...t,
            group: commerceToolFor(t.page) ?? t.group,
            title: modernTitles[t.page] ?? t.title,
          }
        : t,
    );
}
export const tools = toolsFor();
const menuItems = [
  { group: "main_image", title: "商品主图", icon: "image" },
  { group: "detail_page", title: "详情页", icon: "layout" },
  { group: "ecommerce_poster", title: "电商套图", icon: "layers" },
  { group: "creative_image", title: "创意生图", icon: "image" },
  { group: "video", title: "AI 视频", icon: "video" },
  { group: "aigc", title: "无限画布", icon: "canvas" },
  { group: "apparel", title: "AI 服装", icon: "shirt" },
  { group: "translation", title: "图片翻译", icon: "translate" },
];
const modernMenu = [
  { group: "creative_image", title: "自由生图", icon: "image", section: "" },
  {
    group: "main_image",
    title: "爆款首图",
    icon: "image",
    section: "电商生图",
  },
  {
    group: "detail_page",
    title: "A+详情",
    icon: "layout",
    section: "电商生图",
  },
  {
    group: "ecommerce_poster",
    title: "电商套图",
    icon: "layers",
    section: "电商生图",
  },
  { group: "apparel", title: "AI 模特", icon: "shirt", section: "电商生图" },
  { group: "video", title: "创意视频", icon: "video", section: "" },
  {
    group: "viral-replication",
    title: commerceTools["viral-replication"],
    icon: "replica",
    section: "电商视频",
  },
  {
    group: "commerce-replacement",
    title: "带货替换",
    icon: "replacement",
    section: "电商视频",
  },
  {
    group: "digital-human",
    title: commerceTools["digital-human"],
    icon: "voice",
    section: "电商视频",
  },
  {
    group: "short-drama",
    title: commerceTools["short-drama"],
    icon: "drama",
    section: "电商视频",
  },
  { group: "music_studio", title: "配乐工作室", icon: "music", section: "" },
  { group: "aigc", title: "灵感广场", icon: "canvas", section: "" },
  { group: "translation", title: "图文翻译", icon: "translate", section: "" },
];
export function menuFor(
  activeTools: ToolPage[],
  version: OnlineSdkVersion = onlineSdkVersion,
) {
  const items =
    version === "0.6.0"
      ? modernMenu
      : menuItems.map((item) => ({ ...item, section: "" }));
  return items.flatMap((item) => {
    const target = activeTools.find((t) => t.group === item.group);
    return target ? [{ ...item, path: target.path }] : [];
  });
}
export const menu = menuFor(tools);
export const localApiPages = [
  {
    tool: "viral-replication",
    title: "爆款复刻",
    path: "/local-api/viral-replication",
    icon: "replica",
  },
  {
    tool: "commerce-replacement",
    title: "带货替换",
    path: "/local-api/commerce-replacement",
    icon: "replacement",
  },
  {
    tool: "short-drama",
    title: "短剧带货",
    path: "/local-api/short-drama",
    icon: "drama",
  },
  {
    tool: "digital-human",
    title: "AI 数字人",
    path: "/local-api/digital-human",
    icon: "voice",
  },
  {
    tool: "music-studio",
    title: "配乐工作室",
    path: "/local-api/music-studio",
    icon: "music",
  },
] as const;
export const accountPages = [
  { path: "/works", title: "我的作品", icon: "folder", section: "works" },
  { path: "/users", title: "用户管理", icon: "users", section: "users" },
  { path: "/credits", title: "消耗记录", icon: "wallet", section: "credits" },
  {
    path: "/integration",
    title: "接入设置",
    icon: "settings",
    section: "integration",
  },
];
export const apiDebugPage = {
  path: "/api",
  title: "API 调试",
  icon: "code",
  section: "api",
};
export const apiTestPage = {
  path: "/api-test",
  title: "API 测试",
  icon: "code",
  section: "api-test",
};
export function usePage(activeTools: ComputedRef<ToolPage[]>) {
  const route = useRoute();
  return computed(() => {
    const active = activeTools.value.find((t) => t.page === route.meta.sdkPage);
    return {
      title: active?.title ?? String(route.meta.title || "创作工作台"),
      group: active?.group ?? String(route.meta.group || ""),
      sdkPage:
        typeof route.meta.sdkPage === "string" ? route.meta.sdkPage : null,
      section: String(route.meta.section || ""),
      resourceId:
        typeof route.query.work === "string" && route.meta.sdkPage === "aigc"
          ? route.query.work
          : undefined,
    };
  });
}
