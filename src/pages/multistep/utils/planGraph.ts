import type { GraphNode, GraphWire, MultistepPlan } from "../types"
import type { ExtraLink, RouteNode, Step, TaxMode } from "./routeSearch"

/** 搜索结果和公会分享只需配方结构，不携带价格、个人装配或预期收益。 */
type PlanStep = Pick<Step, "funcClass" | "mainItemHrid" | "actionHrid" | "catalystRank" | "enhance"> & {
  inputs: { hrid: string, auto?: boolean }[]
  outputs: { hrid: string }[]
}
export interface PlanGraph {
  route: (Pick<RouteNode, "consumer" | "input" | "output"> & { step: PlanStep })[]
  extra: ExtraLink[]
}

/** 只在展开/复制时生成完整蓝图。所有输出（含平凡掉落与同名副产物）按 pin 序号连线。 */
export function buildPlan(match: PlanGraph, mode: TaxMode): MultistepPlan {
  const nodes: GraphNode[] = []
  const wires: GraphWire[] = []
  const rows: MultistepPlan["rows"] = []
  const pin = (i: number) => i === 0 ? "main" : String(i)
  function wire(fromPinId: string, toPinId: string) {
    wires.push({ id: `w${wires.length}`, fromPinId, toPinId })
  }
  function build(index: number) {
    const { step, consumer, input, output } = match.route[index]
    const { funcClass, mainItemHrid, actionHrid, catalystRank } = step
    const id = `f${index}`
    nodes.push({ id, kind: "func", hrid: "", funcClass, mainItemHrid, actionHrid: step.enhance ? undefined : actionHrid, catalystRank, ...step.enhance, x: 0, y: 0 })
    step.inputs.forEach(({ hrid, auto }, i) => {
      if (auto) return
      if (match.extra.some(e => e.consumer === index && e.input === i)) return
      const supplier = match.route.findIndex(n => n.consumer === index && n.input === i)
      if (supplier >= 0) {
        build(supplier)
        return
      }
      const uid = rows.length + 1
      rows.push({ uid, hrid, count: 1 })
      nodes.push({ id: `r${uid}`, kind: "var", varKind: "red", hrid, level: 0, rowUid: uid, createdBy: id, count: 1, obtain: "buy", x: 0, y: 0 })
      wire(`r${uid}:out:main`, `${id}:in:${pin(i)}`)
    })
    step.outputs.forEach(({ hrid }, i) => {
      const nodeId = `v${index}-${i}`
      const extra = match.extra.find(e => e.producer === index && e.output === i)
      const supplies = !!extra || (consumer >= 0 && i === output)
      nodes.push({
        id: nodeId,
        kind: "var",
        varKind: extra?.rainbow ? "rainbow" : supplies ? "blue" : "green",
        hrid,
        level: step.enhance?.enhanceLevel ?? 0,
        createdBy: supplies ? undefined : id,
        sellMode: supplies && !extra?.rainbow ? undefined : mode === "pre" || hrid === "/items/coin" ? "keep" : "sell",
        x: 0,
        y: 0
      })
      wire(`${id}:out:${pin(i)}`, `${nodeId}:in:main`)
      if (supplies) wire(`${nodeId}:out:main`, `f${extra?.consumer ?? consumer}:in:${pin(extra?.input ?? input)}`)
    })
  }
  match.route.forEach((n, i) => {
    if (n.consumer < 0) build(i)
  })
  return { name: "", nodes, wires, rows, savedAt: Date.now() }
}
