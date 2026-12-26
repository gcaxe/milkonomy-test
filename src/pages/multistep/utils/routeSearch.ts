import type { PurchaseLimits } from "./supplies"
import { createRouteRanking, RESULT_LIMIT } from "./routeRanking"
import { coverage, purchaseLimits, quantityDifference, withStandby } from "./supplies"

export { branchProducts, RESULT_LIMIT, routeProductsKey, routeShapeKey } from "./routeRanking"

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
  /** 招财的每次期望金币，不扣交易税，也不抵扣启动资金。 */
  prosperityCoin?: number
}

type Limits = ReturnType<typeof purchaseLimits>

export interface SearchOptions extends PurchaseLimits {
  threshold: number
  maxII: number
  maxPurpleNodes: number
  maxPaths: number
  minDaily: number
  capital?: number
  standbyPD?: number
  profitRateMin: number
  target?: string
  branchTarget?: string
  sharedOutputs?: boolean
  primary?: SearchSkill
  secondary?: SearchSkill
  minPrimaryShare?: number
  enhance?: { enhanceLevel: number, protectLevel: number }
  excludeEquipment: boolean
  excludeCharms: boolean
  excludeItems: string[]
  /** 仅税后榜。来自当前游戏数据的技能书清单和有足够样本的物品日成交量。 */
  postBooks?: string[]
  postDailyVolumes?: Record<string, number>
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

interface DirectEstimate {
  hours: number
  limitedProfitPD: number
  combinedProfitPD: number
}

export interface Match {
  direct: DirectEstimate | null
  advantagePD: number | null
  extra: ExtraLink[]
  savedTaxPD: number
  primaryShare: number
  hours: number
  limitedProfitPD: number
  combinedProfitPD: number
  startPD: number
  route: Part[]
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
const ATTEMPTS_PER_TURN = 16
// 按游标轮次分配，不是硬性路线配额。深搜一次还能产生多个副产物分支，频率过高会挤掉短配方。
const LONG_SEARCH_INTERVAL = 32

// 分支择优和入榜必须采用相同的运算顺序。先除时间再乘金额，可能把恰好达标的路线排除。
function perDay(amount: number, time: number) {
  return amount * DAY / time
}

function profitRatio(profit: number, cost: number) {
  return cost > 0 ? profit / cost : 0
}

function indexStep(step: Step, threshold: number): IndexedStep {
  let cost = step.hiddenCost
  let missing = 0
  let revenue = step.prosperityCoin ?? 0
  let tax = 0
  for (const item of step.inputs) {
    if (item.price < 0) missing++
    else cost += item.count * item.price
  }
  for (const item of step.outputs) {
    revenue += item.count * item.price
    tax += item.count * item.tax
  }
  const daily = missing ? -Infinity : perDay(revenue - cost, step.time)
  return { step, daily, cost, revenue, tax, missing, time: step.time, low: daily >= threshold ? 0 : 1 }
}

interface Part extends RouteNode {
  depth: number
}

interface Slot {
  producer: number
  output: number
}

interface InputSlot {
  consumer: number
  input: number
}

interface SharedCandidate extends Candidate {
  alternative?: Candidate
}

interface Material {
  slots: Slot[]
  all: Consumer[]
  high: Consumer[]
}

interface Consumer extends Totals {
  step: Step
  order: number
  input: number
  count: number
  primary: boolean
  limitedInputs: number[][]
  otherInputs: { index: number, item: Step["inputs"][number], slots: Slot[] }[]
}

interface Supplier {
  entry: IndexedStep
  output: number
  branchLow: number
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

/** 耗尽低利润步数预算后直接查高利润动作索引，保持原有的候选顺序。 */
function indexSuppliers(all: Map<string, Supplier[]>) {
  const high = new Map<string, Supplier[]>()
  for (const [hrid, list] of all) {
    const keep = list.filter(item => !item.entry.low)
    if (keep.length) high.set(hrid, keep)
  }
  return { all, high }
}

/**
 * 指定第二个末端时，预计算每个供给引脚还能否用其他产物驱动它。
 * 再沿所有非自动输入向上查找可能的分叉，按剩余深度给出所需低利润步数下界。
 * 不预判缺价、共用或重复动作，避免剪掉接上游后才可行的组合。
 */
function branchBounds(suppliers: Map<string, Supplier[]>, materials: Map<string, Material>, depth: number) {
  for (const list of suppliers.values()) {
    for (const supplier of list) {
      let low = Infinity
      const outputs = supplier.entry.step.outputs
      for (let i = 0; i < outputs.length; i++) {
        const item = outputs[i]
        if (i === supplier.output || !item.main || !(item.count > 0) || item.hrid === "/items/coin") continue
        const material = materials.get(item.hrid)
        if (material?.all.length) low = Math.min(low, material.high.length ? 0 : 1)
      }
      supplier.branchLow = low
    }
  }

  const bounds = [new Map<string, number>()]
  for (let d = 1; d < depth; d++) {
    const best = new Map<string, number>()
    for (const [hrid, list] of suppliers) {
      let low = Infinity
      for (const { entry, branchLow } of list) {
        let next = branchLow
        for (const item of entry.step.inputs) {
          if (!item.auto && item.count > 0) next = Math.min(next, bounds[d - 1].get(item.hrid) ?? Infinity)
        }
        low = Math.min(low, entry.low + next)
        if (!low) break
      }
      if (low < Infinity) best.set(hrid, low)
    }
    bounds.push(best)
  }
  return bounds
}

function* routes(root: IndexedStep, suppliers: ReturnType<typeof indexSuppliers>, options: SearchOptions, size: number, minLow: Map<string, number>[], bounds?: Map<string, number>[]) {
  let attempts = 0
  const parts: Part[] = [{ step: root.step, actions: 1, depth: 1, consumer: -1, input: -1, output: -1 }]
  // 已有主干不能直接分叉时，还能从未处理的引脚接入新的供给者。
  function canBranch(from: number, pin: number, remaining: number) {
    if (!bounds) return true
    for (let c = from; c < parts.length; c++) {
      const { step, depth } = parts[c]
      const left = Math.min(options.maxPurpleNodes - depth, size - parts.length)
      const costs = bounds[left]
      for (let i = c === from ? pin : 0; i < step.inputs.length; i++) {
        const item = step.inputs[i]
        if (!item.auto && item.count > 0 && (costs.get(item.hrid) ?? Infinity) <= remaining) return true
      }
    }
    return false
  }
  function* grow(totals: Totals, remaining: number, from: number, pin: number, driver: number, savedTax: number, branchLow: number): Generator<Candidate | null> {
    if (branchLow > remaining && !canBranch(from, pin, remaining)) return
    const allowed = remaining > 0 ? suppliers.all : suppliers.high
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
        for (const { entry, output, branchLow: directLow } of allowed.get(input.hrid) ?? []) {
          // 连续尝试仍未产出路线时轮换到其他末端，不扣搜索预算，并允许外层响应取消。
          if (++attempts >= ATTEMPTS_PER_TURN) {
            attempts = 0
            yield null
          }
          if (parts.some(p => p.step === entry.step)) continue
          const nextLow = Math.min(branchLow, directLow)
          const mayBranch = nextLow <= remaining - entry.low
          if (!mayBranch && parts.length + 1 === size) continue
          const nextDriver = isDriver ? parts.length : driver
          const startHrid = isDriver ? entry.step.inputs[0].hrid : parts[driver].step.inputs[0].hrid
          if (options.start) {
            const depth = isDriver ? parent.depth + 1 : parts[driver].depth
            const left = Math.min(options.maxPurpleNodes - depth, size - parts.length - 1)
            if ((minLow[left].get(startHrid) ?? Infinity) > remaining - entry.low) continue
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
          if (mayBranch && (parts.length === size || (size === Infinity && parts.length >= 4)) && (!options.start || startHrid === options.start)) {
            attempts = 0
            yield { parts, totals: next, extra: [], savedTax: saved }
          }
          if (parts.length < size) yield * grow(next, remaining - entry.low, c, i + 1, nextDriver, saved, nextLow)
          parts.pop()
        }
      }
    }
  }
  yield * grow(root, options.maxII - root.low, 0, 0, 0, 0, bounds ? Infinity : 0)
}

/** 蓝线已确定所有加工的次数。试连跨分支的彩虹线时也要检查整个图的环和最长路径。 */
export function longestBranch(parts: RouteNode[], extra: ExtraLink[]) {
  const depths: number[] = []
  function depth(i: number): number {
    // 正在计算的节点再次被访问，意味着有回路。
    if (depths[i] != null) return depths[i]
    depths[i] = Infinity
    const next = parts[i].consumer
    let length = next < 0 ? 1 : depth(next) + 1
    for (const e of extra) {
      if (e.producer === i) length = Math.max(length, depth(e.consumer) + 1)
    }
    depths[i] = length
    return length
  }
  let longest = 0
  for (let i = 0; i < parts.length; i++) longest = Math.max(longest, depth(i))
  return longest
}

/** 按链内实际转移量冲回原先的市场交易。缺货的输入仅在供给充足时才会接线。 */
function applyTransfer(totals: Totals, product: Step["outputs"][number], ingredient: Step["inputs"][number], quantity: number): Totals {
  return {
    time: totals.time,
    revenue: totals.revenue - product.price * quantity,
    cost: totals.cost - Math.max(0, ingredient.price) * quantity,
    tax: totals.tax - product.tax * quantity,
    missing: totals.missing - Number(ingredient.price < 0)
  }
}

/**
 * 优先抵消同一加工链上的外购，再查找并行分支和第二个末端。
 * 彩虹线不改变加工次数，按实际抵消量扣除收入、采购和税。每个引脚至多使用一次。
 */
function shareMaterials(base: Candidate, limit: number, reserved?: Slot): SharedCandidate | undefined {
  const { parts } = base
  let driver = 0
  // 先收集仍需外购的引脚。平凡掉落、茶等自动供给和驱动原料均不可改线。
  const occupied: Set<number>[] = parts.map(() => new Set())
  parts.forEach((n, i) => {
    if (n.input === 0 && n.consumer === driver) driver = i
    if (n.consumer >= 0) occupied[n.consumer].add(n.input)
  })
  for (const e of base.extra) occupied[e.consumer].add(e.input)
  occupied[driver].add(0)
  const open = new Map<string, InputSlot[]>()
  parts.forEach(({ step }, consumer) => {
    step.inputs.forEach(({ hrid, auto, count }, input) => {
      if (auto || !(count > 0) || occupied[consumer].has(input)) return
      const list = open.get(hrid) ?? []
      list.push({ consumer, input })
      open.set(hrid, list)
    })
  })
  if (!open.size) return
  let { totals, savedTax } = base
  const extra = base.extra.slice()
  let spare: Slot[] | undefined
  for (let producer = 1; producer < parts.length; producer++) {
    const source = parts[producer]
    if (source.consumer < 0) continue
    for (let output = 0; output < source.step.outputs.length; output++) {
      const product = source.step.outputs[output]
      if (reserved?.producer === producer && reserved.output === output) continue
      if (output === source.output || !product.main || product.count <= 0 || product.hrid === "/items/coin") continue
      const slots = open.get(product.hrid)
      if (!slots || base.extra.some(e => e.producer === producer && e.output === output)) continue
      const supply = product.count * source.actions
      // 原加工链优先，多个同名输入时先接最近的下游。
      let chosen = -1
      let shortest = Infinity
      for (let i = 0; i < slots.length; i++) {
        const { consumer, input } = slots[i]
        if (producer === consumer) continue
        const dest = parts[consumer]
        const ingredient = dest.step.inputs[input]
        if (ingredient.price < 0 && quantityDifference(supply, dest.actions * ingredient.count) < 0) continue
        let c = source.consumer
        let distance = 1
        while (c >= 0 && c !== consumer) {
          c = parts[c].consumer
          distance++
        }
        if (c >= 0) {
          if (distance < shortest) {
            shortest = distance
            chosen = i
          }
          if (distance === 1) break
        } else if (chosen < 0) {
          extra.push({ producer, output, consumer, input, rainbow: true })
          if (longestBranch(parts, extra) <= limit) chosen = i
          extra.pop()
        }
      }
      if (chosen < 0) {
        if (extra.length > base.extra.length) {
          spare ??= []
          spare.push({ producer, output })
        }
        continue
      }
      const { consumer, input } = slots.splice(chosen, 1)[0]
      const dest = parts[consumer]
      const ingredient = dest.step.inputs[input]
      const quantity = Math.min(supply, dest.actions * ingredient.count)
      totals = applyTransfer(totals, product, ingredient, quantity)
      savedTax += product.tax * quantity
      extra.push({ producer, output, consumer, input, rainbow: true })
    }
  }
  if (extra.length === base.extra.length) return
  const alternative = increaseTransfers(base, extra, limit, open, spare)
  return { parts, totals, extra, savedTax, alternative }
}

/**
 * 就近共用可能同时留下同种物品的余货和外购。只用空闲引脚增大抵消量，
 * 每条彩虹线最多改接一端，每条主干最多追加一个方案，不枚举引脚的排列组合。
 * 保留原方案参与比较，避免备用收益、价差或限深使改接反而不划算。
 */
function increaseTransfers(base: Candidate, extra: ExtraLink[], limit: number, open: Map<string, InputSlot[]>, spare?: Slot[]): Candidate | undefined {
  const { parts } = base
  let changed: ExtraLink[] | undefined
  for (let i = base.extra.length; i < extra.length; i++) {
    const edge = extra[i]
    const source = parts[edge.producer]
    const dest = parts[edge.consumer]
    const product = source.step.outputs[edge.output]
    const ingredient = dest.step.inputs[edge.input]
    const supply = product.count * source.actions
    const need = ingredient.count * dest.actions
    const delta = quantityDifference(supply, need)
    // 缺报价的输入必须完全由链内供给，不可腾给别处。
    if (delta === 0 || ingredient.price < 0) continue
    const slots = delta > 0 ? open.get(product.hrid) : spare
    if (!slots?.length) continue
    let best = Math.min(supply, need)
    let chosen = -1
    for (let j = 0; j < slots.length; j++) {
      const slot = slots[j]
      let quantity: number
      if ("consumer" in slot) {
        if (slot.consumer === edge.producer) continue
        const to = parts[slot.consumer]
        const item = to.step.inputs[slot.input]
        const required = item.count * to.actions
        if (item.price < 0 && quantityDifference(supply, required) < 0) continue
        quantity = Math.min(supply, required)
      } else {
        if (slot.producer === edge.consumer) continue
        const from = parts[slot.producer]
        const item = from.step.outputs[slot.output]
        if (item.hrid !== product.hrid) continue
        quantity = Math.min(from.actions * item.count, need)
      }
      if (quantityDifference(quantity, best) <= 0) continue
      const trial = changed ?? extra.slice()
      const previous = trial[i]
      trial[i] = { ...edge, ...slot }
      if (longestBranch(parts, trial) > limit) {
        trial[i] = previous
        continue
      }
      changed = trial
      chosen = j
      best = quantity
      if (best === Math.max(supply, need)) break
    }
    if (chosen >= 0) slots.splice(chosen, 1)
  }
  if (changed) return recalculateTransfers(base, changed)
}

// 从未共用时的收支重算，不能再扣一次旧连线已抵消的采购、售价和税。
function recalculateTransfers(base: Candidate, changed: ExtraLink[]): Candidate {
  const { parts } = base
  let { totals, savedTax } = base
  for (let i = base.extra.length; i < changed.length; i++) {
    const edge = changed[i]
    const from = parts[edge.producer]
    const to = parts[edge.consumer]
    const product = from.step.outputs[edge.output]
    const ingredient = to.step.inputs[edge.input]
    const quantity = Math.min(product.count * from.actions, ingredient.count * to.actions)
    totals = applyTransfer(totals, product, ingredient, quantity)
    savedTax += product.tax * quantity
  }
  return { parts, totals, extra: changed, savedTax }
}

function primaryTime(parts: Part[], primary?: SearchSkill) {
  return primary ? parts.reduce((sum, n) => sum + (n.step.actionHrid.startsWith(`/actions/${primary}/`) ? n.actions * n.step.time : 0), 0) : 0
}

function validShare(share: number, options: SearchOptions) {
  return !options.primary || (share > 0 && share + 1e-10 >= (options.minPrimaryShare ?? 0))
}

/**
 * 索引仅在本轮搜索内使用。为每个可驱动的输入预扣外购价，保留其他原料的缺货标记。
 * 同名原料引用同一个供给列表，枚举每条主干时只需填充和清空该主干涉及的列表。
 */
function indexBranches(indexed: IndexedStep[], options: SearchOptions, limits: Limits) {
  const used = new Uint8Array(indexed.length)
  const materials = new Map<string, Material>()
  function materialOf(hrid: string) {
    let material = materials.get(hrid)
    if (!material) {
      material = { slots: [], all: [], high: [] }
      materials.set(hrid, material)
    }
    return material
  }
  const order = new Map<Step, number>()
  for (const [id, entry] of indexed.entries()) {
    const { step, low, time, revenue, tax } = entry
    order.set(step, id)
    if (step.enhance) continue
    if (options.branchTarget && !step.outputs.some(p => p.main && p.count > 0 && p.hrid === options.branchTarget)) continue
    const primary = !!options.primary && step.actionHrid.startsWith(`/actions/${options.primary}/`)
    step.inputs.forEach(({ hrid, count, price, auto }, input) => {
      if (auto || !(count > 0)) return
      const material = materialOf(hrid)
      const otherInputs: Consumer["otherInputs"] = []
      const limitedInputs = limits.map((): number[] => [])
      step.inputs.forEach((item, index) => {
        if (index === input) return
        for (let k = 0; k < limits.length; k++) {
          if (item.hrid === limits[k][0]) limitedInputs[k].push(index)
        }
        if (!item.auto && item.count > 0) otherInputs.push({ index, item, slots: materialOf(item.hrid).slots })
      })
      const target: Consumer = {
        step,
        order: id,
        time,
        revenue,
        tax,
        input,
        count,
        otherInputs,
        limitedInputs,
        primary,
        cost: entry.cost - Math.max(0, price) * count,
        missing: entry.missing - Number(price < 0)
      }
      material.all.push(target)
      if (!low) material.high.push(target)
    })
  }
  return { materials, order, used, indexed, limits }
}

type PostFilter = (candidate: Candidate) => "books" | "volume" | undefined

/** 每轮只建一次索引。税前保留产物，无需用税后的买卖量筛选。 */
function createPostFilter(steps: Step[], options: SearchOptions): PostFilter | undefined {
  const volumes = options.postDailyVolumes
  const books = new Set(options.postBooks)
  if (!books.size && !volumes) return
  const bookSteps = new Set<Step>()
  if (books.size) {
    for (const step of steps) {
      if (books.has(step.mainItemHrid) || step.inputs.some(i => books.has(i.hrid) && i.count > 0)
        || step.outputs.some(o => books.has(o.hrid) && o.count > 0)) {
        bookSteps.add(step)
      }
    }
  }
  // 同品种跨步骤合计。买卖分开，只扣除图中实际交付的数量，不假设未连线也会自用。
  const amounts = new Map<string, number>()
  function exceeds(hrid: string, amount: number, time: number) {
    const day = volumes?.[hrid]
    if (day == null || !(amount > 0)) return false
    const total = (amounts.get(hrid) ?? 0) + amount
    amounts.set(hrid, total)
    return quantityDifference(total * 3600e9 / time, day) > 0
  }
  return ({ parts, extra, totals }) => {
    if (bookSteps.size && parts.some(n => bookSteps.has(n.step))) return "books"
    if (!volumes) return
    amounts.clear()
    for (let c = 0; c < parts.length; c++) {
      const { actions, step } = parts[c]
      for (let i = 0; i < step.inputs.length; i++) {
        const item = step.inputs[i]
        if (parts.some(n => n.consumer === c && n.input === i)) continue
        const link = extra.find(e => e.consumer === c && e.input === i)
        if (exceeds(item.hrid, externalAmount(actions * item.count, parts, link), totals.time)) return "volume"
      }
    }
    amounts.clear()
    for (let p = 0; p < parts.length; p++) {
      const { actions, step, consumer, output } = parts[p]
      for (let i = 0; i < step.outputs.length; i++) {
        if (consumer >= 0 && output === i) continue
        const item = step.outputs[i]
        const link = extra.find(e => e.producer === p && e.output === i)
        let sold = actions * item.count
        if (link) {
          if (!link.rainbow) continue
          const to = parts[link.consumer]
          sold = quantityDifference(sold, to.actions * to.step.inputs[link.input].count)
        }
        if (exceeds(item.hrid, sold, totals.time)) return "volume"
      }
    }
  }
}

/** 独立比较普通分支与共用分支，避免以外购成本淘汰共用后才可行的配方。 */
function branchRanking(options: SearchOptions, limits: Limits, postFilter?: PostFilter) {
  let bestPre: Candidate | undefined
  let bestPost: Candidate | undefined
  let preFloor = -Infinity
  let postFloor = -Infinity
  function consider(totals: Totals, demand: number[], parent: Candidate, entry: Consumer, actions: number, slot: Slot, savedTax: number, links?: ExtraLink[]) {
    // 普通与改接方案都从仅接好分支蓝线的收支出发，再抵扣该方案自己的彩虹线。
    if (links) {
      for (const link of links) {
        const from = parent.parts[link.producer]
        const item = from.step.outputs[link.output]
        const other = entry.step.inputs[link.input]
        const quantity = Math.min(from.actions * item.count, other.count * actions)
        totals = applyTransfer(totals, item, other, quantity)
        savedTax += item.tax * quantity
      }
    }
    if (totals.missing) return
    // 此处是已完成的分支。普通与共用方案单独检查，不能用普通方案的亏损剪掉共用方案。
    const before = totals.revenue - totals.cost
    const after = before - totals.tax
    const minRate = options.profitRateMin / 100
    const preEligible = profitRatio(before, totals.cost) > minRate
    const postEligible = profitRatio(after, totals.cost) > minRate
    if (!preEligible && !postEligible) return
    const preDaily = perDay(before, totals.time)
    const postDaily = perDay(after, totals.time)
    // 没有备用项目时，限购只能压低正收益。两榜满负荷都无法胜出就不必再逐项查限购。
    if (!options.standbyPD && Math.max(0, preDaily) <= preFloor && Math.max(0, postDaily) <= postFloor) return
    let fraction = coverage(options.capital, perDay(totals.cost, totals.time))
    // 主干的净外购量可复用。分支按各个输入分别抵扣共用量，自动消耗也计入同一上限。
    for (let k = 0; k < limits.length; k++) {
      let needed = demand[k]
      for (const input of entry.limitedInputs[k]) {
        const edge = links?.find(e => e.input === input)
        needed += externalAmount(entry.step.inputs[input].count * actions, parent.parts, edge)
      }
      fraction = Math.min(fraction, coverage(limits[k][1], perDay(needed, totals.time)))
    }
    if (!(fraction > 0)) return
    const pre = withStandby(preDaily * fraction, fraction, options.standbyPD)
    const post = withStandby(postDaily * fraction, fraction, options.standbyPD)
    const usePre = preEligible && pre > preFloor && pre >= options.minDaily
    const usePost = postEligible && post > postFloor && post >= options.minDaily
    if (!usePre && !usePost) return
    // 只有可能入榜时才复制图，避免为落选分支反复分配节点和边。
    const { parts } = parent
    const branch: Candidate = {
      parts: [...parts, { step: entry.step, depth: 1, actions, consumer: -1, input: -1, output: -1 }],
      totals,
      extra: [{ producer: slot.producer, output: slot.output, consumer: parts.length, input: entry.input, rainbow: false }, ...parent.extra],
      savedTax
    }
    if (links) branch.extra.push(...links)
    if (usePre) {
      preFloor = pre
      bestPre = branch
    }
    // 被税后条件挡住的高利润分支不能抬高入榜门槛，仍允许它参与税前排名。
    if (usePost && !postFilter?.(branch)) {
      postFloor = post
      bestPost = branch
    }
  }
  function winners() {
    if (!bestPre) return bestPost ? [bestPost] : []
    return bestPost && bestPost !== bestPre ? [bestPre, bestPost] : [bestPre]
  }
  return { consider, winners }
}

function addBranchStep(t: Totals, entry: Consumer, actions: number, product: Step["outputs"][number], qty: number): Totals {
  return {
    time: t.time + entry.time * actions,
    revenue: t.revenue - product.price * qty + entry.revenue * actions,
    tax: t.tax - product.tax * qty + entry.tax * actions,
    cost: t.cost + entry.cost * actions,
    missing: t.missing + entry.missing
  }
}

/**
 * 分支蓝线已固定。只尝试补足第二末端尚需外购的输入，保留其他输入的供给。
 * 若借用主干的彩虹线，要先扣除主干改回外购的数量。新线都指向末端，不会加深原图。
 */
function improveBranchSupply(base: Candidate, parent: Candidate, entry: Consumer, actions: number, driver: Slot, links?: ExtraLink[]) {
  const { parts } = parent
  let retained = parent.extra
  let revised = links
  for (const { index: input, item, slots } of entry.otherInputs) {
    if (!slots.length) continue
    const need = item.count * actions
    const current = revised?.find(e => e.input === input)
    let best = 0
    if (current) {
      const source = parts[current.producer]
      best = source.actions * source.step.outputs[current.output].count
      if (quantityDifference(need, best) <= 0) continue
    }
    let chosen: Slot | undefined
    let release: ExtraLink | undefined
    for (const slot of slots) {
      if (slot.producer === driver.producer && slot.output === driver.output) continue
      if (revised?.some(e => e.producer === slot.producer && e.output === slot.output)) continue
      const from = parts[slot.producer]
      const supply = from.actions * from.step.outputs[slot.output].count
      if (item.price < 0 && quantityDifference(supply, need) < 0) continue
      let gain = Math.min(need, supply)
      const used = retained.find(e => e.producer === slot.producer && e.output === slot.output)
      if (used) {
        const dest = parts[used.consumer]
        const original = dest.step.inputs[used.input]
        if (!used.rainbow || original.price < 0) continue
        gain -= Math.min(supply, dest.actions * original.count)
      }
      if (quantityDifference(gain, best) <= 0) continue
      chosen = slot
      release = used
      best = gain
      if (best === need) break
    }
    if (!chosen) continue
    if (release) retained = retained.filter(e => e !== release)
    // 原接法可能已入榜。只在确实改接时复制连线，按输入顺序保留稳定的配方结构。
    if (!revised || revised === links) revised = links?.slice() ?? []
    const edge = { ...chosen, consumer: parts.length, input, rainbow: true }
    if (current) revised[revised.indexOf(current)] = edge
    else revised.push(edge)
  }
  if (!revised || revised === links) return
  if (revised.length !== links?.length) revised.sort((a, b) => a.input - b.input)
  const main = retained === parent.extra ? parent : retained.length ? recalculateTransfers(base, retained) : base
  return { main, links: revised }
}

/**
 * 主干和第二末端已各接一个同名供给时，单独挪走一条线可能让主干重新缺货。
 * 只交换已有彩虹线的来源，保留蓝线和动作次数。按输入顺序试配，整条分支最多再比较一个方案。
 */
function swapBranchSupply(base: Candidate, parent: Candidate, entry: Consumer, actions: number, links: ExtraLink[], limit: number) {
  const { parts } = parent
  let main = parent.extra
  let branch = links
  for (let i = 0; i < links.length; i++) {
    const edge = links[i]
    const input = entry.step.inputs[edge.input]
    const need = input.count * actions
    const source = parts[edge.producer]
    const supply = source.step.outputs[edge.output].count * source.actions
    if (quantityDifference(need, supply) === 0) continue
    for (let j = 0; j < main.length; j++) {
      const other = main[j]
      if (!other.rainbow || other.consumer === edge.producer) continue
      const dest = parts[other.consumer]
      const item = dest.step.inputs[other.input]
      if (item.hrid !== input.hrid) continue
      const required = item.count * dest.actions
      const from = parts[other.producer]
      const available = from.step.outputs[other.output].count * from.actions
      if (item.price < 0 && quantityDifference(supply, required) < 0) continue
      if (input.price < 0 && quantityDifference(available, need) < 0) continue
      const before = Math.min(supply, need) + Math.min(available, required)
      const after = Math.min(supply, required) + Math.min(available, need)
      if (quantityDifference(after, before) <= 0) continue
      // 改接主干可能回供上游或延长路径。第二末端是叶子，不增加供给者的原有深度。
      const trial = main.slice()
      trial[j] = { ...other, producer: edge.producer, output: edge.output }
      if (longestBranch(parts, trial) > limit) continue
      main = trial
      if (branch === links) branch = links.slice()
      branch[i] = { ...edge, producer: other.producer, output: other.output }
      break
    }
  }
  if (branch !== links) return { main: recalculateTransfers(base, main), links: branch }
}

/** 第二个末端按两榜各自选优，使用同样的资金、货量、主修占比与利润率限制。 */
function bestBranches(base: Candidate, shared: SharedCandidate | undefined, branches: ReturnType<typeof indexBranches>, options: SearchOptions, postFilter?: PostFilter): Candidate[] {
  const { parts, totals } = base
  const { materials, order, used, indexed, limits } = branches
  const available: (Slot & { material: Material })[] = []
  for (let producer = 1; producer < parts.length; producer++) {
    const source = parts[producer]
    const outputs = source.step.outputs
    for (let output = 0; output < outputs.length; output++) {
      const item = outputs[output]
      if (output === source.output || !item.main || item.count <= 0 || item.hrid === "/items/coin") continue
      const material = materials.get(item.hrid)
      if (!material) continue
      material.slots.push({ producer, output })
      available.push({ producer, output, material })
    }
  }
  if (!available.length) return []
  let low = 0
  for (const part of parts) {
    const index = order.get(part.step)!
    used[index] = 1
    low += indexed[index].low
  }
  const plain = branchRanking(options, limits, postFilter)
  const combined = branchRanking(options, limits, postFilter)
  const time = primaryTime(parts, options.primary)
  function withDemand(parent: Candidate) {
    return { parent, demand: limits.map(([hrid]) => purchaseDemand(parts, parent.extra, hrid)) }
  }
  const plainSupply = withDemand(base)
  function supplies(candidate?: SharedCandidate) {
    if (!candidate) return [plainSupply]
    const variants = [withDemand(candidate)]
    if (candidate.alternative) variants.push(withDemand(candidate.alternative))
    return variants
  }
  const sharedSupplies = supplies(shared)
  // 两个末端都能作为主干时，按固定顺序只保留一种构造。指定起点/成品时保留匹配方向。
  const deduplicate = !options.start && !options.target && !options.branchTarget && parts.filter(n => n.consumer === 0).length === 1
  for (const driver of available) {
    const { producer, output, material } = driver
    const source = parts[producer]
    const product = source.step.outputs[output]
    const qty = product.count * source.actions
    const targets = low < options.maxII ? material.all : material.high
    if (!targets.length) continue
    // 同一副产物能驱动数百个动作。只有它已被占用时，才为这一组重算一次主干共用。
    const variants = shared && sharedSupplies.some(({ parent }) => parent.extra.some(e => e.producer === producer && e.output === output))
      ? supplies(shareMaterials(base, options.maxPurpleNodes, driver))
      : sharedSupplies
    const onlyBase = variants[0] === plainSupply
    const minOrder = deduplicate && source.consumer === 0 ? order.get(parts[0].step)! : 0
    for (const entry of targets) {
      if (entry.order < minOrder || used[entry.order]) continue
      const otherInputs = entry.otherInputs
      const actions = qty / entry.count
      const next = addBranchStep(totals, entry, actions, product, qty)
      if (options.primary) {
        const extraTime = entry.primary ? entry.time * actions : 0
        if (!validShare((time + extraTime) / next.time, options)) continue
      }
      const taxSaved = product.tax * qty
      plain.consider(next, plainSupply.demand, base, entry, actions, driver, base.savedTax + taxSaved)
      // 新末端没有下游，接入它不会成环，也不会超过供给者原有的最长路径。
      // 原主干优先使用副产物，只需按引脚顺序查找剩余供给，不必为每个候选重建整张图。
      if (onlyBase && (available.length === 1 || !otherInputs.some(i => i.slots.length))) continue
      for (const { parent, demand } of variants) {
        if (parent.totals.missing) continue
        let links: ExtraLink[] | undefined
        let competing = false
        let canSwap = false
        for (const { index: j, item: other, slots } of otherInputs) {
          if (!slots.length) continue
          const need = other.count * actions
          for (const slot of slots) {
            if (slot.producer === producer && slot.output === output) continue
            const from = parts[slot.producer]
            const item = from.step.outputs[slot.output]
            const quantity = Math.min(from.actions * item.count, need)
            const usedBy = parent.extra.find(e => e.producer === slot.producer && e.output === slot.output)
            if (usedBy) {
              const dest = parts[usedBy.consumer]
              if (quantity > dest.actions * dest.step.inputs[usedBy.input].count) competing = true
              continue
            }
            if (links?.some(e => e.producer === slot.producer && e.output === slot.output)) continue
            if (other.price < 0 && quantityDifference(quantity, need) < 0) continue
            if (slots.length > 1) {
              if (quantity < need) competing = true
              if (parent.extra.length) canSwap = true
            }
            links ??= []
            links.push({ ...slot, consumer: parts.length, input: j, rainbow: true })
            break
          }
        }
        if (!links && parent === base) continue
        const amounts = parent === base ? next : addBranchStep(parent.totals, entry, actions, product, qty)
        combined.consider(amounts, demand, parent, entry, actions, driver, parent.savedTax + taxSaved, links)
        if (!competing && !canSwap) continue
        // 主干单独让出供给时，原来被抵消的外购量也要恢复。
        const changed = competing ? improveBranchSupply(base, parent, entry, actions, driver, links) : undefined
        if (changed) {
          const { main } = changed
          const external = main === parent ? demand : main === base ? plainSupply.demand : withDemand(main).demand
          const adjusted = main === parent ? amounts : addBranchStep(main.totals, entry, actions, product, qty)
          combined.consider(adjusted, external, main, entry, actions, driver, main.savedTax + taxSaved, changed.links)
        }
        // 已有供料时直接试交换。原来没有空闲供料时，从上一步让出的新接法开始试。
        const before = canSwap ? parent : changed?.main
        const connected = canSwap ? links : changed?.links
        if (!before?.extra.length || !connected) continue
        const swapped = swapBranchSupply(base, before, entry, actions, connected, options.maxPurpleNodes)
        if (!swapped) continue
        const { main } = swapped
        const adjusted = addBranchStep(main.totals, entry, actions, product, qty)
        combined.consider(adjusted, withDemand(main).demand, main, entry, actions, driver, main.savedTax + taxSaved, swapped.links)
      }
    }
  }
  // 索引属于本次搜索，清空主干临时状态后才交还控制权。
  for (const part of parts) used[order.get(part.step)!] = 0
  for (const { material } of available) material.slots.length = 0
  return [...plain.winners(), ...combined.winners()]
}

export interface SearchProgress {
  searched: number
  pre: number
  post: number
}

function externalAmount(needed: number, parts: Part[], edge?: ExtraLink) {
  if (!edge) return needed
  // 蓝线由供给量反推次数，整项已自制。重乘次数会让浮点尾差触发零外购限制。
  if (!edge.rainbow) return 0
  const source = parts[edge.producer]
  return Math.max(0, quantityDifference(needed, source.actions * source.step.outputs[edge.output].count))
}

/** 只统计外购，彩虹连线按净缺口计。同一种原料可能出现在多步或多个输入上。 */
function purchaseDemand(parts: Part[], extra: ExtraLink[], hrid: string) {
  let amount = 0
  for (let consumer = 0; consumer < parts.length; consumer++) {
    const n = parts[consumer]
    for (let input = 0; input < n.step.inputs.length; input++) {
      const ingredient = n.step.inputs[input]
      if (ingredient.hrid !== hrid || parts.some(p => p.consumer === consumer && p.input === input)) continue
      const edge = extra.find(e => e.consumer === consumer && e.input === input)
      amount += externalAmount(n.actions * ingredient.count, parts, edge)
    }
  }
  return amount
}

/** 单做目标末步时，原料全部外购。只有该动作也消耗了限量物品，才按实际需求限制工时。 */
function directEstimate(step: Step, mode: TaxMode, options: SearchOptions, limits: Limits): DirectEstimate | null {
  const { cost, revenue, tax, missing } = indexStep(step, 0)
  if (missing) return null
  let fraction = coverage(options.capital, cost * DAY / step.time)
  for (const [hrid, available] of limits) {
    const demand = step.inputs.reduce((sum, item) => sum + (item.hrid === hrid ? item.count : 0), 0)
    fraction = Math.min(fraction, coverage(available, demand * DAY / step.time))
  }
  const daily = (revenue - cost - (mode === "post" ? tax : 0)) * DAY / step.time
  const limitedProfitPD = daily * fraction
  return { hours: 24 * fraction, limitedProfitPD, combinedProfitPD: withStandby(limitedProfitPD, fraction, options.standbyPD) }
}

/** 资金和限购与税率无关。只有通过利润率等初筛的候选才需要计算。 */
function routeSupply(candidate: Candidate, options: SearchOptions, limits: Limits) {
  const { parts, totals, extra } = candidate
  let start = 0
  for (let i = 1; i < parts.length; i++) {
    if (parts[i].consumer === start && parts[i].input === 0) start = i
  }
  const startItem = parts[start].step.inputs[0].hrid
  const startPD = perDay(purchaseDemand(parts, extra, startItem), totals.time)
  const costPD = perDay(totals.cost, totals.time)
  let fraction = coverage(options.capital, costPD)
  for (const [hrid, available] of limits) {
    const needed = hrid === startItem ? startPD : perDay(purchaseDemand(parts, extra, hrid), totals.time)
    fraction = Math.min(fraction, coverage(available, needed))
  }
  return { startItem, startPD, costPD, fraction }
}

function leaderboard(mode: TaxMode, options: SearchOptions, limits: Limits, postFilter?: PostFilter) {
  const ranking = createRouteRanking()
  const directByStep = new Map<Step, DirectEstimate | null>()
  // 与 searched 使用相同的计数单位。每次尝试只记本榜首个未通过的条件，不计剪枝跳过的图。
  const rejected = { branch: 0, missing: 0, rate: 0, daily: 0, primary: 0, books: 0, volume: 0, invalid: 0, unavailable: 0, limited: 0 }
  function reject(reason: keyof typeof rejected): undefined {
    rejected[reason]++
  }
  let count = 0
  function add(candidate: Candidate | undefined, finalPin: number, pre?: { match: Match, supply: ReturnType<typeof routeSupply> }) {
    if (!candidate) return reject("branch")
    const { parts, totals, extra, savedTax } = candidate
    if (totals.missing) return reject("missing")
    const profit = totals.revenue - totals.cost - (mode === "post" ? totals.tax : 0)
    const profitRate = profitRatio(profit, totals.cost)
    const profitPD = perDay(profit, totals.time)
    // 填写备用项目后，只有算出可做工时才能用多步最低日利润筛选。利润率始终只看整链。
    if (!(profitRate > options.profitRateMin / 100)) return reject("rate")
    if (!options.standbyPD && profitPD < options.minDaily) return reject("daily")
    const primaryShare = pre?.match.primaryShare ?? primaryTime(parts, options.primary) / totals.time
    if (!validShare(primaryShare, options)) return reject("primary")
    const final = parts[0].step.outputs[finalPin]
    const profitPerUnit = profit / final.count
    if (![profitPD, profitRate, profitPerUnit].every(Number.isFinite)) return reject("invalid")
    const supply = pre?.supply ?? routeSupply(candidate, options, limits)
    const { startItem, startPD, costPD, fraction } = supply
    const limitedProfitPD = fraction * profitPD
    const combinedProfitPD = withStandby(limitedProfitPD, fraction, options.standbyPD)
    if (!(fraction > 0)) return reject("unavailable")
    if (!(combinedProfitPD >= options.minDaily)) {
      if (profitPD >= options.minDaily) return reject("limited")
      return reject("daily")
    }
    const reason = postFilter?.(candidate)
    if (reason) return reject(reason)
    count++
    const root = parts[0].step
    let direct = directByStep.get(root)
    if (direct === undefined) {
      direct = directEstimate(root, mode, options, limits)
      directByStep.set(root, direct)
    }
    const difference = direct == null ? null : combinedProfitPD - direct.combinedProfitPD
    const match: Match = {
      direct,
      advantagePD: difference != null && Math.abs(difference) < 1e-6 ? 0 : difference,
      hours: 24 * fraction,
      limitedProfitPD,
      combinedProfitPD,
      startPD,
      route: pre?.match.route ?? parts.slice(),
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
    }
    ranking.add(match)
    return { match, supply }
  }
  return { add, ranking, rejected, get count() {
    return count
  } }
}

export async function searchRoutes(steps: Step[], options: SearchOptions, onProgress?: (p: SearchProgress) => void, signal?: AbortSignal, thread: "page" | "worker" = "page") {
  signal?.throwIfAborted()
  const indexed = steps.map(step => indexStep(step, options.threshold))
    .filter(s => s.low <= options.maxII)
    .sort((a, b) => b.daily - a.daily)
  const suppliers = new Map<string, Supplier[]>()
  const roots: { root: IndexedStep, finalPin: number }[] = []
  const limits = purchaseLimits(options)
  const branches = options.sharedOutputs && !options.enhance ? indexBranches(indexed, options, limits) : undefined
  for (const entry of indexed) {
    const { outputs } = entry.step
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
      suppliers.get(p.hrid)!.push({ entry, output, branchLow: 0 })
    })
  }

