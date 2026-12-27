import type { CalculatorConfig, Ingredient, Product } from "."
import type { Action, ActionDetail } from "~/game"
import { getActionDetailOf, getPriceOf, getProcessingProduct } from "@/common/apis/game"
import { getBuffOf, getTalismanStatOf, getTeaIngredientList } from "@/common/apis/player"
import Calculator from "."

/**
 * 稀有伴生采集（游戏 2026-12-24 更新）：三个 100 级动作用基础资源命名（永恒神圣牛、空灵光辉纤维、远古神秘树），
 * 每次必得 1 个基础资源，再按 10% 掉一种新资源。新资源的物品名推不出动作名，这里按新资源指到对应动作；
 * 排行榜上这一行的收益是整张掉落表（基础资源 + 新资源）
 */
const RARE_GATHER_ACTIONS: Record<string, string> = {
  "/items/eternal_milk": "/actions/milking/eternal_holy_cow",
  "/items/ethereal_fiber": "/actions/foraging/ethereal_radiant_fiber",
  "/items/ancient_log": "/actions/woodcutting/ancient_arcane_tree"
}

export const gatheringSkills = ["milking", "foraging", "woodcutting"] as const

/** 地点由动作编号指定。多采地点没有对应的同名物品，不能从产物反推。 */
export function isGatherLocation(action?: ActionDetail): action is ActionDetail {
  return !!action?.dropTable?.length && action.function === "/action_functions/gathering"
    && gatheringSkills.some(skill => action.hrid.startsWith(`/actions/${skill}/`))
}

export function gatherAt(location: ActionDetail) {
  const action = location.hrid.split("/")[2] as Action
  const main = location.dropTable!.find(d => RARE_GATHER_ACTIONS[d.itemHrid] === location.hrid) ?? location.dropTable![0]
  return new GatherCalculator({ action, hrid: main.itemHrid, project: location.name, location: location.hrid })
}

export class GatherCalculator extends Calculator {
  get className() {
    return "GatherCalculator"
  }

  get actionLevel(): number {
    return this.actionItem.levelRequirement.level
  }

  get available(): boolean {
    return !!this.actionItem
  }

  constructor(config: CalculatorConfig & { location?: string }) {
    super(config)
    this.location = config.location
    this.includeRare = config.includeRare !== false
  }

  readonly includeRare: boolean
  readonly location?: string

  get actionItem() {
    if (this.location) return getActionDetailOf(this.location)
    // 彩虹奶酪是特例
    if (this.item.hrid === "/items/rainbow_milk" && this.action === "milking") {
      return getActionDetailOf(`/actions/milking/unicow`)
    }
    // 稀有伴生采集：新资源 → 对应的 100 级动作
    const rareAction = RARE_GATHER_ACTIONS[this.item.hrid]
    if (rareAction?.startsWith(`/actions/${this.action}/`)) {
      return getActionDetailOf(rareAction)
    }
    const actionKey = this.key?.replace(/milk$/, "cow").replace(/log$/, "tree")
    return getActionDetailOf(`/actions/${this.action}/${actionKey}`)
  }

  get timeCost(): number {
    return this.actionItem.baseTimeCost / this.speed
  }

  get ingredientList(): Ingredient[] {
    return getTeaIngredientList(this) || []
  }

  get productList(): Product[] {
    // 蓝图保留未启用的加工槽位，换装或分享后不会把连线移到精华或宝箱上。
    const keepProcessingSlots = !!this.location
    const gathering = getBuffOf(this.action, "Gathering")
    const processing = Math.min(1, Math.max(0, getBuffOf(this.action, "Processing")))
    const multiplier = (1 + gathering) * (1 + 2 * getTalismanStatOf("Abundance"))
    const main: Product[] = []
    const processed: Product[] = []
    for (const drop of this.actionItem.dropTable!) {
      // 多采及伴生按各条掉落的概率、数量分别折算。精华与稀有掉落不参与加工。
      const hrid = drop.itemHrid
      const expected = (drop.minCount + drop.maxCount) / 2 * (drop.dropRate ?? 1) * multiplier
      const recipe = getProcessingProduct(hrid)
      const converted = recipe ? expected * processing : 0
      main.push({ hrid, count: expected - converted, marketPrice: getPriceOf(hrid).bid })
      if (recipe && (processing || keepProcessingSlots)) {
        // 奇数余下的 1 件有 50% 概率产出 1 件，期望仍为 2:1，不向下取整。
        processed.push({ hrid: recipe.hrid, count: converted / recipe.inputCount, marketPrice: getPriceOf(recipe.hrid).bid })
      }
    }
    const list = [...main, ...processed]
    if (this.includeRare) {
      for (const drop of this.actionItem.essenceDropTable ?? []) {
        list.push({ hrid: drop.itemHrid, count: (drop.minCount + drop.maxCount) / 2, rate: drop.dropRate * (1 + this.essenceRatio), marketPrice: getPriceOf(drop.itemHrid).bid })
      }
      for (const drop of this.actionItem.rareDropTable ?? []) {
        list.push({ hrid: drop.itemHrid, count: (drop.minCount + drop.maxCount) / 2, rate: drop.dropRate * (1 + this.rareRatio), marketPrice: getPriceOf(drop.itemHrid).bid })
      }
    }
    return list
  }
}
