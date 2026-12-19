import type { SearchReply, SearchRequest } from "@/pages/multistep/utils/searchWorker"
import { afterEach, expect, it, vi } from "vitest"
import { searchRoutes } from "@/pages/multistep/utils/routeSearch"
import { packSearchResult, unpackSearchResult } from "@/pages/multistep/utils/searchTransfer"
import { searchInWorker } from "@/pages/multistep/utils/searchWorker"

const request: SearchRequest = {
  steps: ["mid", "first", "second"].map((name, i) => ({
    mainItemHrid: name,
    actionHrid: name,
    funcClass: "A",
    catalystRank: 0,
    inputs: [{ hrid: i ? "mid" : "raw", count: 1, price: 10 }],
    outputs: [{ hrid: name, count: 1, price: i ? 100 : 5, tax: i ? 4 : 0.2, main: true }],
    hiddenCost: 0,
    time: 3600e9
  })),
  options: {
    threshold: 0,
    maxII: 2,
    maxPurpleNodes: 3,
    maxPaths: 1,
    profitRateMin: 0,
    minDaily: 0,
    capital: 50,
    materialLimits: { raw: 2 },
    sharedOutputs: true,
    excludeEquipment: false,
    excludeCharms: false,
    excludeItems: []
  }
}

function mockWorker() {
  class MockWorker {
    onmessage?: (event: { data: SearchReply }) => void
    onerror?: () => void
    postMessage = vi.fn()
    terminate = vi.fn()
    constructor() {
      instances.push(this)
    }

    send(data: SearchReply) {
      this.onmessage?.({ data })
    }
  }
  const instances: MockWorker[] = []
  vi.stubGlobal("Worker", MockWorker)
  const controller = new AbortController()
  const progress = vi.fn()
  const fallback = vi.fn()
  const run = () => searchInWorker(request, progress, controller.signal, fallback)
  return { instances, controller, progress, fallback, run }
}

afterEach(() => vi.unstubAllGlobals())

it("后台与页面共用搜索上限、两榜和货量，结束后释放线程", async () => {
  const { instances, progress, fallback, run } = mockWorker()
  const pending = run()
  expect(instances).toHaveLength(1)
  const worker = instances[0]
  const { steps, options } = structuredClone(worker.postMessage.mock.calls[0][0] as SearchRequest)
  const result = await searchRoutes(steps, options, p => worker.send({ type: "progress", progress: p }), undefined, "worker")
  const packet = packSearchResult(result, steps)
  const transferred = structuredClone(packet, { transfer: [packet.graph.buffer, packet.values.buffer] })
  expect(packet.graph.byteLength + packet.values.byteLength).toBe(0)
  worker.send({ type: "done", result: transferred })
  expect(result.truncated).toBe(true)
  expect(result.stats).toEqual({ searched: 1, pre: 1, post: 1 })
  expect(progress).toHaveBeenLastCalledWith(result.stats)
  const actual = await pending
  expect(actual).toStrictEqual(await searchRoutes(request.steps, request.options))
  expect(actual.pre[0]).toBe(actual.candidates.pre[0])
  expect(actual.pre[0].route).toBe(actual.post[0].route)
  expect(actual.post[0].route[1].step).toBe(request.steps[0])
  expect(worker.terminate).toHaveBeenCalledOnce()
  expect(fallback).not.toHaveBeenCalled()
})

it("取消前后都不重跑搜索，忽略迟到的进度", async () => {
  const { instances, controller, progress, fallback, run } = mockWorker()
  const pending = run()
  controller.abort()
  instances[0].send({ type: "progress", progress: { searched: 1, pre: 0, post: 0 } })
  await expect(pending).rejects.toMatchObject({ name: "AbortError" })
  await expect(run()).rejects.toMatchObject({ name: "AbortError" })
  expect(instances).toHaveLength(1)
  expect(instances[0].terminate).toHaveBeenCalledOnce()
  expect(progress).not.toHaveBeenCalled()
  expect(fallback).not.toHaveBeenCalled()
})

it("加载线程失败时释放线程并切回页面计算一次", async () => {
  const { instances, fallback, run } = mockWorker()
  const pending = run()
  instances[0].onerror!()
  await expect(pending).resolves.toEqual(await searchRoutes(request.steps, request.options))
  expect(fallback).toHaveBeenCalledOnce()
  expect(instances[0].terminate).toHaveBeenCalledOnce()
})

