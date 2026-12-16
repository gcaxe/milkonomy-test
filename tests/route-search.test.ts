import type { SearchOptions, Step } from "@/pages/multistep/utils/routeSearch"
import { expect, it } from "vitest"
import { internalTransfers, routeShapeKey, searchRoutes } from "@/pages/multistep/utils/routeSearch"

const options: SearchOptions = {
  threshold: 0,
  maxII: 2,
  maxPurpleNodes: 3,
  maxPaths: 100,
  profitRateMin: 0,
  minDaily: 0,
  excludeEquipment: false,
  excludeCharms: false,
  excludeItems: []
}
function step(name: string, materials: string[], price: number): Step {
  return {
    mainItemHrid: name,
    actionHrid: name,
    funcClass: "A",
    catalystRank: 0,
    inputs: materials.map(hrid => ({ hrid, count: 1, price: 10 })),
    outputs: [{ hrid: name, count: 1, price, tax: price * 0.04, main: true }],
    hiddenCost: 0,
    time: 3600e9
  }
}

it("两榜只统计多步路线，内部转移不计税，副产物和金币按各自税率结算", async () => {
  const source = step("mid", ["raw"], 50)
  source.outputs.push({ hrid: "coin", count: 2, price: 5, tax: 0, main: false })
  source.hiddenCost = 5
  const end = step("end", ["mid"], 100)
  end.inputs[0].count = 2
  const { pre, post, stats, truncated } = await searchRoutes([source, end], { ...options, maxPaths: 1 })
  expect(stats).toEqual({ searched: 1, pre: 1, post: 1 })
  expect(truncated).toBe(false)
  expect(pre[0]).toMatchObject({ profitPD: 720, costPD: 240, taxPD: 32, profitPerUnit: 90 })
  expect(post[0].profitPD).toBe(688)
  expect(post[0].profitRate).toBeCloseTo(86 / 30)
  const filtered = await searchRoutes([source, end], { ...options, minDaily: 720 })
  expect(filtered.stats).toEqual({ searched: 1, pre: 1, post: 0 })
  expect((await searchRoutes([source, end], { ...options, profitRateMin: 300 })).pre).toHaveLength(0)
})

it("税前与税后独立排序，保留售价低但税后利润更高的路线", async () => {
  const high = step("high", ["a"], 200)
  const a = step("a", ["raw"], 100)
  a.inputs[0].price = 105
  const b = step("b", ["raw"], 50)
  const low = step("low", ["b"], 103)
  const { pre, post } = await searchRoutes([a, high, b, low], options)
  expect(pre.map(row => row.finalItem)).toEqual(["high", "low"])
  expect(post.map(row => row.finalItem)).toEqual(["low", "high"])
})

it("同一树只生成一次，最长分支与整条树的低利润步数分别受限", async () => {
  const tree = [step("a", ["raw"], 5), step("b", ["raw"], 6), step("root", ["a", "b"], 100)]
  const opts = { ...options, maxPurpleNodes: 2, target: "root" }
  const result = await searchRoutes(tree, opts)
  expect(result.pre.map(row => row.route.length).sort()).toEqual([2, 2, 3])
  expect((await searchRoutes(tree, { ...opts, maxII: 1 })).pre).toHaveLength(2)
  expect((await searchRoutes(tree, { ...opts, maxII: 0 })).pre).toHaveLength(0)
  expect((await searchRoutes(tree, { ...opts, maxPaths: 2 })).truncated).toBe(true)
  const line = [step("a", ["raw"], 20), step("b", ["a"], 30), step("root", ["b"], 100)]
  expect((await searchRoutes(line, opts)).pre).toHaveLength(1)
  expect((await searchRoutes(line, { ...opts, maxPurpleNodes: 3 })).pre).toHaveLength(2)
})

it("缺货原料只能自制，目标可选非首个主要产物，微量产出不截断", async () => {
  const end = step("end", ["mid"], 100)
  end.inputs[0].price = -1
  end.outputs.push({ hrid: "target", count: 0.00001, price: 1, tax: 0.04, main: true })
  const mid = step("mid", ["raw"], 20)
  const raw = step("raw", ["a"], 10)
  mid.inputs[0].price = -1
  const found = await searchRoutes([end, mid, raw], { ...options, target: "target" })
  expect(found.stats.searched).toBe(2)
  expect(found.pre).toHaveLength(1)
  expect(found.pre[0].route).toHaveLength(3)
  expect(found.pre[0].profitPerUnit).toBeCloseTo(9000001)
  expect(found.pre[0].finalPin).toBe(1)
})

it("无结果也报告进度，取消时不发布部分榜单", async () => {
  let searched = -1
  const results = await searchRoutes([step("a", ["raw"], 20)], options, (p) => {
    searched = p.searched
  })
  expect(searched).toBe(0)
  expect(results.post).toHaveLength(0)
  const controller = new AbortController()
  controller.abort()
  await expect(searchRoutes([], options, undefined, controller.signal)).rejects.toMatchObject({ name: "AbortError" })
})

it("起点和目标限制搜索范围，低利润中间步不会被提前剪掉", async () => {
  const steps = [step("middle", ["raw"], 1), step("final", ["middle"], 200), step("raw", ["other"], 20)]
  const { post, stats } = await searchRoutes(steps, { ...options, start: "raw", target: "final", maxII: 1 })
  expect(stats.searched).toBe(1)
  expect(post[0]).toMatchObject({ startItem: "raw", finalItem: "final" })
  expect(post[0].savedTaxPD).toBeCloseTo(0.48)
})

