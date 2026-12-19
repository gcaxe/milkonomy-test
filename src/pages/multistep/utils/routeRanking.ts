import type { Match, Step } from "./routeSearch"

export const RESULT_LIMIT = 5000

/** 其余末端按主要产物的预期销售额排序。保留同一末端的全部主要产物，不含平凡掉落。 */
export function branchProducts(match: Match) {
  return match.route.filter((node, i) => i > 0 && node.consumer < 0).map(({ step }) => {
    const values = new Map<string, number>()
    for (const item of step.outputs) {
      if (!item.main || !(item.count > 0)) continue
      values.set(item.hrid, (values.get(item.hrid) ?? 0) + item.price * item.count)
    }
    return [...values.keys()].sort((a, b) => values.get(b)! - values.get(a)!)
  })
}

/** 分组只关心末端产物集合，无需按售价排序。同一个动作在本轮分组内只取一次集合。 */
function productSets(match: Match, cache?: Map<Step, string>, branches: string[] = []) {
  let count = 0
  for (let i = 1; i < match.route.length; i++) {
    const { step, consumer } = match.route[i]
    if (consumer >= 0) continue
    let key = cache?.get(step)
    if (key == null) {
      const items = new Set<string>()
      for (const item of step.outputs) {
        if (item.main && item.count > 0) items.add(item.hrid)
      }
      key = JSON.stringify([...items].sort())
      cache?.set(step, key)
    }
    branches[count++] = key
  }
  if (branches.length !== count) branches.length = count
  return count > 1 ? branches.sort() : branches
}

export function routeProductsKey(match: Match) {
  return JSON.stringify([match.startItem, match.finalItem, match.route[0].step.enhance?.enhanceLevel, productSets(match)])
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

const groups = ["ends", "products", "steps"] as const
export type RouteGrouping = "all" | typeof groups[number]

/** 按起点、成品直接查表。普通路线和单个副产物分支可复用产物集合，省去逐行序列化。 */
function endpointGroups(products: boolean) {
  const byProducts = new Map<string, Map<string, Set<string>>>()
  const cache = products ? new Map<Step, string>() : undefined
  // 只存入不可变的分组键，本轮的临时数组可以逐行复用。
  const branches: string[] = []
  return (row: Match) => {
    let key = ""
    if (cache) {
      const level = row.route[0].step.enhance?.enhanceLevel
      const sets = productSets(row, cache, branches)
      // 单分支键是物品名数组。强化或多个分支以数字等级或 null 开头，不会和物品名混淆。
      key = level == null && sets.length <= 1 ? sets[0] ?? "" : JSON.stringify([level, sets])
    }
    let starts = byProducts.get(key)
    if (!starts) {
      starts = new Map()
      byProducts.set(key, starts)
    }
    let finals = starts.get(row.startItem)
    if (!finals) {
      finals = new Set()
      starts.set(row.startItem, finals)
    }
    if (finals.has(row.finalItem)) return false
    finals.add(row.finalItem)
    return true
  }
}

/** 仅在当前一轮筛选或压缩内去重，各种分组方式独立取前 N 组。 */
function firstInGroup(group: typeof groups[number], limit: number) {
  const endpoints = group === "steps" ? undefined : endpointGroups(group === "products")
  const seen = new Set<string>()
  let count = 0
  return (row: Match) => {
    if (count >= limit) return false
    if (endpoints) {
      if (!endpoints(row)) return false
    } else {
      const key = routeShapeKey(row)
      if (seen.has(key)) return false
      seen.add(key)
    }
    count++
    return true
  }
}

/** 同一轮文字筛选中，每个动作只查一次。按动作对象区分同名配方的催化剂和保护材料。 */
export function routeItemFilter(matches: (hrid: string) => boolean) {
  const items = new Map<string, boolean>()
  const steps = new Map<Step, boolean>()
  function matchItem(hrid: string) {
    const cached = items.get(hrid)
    if (cached != null) return cached
    const found = matches(hrid)
    items.set(hrid, found)
    return found
  }
  function matchStep({ step }: Match["route"][number]) {
    const cached = steps.get(step)
    if (cached != null) return cached
    const found = step.inputs.some(i => matchItem(i.hrid))
      || step.outputs.some(o => o.main && o.count > 0 && matchItem(o.hrid))
    steps.set(step, found)
    return found
  }
  return (row: Match) => row.route.some(matchStep)
}

/** 输入按本榜日利润降序排列。先筛选再取每组首条，表头排序只改变入选结果的展示顺序。 */
export function selectRoutes(rows: Match[], group: RouteGrouping, accept?: (row: Match, index: number) => boolean, limit = RESULT_LIMIT) {
  const first = group === "all" ? undefined : firstInGroup(group, limit)
  const result: Match[] = []
  for (let i = 0; i < rows.length && result.length < limit; i++) {
    const row = rows[i]
    if (accept && !accept(row, i)) continue
    if (!first || first(row)) result.push(row)
  }
  return result
}

/**
 * 保留总榜和各分组榜前 N 名的并集。同分沿用搜索顺序。
 * 组内被更高分取代，或已有 N 个更优组的路线，后续新增候选也无法使它重新入选。
 * 额外留一批写入空间，避免大量不同组时每新增一条都要重排。
 */
export function createRouteRanking(limit = RESULT_LIMIT) {
  const capacity = limit * (groups.length + 2)
  const rows: Match[] = []
  function finish() {
    return rows.sort((a, b) => b.combinedProfitPD - a.combinedProfitPD)
  }
  function add(row: Match) {
    rows.push(row)
  }
  async function compact(pauseIfDue: () => Promise<void> | undefined) {
    finish()
    const selectors = groups.map(group => firstInGroup(group, limit))
    let write = 0
    for (let i = 0; i < rows.length; i++) {
      if (i % 512 === 0) await pauseIfDue()
      const row = rows[i]
      let keep = i < limit
      // 即使总榜已保留，也要让每个分组见到这条路线，避免次优解占走名额。
      for (const first of selectors) {
        if (first(row)) keep = true
      }
      if (keep) rows[write++] = row
    }
    rows.length = write
  }
  return { add, finish, compact, get full() {
    return rows.length >= capacity
  } }
}
