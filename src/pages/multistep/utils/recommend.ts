import type { GraphNode, GraphWire, MultistepPlan } from "../types"
import type { Match, SearchOptions, SearchProgress, Step, TaxMode } from "./routeSearch"
import { getGameDataApi } from "@/common/apis/game"
import { SELL_TAX_FACTOR } from "@/common/constants/market"
import { COIN_HRID } from "@/pinia/stores/game"
import { balanceAndMutate, multistepPrice } from "./balance"
import { buildMultistepCalculator, findProducingActionOf, getAlchemyActionOptionsOf, getFuncOutputPins, getProtectionOptionsOf, resolveEnhanceRecipe, resolveRecipeA, resolveRecipeB } from "./recipes"
import { searchRoutes } from "./routeSearch"
import { purchaseLimits } from "./supplies"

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
  return { ...action, inputs, outputs, time, hiddenCost }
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

export async function searchChains(options: SearchOptions, onProgress?: (p: SearchProgress) => void, signal?: AbortSignal) {
  const steps = await collectSingleSteps(options, signal)
  return searchRoutes(steps, options, onProgress, signal)
}

/** 只在展开/复制时生成完整蓝图。所有输出（含平凡掉落与同名副产物）按 pin 序号连线。 */
export function buildPlan(match: Match, mode: TaxMode): MultistepPlan {
  const nodes: GraphNode[] = []
  const wires: GraphWire[] = []
  const rows: MultistepPlan["rows"] = []
  const pin = (i: number) => i === 0 ? "main" : String(i)
  function wire(fromPinId: string, toPinId: string) {
    wires.push({ id: `w${wires.length}`, fromPinId, toPinId })
  }
  function build(index: number) {
    const { step, consumer, input, output } = match.route[index]
    const { funcClass, mainItemHrid, actionHrid, catalystRank } = step
    const id = `f${index}`
    nodes.push({ id, kind: "func", hrid: "", funcClass, mainItemHrid, actionHrid: step.enhance ? undefined : actionHrid, catalystRank, ...step.enhance, x: 0, y: 0 })
    step.inputs.forEach(({ hrid, auto }, i) => {
      if (auto) return
      if (match.extra.some(e => e.consumer === index && e.input === i)) return
      const supplier = match.route.findIndex(n => n.consumer === index && n.input === i)
      if (supplier >= 0) {
        build(supplier)
        return
      }
      const uid = rows.length + 1
      rows.push({ uid, hrid, count: 1 })
      nodes.push({ id: `r${uid}`, kind: "var", varKind: "red", hrid, level: 0, rowUid: uid, createdBy: id, count: 1, obtain: "buy", x: 0, y: 0 })
      wire(`r${uid}:out:main`, `${id}:in:${pin(i)}`)
    })
    step.outputs.forEach(({ hrid }, i) => {
      const nodeId = `v${index}-${i}`
      const extra = match.extra.find(e => e.producer === index && e.output === i)
      const supplies = !!extra || (consumer >= 0 && i === output)
      nodes.push({
        id: nodeId,
        kind: "var",
        varKind: extra?.rainbow ? "rainbow" : supplies ? "blue" : "green",
        hrid,
        level: step.enhance?.enhanceLevel ?? 0,
        createdBy: supplies ? undefined : id,
        sellMode: supplies && !extra?.rainbow ? undefined : mode === "pre" || hrid === COIN_HRID ? "keep" : "sell",
        x: 0,
        y: 0
      })
      wire(`${id}:out:${pin(i)}`, `${nodeId}:in:main`)
      if (supplies) wire(`${nodeId}:out:main`, `f${extra?.consumer ?? consumer}:in:${pin(extra?.input ?? input)}`)
    })
  }
  match.route.forEach((n, i) => {
    if (n.consumer < 0) build(i)
  })
  return { name: "", nodes, wires, rows, savedAt: Date.now() }
}

export function evaluateMatch(match: Match, mode: TaxMode) {
  const plan = buildPlan(match, mode)
  const result = balanceAndMutate(plan.nodes, plan.wires, plan.rows)
  return { plan, result }
}