  // 同一材料的确定性制造配方只有一种，优先探测。单步亏损可能被上游自制省下的价差和税覆盖。
  for (const list of suppliers.values()) {
    list.sort((a, b) => Number(a.entry.step.funcClass === "B") - Number(b.entry.step.funcClass === "B"))
  }

  // 给定剩余深度，沿第一输入预计算从起点到每种物品至少要用掉几步低利润动作。
  // 忽略其他输入与禁止重复的约束，所得为保守下界。允许短而亏损和长而高利的路径并存。
  const minLow: Map<string, number>[] = []
  if (options.start) {
    minLow.push(new Map([[options.start, 0]]))
    for (let depth = 1; depth < options.maxPurpleNodes; depth++) {
      const previous = minLow[depth - 1]
      const best = new Map(previous)
      for (const [item, list] of suppliers) {
        let cost = previous.get(item) ?? Infinity
        if (!cost) continue
        for (const { entry } of list) {
          const from = previous.get(entry.step.inputs[0].hrid)
          if (from == null) continue
          cost = Math.min(cost, from + entry.low)
          if (cost === 0) break
        }
        if (cost <= options.maxII) best.set(item, cost)
      }
      minLow.push(best)
    }
  }

  const bounds = branches && options.branchTarget ? branchBounds(suppliers, branches.materials, options.maxPurpleNodes) : undefined
  const byOutput = indexSuppliers(suppliers)
  let searched = 0
  const pre = leaderboard("pre", options, limits)
  const postFilter = createPostFilter(steps, options)
  const post = leaderboard("post", options, limits, postFilter)
  const progress = () => ({ searched, pre: pre.count, post: post.count })
  let lastYield = performance.now()
  const interval = thread === "worker" ? 100 : 16
  function pauseIfDue() {
    if (performance.now() - lastYield < interval) return
    onProgress?.(progress())
    // 后台线程可由页面直接终止，无需为响应取消而定时挂起。
    if (thread === "worker") {
      lastYield = performance.now()
      return
    }
    return new Promise<void>(resolve => setTimeout(resolve, 0)).then(() => {
      signal?.throwIfAborted()
      lastYield = performance.now()
    })
  }
  // 在同一组里轮换末端动作。连续尝试失败也交还控制权，避免单个难搜的起点阻塞整轮搜索。
  const activeRoots = roots.filter(({ root }) => !options.start || (minLow[options.maxPurpleNodes - 1].get(root.step.inputs[0].hrid) ?? Infinity) <= options.maxII - root.low)
  function* roundRobin(sizes: number[]) {
    let active = activeRoots.flatMap(({ root, finalPin }) => sizes.map(size => ({
      it: routes(root, byOutput, options, size, minLow, bounds),
      finalPin
    })))
    while (active.length) {
      const next: typeof active = []
      for (const cursor of active) {
        const route = cursor.it.next()
        if (route.done) continue
        next.push(cursor)
        yield route.value && { candidate: route.value, finalPin: cursor.finalPin }
      }
      active = next
    }
  }
  // 短配方优先，也留出轮次探测四步及以上的组合。任一组耗尽后，另一组可用完剩余预算。
  const short = roundRobin([2, 3])
  const long = roundRobin([Infinity])
  let shortDone = false
  let longDone = false
  for (let turn = 1; !shortDone || !longDone; turn++) {
    const pause = pauseIfDue()
    if (pause) await pause
    if (pre.ranking.full) await pre.ranking.compact(pauseIfDue)
    if (post.ranking.full) await post.ranking.compact(pauseIfDue)
    const useLong = shortDone || (!longDone && turn % LONG_SEARCH_INTERVAL === 0)
    const route = (useLong ? long : short).next()
    if (route.done) {
      if (useLong) longDone = true
      else shortDone = true
      continue
    }
    if (!route.value) continue
    const { candidate, finalPin } = route.value
    if (!bounds && !record(candidate, finalPin)) return finish(true)
    if (branches) {
      const shared = shareMaterials(candidate, options.maxPurpleNodes)
      if (!bounds && shared && !record(shared, finalPin)) return finish(true)
      if (!bounds && shared?.alternative && !record(shared.alternative, finalPin)) return finish(true)
      const matches = bestBranches(candidate, shared, branches, options, postFilter)
      // 指定分支时只记录多根图。已尝试但未通过门槛的主干也占一次搜索量。
      if (bounds && !matches.length && !record(undefined, finalPin)) return finish(true)
      for (const branch of matches) {
        if (!record(branch, finalPin)) return finish(true)
      }
    }
  }
  return finish(false)

