import type { SearchReply, SearchRequest } from "./searchWorker"
import { searchRoutes } from "./routeSearch"
import { packSearchResult } from "./searchTransfer"

function send(message: SearchReply) {
  if (message.type === "done") {
    const { graph, values } = message.result
    globalThis.postMessage(message, { transfer: [graph.buffer, values.buffer] })
  } else {
    globalThis.postMessage(message)
  }
}

// 使用同一套枚举、预算和两榜择优逻辑。一次搜索只创建一个线程，完成或取消后由页面释放。
globalThis.onmessage = async ({ data }: MessageEvent<SearchRequest>) => {
  try {
    const result = await searchRoutes(data.steps, data.options, progress => send({ type: "progress", progress }), undefined, "worker")
    send({ type: "done", result: packSearchResult(result, data.steps) })
  } catch (error) {
    send({ type: "error", message: String(error) })
  }
}