it("多产物加工可驱动两个末端，副产物被消耗后不再计入卖出收入", async () => {
  const upstream = step("x", ["raw"], 30)
  upstream.outputs.push({ hrid: "y", count: 2, price: 12, tax: 0.48, main: true })
  const steps = [upstream, step("a", ["x"], 110), step("b", ["y"], 70)]
  const { post } = await searchRoutes(steps, { ...options, sharedOutputs: true, maxPurpleNodes: 2 })
  const branches = post.filter(m => m.extra.length)
  expect(branches).toHaveLength(1)
  const m = branches[0]
  expect(m.route.filter(n => n.consumer < 0)).toHaveLength(2)
  expect(m.extra[0].rainbow).toBe(false)
  expect(m.profitPD).toBeCloseTo(((110 + 70 * 2) * 0.96 - 10) * 6)
  expect(m.savedTaxPD).toBeCloseTo((30 + 12 * 2) * 0.04 * 6)
})

it.each([0.25, 2])("共用产物仅抵消蓝色流量，剩余按差额买卖，产量 %s", async (count) => {
  const source = step("x", ["raw"], 30)
  source.outputs.push({ hrid: "y", count, price: 5, tax: 0.2, main: true })
  const end = step("end", ["x", "y"], 100)
  const { post } = await searchRoutes([source, end], { ...options, sharedOutputs: true })
  const match = post.find(m => m.extra.some(e => e.rainbow))!
  expect(match.costPD).toBeCloseTo((10 + 10 * Math.max(0, 1 - count)) * 12)
  expect(match.profitPD).toBeCloseTo((100 + 5 * Math.max(0, count - 1)) * 0.96 * 12 - match.costPD)
})

it("相同连线合并不同档位催化剂，保留彩虹连线差异，内部明细与省税总额相等", async () => {
  const source = step("x", ["raw"], 30)
  source.outputs.push({ hrid: "y", count: 0.25, price: 5, tax: 0.2, main: true })
  const end = step("end", ["x", "y"], 100)
  const { post } = await searchRoutes([source, end], { ...options, sharedOutputs: true })
  const match = post.find(m => m.extra.some(e => e.rainbow))!
  const rank2 = { ...match, route: match.route.map(n => ({ ...n, step: { ...n.step, catalystRank: 2 as const } })) }
  expect(routeShapeKey(match)).toBe(routeShapeKey(rank2))
  expect(routeShapeKey(match)).not.toBe(routeShapeKey({ ...match, extra: [] }))
  const links = internalTransfers(match)
  expect(links.find(l => l.hrid === "y")).toMatchObject({ perDay: 3, spread: 15 })
  expect(links.reduce((sum, link) => sum + link.savedTax, 0)).toBeCloseTo(match.savedTaxPD)
})

it("资金按全部外购成本折算，重排两榜并用受限日利润筛选，空余工时不计收益", async () => {
  const costly = step("a", ["raw"], 25)
  costly.inputs[0].price = 100
  const steps = [costly, step("high", ["a"], 250), step("b", ["raw"], 20), step("low", ["b"], 90)]
  const full = await searchRoutes(steps, options)
  expect(full.pre[0].finalItem).toBe("high")
  const result = await searchRoutes(steps, { ...options, capital: 120 })
  for (const rows of [result.pre, result.post]) {
    expect(rows.map(r => r.finalItem)).toEqual(["low", "high"])
    expect(rows[0].hours).toBe(24)
    expect(rows[1].hours).toBeCloseTo(2.4)
    expect(rows[1].limitedProfitPD).toBeCloseTo(rows[1].profitPD / 10)
  }
  expect((await searchRoutes(steps, { ...options, capital: 120, minDaily: 200 })).pre).toHaveLength(1)
})

it("货量按同名原料的外购总量折算，彩虹抵消后只补缺口，与资金取更小上限", async () => {
  const producer = step("x", ["raw"], 50)
  producer.outputs.push({ hrid: "raw", count: 0.5, price: 10, tax: 0.4, main: true })
  const opts = { ...options, maxPurpleNodes: 2, start: "raw", startLimit: 9, capital: 120, sharedOutputs: true }
  const { post } = await searchRoutes([producer, step("end", ["x", "raw"], 90)], opts)
  const share = post.find(m => m.extra.length)!
  expect(share.startPD).toBe(18)
  expect(share.hours).toBe(12)
  const plain = post.find(m => !m.extra.length && m.route[1].input === 0)!
  expect(plain.startPD).toBe(24)
  expect(plain.hours).toBe(9)
})

it("同一主干保留不同的税前、税后最优分支，并在资金不足时重新择优", async () => {
  const source = step("x", ["raw"], 10)
  source.outputs.push({ hrid: "y", count: 1, price: 15, tax: 0.6, main: true })
  const costly = step("costly", ["y", "other"], 200)
  costly.inputs[1].price = 100
  const steps = [source, step("goal", ["x"], 100), costly, step("cheap", ["y"], 99)]
  const opts = { ...options, target: "goal", sharedOutputs: true, maxPurpleNodes: 2 }
  const { pre, post } = await searchRoutes(steps, opts)
  expect(pre[0].route[2].step.mainItemHrid).toBe("costly")
  expect(post[0].route[2].step.mainItemHrid).toBe("cheap")
  const capped = await searchRoutes(steps, { ...opts, capital: 120 })
  expect(capped.pre[0].route[2].step.mainItemHrid).toBe("cheap")
  expect(capped.pre.filter(m => m.extra.length)).toHaveLength(1)
})
