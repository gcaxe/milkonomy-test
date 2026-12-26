import type { RouteRecordRaw } from "vue-router"
import locale from "@/locales"

const Layouts = () => import("@/layouts/index.vue")
const RecommendSearch = () => import("@/pages/multistep/components/RecommendSearch.vue")
const { t } = locale.global

/**
 * 公开路由配置
 * 这些路由将在公开版本中包含
 */
export const publicRoutes: RouteRecordRaw[] = [
  {
    path: "/redirect",
    component: Layouts,
    meta: {
      hidden: true
    },
    children: [
      {
        path: ":path(.*)",
        component: () => import("@/pages/redirect/index.vue")
      }
    ]
  },
  {
    path: "/403",
    component: () => import("@/pages/error/403.vue"),
    meta: {
      hidden: true
    }
  },
  {
    path: "/404",
    component: () => import("@/pages/error/404.vue"),
    meta: {
      hidden: true
    },
    alias: "/:pathMatch(.*)*"
  },
  {
    path: "/",
    component: Layouts,
    redirect: "/dashboard",
    children: [
      {
        path: "dashboard",
        component: () => import("@/pages/dashboard/index.vue"),
        name: "Dashboard",
        meta: {
          title: t("首页"),
          svgIcon: "dashboard",
          affix: true
        }
      }
    ]
  },
  {
    path: "/multistep-tools",
    component: Layouts,
    redirect: "/multistep",
    meta: {
      title: t("多步工具"),
      elIcon: "Share"
    },
    children: [
      {
        path: "/multistep",
        component: () => import("@/pages/multistep/index.vue"),
        name: "Multistep",
        meta: {
          title: t("多步利润蓝图"),
          affix: false
        }
      },
      {
        path: "/multistep-checkup",
        component: () => import("@/pages/multistep/checkup/index.vue"),
        name: "MultistepCheckup",
        meta: {
          title: t("多步路线体检"),
          affix: false
        }
      },
      {
        path: "/recommend-pre",
        component: RecommendSearch,
        props: { mode: "pre" },
        name: "RecommendPre",
        meta: {
          viewKey: "multistep-recommend",
          title: t("税前多步配方推荐"),
          affix: false
        }
      },
      {
        path: "/recommend-post",
        component: RecommendSearch,
        props: { mode: "post" },
        name: "RecommendPost",
        meta: {
          viewKey: "multistep-recommend",
          title: t("税后多步配方推荐"),
          affix: false
        }
      }
    ]
  },
  {
    path: "/",
    component: Layouts,
    redirect: "/upgrade",
    children: [
      {
        path: "upgrade",
        component: () => import("@/pages/upgrade/index.vue"),
        name: "Upgrade",
        meta: {
          title: t("装备优化"),
          elIcon: "MagicStick",
          affix: false
        }
      }
    ]
  },
  {
    path: "/",
    component: Layouts,
    redirect: "/enhancer",
    children: [
      {
        path: "enhancer",
        component: () => import("@/pages/enhancer/index.vue"),
        name: "Enhancer",
        meta: {
          title: t("强化计算"),
          elIcon: "MagicStick",
          affix: true
        }
      }
    ]
  },
  {
    path: "/",
    component: Layouts,
    redirect: "/jungle",
    children: [
      {
        path: "jungle",
        component: () => import("@/pages/jungle/index.vue"),
        name: "Jungle",
        meta: {
          title: t("打野工具"),
          affix: false,
          elIcon: "Compass"
        }
      }
    ]
  },
  {
    path: "/",
    component: Layouts,
    redirect: "/philosopher",
    children: [
      {
        path: "philosopher",
        component: () => import("@/pages/philosopher/index.vue"),
        name: "Philosopher",
        meta: {
          title: t("贤者镜计算"),
          itemIconHrid: "/items/philosophers_mirror",
          affix: false
        }
      }
    ]
  },
  {
    path: "/",
    component: Layouts,
    redirect: "/talisman",
    children: [
      {
        path: "talisman",
        component: () => import("@/pages/talisman/index.vue"),
        name: "Talisman",
        meta: {
          title: t("符石计算器"),
          itemIconHrid: "/items/basic_talisman_core",
          affix: false,
          /** 符石系统还在测试服，侧栏标题旁显示「测试版」角标 */
          beta: true
        }
      }
    ]
  },
  {
    path: "/",
    component: Layouts,
    redirect: "/junglerit",
    meta: {
      title: t("强化工具"),
      elIcon: "Compass"
    },
    children: [
      {
        path: "junglerit",
        component: () => import("@/pages/junglest/inherit.vue"),
        name: "junglerit",
        meta: {
          title: t("继承打野工具"),
          affix: false,
          elIcon: "Compass"
        }
      },
      {
        path: "inherit",
        component: () => import("@/pages/inherit/index.vue"),
        name: "inherit",
        meta: {
          title: t("继承"),
          affix: false,
          elIcon: "Compass"
        }
      },
      {
        path: "decompose",
        component: () => import("@/pages/decompose/index.vue"),
        name: "decompose",
        meta: {
          title: t("分解"),
          affix: false,
          elIcon: "Compass"
        }
      },
      {
        path: "pickout",
        component: () => import("@/pages/jungle/pickout.vue"),
        name: "Pickout",
        meta: {
          title: t("捡漏工具"),
          affix: false,
          elIcon: "Compass"
        }
      },
      {
        path: "enhanposer",
        component: () => import("@/pages/enhanposer/index.vue"),
        name: "Enhanposer",
        meta: {
          title: t("强化分解"),
          affix: false,
          elIcon: "Box"
        }
      },
      {
        path: "enhanposest",
        component: () => import("@/pages/enhanposer/enhanposest.vue"),
        name: "Enhanposest",
        meta: {
          title: t("超级强化分解"),
          affix: false,
          elIcon: "Box"
        }
      }
    ]
  }
]
