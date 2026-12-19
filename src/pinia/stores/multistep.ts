import type { MultistepPlan } from "@/pages/multistep/types"
import type { searchChains } from "@/pages/multistep/utils/recommend"
import type { SearchSkill } from "@/pages/multistep/utils/routeSearch"
import type { SupplyLimits } from "@/pages/multistep/utils/supplies"
import { defineStore } from "pinia"
import { reactive, shallowRef } from "vue"

export const EXCLUDE_KEY = "multistep-recommend-exclude-items"

function loadExcludeItems(): string[] {
  try {
    const data = JSON.parse(localStorage.getItem(EXCLUDE_KEY) ?? "null")
    if (Array.isArray(data) && data.every(x => typeof x === "string")) return data
  } catch {
    // 未保存或不能读取时采用默认值
  }
  return ["/items/sunstone"]
}

interface SearchRun {
  key: string
  elapsed: number
  result: Awaited<ReturnType<typeof searchChains>>
}

/** 两页共用筛选和最近一轮结果。榜单只整体替换，避免给几千条路线创建深层代理。 */
export const useMultistepRecommendStore = defineStore("multistep-recommend", () => {
  const filters = reactive({
    specialty: "all" as "all" | "one" | "two" | "enhance",
    primary: "alchemy" as SearchSkill,
    secondary: "crafting" as SearchSkill,
    craft: "crafting" as SearchSkill,
    minShare: 0,
    capitalM: undefined as number | undefined,
    standbyM: undefined as number | undefined,
    startLimit: undefined as number | undefined,
    materialLimits: {} as Record<string, number | undefined>,
    enhanceLevel: 10,
    protectLevel: 7,
    thresholdM: 70,
    maxII: 2,
    maxPurpleNodes: 7,
    minDailyM: 0,
    profitRateMin: 0,
    pathLimitK: 100,
    start: "",
    target: "",
    branchTarget: "",
    sharedOutputs: true,
    excludeEquipment: true,
    excludeCharms: true,
    excludeItems: loadExcludeItems()
  })
  const run = shallowRef<SearchRun>()
  // 只在本次页面会话中共用，不计入搜索条件，也不写入分享码。
  const backgroundSearch = shallowRef(false)
  const checkupPlan = shallowRef<{ plan: MultistepPlan, limits: SupplyLimits }>()
  return { filters, run, checkupPlan, backgroundSearch }
})
