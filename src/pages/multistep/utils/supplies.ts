/** 只统计要备的外购物品、茶和金币。来自背包的物品按机会成本参与利润，不占用本次买入预算。 */
export interface Purchase {
  hrid: string
  level: number
  count: number
  cost: number
  missing: boolean
  npc: boolean
}

export function purchaseKey(hrid: string, level = 0, npc = false) {
  return `${hrid}@${level}${npc ? "/npc" : ""}`
}

export interface PurchaseLimits {
  start?: string
  startLimit?: number
  materialLimits?: Record<string, number | undefined>
}

/** 搜索只采购未强化的市场原料。起始物品单列，其他原料不要求路线必须用到。 */
export function purchaseLimits({ start, startLimit, materialLimits }: PurchaseLimits) {
  const limits = new Map<string, number>()
  if (start && startLimit != null) limits.set(start, startLimit)
  for (const [hrid, count] of Object.entries(materialLimits ?? {})) {
    if (count != null) limits.set(hrid, Math.min(count, limits.get(hrid) ?? Infinity))
  }
  return [...limits]
}

/** 只消除等量供需在正反向配平中的乘除尾差。按两端数量的量级比较，保留真实的微量掉落。 */
export function quantityDifference(left: number, right: number) {
  const difference = left - right
  return Math.abs(difference) <= 8 * Number.EPSILON * Math.min(left, right) ? 0 : difference
}

/** 在一次备料、不滚动回款的假设下，返回能覆盖的整天比例。 */
export function coverage(available: number | undefined | null, needed: number) {
  return available == null || !(needed > 0) ? 1 : Math.min(1, Math.max(0, available) / needed)
}

/** 两个项目分别备料，只将未用工时折算为备用项目利润。 */
export function withStandby(limitedProfitPD: number, fraction: number, standbyPD = 0) {
  return limitedProfitPD + (1 - fraction) * standbyPD
}

export interface SupplyLimits {
  standbyM?: number
  capitalM?: number
  quantities: Record<string, number | undefined>
}

/** 从配平的单批精确数量推算采购清单。无报价的外购项不按免费原料处理。 */
export function planSupplies(purchases: Map<string, Purchase>, batchesPerDay: number, limits: SupplyLimits) {
  const items = [...purchases.entries()].map(([key, p]) => {
    const perDay = p.count * batchesPerDay
    const costPD = p.cost * batchesPerDay
    return { ...p, key, perDay, costPD, share: coverage(limits.quantities[key], perDay) }
  }).sort((a, b) => b.costPD - a.costPD)
  const missing = items.some(i => i.missing)
  const costPD = items.reduce((sum, i) => sum + i.costPD, 0)
  const budgetShare = coverage(limits.capitalM == null ? null : limits.capitalM * 1e6, costPD)
  const fraction = items.reduce((s, i) => Math.min(s, i.share), budgetShare)
  const limiting = items.filter(i => i.share === fraction && fraction < 1).map(i => i.key)
  return { items, missing, costPD, fraction, limiting, budgetLimited: budgetShare === fraction && fraction < 1 }
}
