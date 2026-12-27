import type { GraphNode, MultistepPlan } from "../types"
import type { CompactPlan } from "./planCode"
import type { PlanGraph } from "./planGraph"
import type { TaxMode } from "./routeSearch"
import { buildPlan } from "./planGraph"

/** buildPlan 的红节点与原料行一一对应，行号从 1 开始。 */
export function setRouteCount(plan: MultistepPlan, node: GraphNode, count: number) {
  node.count = count
  if (node.rowUid != null) plan.rows[node.rowUid - 1].count = count
}

/**
 * 尝试从蓝图还原搜索图。只看节点顺序和引脚，不依赖临时 id、当前游戏数据或物品名唯一。
 * 这只是候选，调用方必须再核对整个蓝图，才能省略手工设置。
 */
export function blueprintRoute(nodes: GraphNode[], wires: CompactPlan["w"]) {
  // 大型手工图直接逐项编码，避免对非搜索蓝图做深层递归重建。
  if (nodes[0]?.kind !== "func" || nodes.length > 1024) return
  const graph: PlanGraph = { route: [], extra: [] }
  const index = new Map<number, number>()
  let mode: TaxMode = "pre"
  for (const [i, node] of nodes.entries()) {
    if (node.kind === "var") {
      if (node.obtain && node.obtain !== "buy") return
      if (node.sellMode === "sell") mode = "post"
      continue
    }
    const { funcClass, mainItemHrid, catalystRank, enhanceLevel, protectLevel, protectionHrid } = node
    const actionHrid = funcClass === "C" ? "/actions/enhancing/enhance" : node.actionHrid
    if (!funcClass || funcClass === "D" || !mainItemHrid || !actionHrid || catalystRank == null) return
    let enhance
    if (funcClass === "C") {
      if (enhanceLevel == null || protectLevel == null || !protectionHrid) return
      enhance = { enhanceLevel, protectLevel, protectionHrid }
    }
    index.set(i, graph.route.length)
    graph.route.push({
      consumer: -1,
      input: -1,
      output: -1,
      step: { funcClass, mainItemHrid, actionHrid, catalystRank, enhance, inputs: [], outputs: [] }
    })
  }

  // 引脚可以乱序出现（跨根的线可能先于下游节点）。拒绝重复、越界和缺失的引脚。
  const sources = new Map<number, { producer: number, output: number }>()
  const targets = new Map<number, { consumer: number, input: number }>()
  for (const [from, out, to, into] of wires) {
    const producer = index.get(from)
    const consumer = index.get(to)
    const item = producer != null ? to : from
    if (nodes[item]?.kind !== "var") return
    const hrid = nodes[item].hrid
    const pin = producer != null ? out.slice(4) : into.slice(3)
    const n = pin === "main" ? 0 : Number(pin)
    if (!Number.isInteger(n) || n < 0 || n >= wires.length) return
    if (producer != null) {
      const { outputs } = graph.route[producer].step
      if (sources.has(item) || outputs[n]) return
      outputs[n] = { hrid }
      sources.set(item, { producer, output: n })
    } else if (consumer != null) {
      const { inputs } = graph.route[consumer].step
      if (targets.has(item) || inputs[n]) return
      inputs[n] = { hrid }
      targets.set(item, { consumer, input: n })
    } else {
      return
    }
  }
  for (const { step } of graph.route) {
    for (let i = 0; i < step.inputs.length; i++) {
      if (step.inputs[i]) continue
      // 强化的自动金币没有连线。先标记空位，稍后须与固定配方中金币的位置完全吻合。
      if (!step.enhance) return
      step.inputs[i] = { hrid: "", auto: true }
    }
    for (const pin of step.outputs) {
      if (!pin) return
    }
  }
  for (const [item, source] of sources) {
    const target = targets.get(item)
    if (!target) continue
    // 主链按下游在前的顺序展开，跨根分支及彩虹线单独记录。
    const rainbow = nodes[item].varKind === "rainbow"
    if (!rainbow && source.producer > target.consumer) {
      const entry = graph.route[source.producer]
      if (entry.consumer >= 0) return
      entry.consumer = target.consumer
      entry.input = target.input
      entry.output = source.output
    } else {
      graph.extra.push({ ...source, ...target, rainbow })
    }
  }

  const rebuilt = buildPlan(graph, mode)
  if (rebuilt.nodes.length !== nodes.length) return
  const counts: (number | undefined)[] = []
  for (const [i, node] of rebuilt.nodes.entries()) {
    if (node.kind !== "var") continue
    const count = nodes[i].count
    const change = count !== node.count ? count : undefined
    counts.push(change)
    if (change != null) setRouteCount(rebuilt, node, change)
  }
  return { graph, mode, rebuilt, counts: counts.some(n => n != null) ? counts : undefined }
}
