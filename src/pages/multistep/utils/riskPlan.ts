import type { GraphNode, MultistepPlan } from "../types"
import type { BalanceResult } from "./balance"
import type { Outcome, Random, Roll } from "./riskSampling"
import type { SupplyLimits } from "./supplies"
import { getActionDetailOf, getGameDataApi, getItemDetailOf } from "@/common/apis/game"
import { getBuffOf, getEnhanceSuccessRatio, getTalismanStatOf } from "@/common/apis/player"
import { SELL_TAX_FACTOR } from "@/common/constants/market"
import { COIN_HRID, PriceStatus, useGameStore } from "@/pinia/stores/game"
import { buildNodeRecipe, multistepPrice, pinIndexOf } from "./balance"
import { getFuncOutputPins, getNpcPriceOf, prosperityOf, resolveEnhanceRecipe } from "./recipes"
import { prepareEnhancement } from "./riskEnhance"
import { binomial, prepareRoll } from "./riskSampling"
import { purchaseKey } from "./supplies"

type Recipe = NonNullable<ReturnType<typeof buildNodeRecipe>>
type Amounts = Outcome["amounts"]

/** 输入在前，输出在后。由期望配方还原每次行动的联合事件，不把同一次成功拆成独立掉落。 */
function actionRoll(node: GraphNode, recipe: Recipe, level: number): Roll {
  const { calc, inputs, outputs, successRate } = recipe
  if (!calc) throw new Error("enhance")
  const offset = inputs.length
  const fixed = [...inputs.map(i => i.count), ...outputs.map(() => 0)]
  const groups: Outcome[][] = []
  const pins = getFuncOutputPins(node, level, calc)
  const main: Amounts = []
  for (const [i, o] of outputs.entries()) {
    if (i >= pins.length && o.hrid === COIN_HRID) {
      // 招财每次独立判定。首页用期望金币，整批模拟用完整的一次奖励。
      const probability = getTalismanStatOf("Prosperity")
      groups.push([{ probability, amounts: [[offset + i, o.count / probability]] }])
    } else if (pins[i].mundane) {
      // 炼金计算器已将这类条目的数量除以成功率。精华和稀有物品在失败时也能掉落。
      groups.push([{ probability: o.rate, amounts: [[offset + i, o.count * successRate]] }])
    } else {
      main.push([offset + i, o.count])
    }
  }
  if (node.funcClass === "B") {
    const catalyst = node.catalystRank ? recipe.inputEntryIdx[1] : -1
    const keep = getTalismanStatOf("Conservation")
    if (catalyst >= 0) fixed[catalyst] = 0
    // 节用只在成功事件内判定。催化剂也能作驱动输入，必须保留与产物的联合分布。
    const events: Outcome[] = []
    function success(probability: number, amounts: Amounts) {
      if (catalyst < 0) {
        events.push({ probability, amounts })
        return
      }
      if (keep) events.push({ probability: probability * keep, amounts })
      events.push({ probability: probability * (1 - keep), amounts: [[catalyst, 1], ...amounts] })
    }
    if (node.actionHrid?.endsWith("/transmute")) {
      const bulk = calc.item.alchemyDetail.bulkMultiplier
      fixed[0] = 0
      events.push({ probability: 1 - successRate, amounts: [[0, bulk]] })
      for (const [slot, count] of main) {
        const output = outputs[slot - offset]
        const amounts: Amounts = []
        // 同物返还继续转化，仍付手续费并判定节用。
        if (output.hrid !== node.mainItemHrid) amounts.push([0, bulk], [slot, count])
        success(successRate * output.rate, amounts)
      }
    } else {
      success(successRate, main)
    }
    groups.push(events)
  } else {
    const action = getActionDetailOf(node.actionHrid!)
    const artisan = getBuffOf(calc.action, "Artisan") || 0
    const gourmet = getBuffOf(calc.action, "Gourmet") || 0
    if (artisan && action.inputItems.length) {
      const materials: Amounts = action.inputItems.map((item, i) => {
        const slot = recipe.inputEntryIdx[i + Number(!!action.upgradeItemHrid)]
        fixed[slot] = 0
        return [slot, item.count]
      })
      groups.push([{ probability: 1 - artisan, amounts: materials }])
    }
    if (main.length === 2 && outputs[0].level !== outputs[1].level) {
      groups.push(main.map(([slot, probability]) => ({ probability, amounts: [[slot, 1]] })))
    } else if (gourmet) {
      const normal: Amounts = main.map(([slot], i) => [slot, action.outputItems[i].count])
      groups.push([
        { probability: 1 - gourmet, amounts: normal },
        { probability: gourmet, amounts: normal.map(([slot, n]) => [slot, n * 2]) }
      ])
    } else {
      for (const [slot, count] of main) fixed[slot] = count
    }
  }
  return { fixed, groups, hours: recipe.timeCostPerBatch / 3600e9 }
}

