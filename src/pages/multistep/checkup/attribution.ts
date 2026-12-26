import { SELL_TAX_FACTOR } from "@/common/constants/market"

/** 每条引脚的日流量。买入看左价，卖出和内部交付看右价。 */
export interface ItemFlow {
  hrid: string
  level: number
  quantity: number
  linked: number
  ask: number
  bid: number
  coin?: boolean
  automatic?: boolean
}

function priced(value: number) {
  return Number.isFinite(value) && value >= 0
}

/** 缺买单不影响纯外购原料，只有自用时才需要用右价计算差额。 */
export function missingQuotes(inputs: ItemFlow[], outputs: ItemFlow[]) {
  const missing = new Map<string, { hrid: string, level: number, side: "ask" | "bid" }>()
  function check(line: ItemFlow, side: "ask" | "bid") {
    if (line.quantity > 0 && !priced(line[side])) {
      const { hrid, level } = line
      missing.set(`${hrid}@${level}:${side}`, { hrid, level, side })
    }
  }
  for (const input of inputs) {
    check(input, "ask")
    if (input.linked > 0) check(input, "bid")
  }
  for (const output of outputs) check(output, "bid")
  return [...missing.values()]
}

/** 同物同级可能有多个引脚。先合计价值再选第一名，不能先筛连线再选。 */
function analyzeSide(lines: ItemFlow[], buying: boolean) {
  const items = new Map<string, { hrid: string, level: number, value: number, linked: number, quantity: number, gain: number }>()
  let amount = 0
  let totalValue = 0
  let gain = 0
  for (const line of lines) {
    const { hrid, level, quantity, linked, ask, bid, coin } = line
    if (!(quantity > 0)) continue
    const price = buying ? ask : bid
    const value = quantity * price
    const tax = buying || coin ? 0 : 1 - SELL_TAX_FACTOR
    amount += value * (1 - tax)
    // 手续费、自动饮茶计入成本，不参与可连线原料的排名。点金所得金币参与产物排名。
    if (buying && (line.automatic || coin)) continue
    const key = `${hrid}@${level}`
    const item = items.get(key) ?? { hrid, level, quantity: 0, linked: 0, value: 0, gain: 0 }
    const delta = linked > 0 ? linked * (buying ? ask - bid : bid * tax) : 0
    item.quantity += quantity
    item.linked += linked
    item.value += value
    item.gain += delta
    items.set(key, item)
    totalValue += value
    gain += delta
  }

  let top
  for (const item of items.values()) {
    if (item.value > (top?.value ?? 0)) top = item
  }
  const core = top ? { ...top, share: top.value / totalValue } : null
  return { amount, core, other: gain - (core?.gain ?? 0) }
}

export function attributeStep(inputs: ItemFlow[], outputs: ItemFlow[]) {
  if (missingQuotes(inputs, outputs).length) return null
  const cost = analyzeSide(inputs, true)
  const sales = analyzeSide(outputs, false)
  const base = sales.amount - cost.amount
  const inputGain = cost.core?.gain ?? 0
  const outputGain = sales.core?.gain ?? 0
  return {
    input: cost.core,
    output: sales.core,
    base,
    inputGain,
    outputGain,
    adjusted: base + inputGain + outputGain,
    otherLinks: cost.other + sales.other
  }
}

export type StepAttribution = NonNullable<ReturnType<typeof attributeStep>>

export function summarizeAttribution(rows: (StepAttribution | null)[], dailyProfit: number, retainedTax = 0) {
  let base = 0
  let inputGain = 0
  let outputGain = 0
  let otherLinks = 0
  for (const row of rows) {
    // 缺少买卖报价时无法比较分开做的利润，不能把该步当成零利润。
    if (!row) return null
    base += row.base
    inputGain += row.inputGain
    outputGain += row.outputGain
    otherLinks += row.otherLinks
  }
  const adjusted = base + inputGain + outputGain
  const difference = dailyProfit - adjusted - otherLinks - retainedTax
  return { base, inputGain, outputGain, adjusted, otherLinks, retainedTax, difference: Math.abs(difference) < 0.005 ? 0 : difference }
}
