import type { MultistepPlan } from "../types"
import type { BalanceResult } from "./balance"
import { COIN_HRID } from "@/pinia/stores/game"

interface Output {
  hrid: string
  level: number
  keep: boolean
  perBatch: number
  perDay: number
  revenueDay: number
}

/** 合并同一物品的多条产出，按实际结算金额统计。保留、出售分列，内部消耗不计入。 */
export function dailyOutputs(plan: MultistepPlan, result: BalanceResult): Output[] {
  const outputs = new Map<string, Output>()
  if (!(result.totalTime > 0)) return []
  const batches = 86400e9 / result.totalTime
  for (const n of plan.nodes) {
    const quantity = result.outputQuantities.get(n.id)
    if (!quantity || quantity <= 0) continue
    const value = result.nodeInfo.get(n.id)?.afterTaxIncome ?? 0
    const hrid = n.hrid
    const level = n.level ?? 0
    const keep = hrid !== COIN_HRID && n.sellMode === "keep"
    const key = `${hrid}@${level}:${keep}`
    const row = outputs.get(key) ?? { hrid, level, keep, perBatch: 0, perDay: 0, revenueDay: 0 }
    // 点金产出 pin 记录成功次数，实际金币数量已在结算金额中折算。
    row.perBatch += hrid === COIN_HRID ? value : quantity
    row.perDay = row.perBatch * batches
    row.revenueDay += value * batches
    outputs.set(key, row)
  }
  return [...outputs.values()].sort((a, b) => b.revenueDay - a.revenueDay)
}
