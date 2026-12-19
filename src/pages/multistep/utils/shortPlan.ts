import type { MultistepPlan } from "../types"
import type { CompactNode, CompactPlan } from "./planCode"
import type { PlanGraph } from "./planGraph"
import type { TaxMode } from "./routeSearch"
import { setRouteCount } from "./blueprintRoute"
import { PlanReader, PlanWriter } from "./planBytes"
import { buildPlan } from "./planGraph"

export { blueprintRoute } from "./blueprintRoute"

// 蓝图数量一般保留三位小数。手填的其他精度用原值，不能为缩短配方码改变配比。
function writeCount(out: PlanWriter, count: number) {
  const scaled = Math.round(count * 1000)
  if (count >= 0 && Number.isSafeInteger(scaled + 1) && scaled / 1000 === count) {
    out.uint(scaled + 1)
  } else {
    out.uint(0)
    out.text(String(count))
  }
}

function readCount(reader: PlanReader) {
  const n = reader.uint()
  const count = n ? (n - 1) / 1000 : Number(reader.text())
  if (!Number.isFinite(count) || count < 0) throw new Error("配方数量无效")
  return count
}

// 常见的主引脚和 1–14 号引脚与节点索引合写，其他引脚按原文保存。
function writePin(out: PlanWriter, index: number, pin: string, side: string) {
  const suffix = pin.slice(side.length)
  const n = suffix === "main" ? 0 : Number(suffix)
  if (pin === side + (n || "main") && Number.isInteger(n) && n >= 0 && n < 15) {
    out.uint(index * 16 + n)
  } else {
    out.uint(index * 16 + 15)
    out.text(pin)
  }
}

function readPin(reader: PlanReader, size: number, side: string): [number, string] {
  const n = reader.uint(size * 16 - 1)
  const pin = n % 16
  return [Math.floor(n / 16), pin === 15 ? reader.text() : side + (pin || "main")]
}

const defaults: CompactNode = [0, -1, -1, 0, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1]

/** 手工蓝图含自由连线、背包、采集、NPC、强化等设置，逐项保留原格式字段。 */
export function writeBlueprint(plan: CompactPlan) {
  const out = new PlanWriter()
  out.uint(0)
  for (const table of [plan.h, plan.a]) {
    out.uint(table.length)
    for (const hrid of table) out.id(hrid)
  }
  out.uint(plan.r.length)
  for (const [item, count] of plan.r) {
    out.uint(item + 1)
    writeCount(out, count)
  }
  out.uint(plan.n.length)
  for (const node of plan.n) {
    const mask = node.reduce((bits, value, i) => value === defaults[i] ? bits : bits | (1 << i), 0)
    out.uint(mask)
    node.forEach((value, i) => {
      if (!(mask & (1 << i))) return
      if (i === 4) writeCount(out, value)
      else out.uint(value)
    })
  }
  out.uint(plan.w.length)
  for (const [from, output, to, input] of plan.w) {
    writePin(out, from, output, "out:")
    writePin(out, to, input, "in:")
  }
  return out.finish()
}

function readBlueprint(reader: PlanReader): CompactPlan {
  const h = reader.list(() => reader.id())
  const a = reader.list(() => reader.id())
  const r = reader.list<[number, number]>(() => [reader.uint(h.length) - 1, readCount(reader)])
  const n = reader.list(() => {
    const mask = reader.uint((1 << defaults.length) - 1)
    const node: CompactNode = [...defaults]
    for (let i = 0; i < node.length; i++) {
      if (mask & (1 << i)) node[i] = i === 4 ? readCount(reader) : reader.uint()
    }
    return node
  })
  const w = reader.list<CompactPlan["w"][number]>(() => [
    ...readPin(reader, n.length, "out:"),
    ...readPin(reader, n.length, "in:")
  ])
  return { h, a, r, n, w }
}

const classes = ["A", "B", "C"] as const

/**
 * 搜索结果只记录动作、实际引脚及动作之间的连线。用同一个 buildPlan 还原红蓝绿节点。
 * 固化输入输出的顺序和物品，避免新版游戏数据重新排序后同一连线接到其他产物。
 */
type PlanStep = PlanGraph["route"][number]["step"]

function writeStep(out: PlanWriter, step: PlanStep, recipe?: number) {
  if (recipe != null) {
    out.uint(recipe)
  } else {
    out.uint(classes.indexOf(step.funcClass) * 3 + step.catalystRank)
    out.id(step.mainItemHrid)
  }
  // 增补的强化编号只固定材料顺序，等级和保护选择仍随码传递。
  if (step.enhance) {
    out.uint(step.enhance.enhanceLevel)
    out.uint(step.enhance.protectLevel)
    out.id(step.enhance.protectionHrid)
  } else if (recipe == null) {
    out.id(step.actionHrid)
  }
  if (recipe != null) return
  // 自动消耗的茶不生成节点。强化材料中的金币可能在两个引脚之间，保留空位。
  let length = step.inputs.length
  while (length && step.inputs[length - 1].auto) length--
  out.uint(length)
  for (let i = 0; i < length; i++) out.id(step.inputs[i].auto ? "" : step.inputs[i].hrid)
  out.uint(step.outputs.length)
  for (const item of step.outputs) out.id(item.hrid)
}

