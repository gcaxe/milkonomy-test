import { expect, it } from "vitest"
import { prepareEnhancement } from "@/pages/multistep/utils/riskEnhance"
import { binomial, misses, prepareRoll, randomSource } from "@/pages/multistep/utils/riskSampling"
import { intervalCheck, simulateRisk, wilson95 } from "@/pages/multistep/utils/riskStats"

function moments(draw: () => number, expected: number, variance: number) {
  const samples = Array.from({ length: 30000 }, draw)
  const avg = samples.reduce((s, n) => s + n, 0) / samples.length
  const actual = samples.reduce((s, n) => s + (n - avg) ** 2, 0) / (samples.length - 1)
  expect(Math.abs(avg - expected)).toBeLessThan(5 * Math.sqrt(variance / samples.length))
  expect(Math.abs(actual / variance - 1)).toBeLessThan(0.05)
}

it("小概率、大批量及反向供料抽样的均值和方差吻合二项、负二项分布", () => {
  const rng = randomSource(38)
  for (const [n, p] of [[10000, 0.0007], [10, 0.6], [130000, 0.42]]) {
    moments(() => binomial(n, p, rng), n * p, n * p * (1 - p))
    moments(() => misses(n, p, rng), n * (1 - p) / p, n * (1 - p) / (p * p))
  }
  expect(misses(50, 1, rng)).toBe(0)
  expect(binomial(50, 0, rng)).toBe(0)
})

it("同物返还可继续做，成功扣催化剂，主产物互斥，平凡掉落按每次尝试计算", () => {
  const roll = {
    fixed: [0, 0, 0, 0, 0],
    groups: [
      [
        { probability: 0.25, amounts: [[0, 1]] },
        { probability: 0.5, amounts: [[1, 1]] },
        { probability: 0.25, amounts: [[0, 1], [1, 1], [2, 2], [3, 3]] }
      ],
      [{ probability: 1, amounts: [[4, 1]] }]
    ],
    hours: 1
  } satisfies import("@/pages/multistep/utils/riskSampling").Roll
  const rng = randomSource(21)
  const forward = prepareRoll(roll, 0, false)
  const reverse = prepareRoll(roll, 2, true)
  for (let i = 0; i < 200; i++) {
    const { hours, amounts: [used, catalyst, a, b, rare] } = forward.sample(70, rng)
    expect(used).toBe(70)
    expect(a / 2).toBe(b / 3)
    expect(catalyst).toBe(hours - 70 + a / 2)
    expect(rare).toBe(hours)
    const supply = reverse.sample(5, rng)
    expect(supply.amounts[2]).toBe(6)
    expect(supply.amounts[3]).toBe(9)
  }
  moments(() => forward.sample(10, rng).hours, 20, 20)
  moments(() => reverse.sample(10, rng).hours, 20, 60)
})

it("强化逐级回退和保护次数来自同一路径，连续两次成功的期望 6 次、方差 22", () => {
  const rng = randomSource(123)
  const plain = prepareEnhancement([0.5, 0.5], 0, 2)
  moments(() => plain(1, rng).actions, 6, 22)
  const protectedRoll = prepareEnhancement([1, 1, 0.5], 0, 2)
  for (let i = 0; i < 250; i++) {
    const { actions, protects } = protectedRoll(8, rng)
    expect(actions).toBe(24 + 2 * protects)
  }
  expect(prepareEnhancement([1, 1], 1, 2)(5, rng)).toMatchObject({ actions: 5, protects: 0 })
})

it("区间和资金用不同样本拟合与检验，联合概率分母包括超支、断货和区间外样本", async () => {
  let i = 0
  const s = await simulateRisk(() => {
    const j = i++ % 5
    const cash = [1, 5, 8, 10, 1][j] + Number(i > 5)
    return { cash, hours: 2, profit: j, stocked: j !== 2, byStep: [j * 2, -j], active: [true, j !== 0] }
  }, 5)
  expect(s).toMatchObject({ mean: 2, variance: 2.5, contribution: [5, -2.5], idle: [0, 0.2] })
  const check = intervalCheck(s, 1, 0.4, 7)
  expect(check).toMatchObject({ lower: 1, upper: 3, coverage: 0.6, current: 0.2, required: 10, checked: { rate: 0.2 } })
  expect(check.failures).toEqual({ outside: 2, shortage: 1, overtime: 0, overBudget: 1 })
  expect(intervalCheck(s, 1, 0.6).required).toBeNull()
  expect(wilson95(0, 100)[1]).toBeCloseTo(0.037, 3)
  expect(wilson95(100, 100)[0]).toBeCloseTo(0.963, 3)
})

it("固定收益区间收缩为一点，可取消且不返回部分样本", async () => {
  const sample = () => ({ profit: -3, byStep: [-3], active: [true], hours: 1, cash: 4.1, stocked: true })
  const s = await simulateRisk(sample, 10)
  expect(s.sigma).toBe(0)
  expect(intervalCheck(s, 0, 0.95)).toMatchObject({ coverage: 1, required: 5, current: 1 })
  const controller = new AbortController()
  controller.abort()
  await expect(simulateRisk(sample, 10, controller.signal)).rejects.toMatchObject({ name: "AbortError" })
})

it("按一天内做完估算联合达标资金，超时和缺货不从分母移除，复验独立计算", async () => {
  let i = 0
  const s = await simulateRisk(() => {
    const index = i++ % 5
    const validation = i > 5
    return {
      profit: 10,
      hours: [25, 24, 8, validation ? 26 : 20, 21][index],
      stocked: index !== 2,
      cash: [1, 2, 3, 4, 5][index],
      byStep: [10],
      active: [true]
    }
  }, 5)
  const anyTime = intervalCheck(s, 0, 0.6, 2)
  expect(anyTime).toMatchObject({ coverage: 1, ceiling: 0.8, current: 0.4, required: 4, checked: { rate: 0.6, met: true } })
  const sameDay = intervalCheck(s, 0, 0.6, 2, 24)
  expect(sameDay).toMatchObject({ coverage: 1, ceiling: 0.6, current: 0.2, required: 5, checked: { rate: 0.4, met: false } })
  expect(anyTime.failures).toEqual({ outside: 0, shortage: 1, overtime: 0, overBudget: 2 })
  expect(sameDay.failures).toEqual({ outside: 0, shortage: 1, overtime: 2, overBudget: 1 })
  expect(sameDay.checked?.range).toEqual(wilson95(2, 5))
  expect(intervalCheck(s, 0, 0.8, Infinity, 24)).toMatchObject({ current: 0.4, required: null, checked: null })
  expect(intervalCheck(s, 0, 0.6, 2)).toEqual(anyTime)
})

it("目标 99.9% 恰好需要一万批中的 9990 批，不因百分数转换尾差多取一批", async () => {
  let i = 0
  const s = await simulateRisk(() => {
    const j = i++ % 10000
    return { profit: 1, cash: j + 1, stocked: j < 9990, byStep: [1], active: [true], hours: 1 }
  })
  const exact = intervalCheck(s, 0, 99.9 / 100)
  expect(exact).toMatchObject({ required: 9990, checked: { rate: 0.999, met: true } })
  expect(intervalCheck(s, 0, 0.999001).required).toBeNull()
  expect(intervalCheck(s, 0, 0.000001).required).toBe(1)
})