  function record(candidate: Candidate | undefined, finalPin: number) {
    if (searched >= options.maxPaths) return false
    searched++
    // 仅复用同一次尝试的图和工时、外购量。两榜仍分别结算利润、筛选和统计落选原因。
    const beforeTax = pre.add(candidate, finalPin)
    post.add(candidate, finalPin, beforeTax)
    return true
  }

  function finish(truncated: boolean) {
    signal?.throwIfAborted()
    onProgress?.(progress())
    const candidates = { pre: pre.ranking.finish(), post: post.ranking.finish() }
    return {
      stats: progress(),
      rejected: { pre: pre.rejected, post: post.rejected },
      truncated,
      candidates,
      pre: candidates.pre.slice(0, RESULT_LIMIT),
      post: candidates.post.slice(0, RESULT_LIMIT)
    }
  }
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

/**
 * 两种不同的对照。单做目标末步时给它完整一天，各步分开交易时保持原工时占比。
 * 前者包括改变工时分配的影响，后者与整链之差仅为内部自用避免的价差和税。
 */
export function compareProcessing(match: Match, mode: TaxMode) {
  const links = internalTransfers(match)
  const dayFactor = DAY / match.route.reduce((sum, n) => sum + n.actions * n.step.time, 0)
  const daily: Record<string, number | null> = {}
  let separate = 0
  let complete = true
  match.route.forEach(({ step, actions }, index) => {
    const { cost, revenue, tax, missing } = indexStep(step, 0)
    const unit = revenue - cost - (mode === "post" ? tax : 0)
    const known = !missing && !links.some(link => link.producer === index && step.outputs[link.output].price <= 0)
    daily[`f${index}`] = known ? unit * DAY / step.time : null
    if (!known) complete = false
    separate += unit * actions * dayFactor
  })
  return {
    links,
    daily,
    direct: daily.f0,
    difference: daily.f0 == null ? null : match.profitPD - daily.f0,
    separate: complete ? separate : null,
    spread: complete ? links.reduce((sum, link) => sum + (link.spread ?? 0), 0) : null,
    savedTax: mode === "post" ? match.savedTaxPD : 0
  }
}