/** 强化与蓝图一样只对本体或目标成品定量。材料费用与保护消耗按同一条随机路径计。 */
function enhanceRoll(node: GraphNode, recipe: Recipe, slot: number) {
  if (slot !== 0 && slot !== recipe.inputs.length) throw new Error("graph")
  const { actions, protects, inputs } = resolveEnhanceRecipe(node)
  const protectedSlot = protects > 0 ? inputs.length - 1 : -1
  const consume = 1 - getTalismanStatOf("Conservation")
  const ratio = getEnhanceSuccessRatio(getItemDetailOf(node.mainItemHrid!))
  const rates = getGameDataApi().enhancementLevelSuccessRateTable.slice(0, node.enhanceLevel).map(p => p * (1 + ratio))
  const enhance = prepareEnhancement(rates, getBuffOf("enhancing", "Blessed"), node.protectLevel!)
  function sample(available: number, random: Random) {
    const items = slot === 0 ? Math.floor(available) : Math.ceil(available)
    const trial = enhance(items, random)
    const amounts = recipe.inputs.map((input, i) => {
      if (i === 0) return items
      if (i === protectedSlot) return binomial(trial.protects, consume, random)
      return input.count * trial.actions / actions
    })
    amounts.push(items)
    return { amounts, hours: recipe.timeCostPerBatch / 3600e9 * trial.actions / actions }
  }
  return { sample, unit: 1 }
}

interface Port {
  step: number
  slot: number
}
interface Charge extends Port {
  key: string
  price: number
  cash: boolean
}
interface Shared {
  source: Port
  dest: Charge
  sale: number
}

export interface Trial {
  profit: number
  cash: number
  hours: number
  stocked: boolean
  byStep: number[]
  active: boolean[]
}

