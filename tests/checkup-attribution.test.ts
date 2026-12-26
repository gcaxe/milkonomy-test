import type { ItemFlow } from "@/pages/multistep/checkup/attribution"
import { expect, it } from "vitest"
import { attributeStep, summarizeAttribution } from "@/pages/multistep/checkup/attribution"

function item(hrid: string, quantity: number, ask: number, bid: number, linked = 0, level = 0): ItemFlow {
  return { hrid, quantity, ask, bid, linked, level }
}

it("基准左买右卖带税，核心原料只对内供量改为右买，核心产物只对交付量免税", () => {
  const step = attributeStep([item("ore", 10, 100, 80, 4)], [item("metal", 5, 300, 200, 3)])!
  expect(step.base).toBeCloseTo(-40)
  expect(step.inputGain).toBeCloseTo(80)
  expect(step.outputGain).toBeCloseTo(24)
  expect(step.adjusted).toBeCloseTo(64)
  expect(step.otherLinks).toBe(0)
  expect(step.output).toMatchObject({ hrid: "metal", quantity: 5, linked: 3, share: 1 })
})

it("先按所有原料和产物的预期总价值排名，非核心连线不冒充核心，缺口和盈余各算一次", () => {
  const first = attributeStep([item("input", 3, 100, 70)], [
    item("main", 10, 100, 80),
    item("rare", 0.5, 1000, 900, 0.25)
  ])!
  const second = attributeStep([
    item("rare", 0.25, 1000, 900, 0.25),
    item("other", 1, 500, 15)
  ], [item("final", 1, 850, 800)])!
  expect(first.output).toMatchObject({ hrid: "main", share: 0.64, linked: 0 })
  expect(second.input?.hrid).toBe("other")
  expect(first.outputGain).toBe(0)
  expect(second.inputGain).toBe(0)
  expect(first.otherLinks).toBeCloseTo(9)
  expect(second.otherLinks).toBeCloseTo(25)
  const profit = (800 + 0.25 * 900 + 800) * 0.96 - 300 - 500
  const total = summarizeAttribution([first, second], profit)!
  expect(total.adjusted + total.otherLinks).toBeCloseTo(profit)
  expect(total.difference).toBe(0)
})

it("同名同级分多个引脚先合并，再按左右两侧分别排名，自动饮茶与手续费仍计入成本", () => {
  const step = attributeStep([
    item("input", 1, 10, 9, 1),
    { ...item("tea", 3, 20, 17), automatic: true },
    { ...item("coin", 1, 100, 1), coin: true }
  ], [
    item("rare", 1, 1, 60),
    item("gem", 4, 40, 10, 2),
    item("gem", 4, 40, 10),
    item("gem", 1, 100, 70, 0, 1)
  ])!
  expect(step.input?.hrid).toBe("input")
  expect(step.output).toMatchObject({ hrid: "gem", level: 0, value: 80, linked: 2 })
  expect(step.output?.share).toBeCloseTo(80 / 210)
  expect(step.base).toBeCloseTo(210 * 0.96 - 170)
  expect(step.adjusted).toBeCloseTo(step.base + 1 + 0.8)
})

it("金币免税，缺失的必要报价不能当作免费，也不要求外购原料有右价", () => {
  const profit = attributeStep([item("essence", 2, 8, -1)], [{ ...item("coin", 2, 1, 30), coin: true }])!
  expect(profit.base).toBe(44)
  expect(profit.outputGain).toBe(0)
  expect(attributeStep([item("essence", 2, 8, -1, 1)], [])).toBeNull()
  expect(attributeStep([item("missing", 1, -1, 8)], [])).toBeNull()
  expect(attributeStep([], [item("missing", 1, 8, -1)])).toBeNull()
  expect(summarizeAttribution([profit, null], 44)).toBeNull()
})

it("倒挂的报价保留负价差，手动零价和零产量不产生虚假收入", () => {
  const step = attributeStep([item("a", 2, 5, 10, 1)], [item("b", 0, -1, -1), item("free", 5, 0, 0)])!
  expect(step.inputGain).toBe(-5)
  expect(step.adjusted).toBe(-15)
  expect(step.output).toBeNull()
})
