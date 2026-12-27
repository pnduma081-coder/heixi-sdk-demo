import { createRouter, createWebHistory } from "vue-router";
import AccountPages from "./AccountPages.vue";
import ApiPanel from "./ApiPanel.vue";
import ApiTestPage from "./ApiTestPage.vue";
import {
  accountPages,
  apiDebugPage,
  apiTestPage,
  localApiPages,
  routeTools,
} from "./navigation.ts";
import SdkPanel from "./SdkPanel.vue";
import WorkspaceHome from "./WorkspaceHome.vue";

const localComponents = {
  "commerce-replacement": () => import("./studio/ReplacementPage.vue"),
  "music-studio": () => import("./studio/MusicPage.vue"),
  "viral-replication": () => import("./replica/ReplicaApiPage.vue"),
  "short-drama": () => import("./drama/DramaApiPage.vue"),
  "digital-human": () => import("./CommerceApiPanel.vue"),
};
export function createPlatformRouter() {
  return createRouter({
    history: createWebHistory(),
    routes: [
      {
        path: "/",
        component: WorkspaceHome,
        meta: { title: "首页", section: "home" },
      },
      {
        path: apiTestPage.path,
        component: ApiTestPage,
        meta: {
          title: apiTestPage.title,
          section: apiTestPage.section,
          group: "api-test",
        },
      },
      ...routeTools.map((tool) => ({
        path: tool.path,
        component: SdkPanel,
        meta: { title: tool.title, group: tool.group, sdkPage: tool.page },
      })),
      ...localApiPages.map((page) => ({
        path: page.path,
        component: localComponents[page.tool],
        meta: { title: page.title, section: "local-api", tool: page.tool },
      })),
      {
        path: apiDebugPage.path,
        component: ApiPanel,
        meta: { title: apiDebugPage.title, section: "api" },
      },
      ...accountPages.map((page) => ({
        path: page.path,
        component: AccountPages,
        meta: { title: page.title, section: page.section },
      })),
      { path: "/:pathMatch(.*)*", redirect: "/" },
    ],
  });
}
