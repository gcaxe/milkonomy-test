import type { Match, searchRoutes, Step } from "./routeSearch"
import { RESULT_LIMIT } from "./routeRanking"

type Result = Awaited<ReturnType<typeof searchRoutes>>
type Part = Match["route"][number]

// 仅用于同一页面和它启动的线程。动作编号取自本次请求，不能用物品编号代替不同催化剂、强化或装配的动作。
const NODE_SIZE = 5
const EDGE_SIZE = 5
const ROW_SIZE = 4 // 路线长度或已有路线的引用、末步对照、起点、成品引脚
const METRICS = 13

/** 按原顺序传递两榜全部保留候选。用双精度保留利润、微量产出和加工次数，不在页面重算。 */
export function packSearchResult({ stats, rejected, truncated, candidates }: Result, steps: Step[]) {
  const rows = candidates.pre.concat(candidates.post)
  const stepIds = new Map<Step, number>()
  steps.forEach((step, i) => stepIds.set(step, i))
  const nodes = new Map<Part, number>()
  const routes = new Map<Part[], number>()
  const shared = new Uint32Array(rows.length)
  const starts = new Map<string, number>()
  const direct = new Map<Match["direct"], number>()
  let length = rows.length * ROW_SIZE
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (!starts.has(row.startItem)) starts.set(row.startItem, starts.size)
    if (!direct.has(row.direct)) direct.set(row.direct, direct.size)
    // 两榜同一次入选共用同一张图，但仍分别保留各自的排名、税金和收益。
    if (i < candidates.pre.length) {
      routes.set(row.route, i)
    } else {
      const index = routes.get(row.route)
      if (index != null && rows[index].extra === row.extra) {
        shared[i] = index + 1
        continue
      }
    }
    length += row.route.length + 1 + row.extra.length * EDGE_SIZE
    for (const node of row.route) {
      if (!nodes.has(node)) nodes.set(node, nodes.size)
    }
  }
  // 主干节点经常被多条路线复用。只写一次，路线里仅保存它的索引。
  // 下标和长度走整型，所有数量与收益保留原始双精度。两个缓冲区直接移交给页面。
  const graph = new Int32Array(length + nodes.size * NODE_SIZE)
  const values = new Float64Array(nodes.size + rows.length * METRICS)
  let offset = 0
  let value = 0
  for (const n of nodes.keys()) {
    const id = stepIds.get(n.step)
    if (id == null) throw new Error("后台路线包含本次请求之外的动作")
    graph[offset++] = id
    values[value++] = n.actions
    graph[offset++] = n.depth
    graph[offset++] = n.consumer
    graph[offset++] = n.input
    graph[offset++] = n.output
  }
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (shared[i]) {
      graph[offset++] = -shared[i]
    } else {
      graph[offset++] = row.route.length
      for (const n of row.route) graph[offset++] = nodes.get(n)!
      graph[offset++] = row.extra.length
      for (const e of row.extra) {
        graph[offset++] = e.producer
        graph[offset++] = e.output
        graph[offset++] = e.consumer
        graph[offset++] = e.input
        graph[offset++] = Number(e.rainbow)
      }
    }
    graph[offset++] = direct.get(row.direct)!
    graph[offset++] = starts.get(row.startItem)!
    graph[offset++] = row.finalPin
    values[value++] = row.advantagePD ?? 0
    values[value++] = row.savedTaxPD
    values[value++] = row.primaryShare
    values[value++] = row.hours
    values[value++] = row.limitedProfitPD
    values[value++] = row.combinedProfitPD
    values[value++] = row.startPD
    values[value++] = row.profitPD
    values[value++] = row.profitPH
    values[value++] = row.profitRate
    values[value++] = row.profitPerUnit
    values[value++] = row.taxPD
    values[value++] = row.costPD
  }
  if (offset !== graph.length || value !== values.length) throw new Error("后台搜索结果长度异常")
  return {
    stats,
    rejected,
    truncated,
    graph,
    values,
    starts: [...starts.keys()],
    direct: [...direct.keys()],
    nodeCount: nodes.size,
    preCount: candidates.pre.length,
    postCount: candidates.post.length
  }
}

export type SearchPacket = ReturnType<typeof packSearchResult>

/** 大榜单分批还原，留出处理取消和输入的时间。完成前不向界面暴露部分结果。 */
export async function unpackSearchResult(packet: SearchPacket, steps: Step[], signal: AbortSignal): Promise<Result> {
  signal.throwIfAborted()
  const { stats, rejected, truncated, graph, values, starts, direct, nodeCount, preCount, postCount } = packet
  const nodes: Part[] = []
  nodes.length = nodeCount
  let offset = 0
  let value = 0
  let lastYield = performance.now()
  async function pause() {
    await new Promise(resolve => setTimeout(resolve, 0))
    signal.throwIfAborted()
    lastYield = performance.now()
  }
  for (let i = 0; i < nodeCount; i++) {
    if (i % 512 === 0 && performance.now() - lastYield >= 8) await pause()
    nodes[i] = {
      step: steps[graph[offset++]],
      actions: values[value++],
      depth: graph[offset++],
      consumer: graph[offset++],
      input: graph[offset++],
      output: graph[offset++]
    }
  }
  const candidates: Result["candidates"] = { pre: [], post: [] }
  for (let i = 0; i < preCount + postCount; i++) {
    if (i % 512 === 0 && performance.now() - lastYield >= 8) await pause()
    const size = graph[offset++]
    let route: Part[]
    let extra: Match["extra"]
    if (size < 0) {
      const original = candidates.pre[-size - 1]
      route = original.route
      extra = original.extra
    } else {
      route = []
      route.length = size
      for (let j = 0; j < route.length; j++) route[j] = nodes[graph[offset++]]
      extra = []
      extra.length = graph[offset++]
      for (let j = 0; j < extra.length; j++) {
        extra[j] = {
          producer: graph[offset++],
          output: graph[offset++],
          consumer: graph[offset++],
          input: graph[offset++],
          rainbow: !!graph[offset++]
        }
      }
    }
    const estimate = direct[graph[offset++]]
    const rows = i < preCount ? candidates.pre : candidates.post
    const startItem = starts[graph[offset++]]
    const finalPin = graph[offset++]
    const advantage = values[value++]
    rows.push({
      route,
      extra,
      direct: estimate,
      advantagePD: estimate == null ? null : advantage,
      savedTaxPD: values[value++],
      primaryShare: values[value++],
      hours: values[value++],
      limitedProfitPD: values[value++],
      combinedProfitPD: values[value++],
      startPD: values[value++],
      startItem,
      finalPin,
      finalItem: route[0].step.outputs[finalPin].hrid,
      profitPD: values[value++],
      profitPH: values[value++],
      profitRate: values[value++],
      profitPerUnit: values[value++],
      taxPD: values[value++],
      costPD: values[value++]
    })
  }
  if (offset !== graph.length || value !== values.length) throw new Error("后台搜索结果长度异常")
  return { stats, rejected, truncated, candidates, pre: candidates.pre.slice(0, RESULT_LIMIT), post: candidates.post.slice(0, RESULT_LIMIT) }
}
