import type { MultistepPlan } from "../types"
import type { BalanceResult } from "../utils/balance"
import type { ItemFlow } from "./attribution"
import { getPriceOf } from "@/common/apis/game"
import { SELL_TAX_FACTOR } from "@/common/constants/market"
import { COIN_HRID, PriceStatus } from "@/pinia/stores/game"
import { buildNodeRecipe, multistepPrice, pinIndexOf } from "../utils/balance"
import { attributeStep, missingQuotes, summarizeAttribution } from "./attribution"

/** 只在体检时按配平动作数展开引脚。用原始精度计算日量，不读画布上已取整的节点数量。 */
export function attributePlan(plan: Pick<MultistepPlan, "nodes" | "wires">, result: BalanceResult) {
  const nodes = new Map(plan.nodes.map(n => [n.id, n]))
  const incoming = new Map(plan.wires.map(w => [w.toPinId, w.fromPinId.split(":")[0]]))
  const pins = new Map<string, { input: boolean, index: number, variable: string }[]>()
  const transfers = new Map<string, { inputs: ItemFlow[], outputs: ItemFlow[] }>()
  for (const wire of plan.wires) {
    const from = wire.fromPinId.split(":")[0]
    const to = wire.toPinId.split(":")[0]
    const input = nodes.get(to)?.kind === "func"
    const id = input ? to : from
    const variable = input ? from : to
    const list = pins.get(id) ?? []
    list.push({ input, variable, index: pinIndexOf(input ? wire.toPinId : wire.fromPinId) })
    pins.set(id, list)
  }

  const batches = 86400e9 / result.totalTime
  const flows = result.steps.map(({ funcId, actions }) => {
    const func = nodes.get(funcId)!
    const mainLevel = nodes.get(incoming.get(`${funcId}:in:main`) ?? "")?.level ?? 0
    const recipe = buildNodeRecipe(func, mainLevel)!
    function quote(hrid: string, level: number, quantity: number, coinPrice?: number): ItemFlow {
      const coin = hrid === COIN_HRID
      const raw = getPriceOf(hrid, level, PriceStatus.ASK, PriceStatus.BID)
      return {
        hrid,
        level,
        quantity: quantity * actions * batches,
        linked: 0,
        coin,
        ask: multistepPrice(hrid, level, "ask", coin ? coinPrice ?? 1 : raw.ask),
        bid: multistepPrice(hrid, level, "bid", coin ? coinPrice ?? 1 : raw.bid)
      }
    }
    const inputs = recipe.inputs.map((item, i) => ({
      ...quote(item.hrid, item.level, item.count, recipe.calc?.ingredientListWithPrice[i]?.price),
      automatic: item.auto || !recipe.inputEntryIdx.includes(i)
    }))
    const outputs = recipe.outputs.map((item, i) =>
      quote(item.hrid, item.level, item.count * item.rate * recipe.successRate, recipe.calc?.productListWithPrice[i]?.price))
    for (const { input, variable, index } of pins.get(funcId) ?? []) {
      const kind = nodes.get(variable)?.varKind
      if (kind !== "blue" && kind !== "rainbow") continue
      const item = input ? inputs[recipe.inputEntryIdx[index]] : outputs[recipe.outputEntryIdx[index]]
      if (!item) continue
      const link = transfers.get(variable) ?? { inputs: [], outputs: [] }
      if (input) link.inputs.push(item)
      else link.outputs.push(item)
      transfers.set(variable, link)
    }
    return { inputs, outputs }
  })

  // 按实际连线逐个结算，不能把同名外购料也算成内部交付。彩虹节点仅交付供需较小的一侧。
  for (const { inputs, outputs } of transfers.values()) {
    const demand = inputs.reduce((sum, i) => sum + i.quantity, 0)
    const supply = outputs.reduce((sum, o) => sum + o.quantity, 0)
    const delivered = Math.min(demand, supply)
    if (!(delivered > 0)) continue
    for (const input of inputs) input.linked = input.quantity * (delivered / demand)
    for (const output of outputs) output.linked = output.quantity * (delivered / supply)
  }
  const rows = result.steps.map((step, i) => {
    const { inputs, outputs } = flows[i]
    const attribution = attributeStep(inputs, outputs)
    return { ...step, attribution, missing: attribution ? [] : missingQuotes(inputs, outputs) }
  })
  // 税前配方码把外部产物设置为保留。仅计算未出售的净余量，勿与自用省税重复。
  let retainedTax = 0
  for (const node of plan.nodes) {
    if (node.sellMode === "keep" && node.hrid !== COIN_HRID) {
      retainedTax += (result.nodeInfo.get(node.id)?.preTaxIncome ?? 0) * (1 - SELL_TAX_FACTOR) * batches
    }
  }
  return { rows, total: summarizeAttribution(rows.map(row => row.attribution), result.dailyProfit!, retainedTax) }
}