// 每 7 个变量用一个字节标记哪些数量与 buildPlan 默认值不同，显式的 0 也要保留。
function writeCounts(out: PlanWriter, counts: (number | undefined)[]) {
  for (let i = 0; i < counts.length; i += 7) {
    const group = counts.slice(i, i + 7)
    out.uint(group.reduce<number>((bits, value, j) => value == null ? bits : bits | (1 << j), 0))
    for (const value of group) {
      if (value != null) writeCount(out, value)
    }
  }
}

function readCounts(reader: PlanReader, plan: MultistepPlan) {
  const items = plan.nodes.filter(node => node.kind === "var")
  for (let i = 0; i < items.length; i += 7) {
    const size = Math.min(7, items.length - i)
    const bits = reader.uint((1 << size) - 1)
    for (let j = 0; j < size; j++) {
      if (bits & (1 << j)) setRouteCount(plan, items[i + j], readCount(reader))
    }
  }
}

export function writeRoute(graph: PlanGraph, mode: TaxMode, recipes?: number[], counts?: (number | undefined)[]) {
  const out = new PlanWriter()
  // 使用不同的类型值，复制时即使只改错版本前缀，也不会按另一种格式误读。
  out.uint((mode === "pre" ? 1 : 2) + (counts ? 4 : recipes ? 2 : 0))
  out.uint(graph.route.length)
  for (const [index, { step, consumer, input, output }] of graph.route.entries()) {
    writeStep(out, step, recipes?.[index])
    out.uint(consumer + 1)
    if (consumer >= 0) {
      out.uint(input)
      out.uint(output)
    }
  }
  out.uint(graph.extra.length)
  for (const edge of graph.extra) {
    out.uint(edge.producer * 2 + Number(edge.rainbow))
    out.uint(edge.output)
    out.uint(edge.consumer)
    out.uint(edge.input)
  }
  if (counts) writeCounts(out, counts)
  return out.finish()
}

function readStep(reader: PlanReader): PlanStep {
  const kind = reader.uint(8)
  const funcClass = classes[Math.floor(kind / 3)]
  const catalystRank = kind % 3 as 0 | 1 | 2
  const mainItemHrid = reader.id()
  const enhance = funcClass === "C"
    ? { enhanceLevel: reader.uint(), protectLevel: reader.uint(), protectionHrid: reader.id() }
    : undefined
  const actionHrid = enhance ? "/actions/enhancing/enhance" : reader.id()
  const inputs = reader.list(() => {
    const hrid = reader.id()
    return { hrid, auto: !hrid }
  })
  const outputs = reader.list(() => ({ hrid: reader.id() }))
  return { funcClass, mainItemHrid, actionHrid, catalystRank, enhance, inputs, outputs }
}

function readRoute(reader: PlanReader, read: typeof readStep): PlanGraph {
  const route = reader.list<PlanGraph["route"][number]>((i) => {
    const step = read(reader)
    const consumer = reader.uint(i) - 1
    const input = consumer < 0 ? -1 : reader.uint()
    const output = consumer < 0 ? -1 : reader.uint(step.outputs.length - 1)
    return { step, consumer, input, output }
  })
  const extra = reader.list(() => {
    const packed = reader.uint(route.length * 2 - 1)
    const producer = Math.floor(packed / 2)
    const output = reader.uint(route[producer].step.outputs.length - 1)
    const consumer = reader.uint(route.length - 1)
    const input = reader.uint(route[consumer].step.inputs.length - 1)
    return { producer, output, consumer, input, rainbow: !!(packed % 2) }
  })
  return { route, extra }
}

export function readShortPlan(body: string, readRecipe?: typeof readStep, counted = false) {
  const reader = new PlanReader(body)
  const maxKind = counted ? 6 : readRecipe ? 4 : 2
  const kind = reader.uint(maxKind)
  if (readRecipe && kind < maxKind - 1) throw new Error("配方码版本不符")
  if (kind === 0) {
    const compact = readBlueprint(reader)
    reader.end()
    return compact
  }
  const plan = buildPlan(readRoute(reader, readRecipe ?? readStep), kind % 2 ? "pre" : "post")
  if (counted) readCounts(reader, plan)
  reader.end()
  return plan
}
