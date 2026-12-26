import type { Match, SearchOptions, SearchProgress, Step, TaxMode } from "./routeSearch"
import { toRaw } from "vue"
import { getGameDataApi } from "@/common/apis/game"
import { estimateDailyVolume, marketVolumeSamples } from "@/common/apis/game/volume"
import { SELL_TAX_FACTOR } from "@/common/constants/market"
import { COIN_HRID, useGameStoreOutside } from "@/pinia/stores/game"
import { balanceAndMutate, multistepPrice } from "./balance"
import { buildPlan } from "./planGraph"
import { buildMultistepCalculator, findProducingActionOf, getAlchemyActionOptionsOf, getFuncOutputPins, getProtectionOptionsOf, prosperityOf, resolveEnhanceRecipe, resolveRecipeA, resolveRecipeB } from "./recipes"
import { searchRoutes } from "./routeSearch"
import { searchInWorker } from "./searchWorker"
import { purchaseLimits } from "./supplies"

export { buildPlan } from "./planGraph"

type Action = Pick<Step, "actionHrid" | "funcClass" | "mainItemHrid" | "catalystRank">

/** 紫节点按蓝图定价。缺货的原料可以接上游自制，但缺货的外购项不能当作负成本。 */
function prepareStep(action: Action, pins: { hrid: string }[]): Step | null {
  const calc = buildMultistepCalculator(action)
  if (!calc?.available || !pins.length) return null
  const time = calc.effectiveTimeCost / calc.efficiency
  if (!(time > 0 && calc.successRate > 0)) return null
  const ingredients = calc.ingredientListWithPrice
  const used = new Set<number>()
  const inputs: Step["inputs"] = []
  for (const { hrid } of pins) {
    const index = ingredients.findIndex((v, i) => v.hrid === hrid && !used.has(i))
    if (index < 0) return null
    used.add(index)
    inputs.push({ hrid, count: ingredients[index].count, price: multistepPrice(hrid, 0, "ask") })
  }
  let hiddenCost = 0
  for (const [i, item] of ingredients.entries()) {
    if (used.has(i)) continue
    const price = multistepPrice(item.hrid, 0, "ask", item.price)
    if (price < 0 && item.count > 0) return null
    // 额外茶也纳入外购量限制，但无蓝图引脚，不作为接线候选。
    if (item.hrid !== COIN_HRID) inputs.push({ hrid: item.hrid, price, count: item.count, auto: true })
    else hiddenCost += price * item.count
  }
  const outputs = getFuncOutputPins(action, 0, calc).map((pin, i) => {
    const item = calc.productListWithPrice[i]
    const price = Math.max(0, multistepPrice(pin.hrid, pin.level, "bid", item.price))
    return {
      hrid: pin.hrid,
      count: item.count * (item.rate ?? 1) * calc.successRate,
      price,
      tax: pin.hrid === COIN_HRID ? 0 : price * (1 - SELL_TAX_FACTOR),
      main: !pin.mundane
    }
  })
  return { ...action, inputs, outputs, time, hiddenCost, prosperityCoin: prosperityOf(calc) }
}

/** 强化仅用作末步。限购的保护材料可能缩短工时，继续比较到第一种不限量的材料。 */
function enhanceSteps(hrid: string, levels: NonNullable<SearchOptions["enhance"]>, excluded: Set<string>, limited: Set<string>): Step[] {
  const { enhanceLevel, protectLevel } = levels
  const price = multistepPrice(hrid, enhanceLevel, "bid")
  if (price <= 0 || excluded.has(hrid)) return []
  const protections = getProtectionOptionsOf(hrid)
    .map(o => ({ hrid: o.hrid, price: multistepPrice(o.hrid, 0, "ask") }))
    .filter(o => o.price >= 0 && !excluded.has(o.hrid))
    .sort((a, b) => a.price - b.price)
  const protecting = protectLevel < enhanceLevel
  if (protecting && !protections.length) return []
  const protectionHrid = protections[0]?.hrid ?? hrid
  // 同一装备和起保等级只需解一次强化期望。保护材料的种类不改变保护次数和工时。
  const recipe = resolveEnhanceRecipe({ id: "enhance", kind: "func", funcClass: "C", hrid: "", mainItemHrid: hrid, x: 0, y: 0, ...levels, protectionHrid })
  if (recipe.inputs.some(i => !i.auto && excluded.has(i.hrid))) return []
  const inputs = [...recipe.inputs, ...recipe.tea].map(i => ({ ...i, price: multistepPrice(i.hrid, i.level, "ask") }))
  const first: Step = {
    funcClass: "C",
    mainItemHrid: hrid,
    actionHrid: "/actions/enhancing/enhance",
    catalystRank: 0,
    inputs,
    outputs: [{ hrid, count: 1, price, tax: price * (1 - SELL_TAX_FACTOR), main: true }],
    enhance: { ...levels, protectionHrid },
    hiddenCost: 0,
    time: recipe.timeCost
  }
  const variants = [first]
  if (!protecting || !limited.has(protectionHrid)) return variants
  // 保护材料可能和自制本体同名，按右侧引脚替换，保留本体、强化材料、金币与茶。
  const slot = recipe.inputs.findIndex(i => i.position === "right")
  for (const item of protections.slice(1)) {
    variants.push({
      ...first,
      inputs: inputs.map((input, index) => index === slot ? { ...input, ...item } : input),
      enhance: { ...levels, protectionHrid: item.hrid }
    })
    if (!limited.has(item.hrid)) break
  }
  return variants
}

