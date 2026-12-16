import { coverage } from "./supplies"

export const craftSkills = ["cheesesmithing", "crafting", "tailoring"] as const
export const searchSkills = [...craftSkills, "cooking", "brewing", "alchemy"] as const
export type SearchSkill = typeof searchSkills[number]

/** 一次加工的期望值。所有数量（含返还、成功率、茶）在建索引时已折算。 */
export interface Step {
  funcClass: "A" | "B" | "C"
  enhance?: { enhanceLevel: number, protectLevel: number, protectionHrid: string }
  actionHrid: string
  mainItemHrid: string
  catalystRank: 0 | 1 | 2
  inputs: { hrid: string, count: number, price: number, auto?: boolean }[]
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
  capital?: number
  startLimit?: number
  profitRateMin: number
  target?: string
  start?: string
  sharedOutputs?: boolean
  primary?: SearchSkill
  secondary?: SearchSkill
  minPrimaryShare?: number
  enhance?: { enhanceLevel: number, protectLevel: number }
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
  actions: number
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
  primaryShare: number
  hours: number
  limitedProfitPD: number
  startPD: number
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
      if (options.start && c > driver && parts[driver].step.inputs[0].hrid !== options.start) break
      const parent = parts[c]
      if (parent.depth >= options.maxPurpleNodes) continue
      const inputs = parent.step.inputs
      for (let i = c === from ? pin : 0; i < inputs.length; i++) {
        // 三造 + 强化必须自制本体，金币等自动供给不接线。
        if (root.step.enhance && parts.length === 1 && i > 0) break
        const input = inputs[i]
        if (input.auto) continue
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
        const i = dest.step.inputs.findIndex(v => !v.auto && v.hrid === product.hrid)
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

function primaryTime(parts: Part[], primary?: SearchSkill) {
  return primary ? parts.reduce((sum, n) => sum + (n.step.actionHrid.startsWith(`/actions/${primary}/`) ? n.actions * n.step.time : 0), 0) : 0
}

function validShare(share: number, options: SearchOptions) {
  return !options.primary || (share > 0 && share + 1e-10 >= (options.minPrimaryShare ?? 0))
}

/** 第二个末端按两榜各自选优，使用同样的资金、货量、主修占比与利润率限制。 */
function bestBranches(base: Candidate, consumers: Map<string, Consumer[]>, order: Map<Step, number>, options: SearchOptions, indexed: IndexedStep[]): Candidate[] {
  const { parts, totals } = base
  if (totals.missing) return []
  const low = parts.reduce((sum, n) => sum + indexed[order.get(n.step)!].low, 0)
  let bestPre: Candidate | undefined
  let bestPost: Candidate | undefined
  let preFloor = -Infinity
  let postFloor = -Infinity
  const time = primaryTime(parts, options.primary)
  const limitedItem = options.startLimit != null ? options.start : undefined
  const demand = limitedItem ? startDemand(parts, base.extra, limitedItem) : 0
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
        if (options.primary) {
          const extraTime = step.actionHrid.startsWith(`/actions/${options.primary}/`) ? entry.time * actions : 0
          if (!validShare((time + extraTime) / next.time, options)) continue
        }
        const addedDemand = limitedItem
          ? step.inputs.reduce((sum, i, index) => sum + (index !== input && i.hrid === limitedItem ? i.count * actions : 0), 0)
          : 0
        const runs = DAY / next.time
        const fraction = Math.min(coverage(options.capital, next.cost * runs), coverage(options.startLimit, (demand + addedDemand) * runs))
        const before = next.revenue - next.cost
        const after = before - next.tax
        const pre = before * runs * fraction
        const post = after * runs * fraction
        const minProfit = next.cost * options.profitRateMin / 100
        const usePre = pre > preFloor && pre >= options.minDaily && before > minProfit
        const usePost = post > postFloor && post >= options.minDaily && after > minProfit
        if (!usePre && !usePost) continue
        const branch = {
          parts: [...parts, { step, depth: 1, actions, consumer: -1, input: -1, output: -1 }],
          totals: next,
          extra: [{ producer, output, consumer: parts.length, input, rainbow: false }],
          savedTax: base.savedTax + product.tax * qty
        }
        if (usePre) {
          preFloor = pre
          bestPre = branch
        }
        if (usePost) {
          postFloor = post
          bestPost = branch
        }
      }
    }
  }
  if (!bestPre) return bestPost ? [bestPost] : []
  return bestPost && bestPost !== bestPre ? [bestPre, bestPost] : [bestPre]
}

export interface SearchProgress {
  searched: number
  pre: number
  post: number
}

/** 只统计外购，彩虹连线按净缺口计。同一种原料可能出现在多步或多个输入上。 */
function startDemand(parts: Part[], extra: ExtraLink[], hrid: string) {
  let amount = 0
  for (const [consumer, n] of parts.entries()) {
    for (const [input, ingredient] of n.step.inputs.entries()) {
      if (ingredient.hrid !== hrid || parts.some(p => p.consumer === consumer && p.input === input)) continue
      const edge = extra.find(e => e.consumer === consumer && e.input === input)
      const source = edge && parts[edge.producer]
      const supply = source && edge ? source.actions * source.step.outputs[edge.output].count : 0
      amount += Math.max(0, n.actions * ingredient.count - supply)
    }
  }
  return amount
}

