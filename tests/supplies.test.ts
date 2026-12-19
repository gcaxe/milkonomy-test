import type { Purchase } from "@/pages/multistep/utils/supplies"
import { expect, it } from "vitest"
import { planSupplies, purchaseKey } from "@/pages/multistep/utils/supplies"

const source = { hrid: "material", level: 0, count: 2, cost: 15e6, missing: false, npc: false }
const key = purchaseKey("material")
const gear = purchaseKey("material", 10)
const npc = purchaseKey("material", 0, true)
const purchases = new Map<string, Purchase>([
  [key, source],
  [gear, { ...source, level: 10, count: 0.0001, cost: 4e6 }],
  [npc, { ...source, npc: true, count: 4, cost: 1e6 }]
])

it("不把历史成交量当库存，精确保留稀少需求，同名装备按等级和来源分开限制", () => {
  const full = planSupplies(purchases, 10, { quantities: {} })
  expect(full.fraction).toBe(1)
  expect(full.costPD).toBe(200e6)
  expect(full.items.find(i => i.key === gear)?.perDay).toBeCloseTo(0.001, 8)
  const limited = planSupplies(purchases, 10, { capitalM: 100, quantities: { [key]: 18, [npc]: 8 } })
  expect(limited.fraction).toBe(0.2)
  expect(limited.budgetLimited).toBe(false)
  expect(limited.limiting).toEqual([npc])
})

it("预算和货量可以同时成为瓶颈，缺价、零供应和无限制分开处理", () => {
  const same = planSupplies(purchases, 10, { capitalM: 100, quantities: { [key]: 10 } })
  expect(same.fraction).toBe(0.5)
  expect(same.budgetLimited).toBe(true)
  expect(same.limiting).toEqual([key])
  expect(planSupplies(purchases, 10, { quantities: { [key]: 0 } }).fraction).toBe(0)
  expect(planSupplies(purchases, 10, { capitalM: 0, quantities: {} }).fraction).toBe(0)
  const unavailable = new Map([[key, { ...source, missing: true, cost: 0 }]])
  expect(planSupplies(unavailable, 10, { quantities: {} }).missing).toBe(true)
})