/** 税后只搜未强化配方。按物品分类收集技能书，成交量沿用体检的完整小时样本。 */
export function postMarketFilters(excludeBooks: boolean, excludeLowVolume: boolean) {
  if (!excludeBooks && !excludeLowVolume) return {}
  // 游戏数据和行情快照整体替换。只追踪这三处引用，避免为每件物品的 24 个小时建立响应式依赖。
  const store = useGameStoreOutside()
  const items = toRaw(store.gameData)?.itemDetailMap ?? {}
  const market = toRaw(store.marketData)
  const history = toRaw(store.volHistory)
  const postBooks: string[] | undefined = excludeBooks ? [] : undefined
  const postDailyVolumes: Record<string, number> | undefined = excludeLowVolume ? {} : undefined
  for (const item of Object.values(items)) {
    if (item.categoryHrid === "/item_categories/ability_book") postBooks?.push(item.hrid)
    if (!postDailyVolumes || !item.isTradable || item.hrid === COIN_HRID) continue
    const { day, samples } = estimateDailyVolume(marketVolumeSamples(market, history, item.hrid, 0, 24))
    if (samples >= 3 && day != null) postDailyVolumes[item.hrid] = day
  }
  return { postBooks, postDailyVolumes: postDailyVolumes && Object.keys(postDailyVolumes).length ? postDailyVolumes : undefined }
}

/** 每次搜索只解析一次各加工动作，不跨行情、装配、手动价或买卖档位复用价格。 */
export async function collectSingleSteps(options: SearchOptions, signal?: AbortSignal) {
  const { itemDetailMap } = getGameDataApi()
  const excluded = new Set(options.excludeItems)
  const steps: Step[] = []
  const limited = new Set(purchaseLimits(options).map(([item]) => item))
  function allowed(skill: string) {
    return !options.primary || options.primary === skill || options.secondary === skill
  }
  function blocked(hrid: string) {
    const equipment = itemDetailMap[hrid]?.equipmentDetail
    if (!equipment) return false
    return equipment.type === "/equipment_types/charm" ? options.excludeCharms : options.excludeEquipment
  }
  function add(action: Action, inputs: { hrid: string }[]) {
    if (inputs.some(i => excluded.has(i.hrid) || blocked(i.hrid))) return
    const step = prepareStep(action, inputs)
    if (step && !step.outputs.some(o => o.main && o.count > 0 && blocked(o.hrid))) steps.push(step)
  }
  let lastYield = performance.now()
  for (const { hrid } of Object.values(itemDetailMap)) {
    if (performance.now() - lastYield >= 16) {
      await new Promise(resolve => setTimeout(resolve, 0))
      lastYield = performance.now()
    }
    signal?.throwIfAborted()
    if (blocked(hrid)) continue
    const actionHrid = findProducingActionOf(hrid)
    if (actionHrid && allowed(actionHrid.split("/")[2])) {
      add({ funcClass: "A", mainItemHrid: hrid, actionHrid, catalystRank: 0 }, resolveRecipeA(actionHrid).inputs)
      const item = itemDetailMap[hrid]
      if (options.enhance && (!options.target || options.target === hrid) && item.isTradable && item.equipmentDetail && item.enhancementCosts?.length) {
        steps.push(...enhanceSteps(hrid, options.enhance, excluded, limited))
      }
    }
    if (options.enhance || !allowed("alchemy") || excluded.has(hrid)) continue
    for (const option of getAlchemyActionOptionsOf(hrid)) {
      for (const rank of [0, 1, 2] as const) {
        add({ funcClass: "B", mainItemHrid: hrid, actionHrid: option.actionHrid, catalystRank: rank }, resolveRecipeB(hrid, option.key, rank).inputs)
      }
    }
  }
  return steps
}

export async function searchChains(options: SearchOptions, onProgress?: (p: SearchProgress) => void, signal?: AbortSignal, background?: { onFallback: () => void }) {
  const steps = await collectSingleSteps(options, signal)
  if (background) return searchInWorker({ steps, options }, onProgress, signal ?? new AbortController().signal, background.onFallback)
  return searchRoutes(steps, options, onProgress, signal)
}

export function evaluateMatch(match: Match, mode: TaxMode) {
  const plan = buildPlan(match, mode)
  const result = balanceAndMutate(plan.nodes, plan.wires, plan.rows)
  return { plan, result }
}
