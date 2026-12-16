/** 一次加工的期望值。所有数量（含返还、成功率、茶）在建索引时已折算。 */
export interface Step {
  funcClass: "A" | "B"
  actionHrid: string
  mainItemHrid: string
  catalystRank: 0 | 1 | 2
  inputs: { hrid: string, count: number, price: number }[]
  outputs: { hrid: string, count: number, price: number, tax: number, main: boolean }[]
  time: number
  hiddenCost: number
}

export interface SearchOptions {
  threshold: number
  maxII: number
  maxPurpleNodes: number
  maxPaths: number
  minDaily: number
  profitRateMin: number
  target?: string
  excludeEquipment: boolean
  excludeCharms: boolean
  excludeItems: string[]
}

interface Totals {
  time: number
  cost: number
  revenue: number
  tax: number
  missing: number
}

interface IndexedStep extends Totals {
  step: Step
  daily: number
  low: number
}

/** 从成品向原料依次编号。每个新增步骤只能供应一个已存在的输入引脚。 */
export interface RouteNode {
  step: Step
  consumer: number
  input: number
  output: number
}

export interface Match {
  route: RouteNode[]
  startItem: string
  finalItem: string
  finalPin: number
  profitPD: number
  profitPH: number
  profitRate: number
  profitPerUnit: number
  taxPD: number
  costPD: number
}

export type TaxMode = "pre" | "post"

const DAY = 86400 * 1e9
// 只保留两榜各自日利润最高的路线，避免大范围搜索时把全部蓝图留在内存。
export const RESULT_LIMIT = 5000

function indexStep(step: Step, threshold: number): IndexedStep {
  let cost = step.hiddenCost
  let missing = 0
  let revenue = 0
  let tax = 0
  for (const item of step.inputs) {
    if (item.price < 0) missing++
    else cost += item.count * item.price
  }
  for (const item of step.outputs) {
    revenue += item.count * item.price
    tax += item.count * item.tax
  }
  const daily = missing ? -Infinity : (revenue - cost) * DAY / step.time
  return { step, daily, cost, revenue, tax, missing, time: step.time, low: daily >= threshold ? 0 : 1 }
}

interface Part extends RouteNode {
  depth: number
  actions: number
}
interface Supplier {
  entry: IndexedStep
  output: number
}

/**
 * 同一棵树仅按消费者编号、输入引脚顺序生成一次，例如先接 0:1 后就不再接 0:0。
 * 接入供应商时扣掉被替代的外购和内部产物的销售额、税。其余副产物仍对外计价。
 * 下限只用于入榜，不剪掉尚可接入更多供应商的中间路线。
 */
function* routes(root: IndexedStep, suppliers: Map<string, Supplier[]>, options: SearchOptions, pairsOnly: boolean) {
  const parts: Part[] = [{ step: root.step, actions: 1, depth: 1, consumer: -1, input: -1, output: -1 }]
  function* grow(totals: Totals, remaining: number, from: number, pin: number): Generator<{ parts: Part[], totals: Totals }> {
    for (let c = from; c < parts.length; c++) {
      const parent = parts[c]
      if (parent.depth >= options.maxPurpleNodes) continue
      const inputs = parent.step.inputs
      for (let i = c === from ? pin : 0; i < inputs.length; i++) {
        const input = inputs[i]
        const quantity = parent.actions * input.count
        if (!(quantity > 0)) continue
        for (const { entry, output } of suppliers.get(input.hrid) ?? []) {
          if (entry.low > remaining || parts.some(p => p.step === entry.step)) continue
          const product = entry.step.outputs[output]
          const actions = quantity / product.count
          const next = {
            time: totals.time + entry.time * actions,
            cost: totals.cost - Math.max(0, input.price) * quantity + entry.cost * actions,
            revenue: totals.revenue + (entry.revenue - product.price * product.count) * actions,
            tax: totals.tax + (entry.tax - product.tax * product.count) * actions,
            missing: totals.missing + entry.missing - Number(input.price < 0)
          }
          parts.push({ step: entry.step, actions, depth: parent.depth + 1, consumer: c, input: i, output })
          if (pairsOnly || parts.length > 2) yield { parts, totals: next }
          if (!pairsOnly) yield * grow(next, remaining - entry.low, c, i + 1)
          parts.pop()
        }
      }
    }
  }
  yield * grow(root, options.maxII - root.low, 0, 0)
}

