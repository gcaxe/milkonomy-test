import type { Purchase } from "@/pages/multistep/utils/supplies"
import { createPinia } from "pinia"
import { expect, it } from "vitest"
import { planSupplies, purchaseKey, purchaseLimits } from "@/pages/multistep/utils/supplies"
import { useMultistepRecommendStore } from "@/pinia/stores/multistep"

const source = { hrid: "material", level: 0, count: 2, cost: 15e6, missing: false, npc: false }
const key = purchaseKey("material")
const gear = purchaseKey("material", 10)
const npc = purchaseKey("material", 0, true)
const purchases = new Map<string, Purchase>([
  [key, source],
  [gear, { ...source, level: 10, count: 0.0001, cost: 4e6 }],
  [npc, { ...source, npc: true, count: 4, cost: 1e6 }]
])

it("切换或清空起点只移动限购输入框，搜索和体检仍按物品取同一份货量", () => {
  const store = useMultistepRecommendStore(createPinia())
  const f = store.filters
  f.materialLimits.shard = 25
  f.materialLimits.essence = 0
  f.start = "shard"
  expect(store.startLimit).toBe(25)
  expect(store.otherLimitItems).toEqual(["essence"])
  f.start = "sunstone"
  expect(store.startLimit).toBeUndefined()
  store.startLimit = 52
  f.start = ""
  expect(store.otherLimitItems).toEqual(["shard", "essence", "sunstone"])
  expect(Object.fromEntries(purchaseLimits(f))).toEqual({ shard: 25, essence: 0, sunstone: 52 })
  f.start = "shard"
  expect(store.startLimit).toBe(25)
  store.startLimit = undefined
  f.start = "essence"
  expect(store.startLimit).toBe(0)
  expect(store.otherLimitItems).toEqual(["sunstone"])
  expect(Object.fromEntries(purchaseLimits(f))).toEqual({ essence: 0, sunstone: 52 })
})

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