/** 按蓝图的实际引脚关系编译一次。蓝线传递已抽样的数量，彩虹线在两端都完成后只结算净额。 */
export function prepareRisk(plan: MultistepPlan, result: BalanceResult, limits: SupplyLimits) {
  const driver = result.driver
  if (!driver) throw new Error("graph")
  if (plan.nodes.some(n => n.funcClass === "D")) throw new Error("gather")
  const nodes = new Map(plan.nodes.map(n => [n.id, n]))
  const ports = new Map<string, Port[]>()
  const purchases: Charge[] = []
  const sales: (Port & { price: number })[] = []
  const shared: Shared[] = []
  const models = result.steps.map(({ funcId }, step) => {
    const func = nodes.get(funcId)!
    const main = plan.wires.find(w => w.toPinId === `${funcId}:in:main`)
    const level = main ? nodes.get(main.fromPinId.split(":")[0])?.level ?? 0 : 0
    const recipe = buildNodeRecipe(func, level)
    if (!recipe) throw new Error("graph")
    const { inputs, calc } = recipe
    if (prosperityOf(calc)) {
      sales.push({ step, slot: inputs.length + recipe.outputs.length - 1, price: 1 })
    }
    const wired = new Set<number>()
    for (const wire of plan.wires) {
      const incoming = wire.toPinId.startsWith(`${funcId}:`)
      if (!incoming && !wire.fromPinId.startsWith(`${funcId}:`)) continue
      const variable = (incoming ? wire.fromPinId : wire.toPinId).split(":")[0]
      const index = incoming ? recipe.inputEntryIdx[pinIndexOf(wire.toPinId)] : recipe.outputEntryIdx[pinIndexOf(wire.fromPinId)]
      if (!(index >= 0)) throw new Error("graph")
      if (incoming) wired.add(index)
      const slot = incoming ? index : inputs.length + index
      const list = ports.get(variable) ?? []
      list.push({ step, slot })
      ports.set(variable, list)
    }
    inputs.forEach((item, slot) => {
      if (wired.has(slot)) return
      if (recipe.inputEntryIdx.includes(slot) && !item.auto) throw new Error("graph")
      const price = multistepPrice(item.hrid, item.level, "ask", calc?.ingredientListWithPrice[slot]?.price)
      purchases.push({ step, slot, key: purchaseKey(item.hrid, item.level), price, cash: true })
    })
    return { recipe, func, level }
  })
  const isInput = (p: Port) => p.slot < models[p.step].recipe.inputs.length
  const links = models.map(() => [] as { from: Port, to: Port }[])
  const trade = (n: GraphNode, port: Port): Charge => {
    const level = n.level ?? 0
    const npc = n.obtain === "npc"
    const cash = n.obtain !== "backpack"
    let price = multistepPrice(n.hrid, level, "ask")
    if (npc) price = getNpcPriceOf(n.hrid) ?? price
    if (!cash && useGameStore().buyStatus !== PriceStatus.MARKET) price *= SELL_TAX_FACTOR
    return { ...port, key: purchaseKey(n.hrid, level, npc), price, cash }
  }
  for (const [id, ends] of ports) {
    const n = nodes.get(id)!
    const source = ends.find(p => !isInput(p))
    const dest = ends.find(isInput)
    if (ends.length !== Number(!!source) + Number(!!dest)) throw new Error("graph")
    if (n.varKind === "red" && dest && !source) {
      if (n.obtain === "gather") throw new Error("gather")
      purchases.push(trade(n, dest))
    } else if (n.varKind === "green" && source && !dest) {
      const { recipe } = models[source.step]
      const entry = recipe.calc?.productListWithPrice[source.slot - recipe.inputs.length]
      const price = multistepPrice(n.hrid, n.level ?? 0, "bid", entry && entry.price >= 0 ? entry.price : undefined)
      sales.push({ ...source, price: n.sellMode === "keep" || n.hrid === COIN_HRID ? price : price * SELL_TAX_FACTOR })
    } else if (n.varKind === "blue" && source && dest) {
      links[source.step].push({ from: source, to: dest })
      links[dest.step].push({ from: dest, to: source })
    } else if (n.varKind === "rainbow" && source && dest) {
      const price = multistepPrice(n.hrid, n.level ?? 0, "bid")
      shared.push({ source, dest: trade(n, dest), sale: n.sellMode === "keep" || n.hrid === COIN_HRID ? price : price * SELL_TAX_FACTOR })
    } else {
      throw new Error("graph")
    }
  }
  const root = ports.get(driver.id)?.[0]
  if (!root || !isInput(root)) throw new Error("graph")
  const visited = new Set([root.step])
  const queue: { from?: Port, to: Port }[] = [{ to: root }]
  for (const { to } of queue) {
    for (const link of links[to.step]) {
      if (visited.has(link.to.step)) continue
      visited.add(link.to.step)
      queue.push(link)
    }
  }
  if (queue.length !== models.length || links.flat().length !== 2 * (models.length - 1)) throw new Error("graph")
  const order = queue.map(({ from, to }) => {
    const { func, recipe, level } = models[to.step]
    const roll = func.funcClass === "C"
      ? enhanceRoll(func, recipe, to.slot)
      : prepareRoll(actionRoll(func, recipe, level), to.slot, !isInput(to))
    return { from, step: to.step, ...roll }
  })
  const caps = new Map(Object.entries(limits.quantities).filter((p): p is [string, number] => p[1] != null))
  function sample(quantity: number, random: Random): Trial {
    const values: number[][] = []
    const byStep = models.map(() => 0)
    const active: boolean[] = []
    const usage = new Map<string, number>()
    let hours = 0
    let cash = 0
    let stocked = true
    const amount = (p: Port) => values[p.step][p.slot]
    for (const op of order) {
      const run = op.sample(op.from ? amount(op.from) : quantity, random)
      active[op.step] = run.hours > 0
      hours += run.hours
      values[op.step] = run.amounts
    }
    function buy(c: Charge, count: number) {
      if (count <= 0) return
      if (!(c.price >= 0)) throw new Error("price")
      byStep[c.step] -= count * c.price
      if (!c.cash) return
      cash += count * c.price
      const cap = caps.get(c.key)
      if (cap == null) return
      const total = (usage.get(c.key) ?? 0) + count
      usage.set(c.key, total)
      if (total > cap + 1e-9) stocked = false
    }
    function sell(p: Port, count: number, price: number) {
      if (count <= 0) return
      if (!(price >= 0)) throw new Error("price")
      byStep[p.step] += count * price
    }
    for (const c of purchases) buy(c, amount(c))
    for (const p of sales) sell(p, amount(p), p.price)
    for (const { source, dest, sale } of shared) {
      const net = amount(source) - amount(dest)
      if (net > 0) sell(source, net, sale)
      else buy(dest, -net)
    }
    const profit = byStep.reduce((sum, x) => sum + x, 0)
    if (![profit, cash, hours].every(Number.isFinite)) throw new Error("range")
    return { cash, profit, stocked, hours, byStep, active }
  }
  return { unit: order[0].unit, sample }
}
