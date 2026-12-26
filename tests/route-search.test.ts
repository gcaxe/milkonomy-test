import type { SearchOptions, Step } from "@/pages/multistep/utils/routeSearch"
import { expect, it } from "vitest"
import { createRouteRanking, routeItemFilter, selectRoutes } from "@/pages/multistep/utils/routeRanking"
import { branchProducts, compareProcessing, internalTransfers, longestBranch, routeProductsKey, routeShapeKey, searchRoutes } from "@/pages/multistep/utils/routeSearch"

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

it("两榜分别解释落选原因，每次尝试只记首个未通过的条件", async () => {
  const end = step("end", ["mid"], 100)
  const sources = [10, 25, 97, 101, -1].map((price) => {
    const source = step("mid", ["raw"], 30)
    source.inputs[0].price = price
    return source
  })
  const result = await searchRoutes([end, ...sources], { ...options, minDaily: 900 })
  expect(result.stats).toEqual({ searched: 5, pre: 2, post: 1 })
  expect(result.rejected.pre).toMatchObject({ missing: 1, rate: 1, daily: 1 })
  expect(result.rejected.post).toMatchObject({ missing: 1, rate: 2, daily: 1 })
  for (const mode of ["pre", "post"] as const) {
    const rejected = Object.values(result.rejected[mode]).reduce((sum, n) => sum + n, 0)
    expect(rejected + result.stats[mode]).toBe(result.stats.searched)
  }
})

