import type { SearchOptions, SearchProgress, Step } from "./routeSearch"
import type { SearchPacket } from "./searchTransfer"
import { searchRoutes } from "./routeSearch"
import { unpackSearchResult } from "./searchTransfer"

export interface SearchRequest {
  steps: Step[]
  options: SearchOptions
}
type Outcome =
  | { type: "done", result: SearchPacket }
  | { type: "error", message: string }
export type SearchReply = Outcome | { type: "progress", progress: SearchProgress }

/** 请求只传本轮必要的动作和参数。收到结果即释放线程，再复用请求中的动作还原路线。 */
async function dispatch(request: SearchRequest, onProgress: ((p: SearchProgress) => void) | undefined, signal: AbortSignal) {
  const worker = new Worker(new URL("./routeSearch.worker.ts", import.meta.url), { type: "module" })
  let abort: (() => void) | undefined
  try {
    return await new Promise<Outcome>((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener("abort", abort, { once: true })
      worker.onmessage = ({ data }: MessageEvent<SearchReply>) => {
        if (signal.aborted) return
        if (data.type === "progress") onProgress?.(data.progress)
        else resolve(data)
      }
      worker.onerror = worker.onmessageerror = () => reject(new Error("后台线程不可用"))
      worker.postMessage(request)
    })
  } finally {
    if (abort) signal.removeEventListener("abort", abort)
    worker.terminate()
  }
}

export async function searchInWorker(request: SearchRequest, onProgress: ((p: SearchProgress) => void) | undefined, signal: AbortSignal, onFallback: () => void) {
  signal.throwIfAborted()
  let outcome: Outcome
  try {
    outcome = await dispatch(request, onProgress, signal)
  } catch {
    // 仅当浏览器无法启动或通信时降级。取消后不重跑，计算本身出错也不重复消耗资源。
    signal.throwIfAborted()
    onFallback()
    return searchRoutes(request.steps, request.options, onProgress, signal)
  }
  signal.throwIfAborted()
  if (outcome.type === "error") throw new Error(outcome.message)
  return unpackSearchResult(outcome.result, request.steps, signal)
}
