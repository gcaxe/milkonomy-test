const messages = {
  load: "配方数据加载失败，请检查网络或刷新后重试",
  unknown: "当前页面不认识此配方编号或版本，请刷新后重试",
  legacy: "旧版配方码已停用，请从蓝图或搜索结果重新生成"
}

export class PlanImportError extends Error {
  constructor(reason: keyof typeof messages, options?: ErrorOptions) {
    super(messages[reason], options)
  }
}

export function planImportMessage(error: unknown) {
  return error instanceof PlanImportError ? error.message : "配方码无效，请检查后重试"
}