it("区分满负荷也不达标、限量后不达标、完全无法开工和缺少主修", async () => {
  const steps = [step("mid", ["raw"], 30), step("end", ["mid"], 100)]
  const opts = { ...options, minDaily: 500, start: "raw", standbyPD: 120 }
  const limited = await searchRoutes(steps, { ...opts, startLimit: 1 })
  const blocked = await searchRoutes(steps, { ...opts, materialLimits: { raw: 0 } })
  const low = await searchRoutes(steps, { ...opts, capital: 10, minDaily: 1200 })
  const noPrimary = await searchRoutes(steps, { ...opts, primary: "alchemy" })
  const rescued = await searchRoutes(steps, { ...opts, capital: 10, standbyPD: 600 })
  for (const mode of ["pre", "post"] as const) {
    expect(limited.rejected[mode].limited).toBe(1)
    expect(blocked.rejected[mode].unavailable).toBe(1)
    expect(low.rejected[mode].daily).toBe(1)
    expect(noPrimary.rejected[mode].primary).toBe(1)
    expect(rescued.stats[mode]).toBe(1)
    expect(Object.values(rescued.rejected[mode]).every(n => n === 0)).toBe(true)
  }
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

it("多根分支恰好达到最低日利润时仍可入榜，利润率下限仍不含等号", async () => {
  const source = step("x", ["raw"], 5000)
  source.inputs[0].price = 10000
  source.outputs.push({ hrid: "y", count: 1, price: 5000, tax: 200, main: true })
  const main = step("goal", ["x"], 90000)
  const branch = step("second", ["y"], 81000)
  source.time = 50e9
  main.time = 50e9
  branch.time = 61e9
  const steps = [source, main, branch]
  const opts = { ...options, sharedOutputs: true, target: "goal", branchTarget: "second" }
  // 每 161 秒赚 161000。先算每天次数再乘利润会得到 86399999.99999999。
  const full = await searchRoutes(steps, opts)
  expect(full.pre[0].profitPD).toBe(86.4e6)
  const exact = await searchRoutes(steps, { ...opts, minDaily: 86.4e6 })
  expect(exact.pre).toEqual(full.pre)
  expect(exact.post).toHaveLength(0)
  expect((await searchRoutes(steps, { ...opts, minDaily: 86.4e6 + 1 })).pre).toHaveLength(0)
  expect((await searchRoutes(steps, { ...opts, profitRateMin: 1610 })).pre).toHaveLength(0)

  // 4% 税后由另一分支恰好达标，不能只靠税前胜出的方案补入税后榜。
  branch.outputs[0].price = 88125
  branch.outputs[0].tax = 3525
  const expensive = step("second", ["y", "ore"], 189125)
  expensive.inputs[1].price = 100000
  expensive.time = branch.time
  const taxed = await searchRoutes([...steps, expensive], { ...opts, minDaily: 86.4e6 })
  expect(taxed.pre[0].route[2].step).toBe(expensive)
  expect(taxed.post).toHaveLength(1)
  expect(taxed.post[0].route[2].step).toBe(branch)
  expect(taxed.post[0].profitPD).toBe(86.4e6)
})

it("分支择优排除利润率无效的零成本方案，保留两榜都能执行的分支", async () => {
  const source = step("x", ["raw"], 30)
  source.inputs[0].price = 0
  source.outputs.push({ hrid: "y", count: 1, price: 10, tax: 0.4, main: true })
  const free = step("second", ["y"], 300)
  const valid = step("second", ["y", "ore"], 90)
  const steps = [source, step("goal", ["x"], 100), free, valid]
  const result = await searchRoutes(steps, { ...options, sharedOutputs: true, target: "goal", branchTarget: "second" })
  for (const mode of ["pre", "post"] as const) {
    expect(result[mode]).toHaveLength(1)
    expect(result[mode][0].route[2].step).toBe(valid)
  }
})

it("同一上游既驱动两个末端，又能通过彩虹线补足两端原料，不重复消费", async () => {
  const source = step("x", ["raw"], 30)
  source.outputs.push(
    { hrid: "y", count: 2, price: 10, tax: 0.4, main: true },
    { hrid: "p", count: 1.5, price: 8, tax: 0.32, main: true },
    { hrid: "q", count: 0.25, price: 4, tax: 0.16, main: true }
  )
  const steps = [source, step("a", ["x", "p"], 100), step("b", ["y", "q"], 150)]
  const { post } = await searchRoutes(steps, { ...options, sharedOutputs: true, target: "a", maxPurpleNodes: 2 })
  const row = post.find(m => m.route[1].output === 0 && m.extra.length === 3 && m.extra.some(e => !e.rainbow && e.output === 1))!
  expect(row).toBeTruthy()
  expect(row.route.filter(n => n.consumer < 0)).toHaveLength(2)
  expect(longestBranch(row.route, row.extra)).toBe(2)
  const edges = internalTransfers(row)
  expect(edges.map(e => e.hrid).sort()).toEqual(["p", "q", "x", "y"])
  expect(edges.reduce((sum, edge) => sum + edge.savedTax, 0)).toBeCloseTo(row.savedTaxPD)
  expect(row.costPD).toBeCloseTo((10 + 1.75 * 10) * 6)
  expect(row.profitPD).toBeCloseTo((100 + 2 * 150 + 0.5 * 8) * 0.96 * 6 - row.costPD)
})

it("并行分支可分享副产物，双向互供不能形成环，跨分支也要遵守最长路径", async () => {
  const left = step("x", ["raw", "q"], 30)
  const right = step("y", ["ore", "p"], 30)
  left.outputs.push({ hrid: "p", count: 1, price: 8, tax: 0.32, main: true })
  right.outputs.push({ hrid: "q", count: 1, price: 8, tax: 0.32, main: true })
  const sink = step("goal", ["x", "y"], 200)
  const opts = { ...options, sharedOutputs: true, target: "goal" }
  for (const maxPurpleNodes of [2, 3, 5]) {
    const { post } = await searchRoutes([left, right, sink], { ...opts, maxPurpleNodes })
    const merged = post.filter(m => m.route.filter(n => n.consumer === 0).length === 2 && m.extra.length)
    if (maxPurpleNodes === 2) {
      expect(merged).toHaveLength(0)
    } else {
      expect(merged).toHaveLength(1)
      expect(merged[0].extra).toHaveLength(1)
      expect(merged[0].extra[0].rainbow).toBe(true)
      expect(longestBranch(merged[0].route, [])).toBe(2)
      expect(longestBranch(merged[0].route, merged[0].extra)).toBe(3)
      expect(merged[0].costPD).toBeCloseTo(30 * 8)
    }
  }
})

it("按起点、深度和低利润步数剪枝，两条不同长度的合法路线都不丢失", async () => {
  const direct = step("mid", ["raw"], 1)
  const via = step("mid", ["first"], 30)
  const first = step("first", ["raw"], 20)
  const end = step("goal", ["mid"], 80)
  const optionsWithDriver = { ...options, start: "raw", target: "goal", maxPurpleNodes: 3 }
  const steps = [direct, via, first, end]
  const directOnly = await searchRoutes(steps, { ...optionsWithDriver, maxII: 1, maxPurpleNodes: 2 })
  expect(directOnly.post.map(r => r.route.length)).toEqual([2])
  const profitableOnly = await searchRoutes(steps, { ...optionsWithDriver, maxII: 0 })
  expect(profitableOnly.post.map(r => r.route.length)).toEqual([3])
  const both = await searchRoutes(steps, { ...optionsWithDriver, maxII: 1 })
  expect(both.post.map(r => r.route.length)).toEqual([2, 3])
})

it("无效候选很多时不消耗有效路线预算，轮流搜索仍能找到可行链", async () => {
  const invalid = Array.from({ length: 2200 }, (_, i) => step("mid", [`other${i}`], 40))
  const steps = [...invalid, step("mid", ["raw"], 30), step("goal", ["mid"], 80)]
  const found = await searchRoutes(steps, { ...options, start: "raw", target: "goal", maxPaths: 1 })
  expect(found.stats).toEqual({ searched: 1, pre: 1, post: 1 })
  expect(found.truncated).toBe(false)
})

it("指定起点与完整枚举后筛选一致，涵盖主干和旁路争用低利润预算的情形", async () => {
  const steps = [
    step("goal", ["mid", "aux"], 500),
    step("mid", ["raw", "mix"], 5),
    step("mid", ["first"], 90),
    step("first", ["raw"], 40),
    step("first", ["other"], 2),
    step("mix", ["ore"], 1),
    step("aux", ["first"], 4),
    step("aux", ["ore", "mix"], 60),
    step("ore", ["raw"], 3),
    step("ore", ["other"], 30)
  ]
  for (const maxPurpleNodes of [2, 3, 4]) {
    for (const maxII of [0, 1, 2, 3]) {
      const opts = { ...options, maxPurpleNodes, maxII, target: "goal", maxPaths: 10000 }
      const all = await searchRoutes(steps, opts)
      expect(all.truncated).toBe(false)
      for (const start of ["raw", "other", "first", "mid"]) {
        const targeted = await searchRoutes(steps, { ...opts, start })
        for (const mode of ["pre", "post"] as const) {
          expect(targeted[mode].map(routeShapeKey).sort()).toEqual(all[mode].filter(m => m.startItem === start).map(routeShapeKey).sort())
        }
      }
    }
  }
})

it("整链和只做末步按相同工时比较，税前只省价差，税后再省内部交易税", async () => {
  const mid = step("mid", ["raw"], 6)
  const end = step("end", ["mid"], 95)
  end.inputs[0].price = 60
  const result = await searchRoutes([mid, end], options)
  for (const mode of ["pre", "post"] as const) {
    const row = result[mode][0]
    const tax = mode === "post" ? 0.04 : 0
    const comparison = compareProcessing(row, mode)
    expect(comparison.direct).toBeCloseTo(24 * (95 * (1 - tax) - 60))
    expect(comparison.daily.f1).toBeCloseTo(24 * (6 * (1 - tax) - 10))
    expect(comparison.difference).toBeCloseTo(row.profitPD - comparison.direct!)
    expect(comparison.spread).toBeCloseTo(12 * (60 - 6))
    expect(comparison.savedTax).toBeCloseTo(12 * 6 * tax)
    expect(comparison.separate! + comparison.spread! + comparison.savedTax).toBeCloseTo(row.profitPD)
  }
})

it("外购缺价的中间品仍可自制，但单做对照不能把它当免费材料", async () => {
  const end = step("end", ["mid"], 100)
  end.inputs[0].price = -1
  const { post } = await searchRoutes([step("mid", ["raw"], 20), end], options)
  expect(post[0].profitPD).toBeGreaterThan(0)
  expect(compareProcessing(post[0], "post")).toMatchObject({ direct: null, difference: null, separate: null, spread: null })
})

it.each([1000, -1])("第二个末端需要两种副产物，共用后才盈利或可行，外购价 %s", async (price) => {
  const source = step("x", ["raw"], 10)
  source.outputs.push(
    { hrid: "y", count: 1, price: 12, tax: 0.48, main: true },
    { hrid: "q", count: 1, price: 5, tax: 0.2, main: true }
  )
  const combo = step("combo", ["y", "q"], 80)
  combo.inputs.forEach(i => i.price = price)
  const steps = [source, step("goal", ["x"], 70), step("plain", ["y"], 40), combo]
  const opts = { ...options, sharedOutputs: true, target: "goal", maxPurpleNodes: 2, start: "raw", capital: 60, startLimit: 4 }
  const result = await searchRoutes(steps, opts)
  for (const mode of ["pre", "post"] as const) {
    const row = result[mode][0]
    expect(row.route[2]?.step.mainItemHrid).toBe("combo")
    expect(row.extra.map(link => link.rainbow)).toEqual([false, true])
    expect(row.hours).toBeCloseTo(12)
    expect(row.costPD).toBeCloseTo(80)
    expect(row.limitedProfitPD).toBeCloseTo(4 * (150 * (mode === "pre" ? 1 : 0.96) - 10))
    expect(result[mode].some(m => m.route[2]?.step.mainItemHrid === "plain")).toBe(true)
  }
  const onlyHigh = await searchRoutes(steps, { ...opts, maxII: 0 })
  expect(onlyHigh.post.some(m => m.route[2]?.step.mainItemHrid === "combo")).toBe(false)
})

it("主干缺货时可由共用供料恢复多根分支，产量不足时仍不可入榜", async () => {
  const source = step("x", ["raw"], 10)
  source.outputs.push(
    { hrid: "y", count: 1, price: 12, tax: 0.48, main: true },
    { hrid: "p", count: 1, price: 5, tax: 0.2, main: true }
  )
  const goal = step("goal", ["x", "p"], 70)
  goal.inputs[1].price = -1
  const steps = [source, goal, step("branch", ["y"], 80)]
  const opts = { ...options, sharedOutputs: true, target: "goal", start: "raw", maxPurpleNodes: 2 }
  const find = async () => (await searchRoutes(steps, opts)).post.find(m => m.route[1].input === 0 && m.extra.length === 2)
  expect((await find())?.profitPD).toBeCloseTo(8 * (150 * 0.96 - 10))
  source.outputs[2].count = 0.9
  expect(await find()).toBeUndefined()
})

it("多根共用按净采购量选出两榜分支，并随资金变化重新择优", async () => {
  const source = step("x", ["raw"], 10)
  source.outputs.push(
    { hrid: "y", count: 1, price: 12, tax: 0.48, main: true },
    { hrid: "raw", count: 1, price: 5, tax: 0.2, main: true }
  )
  const costly = step("costly", ["y", "raw", "ore"], 200)
  costly.inputs[2].price = 100
  const cheap = step("cheap", ["y", "raw"], 99)
  costly.inputs[0].price = cheap.inputs[0].price = 15
  const opts = { ...options, target: "goal", start: "raw", startLimit: 8, sharedOutputs: true, maxPurpleNodes: 2 }
  const steps = [source, step("goal", ["x"], 100), costly, cheap, step("plain", ["y"], 93)]
  const { pre, post } = await searchRoutes(steps, opts)
  expect(pre[0].route[2].step.mainItemHrid).toBe("costly")
  expect(post[0].route[2].step.mainItemHrid).toBe("cheap")
  for (const row of [pre[0], post[0]]) {
    expect(row.hours).toBe(24)
    expect(row.startPD).toBe(8)
    expect(row.extra).toHaveLength(2)
  }
  const capped = await searchRoutes(steps, { ...opts, capital: 80 })
  expect(capped.pre[0].route[2].step.mainItemHrid).toBe("cheap")
})

it("原本供主干的副产物改为驱动另一末端时，不得再抵消主干的外购", async () => {
  const source = step("x", ["raw"], 10)
  source.outputs.push(
    { hrid: "y", count: 1, price: 8, tax: 0.32, main: true },
    { hrid: "z", count: 1, price: 5, tax: 0.2, main: true }
  )
  const steps = [source, step("goal", ["x", "y", "z"], 100), step("branch", ["y"], 100)]
  const { post } = await searchRoutes(steps, { ...options, sharedOutputs: true, target: "goal", start: "raw", maxPurpleNodes: 2 })
  const match = post.find(m => m.route[1].input === 0 && m.route.length === 3 && m.extra.length > 1)!
  expect(internalTransfers(match).map(l => l.hrid).sort()).toEqual(["x", "y", "z"])
  expect(match.costPD).toBeCloseTo(20 * 8)
  expect(match.profitPD).toBeCloseTo((200 * 0.96 - 20) * 8)
})

it("相同副产物分开占用输出引脚，缺少一个时不得沿用上一条主干的供给", async () => {
  const complete = step("x", ["raw"], 10)
  const partial = step("x", ["raw"], 10)
  for (const source of [complete, partial]) {
    source.outputs.push(
      { hrid: "y", count: 1, price: 12, tax: 0.48, main: true },
      { hrid: "q", count: 1, price: 5, tax: 0.2, main: true }
    )
  }
  complete.outputs.push({ ...complete.outputs[2] })
  const goal = step("goal", ["x"], 100)
  const branch = step("branch", ["y", "q", "q"], 80)
  branch.inputs.forEach(input => input.price = -1)
  const opts = { ...options, target: "goal", start: "raw", maxPurpleNodes: 2, sharedOutputs: true }
  const result = await searchRoutes([complete, partial, goal, branch], opts)
  for (const mode of ["pre", "post"] as const) {
    const multi = result[mode].filter(row => row.extra.length)
    expect(multi).toHaveLength(1)
    expect(multi[0].route[1].step).toBe(complete)
    expect(multi[0].extra.map(e => e.output)).toEqual([1, 2, 3])
    expect(multi[0].profitPD).toBeCloseTo((180 * (mode === "pre" ? 1 : 0.96) - 10) * 8)
  }
})

it("交错搜索复用动作时主修、供料和自动消耗的货量限制互不干扰", async () => {
  const source = step("x", ["raw"], 10)
  source.outputs.push({ hrid: "y", count: 1, price: 10, tax: 0.4, main: true })
  const alchemy = step("alchemy", ["y"], 100)
  alchemy.actionHrid = "/actions/alchemy/coinify"
  alchemy.inputs.push({ hrid: "raw", count: 0.5, price: 10, auto: true })
  const crafting = step("crafting", ["y"], 150)
  crafting.actionHrid = "/actions/crafting/finish"
  const steps = [source, step("goal", ["x"], 100), alchemy, crafting]
  const opts = { ...options, target: "goal", start: "raw", sharedOutputs: true, startLimit: 6, minPrimaryShare: 0.3 }
  const [a, b, c] = await Promise.all([
    searchRoutes(steps, { ...opts, primary: "alchemy" }),
    searchRoutes(steps, { ...opts, primary: "crafting" }),
    searchRoutes(steps, { ...opts, primary: "alchemy", minPrimaryShare: 0.4 })
  ])
  expect(a.post[0].route[2].step).toBe(alchemy)
  expect(a.post[0]).toMatchObject({ startPD: 12, hours: 12, costPD: 120 })
  expect(b.post[0].route[2].step).toBe(crafting)
  expect(b.post[0]).toMatchObject({ startPD: 8, hours: 18, costPD: 80 })
  expect(c.post).toHaveLength(0)
})

it("表格筛选按动作复用匹配结果，保留茶、不同催化剂和正产量主产物，忽略平凡掉落", async () => {
  const mid = step("mid", ["raw"], 30)
  mid.inputs.push({ hrid: "tea", count: 0.1, price: 1, auto: true })
  mid.outputs.push({ ...mid.outputs[0], hrid: "mundane", main: false }, { ...mid.outputs[0], hrid: "empty", count: 0 })
  const end = step("end", ["mid", "green"], 100)
  const other = { ...end, catalystRank: 1 as const, inputs: [end.inputs[0], { ...end.inputs[1], hrid: "red" }] }
  const result = await searchRoutes([mid, end, other], options)
  for (const rows of [result.pre, result.post]) {
    expect(rows).toHaveLength(2)
    const matching = (name: string) => selectRoutes(rows, "all", routeItemFilter(hrid => hrid === name))
    expect(matching("tea")).toEqual(rows)
    expect(matching("end")).toEqual(rows)
    expect(matching("green")).toEqual([rows[0]])
    expect(matching("red")).toEqual([rows[1]])
    expect(matching("empty")).toEqual([])
    expect(matching("mundane")).toEqual([])
    let calls = 0
    const filter = routeItemFilter(() => {
      calls++
      return false
    })
    rows.forEach(filter)
    const count = calls
    expect(count).toBeGreaterThan(0)
    rows.forEach(filter)
    expect(calls).toBe(count)
  }
})

it("按各末端产物分组区分副产物去向，忽略调价、顺序、平凡掉落和催化剂档位", async () => {
  const upstream = step("x", ["raw"], 10)
  upstream.outputs.push({ hrid: "y", count: 1, price: 5, tax: 0.2, main: true })
  const branch = step("secondary", ["y"], 20)
  branch.outputs.push(
    { hrid: "shared", count: 2, price: 15, tax: 0.6, main: true },
    { hrid: "drop", count: 1, price: 80, tax: 3.2, main: false }
  )
  const { post } = await searchRoutes([upstream, step("goal", ["x"], 100), branch], { ...options, target: "goal", sharedOutputs: true })
  const multi = post.find(row => row.extra.length)!
  const simple = post.find(row => !row.extra.length)!
  const key = routeProductsKey(multi)
  expect(key).not.toBe(routeProductsKey(simple))
  expect(branchProducts(multi)).toEqual([["shared", "secondary"]])
  branch.outputs[0].price = 40
  branch.outputs.reverse()
  branch.catalystRank = 2
  expect(branchProducts(multi)).toEqual([["secondary", "shared"]])
  expect(routeProductsKey(multi)).toBe(key)
  const another = { ...branch, outputs: branch.outputs.map(item => ({ ...item })) }
  another.outputs.push({ ...branch.outputs[1] }, { ...branch.outputs[1], hrid: "empty", count: 0 })
  const other = { ...multi, route: multi.route.map(n => n.step === branch ? { ...n, step: another } : n) }
  expect(selectRoutes([multi, other], "products")).toEqual([multi])
  branch.outputs[1].hrid = "another"
  expect(routeProductsKey(multi)).not.toBe(key)
  expect(selectRoutes([multi, other], "products")).toEqual([multi, other])
})

it("末端分组与完整产物键一致，区分强化等级、重复分支和同名起点成品", async () => {
  const { post } = await searchRoutes([step("mid", ["raw"], 10), step("goal", ["mid"], 100)], options)
  const row = post[0]
  const branch = (name: string) => ({ ...row.route[0], step: step(name, ["mid"], 10) })
  const a = branch("a")
  const b = branch("b")
  const empty = branch("drop")
  empty.step.outputs[0].main = false
  function enhanced(enhanceLevel: number) {
    const [root, ...upstream] = row.route
    const enhance = { enhanceLevel, protectLevel: 5, protectionHrid: "mirror" }
    return { ...row, route: [{ ...root, step: { ...root.step, enhance } }, ...upstream] }
  }
  const rows = [
    row,
    { ...row },
    enhanced(9),
    enhanced(10),
    enhanced(9),
    { ...row, route: [...row.route, empty] },
    { ...row, route: [...row.route, a] },
    { ...row, route: [...row.route, a, b] },
    { ...row, route: [...row.route, b, a] },
    { ...row, route: [...row.route, a, a] },
    { ...row, startItem: "a,b", finalItem: "c" },
    { ...row, startItem: "a", finalItem: "b,c" }
  ]
  for (const group of ["ends", "products"] as const) {
    const keys = rows.map(r => group === "ends" ? JSON.stringify([r.startItem, r.finalItem]) : routeProductsKey(r))
    const expected = rows.filter((_, i) => keys.indexOf(keys[i]) === i)
    expect(expected).toHaveLength(group === "ends" ? 3 : 9)
    const actual = selectRoutes(rows, group)
    expect(actual).toHaveLength(expected.length)
    actual.forEach((r, i) => expect(r).toBe(expected[i]))
    expect(selectRoutes(rows, group, (_, i) => i > 0, 1)[0]).toBe(rows[1])
  }
})

it("受限日利润与单做末步分别计算工时，原料缺货会反转满负荷结论", async () => {
  const mid = step("mid", ["raw"], 60)
  const end = step("end", ["mid"], 100)
  end.inputs[0].price = 60
  const full = await searchRoutes([mid, end], options)
  const limited = await searchRoutes([mid, end], { ...options, start: "raw", startLimit: 1, capital: 360 })
  for (const mode of ["pre", "post"] as const) {
    const price = mode === "pre" ? 100 : 96
    const row = limited[mode][0]
    expect(row.hours).toBeCloseTo(2)
    expect(row.direct?.hours).toBeCloseTo(6)
    expect(row.direct?.limitedProfitPD).toBeCloseTo((price - 60) * 6)
    expect(row.advantagePD).toBeCloseTo(price - 10 - (price - 60) * 6)
    expect(row.advantagePD).toBeLessThan(0)
    expect(full[mode][0].advantagePD).toBeGreaterThan(0)
    expect(full[mode][0].advantagePD).toBeCloseTo(compareProcessing(row, mode).difference!)
  }
})

it("单做末步也受同名起始物品限量，计算全部输入，缺价不列为更高收益", async () => {
  const mid = step("mid", ["raw"], 40)
  const end = step("goal", ["mid", "raw"], 100)
  end.inputs[1].count = 0.25
  end.inputs.push({ hrid: "raw", price: 10, count: 0.75, auto: true })
  const opts = { ...options, start: "raw", startLimit: 6 }
  const { post } = await searchRoutes([mid, end], opts)
  expect(post[0].direct?.hours).toBeCloseTo(6)
  expect(post[0].direct?.limitedProfitPD).toBeCloseTo((96 - 20) * 6)
  end.inputs[0].price = -1
  const missing = await searchRoutes([mid, end], opts)
  expect(missing.post[0]).toMatchObject({ direct: null, advantagePD: null })
})

it("备用项目按两种方案各自的剩余时间计算，参与两榜筛选、排名及与单做的比较", async () => {
  const costly = step("a", ["raw"], 25)
  costly.inputs[0].price = 100
  const steps = [costly, step("high", ["a"], 250), step("b", ["raw"], 20), step("low", ["b"], 90)]
  const limits = { ...options, capital: 120 }
  const idle = await searchRoutes(steps, limits)
  const active = await searchRoutes(steps, { ...limits, standbyPD: 900, minDaily: 970 })
  for (const mode of ["pre", "post"] as const) {
    expect(idle[mode].map(row => row.finalItem)).toEqual(["low", "high"])
    expect(active[mode].map(row => row.finalItem)).toEqual(["high"])
    const row = active[mode][0]
    const prior = idle[mode][1]
    expect(row.limitedProfitPD).toBe(prior.limitedProfitPD)
    expect(row.profitRate).toBe(prior.profitRate)
    expect(row.combinedProfitPD).toBeCloseTo(row.limitedProfitPD + 810)
    expect(row.direct?.hours).toBeCloseTo(12)
    expect(row.direct?.combinedProfitPD).toBeCloseTo(row.direct!.limitedProfitPD + 450)
    expect(row.advantagePD).toBeCloseTo(prior.advantagePD! + 360)
  }
})

it("多根择优先计入备用项目，避免先按受限利润淘汰高时薪分支", async () => {
  const source = step("x", ["raw"], 10)
  source.outputs.push({ hrid: "y", count: 1, price: 12, tax: 0.48, main: true })
  const short = step("short", ["y", "ore"], 1000)
  short.inputs[1].price = 500
  const steps = [source, step("goal", ["x"], 100), step("long", ["y"], 90), short]
  const opts = { ...options, target: "goal", sharedOutputs: true, capital: 80 }
  const idle = await searchRoutes(steps, opts)
  const active = await searchRoutes(steps, { ...opts, standbyPD: 1400 })
  for (const mode of ["pre", "post"] as const) {
    expect(idle[mode][0].route[2].step.mainItemHrid).toBe("long")
    const winner = active[mode][0]
    expect(winner.route[2].step).toBe(short)
    expect(winner.combinedProfitPD).toBeCloseTo(winner.limitedProfitPD + (1 - winner.hours / 24) * 1400)
    expect(winner.combinedProfitPD).toBeGreaterThan(idle[mode][0].limitedProfitPD)
  }
})

it("有备用项目时不能用满负荷日利润剪掉工时较短的多根路线", async () => {
  const source = step("x", ["raw"], 10)
  source.outputs.push({ hrid: "y", count: 1, price: 12, tax: 0.48, main: true })
  const long = step("long", ["y"], 200)
  const short = step("short", ["y", "ore"], 50)
  const steps = [source, step("goal", ["x"], 100), long, short]
  const opts = { ...options, target: "goal", sharedOutputs: true, materialLimits: { ore: 1 } }
  const idle = await searchRoutes(steps, opts)
  const active = await searchRoutes(steps, { ...opts, standbyPD: 3000 })
  for (const mode of ["pre", "post"] as const) {
    expect(idle[mode][0].route[2].step).toBe(long)
    const winner = active[mode][0]
    expect(winner.route[2].step).toBe(short)
    expect(winner.hours).toBe(3)
    expect(winner.profitPD).toBeLessThan(idle[mode][0].profitPD)
    expect(winner.combinedProfitPD).toBeGreaterThan(idle[mode][0].profitPD)
  }
})

it("备用项目不补齐缺价，不改满负荷结果，货量和资金同时不足时只填一次空余时间", async () => {
  const mid = step("mid", ["raw"], 10)
  const end = step("goal", ["mid"], 30)
  end.inputs[0].price = -1
  const opts = { ...options, start: "raw", standbyPD: 600 }
  const full = await searchRoutes([mid, end], opts)
  const limited = await searchRoutes([mid, end], { ...opts, capital: 60, startLimit: 3, minDaily: 500 })
  for (const mode of ["pre", "post"] as const) {
    const row = limited[mode][0]
    expect(row.hours).toBeCloseTo(6)
    expect(row.combinedProfitPD).toBeCloseTo(row.limitedProfitPD + 450)
    expect(row.direct).toBeNull()
    expect(row.advantagePD).toBeNull()
    expect(full[mode][0].combinedProfitPD).toBe(full[mode][0].profitPD)
  }
})

it("同时限制茶、催化剂和中间品，整链按跨步外购总量、单做按自己的用量取最短工时", async () => {
  const mid = step("mid", ["raw", "cat"], 20)
  const end = step("goal", ["mid", "cat"], 150)
  for (const item of [mid, end]) item.inputs.push({ hrid: "tea", count: 0.25, price: 4, auto: true })
  const opts = { ...options, capital: 320, materialLimits: { tea: 2, cat: 12, mid: 3, unused: 0 }, standbyPD: 240 }
  const limited = await searchRoutes([mid, end], opts)
  for (const mode of ["pre", "post"] as const) {
    const row = limited[mode][0]
    expect(row.hours).toBeCloseTo(8)
    expect(row.limitedProfitPD).toBeCloseTo(row.profitPD / 3)
    expect(row.combinedProfitPD).toBeCloseTo(row.profitPD / 3 + 160)
    expect(row.direct?.hours).toBeCloseTo(3)
    expect(row.direct?.combinedProfitPD).toBeCloseTo((mode === "pre" ? 129 : 123) * 3 + 210)
  }
  const capped = await searchRoutes([mid, end], { ...opts, start: "raw", startLimit: 2 })
  expect(capped.post[0].hours).toBeCloseTo(4)
  const filtered = await searchRoutes([mid, end], { ...opts, minDaily: 630 })
  expect(filtered.pre).toHaveLength(1)
  expect(filtered.post).toHaveLength(0)
})

it("外购上限为零允许自制，未补足的共用原料不能靠备用收益入榜", async () => {
  const source = step("x", ["raw"], 10)
  source.outputs.push({ hrid: "p", count: 1, price: 15, tax: 0.6, main: true })
  const goal = step("goal", ["x", "p"], 70)
  const opts = { ...options, sharedOutputs: true, start: "raw", target: "goal", materialLimits: { x: 0, p: 0 }, standbyPD: 1200 }
  const result = await searchRoutes([source, goal], opts)
  for (const mode of ["pre", "post"] as const) {
    expect(result[mode]).toHaveLength(1)
    expect(result[mode][0].hours).toBe(24)
    expect(result[mode][0].extra[0].rainbow).toBe(true)
    expect(result[mode][0].direct).toMatchObject({ hours: 0, limitedProfitPD: 0, combinedProfitPD: 1200 })
  }
  source.outputs[1].count = 0.75
  expect((await searchRoutes([source, goal], opts)).post).toHaveLength(0)
})

it("多根择优先抵扣共用供料再合并主干与分支限量，保留可买齐的次优分支", async () => {
  const source = step("x", ["raw", "ore"], 10)
  source.outputs.push(
    { hrid: "y", count: 1, price: 10, tax: 0.4, main: true },
    { hrid: "p", count: 0.75, price: 4, tax: 0.16, main: true }
  )
  const costly = step("costly", ["y", "p", "ore"], 400)
  const cheap = step("cheap", ["y", "p"], 160)
  const steps = [source, step("goal", ["x"], 100), costly, cheap]
  const opts = { ...options, target: "goal", sharedOutputs: true, maxPurpleNodes: 2, materialLimits: { y: 0, p: 2, ore: 8 } }
  const limited = await searchRoutes(steps, opts)
  const blocked = await searchRoutes(steps, { ...opts, materialLimits: { y: 0, p: 2, ore: 0 } })
  for (const mode of ["pre", "post"] as const) {
    const shared = limited[mode].find(m => m.extra.length === 2)!
    expect(shared.route[2].step).toBe(cheap)
    expect(shared.hours).toBeCloseTo(24)
    const plain = limited[mode].find(m => m.extra.length === 1 && !m.extra[0].rainbow)!
    expect(plain.route[2].step).toBe(costly)
    expect(plain.hours).toBeCloseTo(6)
    expect(blocked[mode]).toHaveLength(0)
  }
})

it("蓝线完全供给小数用量时不因浮点尾差误判需要外购", async () => {
  const source = step("x", ["raw"], 10)
  source.outputs.push({ hrid: "y", count: 0.35, price: 10, tax: 0.4, main: true })
  const branch = step("branch", ["y"], 80)
  branch.inputs[0].count = 0.3
  const result = await searchRoutes([source, step("goal", ["x"], 100), branch], {
    ...options,
    target: "goal",
    sharedOutputs: true,
    materialLimits: { y: 0 }
  })
  expect(result.post[0].route[2]?.step).toBe(branch)
  expect(result.post[0].hours).toBe(24)
})

it("短组合超出预算时仍可命中含亏损中间步的四步配方，并保持截断、限深和税额正确", async () => {
  const short = Array.from({ length: 250 }, (_, i) => step("mid", [`other${i}`], 15))
  const long = [step("mid", ["mix"], 60), step("mix", ["dust"], 1), step("dust", ["raw"], 30)]
  const steps = [step("end", ["mid"], 100), ...short, ...long]
  const opts = { ...options, target: "end", maxPurpleNodes: 4, maxII: 1, maxPaths: 100 }
  const result = await searchRoutes(steps, opts)
  expect(result.truncated).toBe(true)
  expect(result.stats.searched).toBe(100)
  for (const mode of ["pre", "post"] as const) {
    const rows = result[mode]
    expect(rows.some(m => m.route.length === 2)).toBe(true)
    expect(rows.some(m => m.route.length === 3)).toBe(true)
    const deep = rows.filter(m => m.startItem === "raw")
    expect(deep).toHaveLength(1)
    expect(longestBranch(deep[0].route, deep[0].extra)).toBe(4)
    expect(deep[0].profitPD).toBeCloseTo((mode === "pre" ? 90 : 86) * 6)
  }
  const full = await searchRoutes(steps, { ...opts, maxPaths: 253 })
  expect(full.truncated).toBe(false)
  expect(full.stats).toEqual({ searched: 253, pre: 253, post: 253 })
  for (const limit of [{ maxPurpleNodes: 3 }, { maxII: 0 }]) {
    const restricted = await searchRoutes(steps, { ...opts, ...limit })
    expect(restricted.post.some(m => m.startItem === "raw")).toBe(false)
  }
})

it("同组高收益配方占满前五千条时，其他起点仍有机会在分组榜显示", async () => {
  const popular = Array.from({ length: 5100 }, () => step("mid", ["common"], 50))
  const rare = step("mid", ["rare"], 20)
  rare.actionHrid = "alternate"
  rare.inputs[0].price = 30
  const results = await searchRoutes([...popular, rare, step("end", ["mid"], 100)], {
    ...options,
    target: "end",
    maxPurpleNodes: 2,
    maxPaths: 6000
  })
  for (const mode of ["pre", "post"] as const) {
    expect(results.stats[mode]).toBe(5101)
    expect(results[mode]).toHaveLength(5000)
    expect(results[mode].every(row => row.startItem === "common")).toBe(true)
    const candidates = results.candidates[mode]
    expect(selectRoutes(candidates, "all").length).toBe(5000)
    for (const group of ["steps", "ends", "products"] as const) {
      const winners = selectRoutes(candidates, group)
      expect(winners.map(m => m.startItem)).toEqual(["common", "rare"])
      expect(winners[0].route[1].step).toBe(popular[0])
      expect(winners[1].profitPD).toBeCloseTo((mode === "pre" ? 70 : 66) * 12)
    }
    expect(selectRoutes(candidates, "all", m => m.startItem === "rare")).toHaveLength(1)
  }
})

it("反复压缩后各榜与完整排序再分组一致，保留后来的高收益分支和首次出现的并列路线", async () => {
  const source = step("mid", ["raw"], 30)
  source.outputs.push({ hrid: "byproduct", count: 1, price: 20, tax: 0.8, main: true })
  const { post } = await searchRoutes([source, step("goal", ["mid"], 100), step("branch", ["byproduct"], 60)], {
    ...options,
    target: "goal",
    sharedOutputs: true
  })
  const base = post.find(row => row.extra.some(link => !link.rainbow))!
  const limit = 7
  const ranking = createRouteRanking(limit)
  const rows = Array.from({ length: 300 }, (_, i) => {
    const product = step(`branch${i % 5}`, ["byproduct"], 60)
    const route = base.route.map((n, j) => j === 2 ? { ...n, step: product } : n)
    // 每组都有多个不同日收益，满负荷排名与含备用收益的排名相反。
    const combinedProfitPD = i % 11
    return { ...base, startItem: `raw${i % 3}`, route, combinedProfitPD, profitPD: 100 - combinedProfitPD }
  })
  let compactions = 0
  for (const row of rows) {
    ranking.add(row)
    if (ranking.full) {
      await ranking.compact(() => undefined)
      compactions++
    }
  }
  expect(compactions).toBeGreaterThan(1)
  const retained = ranking.finish()
  expect(retained.length).toBeLessThanOrEqual(limit * 5)
  const ordered = rows.slice().sort((a, b) => b.combinedProfitPD - a.combinedProfitPD)
  for (const group of ["all", "steps", "ends", "products"] as const) {
    const expected = selectRoutes(ordered, group, undefined, limit)
    const actual = selectRoutes(retained, group, undefined, limit)
    expect(actual).toHaveLength(expected.length)
    actual.forEach((row, index) => expect(row).toBe(expected[index]))
  }
  expect(selectRoutes(retained, "products", undefined, limit)).toHaveLength(limit)
  expect(selectRoutes(retained, "ends", undefined, limit)).toHaveLength(3)
  expect(selectRoutes(retained, "steps", undefined, limit)).toHaveLength(5)
  const subset = selectRoutes(ordered, "ends", m => m.combinedProfitPD < 10)
  expect(subset.map(m => m.combinedProfitPD)).toEqual([9, 9, 9])
})

it("同一起点和成品在两榜独立选优，考虑税额、预算、备用项目及表格筛选", async () => {
  const expensive = step("mid", ["raw"], 10)
  expensive.inputs[0].price = 108
  expensive.outputs.push({ hrid: "extra", count: 1, main: true, price: 100, tax: 4 })
  const cheap = step("mid", ["raw"], 10)
  const steps = [step("goal", ["mid"], 100), expensive, cheap]
  const opts = { ...options, target: "goal", maxII: 2 }
  const normal = await searchRoutes(steps, opts)
  const capped = await searchRoutes(steps, { ...opts, capital: 120, standbyPD: 480 })
  expect(selectRoutes(normal.candidates.pre, "ends")[0].route[1].step).toBe(expensive)
  expect(selectRoutes(normal.candidates.post, "ends")[0].route[1].step).toBe(cheap)
  for (const mode of ["pre", "post"] as const) {
    const rows = capped.candidates[mode]
    const winner = selectRoutes(rows, "ends")[0]
    expect(winner.route[1].step).toBe(cheap)
    expect(winner.hours).toBe(24)
    const filtered = selectRoutes(rows, "ends", row => row.hours < 24)
    expect(filtered).toHaveLength(1)
    expect(filtered[0].route[1].step).toBe(expensive)
    expect(filtered[0].combinedProfitPD).toBeGreaterThan(filtered[0].limitedProfitPD)
  }
})

it("先按分支目标选出第二个末端，保留原先会被更高利润挤掉的多根图", async () => {
  const source = step("mid", ["raw"], 25)
  source.outputs.push({ hrid: "side", count: 2, price: 12, tax: 0.48, main: true })
  const root = step("end", ["mid"], 80)
  const top = step("top", ["side"], 250)
  const lower = step("other", ["side"], 55)
  lower.outputs.push({ hrid: "wanted", count: 0.1, price: 10, tax: 0.4, main: true })
  top.outputs.push({ ...lower.outputs[1], main: false }, { ...lower.outputs[1], count: 0 })
  const steps = [source, root, top, lower]
  const opts = { ...options, sharedOutputs: true, target: "end", maxPurpleNodes: 2 }
  const before = await searchRoutes(steps, opts)
  expect(before.post.map(branchProducts)).toEqual([[["top"]], []])
  const result = await searchRoutes(steps, { ...opts, branchTarget: "wanted", maxPaths: 1 })
  expect(result.stats).toEqual({ searched: 1, pre: 1, post: 1 })
  expect(result.truncated).toBe(false)
  for (const mode of ["pre", "post"] as const) {
    const [row] = result[mode]
    expect(row.finalItem).toBe("end")
    expect(row.startItem).toBe("raw")
    expect(branchProducts(row)).toEqual([["other", "wanted"]])
    expect(row.route[2].actions).toBe(2)
    expect(row.profitPD).toBeCloseTo((80 + 2 * 56) * 6 * (mode === "pre" ? 1 : 0.96) - 60)
  }
  const noMatch = await searchRoutes(steps, { ...opts, branchTarget: "wanted", maxII: 0, threshold: 1e10 })
  expect(noMatch.stats.searched).toBe(0)
  const noDrop = await searchRoutes([source, root, top], { ...opts, branchTarget: "wanted" })
  expect(noDrop.stats.searched).toBe(0)
  const blocked = await searchRoutes(steps, { ...opts, branchTarget: "wanted", minDaily: 1e10 })
  expect(blocked.stats.searched).toBe(1)
  for (const mode of ["pre", "post"] as const) {
    expect(noDrop.rejected[mode].branch).toBe(0)
    expect(blocked.rejected[mode].branch).toBe(1)
  }
})

it("分支目标固定了多根图方向，未指定主目标时也不会按末步利润顺序误去重", async () => {
  const source = step("mid", ["raw"], 25)
  source.outputs.push({ hrid: "side", count: 1, price: 1, tax: 0.04, main: true })
  const root = step("end", ["mid"], 80)
  const target = step("wanted", ["side"], 250)
  const opts = { ...options, sharedOutputs: true, branchTarget: "wanted", maxPurpleNodes: 2 }
  const { post } = await searchRoutes([source, root, target], opts)
  expect(post.map(r => r.finalItem)).toEqual(["end"])
  expect(post.map(branchProducts)).toEqual([[["wanted"]]])
})

it("指定分支时在多级旁路保留亏损的供给步骤，先共用再检查限购和外购缺价", async () => {
  const source = step("mid", ["raw"], 1)
  source.inputs[0].price = 90
  source.outputs.push({ hrid: "side", count: 2, price: 10, tax: 0.4, main: true }, { hrid: "aux", count: 1, price: 5, tax: 0.2, main: true })
  const bridge = step("bridge", ["mid"], 30)
  const root = step("end", ["base", "bridge"], 200)
  const target = step("wanted", ["side", "aux"], 50)
  target.inputs[1].count = 0.5
  target.inputs[1].price = -1
  const others = Array.from({ length: 60 }, (_, i) => step("bridge", [`other${i}`], 100))
  const steps = [root, ...others, source, bridge, target]
  const opts = {
    ...options,
    start: "base",
    target: "end",
    branchTarget: "wanted",
    sharedOutputs: true,
    materialLimits: { side: 0, aux: 0, raw: 2 },
    maxPaths: 1
  }
  const result = await searchRoutes(steps, opts)
  for (const mode of ["pre", "post"] as const) {
    const [row] = result[mode]
    expect(row.extra.map(e => e.rainbow)).toEqual([false, true])
    expect(row.hours).toBeCloseTo(10)
    expect(row.limitedProfitPD).toBeCloseTo(mode === "pre" ? 400 : 376)
  }
  for (const changes of [{ maxPurpleNodes: 2 }, { maxII: 1 }, { start: "wrong" }]) {
    expect((await searchRoutes(steps, { ...opts, ...changes })).pre).toHaveLength(0)
  }
})

it.each([10, -1])("共用原料等量时忽略乘除尾差，报价为 %s 也能在零外购下使用", async (price) => {
  const source = step("x", ["raw"], 3)
  source.outputs[0].count = 49
  source.outputs.push({ ...source.outputs[0], hrid: "y" })
  const goal = step("goal", ["x", "y"], 100)
  goal.inputs[1].price = price
  const opts = { ...options, sharedOutputs: true, start: "raw", target: "goal", materialLimits: { y: 0 } }
  // (1 / 49) * 49 略小于 1，不能因为最后一位误差要求补货。
  const result = await searchRoutes([source, goal], opts)
  for (const mode of ["pre", "post"] as const) {
    expect(result[mode]).toHaveLength(1)
    expect(result[mode][0].hours).toBe(24)
    expect(result[mode][0].extra[0]).toMatchObject({ input: 1, rainbow: true })
  }
  source.outputs[1].count *= 1 - 1e-10
  expect((await searchRoutes([source, goal], opts)).pre).toHaveLength(0)
})

it("第二个末端同时消耗两种副产物时，共用也能精确抵扣，并保留真正的微量缺口", async () => {
  const source = step("x", ["raw"], 5)
  source.outputs.push(
    { hrid: "y", count: 0.35, price: 10, tax: 0.4, main: true },
    { hrid: "z", count: 0.35, price: 10, tax: 0.4, main: true }
  )
  const branch = step("side", ["y", "z"], 50)
  branch.inputs[0].count = 0.3
  branch.inputs[1].count = 0.3
  branch.inputs[1].price = -1
  const opts = { ...options, sharedOutputs: true, target: "goal", branchTarget: "side", materialLimits: { z: 0, y: 0 } }
  const steps = [source, step("goal", ["x"], 70), branch]
  // (0.35 / 0.3) * 0.3 略大于 0.35。两个引脚都必须恰好自给。
  const result = await searchRoutes(steps, opts)
  for (const mode of ["pre", "post"] as const) {
    expect(result[mode][0].hours).toBe(24)
    expect(result[mode][0].extra.map(link => link.rainbow)).toEqual([false, true])
  }
  source.outputs[2].count = 1e-18
  branch.inputs[1].count = 2e-18
  // 此时只能用 z 驱动半次加工。若把微量缺口当零，会错误地按 y 驱动 7/6 次。
  const limited = await searchRoutes(steps, opts)
  expect(limited.pre[0].extra[0].input).toBe(1)
  expect(limited.pre[0].route[2].actions).toBe(0.5)
})

it("同一副产物可供两个下游时保留原接法，也比较减少外购的接法，限购和备用项目分别择优", async () => {
  const source = step("x", ["raw"], 10)
  source.outputs.push({ hrid: "q", count: 4, price: 8, tax: 0.32, main: true })
  const middle = step("mid", ["x", "q"], 100)
  const end = step("end", ["mid", "q"], 200)
  end.inputs[1].count = 5
  const opts = { ...options, target: "end", start: "raw", sharedOutputs: true, materialLimits: { q: 8 } }
  const steps = [source, middle, end]
  const result = await searchRoutes(steps, opts)
  for (const mode of ["pre", "post"] as const) {
    const shared = result[mode].filter(row => row.extra.length)
    expect(shared.map(row => row.extra[0].consumer)).toEqual([0, 1])
    const [best, near] = shared
    expect(best.costPD).toBe(30 * 8)
    expect(near.costPD).toBe(60 * 8)
    expect(best.hours).toBe(12)
    expect(near.hours).toBeCloseTo(4.8)
    const afterTax = mode === "post" ? 0.96 : 1
    expect(best.limitedProfitPD).toBeCloseTo((200 * afterTax - 30) * 4)
    expect(near.limitedProfitPD).toBeCloseTo((224 * afterTax - 60) * 1.6)
    expect(internalTransfers(best).reduce((sum, link) => sum + link.savedTax, 0)).toBeCloseTo(best.savedTaxPD)
  }
  const standby = await searchRoutes(steps, { ...opts, standbyPD: 2000 })
  expect(standby.post.filter(row => row.extra.length).map(row => row.extra[0].consumer)).toEqual([1, 0])
  const capped = await searchRoutes(steps, { ...opts, maxPaths: 2 })
  expect(capped.stats.searched).toBe(2)
  expect(capped.truncated).toBe(true)
  expect(capped.pre.some(row => row.extra[0]?.consumer === 1)).toBe(true)
})

it("共用改接更大的供给后可零外购，指定第二末端时也先检查净用量，不占用分支蓝线", async () => {
  const first = step("x", ["raw"], 10)
  const second = step("y", ["ore"], 10)
  first.outputs.push({ hrid: "q", count: 1, price: 8, tax: 0.32, main: true })
  second.outputs.push({ ...first.outputs[1], count: 5 })
  const end = step("end", ["x", "y", "q"], 200)
  end.inputs[2].count = 4
  const opts = { ...options, target: "end", start: "raw", sharedOutputs: true, maxPurpleNodes: 2, materialLimits: { q: 0 } }
  const steps = [first, second, end]
  const eligible = await searchRoutes(steps, opts)
  for (const mode of ["pre", "post"] as const) {
    const row = eligible[mode].find(row => row.route[2]?.step === second && row.route[2].input === 1)
    expect(row?.extra).toEqual([{ producer: 2, output: 1, consumer: 0, input: 2, rainbow: true }])
    expect(row?.costPD).toBe(160)
    expect(row?.profitPD).toBeCloseTo((216 * (mode === "post" ? 0.96 : 1) - 20) * 8)
  }
  const branch = step("branch", ["q"], 100)
  const multi = await searchRoutes([...steps, branch], { ...opts, branchTarget: "branch", capital: 60 })
  for (const mode of ["pre", "post"] as const) {
    const hit = multi[mode].find(row => row.route[2]?.input === 1)!
    expect(hit.extra.map(e => [e.producer, e.rainbow])).toEqual([[1, false], [2, true]])
    expect(hit.hours).toBe(12)
    expect(hit.limitedProfitPD).toBeCloseTo((308 * (mode === "post" ? 0.96 : 1) - 20) * 3)
  }
})

it("供给改接不得使空缺的原料需要外购，跨分支必须遵守限深且不形成回路", async () => {
  const source = step("x", ["raw", "q"], 10)
  source.inputs[1].count = 10
  source.outputs.push({ hrid: "q", count: 4, price: 8, tax: 0.32, main: true })
  const mid = step("mid", ["x", "q"], 100)
  const parallel = step("y", ["ore", "q"], 100)
  parallel.inputs[1].count = 4
  const end = step("end", ["mid", "y"], 500)
  const steps = [source, mid, parallel, end]
  const opts = { ...options, target: "end", start: "raw", sharedOutputs: true, maxPaths: 1000 }
  const choices = async (depth: number) => {
    const result = await searchRoutes(steps, { ...opts, maxPurpleNodes: depth })
    return result.post.filter(row => row.route[2]?.step === parallel && row.route[3]?.step === source && row.route[3].input === 0 && row.extra.length)
  }
  expect((await choices(3)).map(row => row.extra[0].consumer)).toEqual([2, 1])
  mid.inputs[1].price = -1
  expect((await choices(3)).map(row => row.extra[0].consumer)).toEqual([1])
})

it("独立副产物驱动第二末端时，改接后的成本、余货、限量和内部税额与同一张图一致", async () => {
  const source = step("x", ["raw"], 10)
  source.outputs.push(
    { hrid: "q", count: 4, price: 8, tax: 0.32, main: true },
    { hrid: "y", count: 1, price: 10, tax: 0.4, main: true }
  )
  const middle = step("mid", ["x", "q"], 100)
  const end = step("end", ["mid", "q"], 200)
  end.inputs[1].count = 5
  const opts = {
    ...options,
    target: "end",
    start: "raw",
    sharedOutputs: true,
    branchTarget: "side",
    materialLimits: { q: 12 },
    capital: 180
  }
  const steps = [source, middle, end, step("side", ["y"], 100)]
  const result = await searchRoutes(steps, opts)
  for (const mode of ["pre", "post"] as const) {
    const row = result[mode].find(r => r.route.length === 4 && r.extra.length === 2)!
    expect(row.extra.map(e => [e.output, e.consumer, e.rainbow])).toEqual([[2, 3, false], [1, 0, true]])
    expect(row.hours).toBe(24)
    expect(row.costPD).toBe(180)
    expect(row.limitedProfitPD).toBeCloseTo((300 * (mode === "post" ? 0.96 : 1) - 30) * 6)
    expect(internalTransfers(row).reduce((sum, link) => sum + link.savedTax, 0)).toBeCloseTo(row.savedTaxPD)
  }
})

it("改接空闲引脚也不能回供上游或超出跨分支深度", async () => {
  const base = step("base", ["raw", "q"], 20)
  base.inputs[1].count = 9
  const source = step("x", ["base"], 20)
  source.outputs.push({ hrid: "q", count: 9, price: 8, tax: 0.32, main: true })
  const parallel = step("y", ["ore", "q"], 100)
  parallel.inputs[1].count = 5
  const end = step("end", ["x", "y", "q"], 500)
  for (const maxPurpleNodes of [3, 4]) {
    const result = await searchRoutes([base, source, parallel, end], {
      ...options,
      maxPurpleNodes,
      start: "raw",
      target: "end",
      sharedOutputs: true
    })
    const rows = result.post.filter(r => r.route[2]?.step === parallel && r.route[3]?.step === base && r.extra.length)
    expect(rows.map(r => r.extra[0].consumer)).toEqual(maxPurpleNodes === 3 ? [0] : [2, 0])
    expect(rows.every(r => longestBranch(r.route, r.extra) <= maxPurpleNodes)).toBe(true)
  }
})

it("主干与分支都要同一种原料时，按两端合计的净外购量、成本和税择优", async () => {
  const source = step("x", ["raw"], 10)
  source.outputs.push(
    { hrid: "side", count: 1, price: 10, tax: 0.4, main: true },
    { hrid: "q", count: 4, price: 8, tax: 0.32, main: true }
  )
  const root = step("goal", ["x", "q"], 100)
  const branch = step("branch", ["side", "q"], 100)
  branch.inputs[1].count = 5
  const steps = [source, root, branch]
  const opts = {
    ...options,
    target: "goal",
    start: "raw",
    branchTarget: "branch",
    maxPurpleNodes: 2,
    sharedOutputs: true,
    startLimit: 4,
    materialLimits: { side: 0, q: 8 },
    capital: 120
  }
  const result = await searchRoutes(steps, opts)
  const standby = await searchRoutes(steps, { ...opts, standbyPD: 2000 })
  for (const mode of ["pre", "post"] as const) {
    const row = result[mode].find(r => r.extra.length === 2)!
    // 旧接法主干用 1、剩余卖 3，分支全买 5。改接后主干买 1、分支补 1。
    expect(row.extra.map(e => [e.output, e.consumer, e.rainbow])).toEqual([[1, 2, false], [2, 2, true]])
    expect(row.costPD).toBe(30 * 8)
    expect(row.hours).toBeCloseTo(12)
    expect(row.limitedProfitPD).toBeCloseTo((200 * (mode === "post" ? 0.96 : 1) - 30) * 4)
    expect(row.taxPD).toBeCloseTo(8 * 8)
    expect(row.savedTaxPD).toBeCloseTo((0.4 + 0.4 + 4 * 0.32) * 8)
    const original = standby[mode].find(r => r.extra.length === 2)!
    expect(original.extra[1].consumer).toBe(0)
    expect(original.costPD).toBe(60 * 8)
    expect(original.hours).toBeCloseTo(4.8)
  }
  root.inputs[1].price = -1
  const missing = await searchRoutes(steps, opts)
  expect(missing.post[0].extra[1].consumer).toBe(0)
  expect(missing.post[0].hours).toBeCloseTo(4.8)
})

it("第二末端有多个同名供给时，零外购仍能选到足量来源且不重复使用驱动产物", async () => {
  const x = step("x", ["raw"], 10)
  const y = step("y", ["ore"], 10)
  x.outputs.push(
    { hrid: "side", count: 1, price: 12, tax: 0.48, main: true },
    { hrid: "q", count: 1, price: 8, tax: 0.32, main: true }
  )
  y.outputs.push({ ...x.outputs[2], count: 5 })
  const branch = step("branch", ["side", "q"], 100)
  branch.inputs[1].count = 4
  const steps = [x, y, step("goal", ["x", "y"], 100), branch]
  const opts = {
    ...options,
    target: "goal",
    start: "raw",
    branchTarget: "branch",
    maxPurpleNodes: 2,
    sharedOutputs: true,
    materialLimits: { side: 0, q: 0 }
  }
  const result = await searchRoutes(steps, opts)
  for (const mode of ["pre", "post"] as const) {
    const row = result[mode].find(r => r.route[2]?.step === y && r.extra[0].output === 1 && r.extra[0].producer === 1)!
    expect(row).toBeTruthy()
    expect(row.extra.map(e => [e.producer, e.input, e.rainbow])).toEqual([[1, 0, false], [2, 1, true]])
    expect(row.costPD).toBe(120)
    expect(row.profitPD).toBeCloseTo((216 * (mode === "post" ? 0.96 : 1) - 20) * 6)
    expect(row.hours).toBe(24)
  }
  const capped = await searchRoutes(steps, { ...opts, maxPaths: 1 })
  expect(capped.stats.searched).toBe(1)
  expect(capped.truncated).toBe(true)
})

it("改接一个分支输入仍保留主干和分支的其他共用供料，税前税后可分别选回原接法", async () => {
  const source = step("x", ["raw"], 10)
  source.outputs.push(
    { hrid: "side", count: 1, price: 10, tax: 0.4, main: true },
    { hrid: "q", count: 4, price: 10.2, tax: 0.408, main: true },
    { hrid: "mainOnly", count: 1, price: 7, tax: 0.28, main: true },
    { hrid: "extra", count: 2, price: 7, tax: 0.28, main: true }
  )
  const root = step("goal", ["x", "q", "mainOnly"], 100)
  const branch = step("branch", ["side", "q", "extra"], 100)
  branch.inputs[1].count = 5
  branch.inputs[2].count = 2
  const opts = {
    ...options,
    start: "raw",
    target: "goal",
    branchTarget: "branch",
    sharedOutputs: true,
    maxPurpleNodes: 2,
    startLimit: 4,
    materialLimits: { side: 0, mainOnly: 0, extra: 0 }
  }
  const steps = [source, root, branch]
  const { pre, post } = await searchRoutes(steps, opts)
  expect(pre[0].extra.find(e => e.output === 2)?.consumer).toBe(0)
  expect(pre[0].limitedProfitPD).toBeCloseTo((200 + 3 * 10.2 - 60) * 4)
  expect(post[0].extra.map(e => [e.output, e.consumer])).toEqual([[1, 2], [3, 0], [2, 2], [4, 2]])
  expect(post[0].limitedProfitPD).toBeCloseTo((200 * 0.96 - 30) * 4)
  const limited = await searchRoutes(steps, { ...opts, materialLimits: { ...opts.materialLimits, q: 8 } })
  for (const row of [limited.pre[0], limited.post[0]]) {
    expect(row.hours).toBeCloseTo(12)
    expect(row.costPD).toBeCloseTo(30 * 8)
    expect(row.savedTaxPD).toBeCloseTo((0.4 + 0.4 + 4 * 0.408 + 3 * 0.28) * 8)
    expect(new Set(row.extra.map(e => e.output)).size).toBe(4)
  }
})

function competingSupplies() {
  const large = step("x", ["raw"], 10)
  const small = step("y", ["ore"], 10)
  large.outputs.push(
    { hrid: "side", count: 1, price: 10, tax: 0.4, main: true },
    { hrid: "q", count: 5, price: 8, tax: 0.32, main: true }
  )
  small.outputs.push({ ...large.outputs[2], count: 2 })
  const main = step("goal", ["x", "y", "q"], 100)
  const branch = step("branch", ["side", "q"], 100)
  main.inputs[2].count = 2
  branch.inputs[1].count = 4
  const opts: SearchOptions = {
    ...options,
    start: "raw",
    target: "goal",
    branchTarget: "branch",
    sharedOutputs: true,
    maxPurpleNodes: 2,
    materialLimits: { side: 0 }
  }
  return { large, small, main, branch, opts }
}

it("多根图交换已占用的同名供料，避免一边有余货另一边还要外购", async () => {
  const { large, small, main, branch, opts } = competingSupplies()
  const result = await searchRoutes([large, small, main, branch], {
    ...opts,
    materialLimits: { q: 0, side: 0 },
    minDaily: 500,
    capital: 60
  })
  for (const mode of ["pre", "post"] as const) {
    const row = result[mode].find(r => r.route.length === 4 && r.route[2].step === small && r.route[2].input === 1)!
    expect(row).toBeTruthy()
    expect(row.extra.map(e => [e.producer, e.output, e.consumer, e.input, e.rainbow])).toEqual([
      [1, 1, 3, 0, false],
      [2, 1, 0, 2, true],
      [1, 2, 3, 1, true]
    ])
    expect(row.costPD).toBe(120)
    expect(row.taxPD).toBeCloseTo(8.32 * 6)
    expect(row.savedTaxPD).toBeCloseTo((3 * 0.4 + 6 * 0.32) * 6)
    expect(row.hours).toBe(12)
    expect(row.limitedProfitPD).toBeCloseTo((208 * (mode === "post" ? 0.96 : 1) - 20) * 3)
  }
})

it.each(["缺货", "备用收益高"])("主干原料%s时保留原供料方案", async (reason) => {
  const { large, small, main, branch, opts } = competingSupplies()
  if (reason === "缺货") {
    main.inputs[2].price = -1
    small.outputs[1].count = 1
  } else {
    opts.materialLimits = { side: 0, q: 1 }
    opts.standbyPD = 3000
  }
  const result = await searchRoutes([large, small, main, branch], opts)
  for (const mode of ["pre", "post"] as const) {
    const row = result[mode].find(r => r.route.length === 4 && r.route[2].input === 1 && r.extra.length === 3)!
    expect(row.extra.map(e => [e.producer, e.consumer])).toEqual([[1, 3], [1, 0], [2, 3]])
    expect(row.costPD).toBe(reason === "缺货" ? 300 : 240)
    expect(row.hours).toBe(reason === "缺货" ? 24 : 2)
  }
})

it.each(["回路", "超长分支"])("互换供料会形成%s时，保留合法的跨分支接法", async (reason) => {
  const { large, small, branch, opts } = competingSupplies()
  const mid = step("m", ["x", "q"], 10)
  mid.inputs[1].count = 2
  const cycle = reason === "回路"
  const main = step("goal", cycle ? ["y"] : ["m", "y"], 100)
  // y 给 m 供料会形成 m → y → m，或使 sub → y → m → goal 超过三步。
  small.inputs[0].hrid = cycle ? "m" : "sub"
  const steps = [large, small, main, branch, mid]
  if (!cycle) steps.push(step("sub", ["ore"], 10))
  opts.maxPurpleNodes = cycle ? 4 : 3
  const result = await searchRoutes(steps, opts)
  for (const mode of ["pre", "post"] as const) {
    const row = result[mode].find(r => r.route.length === steps.length && r.extra.length === 3 && r.extra[0].input === 0)!
    expect(longestBranch(row.route, row.extra)).toBe(opts.maxPurpleNodes)
    const transfers = row.extra.filter(e => e.rainbow).map(e => [row.route[e.producer].step, row.route[e.consumer].step])
    expect(transfers).toEqual([[large, mid], [small, branch]])
  }
})

it("税后排除技能书的外购、内部供给和副产物，税前不受影响，取消后恢复", async () => {
  const source = step("mid", ["raw"], 40)
  const end = step("end", ["mid"], 100)
  end.outputs.push({ hrid: "drop", count: 0.01, price: 5, tax: 0.2, main: false })
  for (const book of ["raw", "mid", "end", "drop"]) {
    const result = await searchRoutes([source, end], { ...options, postBooks: [book] })
    expect(result.stats).toEqual({ searched: 1, pre: 1, post: 0 })
    expect(result.rejected.post.books).toBe(1)
  }
  expect((await searchRoutes([source, end], options)).post).toHaveLength(1)
})

it("估算日成交量对照满负荷一小时，按物品合并外购、茶和出售，内供和未知量不拦截", async () => {
  const source = step("mid", ["raw"], 40)
  source.inputs.push({ hrid: "tea", count: 1, price: 2, auto: true })
  source.outputs.push({ hrid: "other", count: 1, price: 2, tax: 0.08, main: true })
  const end = step("end", ["mid", "raw"], 100)
  end.outputs.push({ hrid: "other", count: 1, price: 2, tax: 0.08, main: true })
  const volumes = { raw: 1, tea: 0.5, end: 0.5, other: 1, mid: 0 }
  const run = (postDailyVolumes: Record<string, number>) => searchRoutes([source, end], { ...options, postDailyVolumes, target: "end", capital: 1 })
  expect((await run(volumes)).post).toHaveLength(1)
  expect((await run({ mid: 0 })).post).toHaveLength(1)
  for (const limit of [{ raw: 0.98 }, { tea: 0 }, { end: 0.49 }, { other: 0.99 }]) {
    const result = await run({ ...volumes, ...limit })
    expect(result.rejected.post.volume).toBe(1)
    expect(result.pre).toHaveLength(1)
    expect(result.post).toHaveLength(0)
  }
})

it("成交量只计算彩虹线补买或出售的差额，保留供需刚好相等的路线", async () => {
  const source = step("x", ["raw"], 50)
  const side = { hrid: "side", count: 1, price: 10, tax: 0.4, main: true }
  source.outputs.push(side)
  const end = step("end", ["x", "side"], 90)
  const run = async (day: number) => {
    const result = await searchRoutes([source, end], { ...options, maxPurpleNodes: 2, sharedOutputs: true, target: "end", postDailyVolumes: { side: day } })
    return result.post.filter(row => row.extra.some(e => e.rainbow))
  }
  for (const count of [0.5, 1, 1.5]) {
    side.count = count
    const delta = Math.abs(count - 1) / 2
    expect(await run(delta)).toHaveLength(1)
    if (delta) expect(await run(delta - 0.001)).toHaveLength(0)
  }
})

it("多根税后榜跳过不合格的最高收益分支，成交量按整条路线工时计算", async () => {
  const source = step("x", ["raw"], 10)
  source.outputs.push({ hrid: "y", count: 1, price: 10, tax: 0.4, main: true })
  const steps = [source, step("goal", ["x"], 100), step("book", ["y"], 400), step("rare", ["y"], 300), step("common", ["y"], 200)]
  const opts = { ...options, target: "goal", sharedOutputs: true, maxPurpleNodes: 2, postBooks: ["book"], postDailyVolumes: { raw: 1 / 3, y: 0, rare: 0, common: 1 / 3 } }
  const { post, pre, stats, rejected } = await searchRoutes(steps, opts)
  expect(pre[0].route[2].step.mainItemHrid).toBe("book")
  expect(post).toHaveLength(1)
  expect(post[0].route[2].step.mainItemHrid).toBe("common")
  expect(stats.post + Object.values(rejected.post).reduce((a, b) => a + b, 0)).toBe(stats.searched)
})
