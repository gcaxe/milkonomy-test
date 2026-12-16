import type { SearchOptions, Step } from "@/pages/multistep/utils/routeSearch"
import { expect, it } from "vitest"
import { searchRoutes } from "@/pages/multistep/utils/routeSearch"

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
