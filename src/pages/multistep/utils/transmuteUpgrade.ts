import type { GraphWire, MultistepPlan } from "../types"
import { getTrans } from "@/locales"
import { resolveRecipeB } from "./recipes"

/**
 * 新版可能在转化掉落表中间插入产物。旧码的序号属于旧表，物品标识才是原连线的依据。
 * 只在载入的副本上补齐新增叶子，不覆盖原存档或重建相连的子图。
 */
export function upgradeTransmuteOutputs(plan: MultistepPlan) {
  const actions = plan.nodes.filter(n => n.funcClass === "B" && n.actionHrid === "/actions/alchemy/transmute" && n.mainItemHrid)
  if (!actions.length) return
  const nodes = new Map(plan.nodes.map(n => [n.id, n]))
  const ids = new Set([...nodes.keys(), ...plan.wires.map(w => w.id)])
  let seq = 0
  function nextId() {
    while (ids.has(`added-${seq}`)) seq++
    return `added-${seq++}`
  }
  const wires = new Map<string, GraphWire[]>()
  for (const wire of plan.wires) {
    const id = wire.fromPinId.split(":")[0]
    const list = wires.get(id) ?? []
    list.push(wire)
    wires.set(id, list)
  }
  for (const action of actions) {
    const links = wires.get(action.id)
    if (!links?.length) continue
    const { outputs } = resolveRecipeB(action.mainItemHrid!, "transmute", action.catalystRank ?? 0)
    // 新表已配平的连线不应因存档顺序改变而互换（可能有同名掉落）。
    if (links.length === outputs.length) continue
    const oldIndex = (w: GraphWire) => Number(w.fromPinId.split(":")[2]) || 0
    links.sort((a, b) => oldIndex(a) - oldIndex(b))
    const pin = (i: number) => `${action.id}:out:${i || "main"}`
    const available = new Set(outputs.keys())
    const targets = links.map(wire => nodes.get(wire.toPinId.split(":")[0]))
    const indices = targets.map((target) => {
      const i = outputs.findIndex((hrid, j) => available.has(j) && target?.hrid === hrid)
      if (i < 0) throw new Error(getTrans("配方数据加载失败，请检查网络或刷新后重试"))
      available.delete(i)
      return i
    })
    links.forEach((wire, i) => { wire.fromPinId = pin(indices[i]) })
    // 税前分享的叶子全部保留，税后或混合方案沿用新节点默认的出售方式。
    const leaves = targets.filter(n => n?.varKind === "green")
    const keep = leaves.length && leaves.every(n => n?.sellMode === "keep")
    for (const index of available) {
      const id = nextId()
      plan.nodes.push({
        id, kind: "var", varKind: "green", hrid: outputs[index], level: 0,
        sellMode: keep ? "keep" : "sell", createdBy: action.id, x: 0, y: 0
      })
      plan.wires.push({ id: nextId(), fromPinId: pin(index), toPinId: `${id}:in:main` })
    }
  }
}