it("计算错误直接反馈，不在页面重复执行", async () => {
  const { instances, fallback, run } = mockWorker()
  const pending = run()
  instances[0].send({ type: "error", message: "calculation failed" })
  await expect(pending).rejects.toThrow("calculation failed")
  expect(fallback).not.toHaveBeenCalled()
  expect(instances[0].terminate).toHaveBeenCalledOnce()
})

it("多根共用保留非整数加工次数、非首个成品引脚和缺报价对照，全部候选与普通模式一致", async () => {
  const { steps: [source, goal, branch], options } = structuredClone(request)
  source.outputs[0].count = 3
  source.outputs.push(
    { ...source.outputs[0], hrid: "byproduct", count: 2 },
    { ...source.outputs[0], hrid: "shared", count: 1 }
  )
  goal.inputs[0].price = -1
  goal.outputs.unshift({ ...goal.outputs[0], hrid: "other", main: false })
  branch.inputs = ["byproduct", "shared"].map(hrid => ({ hrid, price: 10, count: 1 }))
  const steps = [source, goal, branch]
  const opts = { ...options, target: "first", maxPaths: 50, standbyPD: 13 }
  const expected = await searchRoutes(steps, opts)
  const packet = packSearchResult(expected, steps)
  const result = await unpackSearchResult(structuredClone(packet), steps, new AbortController().signal)
  expect(result).toStrictEqual(expected)
  for (const rows of [result.pre, result.post]) {
    const row = rows.find(m => m.extra.length === 2)!
    expect(row.extra.map(e => e.rainbow)).toEqual([false, true])
    expect(row).toMatchObject({ direct: null, advantagePD: null, finalPin: 1, finalItem: "first" })
    expect(row.route[1].actions).toBe(1 / 3)
  }
})

it("同一动作不同催化剂的两榜顺序不同，按路线复用节点而非按名次配对", async () => {
  const { steps, options } = structuredClone(request)
  const [, taxed, coin] = steps
  taxed.funcClass = coin.funcClass = "B"
  taxed.mainItemHrid = coin.mainItemHrid = "mid"
  taxed.actionHrid = coin.actionHrid = "convert"
  coin.catalystRank = 2
  coin.outputs[0] = { ...coin.outputs[0], hrid: "/items/coin", price: 99, tax: 0 }
  const expected = await searchRoutes(steps, { ...options, maxPaths: 10 })
  const packet = packSearchResult(expected, steps)
  const result = await unpackSearchResult(structuredClone(packet), steps, new AbortController().signal)
  expect(result).toStrictEqual(expected)
  expect(result.pre[0].route[0].step).toBe(taxed)
  expect(result.post[0].route[0].step).toBe(coin)
  expect(result.post[0].route).toBe(result.pre[1].route)
  expect(result.post[1].route).toBe(result.pre[0].route)
})

it("两榜独立保留五千名之后的分组候选，空榜也能还原", async () => {
  const { steps, options } = structuredClone(request)
  const result = await searchRoutes(steps, options)
  const last = { ...result.pre[0], profitRate: 0.000000123 }
  result.candidates.pre = [...Array.from({ length: 5000 }, () => result.pre[0]), last]
  result.candidates.post = []
  const packet = packSearchResult(result, steps)
  const copy = await unpackSearchResult(packet, steps, new AbortController().signal)
  expect(copy.pre).toHaveLength(5000)
  expect(copy.candidates.pre[5000]).toStrictEqual(last)
  expect(copy.post).toEqual([])
  expect(copy.candidates.post).toEqual([])
})

it("还原结果时可以取消，不回退重算也不返回部分榜单", async () => {
  const { steps, options } = structuredClone(request)
  const packet = packSearchResult(await searchRoutes(steps, options), steps)
  const controller = new AbortController()
  // 让还原在第一个检查点就交还页面控制权，不依赖测试机速度。
  const now = vi.spyOn(performance, "now").mockReturnValueOnce(0).mockReturnValue(20)
  try {
    const pending = unpackSearchResult(packet, steps, controller.signal)
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: "AbortError" })
  } finally {
    now.mockRestore()
  }
})