export interface SearchProgress {
  searched: number
  pre: number
  post: number
}

function leaderboard(mode: TaxMode, options: SearchOptions) {
  const rows: Match[] = []
  let floor = -Infinity
  let count = 0
  function trim() {
    rows.sort((a, b) => b.profitPD - a.profitPD)
    if (rows.length > RESULT_LIMIT) rows.length = RESULT_LIMIT
    if (rows.length === RESULT_LIMIT) floor = rows[RESULT_LIMIT - 1].profitPD
    return rows
  }
  function add(parts: Part[], totals: Totals, finalPin: number) {
    const profit = totals.revenue - totals.cost - (mode === "post" ? totals.tax : 0)
    const profitRate = totals.cost > 0 ? profit / totals.cost : 0
    const profitPD = profit * DAY / totals.time
    if (!(profitPD >= options.minDaily && profitRate > options.profitRateMin / 100)) return
    const final = parts[0].step.outputs[finalPin]
    const profitPerUnit = profit / final.count
    if (![profitPD, profitRate, profitPerUnit].every(Number.isFinite)) return
    count++
    if (profitPD <= floor) return
    let start = 0
    for (let i = 1; i < parts.length; i++) {
      if (parts[i].consumer === start && parts[i].input === 0) start = i
    }
    rows.push({
      route: parts.slice(),
      startItem: parts[start].step.inputs[0].hrid,
      finalItem: final.hrid,
      finalPin,
      profitPD,
      profitPH: profitPD / 24,
      profitRate,
      profitPerUnit,
      taxPD: Math.max(0, totals.tax * DAY / totals.time),
      costPD: totals.cost * DAY / totals.time
    })
    if (rows.length >= RESULT_LIMIT * 2) trim()
  }
  return { add, trim, get count() {
    return count
  } }
}

export async function searchRoutes(steps: Step[], options: SearchOptions, onProgress?: (p: SearchProgress) => void, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const indexed = steps.map(step => indexStep(step, options.threshold))
    .filter(s => s.low <= options.maxII)
    .sort((a, b) => b.daily - a.daily)
  const suppliers = new Map<string, Supplier[]>()
  const roots: { root: IndexedStep, finalPin: number }[] = []
  for (const entry of indexed) {
    const { outputs } = entry.step
    const finalPin = outputs.findIndex(p => p.main && p.count > 0 && (!options.target || p.hrid === options.target))
    if (finalPin >= 0) roots.push({ root: entry, finalPin })
    outputs.forEach((p, output) => {
      // 点金的数量代表成功次数，金币价值在单价里，不能把一次成功当一枚中间金币。
      if (!p.main || !(p.count > 0) || p.hrid === "/items/coin") return
      if (!suppliers.has(p.hrid)) suppliers.set(p.hrid, [])
      suppliers.get(p.hrid)!.push({ entry, output })
    })
  }

  let searched = 0
  const pre = leaderboard("pre", options)
  const post = leaderboard("post", options)
  const progress = () => ({ searched, pre: pre.count, post: post.count })
  let lastYield = performance.now()
  // 优先覆盖两步路线；不同成品轮流扩展，避免一个大分支用完整个搜索预算。
  for (const pairsOnly of [true, false]) {
    let active = roots.map(({ root, finalPin }) => ({ it: routes(root, suppliers, options, pairsOnly), finalPin }))
    while (active.length) {
      const next: typeof active = []
      for (const cursor of active) {
        if (performance.now() - lastYield >= 16) {
          onProgress?.(progress())
          await new Promise(resolve => setTimeout(resolve, 0))
          signal?.throwIfAborted()
          lastYield = performance.now()
        }
        const route = cursor.it.next()
        if (route.done) continue
        if (searched >= options.maxPaths) return finish(true)
        searched++
        const { parts, totals } = route.value
        if (!totals.missing) {
          pre.add(parts, totals, cursor.finalPin)
          post.add(parts, totals, cursor.finalPin)
        }
        next.push(cursor)
      }
      active = next
    }
  }
  return finish(false)

  function finish(truncated: boolean) {
    signal?.throwIfAborted()
    onProgress?.(progress())
    return { stats: progress(), truncated, pre: pre.trim(), post: post.trim() }
  }
}
