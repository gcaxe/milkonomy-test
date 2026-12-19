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
function productsKey(match: Match, cache?: Map<Step, string>) {
  const branches: string[] = []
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
    branches.push(key)
  }
  return JSON.stringify([match.startItem, match.finalItem, match.route[0].step.enhance?.enhanceLevel, branches.sort()])
}

export function routeProductsKey(match: Match) {
  return productsKey(match)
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

const groupKeys = {
  ends: (row: Match) => JSON.stringify([row.startItem, row.finalItem]),
  products: productsKey,
  steps: routeShapeKey
}
export type RouteGrouping = "all" | keyof typeof groupKeys

/** 仅在当前一轮筛选或压缩内去重，各种分组方式独立取前 N 组。 */
function firstInGroup(group: keyof typeof groupKeys, limit: number) {
  const keyOf = groupKeys[group]
  const cache = group === "products" ? new Map<Step, string>() : undefined
  const seen = new Set<string>()
  return (row: Match) => {
    if (seen.size >= limit) return false
    const key = keyOf(row, cache)
    if (seen.has(key)) return false
    seen.add(key)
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
  const groups = Object.keys(groupKeys) as (keyof typeof groupKeys)[]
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
