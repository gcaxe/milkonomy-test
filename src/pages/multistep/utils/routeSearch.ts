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
  start?: string
  sharedOutputs?: boolean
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

export interface ExtraLink {
  producer: number
  output: number
  consumer: number
  input: number
  rainbow: boolean
}

export interface Match {
  extra: ExtraLink[]
  savedTaxPD: number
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
interface Consumer {
  entry: IndexedStep
  input: number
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
interface Candidate {
  parts: Part[]
  totals: Totals
  extra: ExtraLink[]
  savedTax: number
}

function* routes(root: IndexedStep, suppliers: Map<string, Supplier[]>, options: SearchOptions, size: number, distance: Map<string, number>) {
  const parts: Part[] = [{ step: root.step, actions: 1, depth: 1, consumer: -1, input: -1, output: -1 }]
  function* grow(totals: Totals, remaining: number, from: number, pin: number, driver: number, savedTax: number): Generator<Candidate> {
    for (let c = from; c < parts.length; c++) {
      const parent = parts[c]
      if (parent.depth >= options.maxPurpleNodes) continue
      const inputs = parent.step.inputs
      for (let i = c === from ? pin : 0; i < inputs.length; i++) {
        const input = inputs[i]
        const isDriver = c === driver && i === 0
        if (options.start && c === driver && !isDriver && parent.step.inputs[0].hrid !== options.start) break
        const quantity = parent.actions * input.count
        if (!(quantity > 0)) continue
        for (const { entry, output } of suppliers.get(input.hrid) ?? []) {
          if (entry.low > remaining || parts.some(p => p.step === entry.step)) continue
          const nextDriver = isDriver ? parts.length : driver
          const startHrid = isDriver ? entry.step.inputs[0].hrid : parts[driver].step.inputs[0].hrid
          const distanceLeft = distance.get(startHrid) ?? Infinity
          if (options.start && (distanceLeft + (isDriver ? parent.depth + 1 : parts[driver].depth) > options.maxPurpleNodes
            || parts.length + 1 + distanceLeft > size)) {
            continue
          }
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
          const saved = savedTax + product.tax * quantity
          if ((parts.length === size || (size === Infinity && parts.length >= 4)) && (!options.start || startHrid === options.start)) {
            yield { parts, totals: next, extra: [], savedTax: saved }
          }
          if (parts.length < size) yield * grow(next, remaining - entry.low, c, i + 1, nextDriver, saved)
          parts.pop()
        }
      }
    }
  }
  yield * grow(root, options.maxII - root.low, 0, 0, 0, 0)
}

/**
 * 同一上游有多种产物能供给下游时，第二条连线用蓝图的彩虹节点。
 * 它不改变加工次数，只抵消 min(产量, 消耗)。只连已有蓝色路径的祖先和后代，防止环。
 */
function shareMaterials({ parts, totals, savedTax }: Candidate): Candidate | undefined {
  let driver = 0
  parts.forEach((n, i) => {
    if (n.input === 0 && n.consumer === driver) driver = i
  })
  const extra: ExtraLink[] = []
  for (let producer = 1; producer < parts.length; producer++) {
    const source = parts[producer]
    for (let output = 0; output < source.step.outputs.length; output++) {
      const product = source.step.outputs[output]
      if (output === source.output || !product.main || product.count <= 0 || product.hrid === "/items/coin") continue
      let c = source.consumer
      while (c >= 0) {
        const dest = parts[c]
        const i = dest.step.inputs.findIndex(v => v.hrid === product.hrid)
        if (i >= 0 && !(c === driver && i === 0) && !parts.some(n => n.consumer === c && n.input === i)
          && !extra.some(e => e.consumer === c && e.input === i)) {
          const input = dest.step.inputs[i]
          const demand = input.count * dest.actions
          const quantity = Math.min(demand, product.count * source.actions)
          if (quantity > 0 && (input.price >= 0 || quantity >= demand)) {
            totals = {
              ...totals,
              revenue: totals.revenue - product.price * quantity,
              cost: totals.cost - Math.max(0, input.price) * quantity,
              tax: totals.tax - product.tax * quantity,
              missing: totals.missing - Number(input.price < 0)
            }
            savedTax += product.tax * quantity
            extra.push({ producer, output, consumer: c, input: i, rainbow: true })
            break
          }
        }
        c = dest.consumer
      }
    }
  }
  if (extra.length) return { parts, totals, extra, savedTax }
}

/** 用另一个主产物驱动第二个末端加工。候选按合并后的税后日利润比较，保留原主干。 */
function bestBranch(base: Candidate, consumers: Map<string, Consumer[]>, order: Map<Step, number>, options: SearchOptions, indexed: IndexedStep[]): Candidate | undefined {
  const { parts, totals } = base
  if (totals.missing) return
  const low = parts.reduce((sum, n) => sum + indexed[order.get(n.step)!].low, 0)
  let best: Candidate | undefined
  let bestRate = -Infinity
  for (let producer = 1; producer < parts.length; producer++) {
    const source = parts[producer]
    for (let output = 0; output < source.step.outputs.length; output++) {
      const product = source.step.outputs[output]
      if (!product.main || product.count <= 0 || output === source.output || product.hrid === "/items/coin") continue
      const qty = product.count * source.actions
      for (const { entry, input } of consumers.get(product.hrid) ?? []) {
        const step = entry.step
        if (low + entry.low > options.maxII || parts.some(n => n.step === step)) continue
        // 两个末端都能作为主干时，按固定顺序只保留一种构造。指定起点/成品时保留匹配方向。
        if (!options.start && !options.target && source.consumer === 0 && parts.filter(n => n.consumer === 0).length === 1
          && order.get(step)! < order.get(parts[0].step)!) {
          continue
        }
        const ingredient = step.inputs[input]
        if (entry.missing > Number(ingredient.price < 0)) continue
        const actions = qty / ingredient.count
        const next = {
          time: totals.time + entry.time * actions,
          revenue: totals.revenue - product.price * qty + entry.revenue * actions,
          tax: totals.tax - product.tax * qty + entry.tax * actions,
          cost: totals.cost + (entry.cost - Math.max(0, ingredient.price) * ingredient.count) * actions,
          missing: 0
        }
        const rate = (next.revenue - next.tax - next.cost) / next.time
        if (rate <= bestRate) continue
        bestRate = rate
        best = {
          parts: [...parts, { step, depth: 1, actions, consumer: -1, input: -1, output: -1 }],
          totals: next,
          extra: [{ producer, output, consumer: parts.length, input, rainbow: false }],
          savedTax: base.savedTax + product.tax * qty
        }
      }
    }
  }
  return best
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
  function add({ parts, totals, extra, savedTax }: Candidate, finalPin: number) {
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
      extra,
      savedTaxPD: savedTax * DAY / totals.time,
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
  const consumers = new Map<string, Consumer[]>()
  const order = new Map<Step, number>()
  for (const entry of indexed) {
    const { outputs } = entry.step
    order.set(entry.step, order.size)
    entry.step.inputs.forEach(({ hrid, count }, input) => {
      if (!(count > 0)) return
      if (!consumers.has(hrid)) consumers.set(hrid, [])
      consumers.get(hrid)!.push({ entry, input })
    })
    // 未指定成品时，用末步主要产物中销售额最高的一项作为展示和单位利润的基准。
    let finalPin = -1
    outputs.forEach((p, i) => {
      if (!p.main || !(p.count > 0) || (options.target && p.hrid !== options.target)) return
      const previous = outputs[finalPin]
      if (!previous || p.price * p.count > previous.price * previous.count) finalPin = i
    })
    if (finalPin >= 0) roots.push({ root: entry, finalPin })
    outputs.forEach((p, output) => {
      // 点金的数量代表成功次数，金币价值在单价里，不能把一次成功当一枚中间金币。
      if (!p.main || !(p.count > 0) || p.hrid === "/items/coin") return
      if (!suppliers.has(p.hrid)) suppliers.set(p.hrid, [])
      suppliers.get(p.hrid)!.push({ entry, output })
    })
  }

  // 同一材料的确定性制造配方只有一种，优先探测。单步亏损可能被上游自制省下的价差和税覆盖。
  for (const list of suppliers.values()) {
    list.sort((a, b) => Number(a.entry.step.funcClass === "B") - Number(b.entry.step.funcClass === "B"))
  }

  // 指定起始物品时先沿第一输入向下游标记可达距离，只剪掉步数内必定不可达的分支。
  const distance = new Map<string, number>()
  if (options.start) {
    distance.set(options.start, 0)
    for (let depth = 1; depth < options.maxPurpleNodes; depth++) {
      for (const [item, list] of suppliers) {
        if (!distance.has(item) && list.some(s => distance.get(s.entry.step.inputs[0].hrid) === depth - 1)) distance.set(item, depth)
      }
    }
  }

  let searched = 0
  const pre = leaderboard("pre", options)
  const post = leaderboard("post", options)
  const progress = () => ({ searched, pre: pre.count, post: post.count })
  let lastYield = performance.now()
  // 两步和三步轮流探测，避免两步组合耗尽预算。再扩展长链和副产物分支。
  const activeRoots = roots.filter(({ root }) => !options.start || distance.has(root.step.inputs[0].hrid))
  for (const sizes of [[2, 3], [Infinity]]) {
    let active = activeRoots.flatMap(({ root, finalPin }) => sizes.map(size => ({
      it: routes(root, suppliers, options, size, distance),
      finalPin
    })))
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
        if (!record(route.value, cursor.finalPin)) return finish(true)
        if (options.sharedOutputs) {
          const shared = shareMaterials(route.value)
          if (shared && !record(shared, cursor.finalPin)) return finish(true)
          // 每个主干先尝试一个收益最好的附加加工，避免大量近似分支挤占其他主干的预算。
          const branch = bestBranch(route.value, consumers, order, options, indexed)
          if (branch && !record(branch, cursor.finalPin)) return finish(true)
        }
        next.push(cursor)
      }
      active = next
    }
  }
  return finish(false)

  function record(candidate: Candidate, finalPin: number) {
    if (searched >= options.maxPaths) return false
    searched++
    if (!candidate.totals.missing) {
      pre.add(candidate, finalPin)
      post.add(candidate, finalPin)
    }
    return true
  }

  function finish(truncated: boolean) {
    signal?.throwIfAborted()
    onProgress?.(progress())
    return { stats: progress(), truncated, pre: pre.trim(), post: post.trim() }
  }
}
