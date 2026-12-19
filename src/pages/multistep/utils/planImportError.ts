/** 只把可处理的导入错误交给界面，避免向玩家显示浏览器或解压器的原始报错。 */
export class PlanImportError extends Error {
  constructor(reason: "load" | "unknown", options?: ErrorOptions) {
    super(reason === "load" ? "配方数据加载失败，请检查网络或刷新后重试" : "当前页面不认识此配方编号或版本，请刷新后重试", options)
  }
}

export function planImportMessage(error: unknown) {
  return error instanceof PlanImportError ? error.message : "配方码无效，请检查后重试"
}