function leaderboard(mode: TaxMode, options: SearchOptions) {
  const rows: Match[] = []
  let floor = -Infinity
  let count = 0
  function trim() {
    rows.sort((a, b) => b.limitedProfitPD - a.limitedProfitPD)
    if (rows.length > RESULT_LIMIT) rows.length = RESULT_LIMIT
    if (rows.length === RESULT_LIMIT) floor = rows[RESULT_LIMIT - 1].limitedProfitPD
    return rows
  }
  function add({ parts, totals, extra, savedTax }: Candidate, finalPin: number) {
    const profit = totals.revenue - totals.cost - (mode === "post" ? totals.tax : 0)
    const profitRate = totals.cost > 0 ? profit / totals.cost : 0
    const profitPD = profit * DAY / totals.time
    if (!(profitPD >= options.minDaily && profitRate > options.profitRateMin / 100)) return
    const primaryShare = primaryTime(parts, options.primary) / totals.time
    if (!validShare(primaryShare, options)) return
    const final = parts[0].step.outputs[finalPin]
    const profitPerUnit = profit / final.count
    if (![profitPD, profitRate, profitPerUnit].every(Number.isFinite)) return
    let start = 0
    for (let i = 1; i < parts.length; i++) {
      if (parts[i].consumer === start && parts[i].input === 0) start = i
    }
    const startItem = parts[start].step.inputs[0].hrid
    const startPD = startDemand(parts, extra, startItem) * DAY / totals.time
    const costPD = totals.cost * DAY / totals.time
    const fraction = Math.min(coverage(options.capital, costPD), coverage(options.start === startItem ? options.startLimit : undefined, startPD))
    const limitedProfitPD = fraction * profitPD
    if (!(fraction > 0 && limitedProfitPD >= options.minDaily)) return
    count++
    if (limitedProfitPD <= floor) return
    rows.push({
      hours: 24 * fraction,
      limitedProfitPD,
      startPD,
      route: parts.slice(),
      extra,
      savedTaxPD: savedTax * DAY / totals.time,
      primaryShare,
      startItem,
      finalItem: final.hrid,
      finalPin,
      profitPD,
      profitPH: profitPD / 24,
      profitRate,
      profitPerUnit,
      taxPD: Math.max(0, totals.tax * DAY / totals.time),
      costPD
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
    if (!entry.step.enhance) {
      entry.step.inputs.forEach(({ hrid, count, auto }, input) => {
        if (auto || !(count > 0)) return
        if (!consumers.has(hrid)) consumers.set(hrid, [])
        consumers.get(hrid)!.push({ entry, input })
      })
    }
    // 未指定成品时，用末步主要产物中销售额最高的一项作为展示和单位利润的基准。
    let finalPin = -1
    outputs.forEach((p, i) => {
      if (!p.main || !(p.count > 0) || (options.target && p.hrid !== options.target)) return
      const previous = outputs[finalPin]
      if (!previous || p.price * p.count > previous.price * previous.count) finalPin = i
    })
    if (finalPin >= 0 && (!options.enhance || entry.step.enhance)) roots.push({ root: entry, finalPin })
    if (entry.step.enhance) continue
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
        if (options.sharedOutputs && !options.enhance) {
          const shared = shareMaterials(route.value)
          if (shared && !record(shared, cursor.finalPin)) return finish(true)
          for (const branch of bestBranches(route.value, consumers, order, options, indexed)) {
            if (!record(branch, cursor.finalPin)) return finish(true)
          }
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

/** 忽略催化剂的档位，保留每个动作、输入输出引脚、彩虹连线和强化设置。 */
export function routeShapeKey(match: Match) {
  return JSON.stringify([
    match.finalPin,
    match.route.map(({ step, consumer, input, output }) =>
      [step.mainItemHrid, step.actionHrid, step.enhance, consumer, input, output]),
    match.extra.map(e => [e.producer, e.output, e.consumer, e.input, e.rainbow])
  ])
}

/** 展开时按原始动作次数还原每条边的日流量，避免用蓝图中取整后的显示值计算。 */
export function internalTransfers(match: Match) {
  const { route } = match
  const factor = DAY / route.reduce((sum, n) => sum + n.actions * n.step.time, 0)
  const edges = route.flatMap(({ consumer, input, output }, producer) =>
    consumer < 0 ? [] : [{ producer, output, consumer, input, rainbow: false }])
  return edges.concat(match.extra).sort((a, b) => b.producer - a.producer).map((edge) => {
    const from = route[edge.producer]
    const to = route[edge.consumer]
    const product = from.step.outputs[edge.output]
    const ingredient = to.step.inputs[edge.input]
    const perDay = Math.min(from.actions * product.count, to.actions * ingredient.count) * factor
    return {
      ...edge,
      hrid: product.hrid,
      perDay,
      savedTax: product.tax * perDay,
      spread: ingredient.price < 0 || product.price <= 0 ? null : (ingredient.price - product.price) * perDay
    }
  })
}
