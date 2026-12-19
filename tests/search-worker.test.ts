import type { SearchReply, SearchRequest } from "@/pages/multistep/utils/searchWorker"
import { afterEach, expect, it, vi } from "vitest"
import { searchRoutes } from "@/pages/multistep/utils/routeSearch"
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
  worker.send({ type: "done", result: structuredClone(result) })
  expect(result.truncated).toBe(true)
  expect(result.stats).toEqual({ searched: 1, pre: 1, post: 1 })
  expect(progress).toHaveBeenLastCalledWith(result.stats)
  await expect(pending).resolves.toEqual(await searchRoutes(request.steps, request.options))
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
