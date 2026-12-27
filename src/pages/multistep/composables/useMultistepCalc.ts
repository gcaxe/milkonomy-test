import type { Ref } from "vue"
import type { GraphNode, GraphWire, NodeCalcResult, UpupItemRow, UpupSummary } from "../types"
import { ElMessage } from "element-plus"
import { computed, nextTick, ref, watch } from "vue"
import { getTrans } from "@/locales"
import { usePlayerStore } from "@/pinia/stores/player"
import { balanceAndMutate, balanceDrivers, type BalanceResult } from "../utils/balance"
import { isFuncResolved } from "../utils/recipes"

/**
 * 配平计算：点击「自动配平」后生成快照驱动六卡片与节点指标；
 * 图结构/数量变化 → 快照失效（卡片显示 --），拖动节点不失效。
 */
export function useMultistepCalc(nodes: Ref<GraphNode[]>, wires: Ref<GraphWire[]>, rows: Ref<UpupItemRow[]>, dormantLeaves: Ref<Set<string>>) {
  const balanceResult = ref<BalanceResult | null>(null)
  const player = usePlayerStore()
  const drivers = computed(() => balanceDrivers(nodes.value, wires.value, rows.value))
  let suppressReset = false

  // 结构签名：不含 x/y（拖动不触发失效），含 count（手动改数量触发失效）；折叠不影响配平
  const structureSig = computed(() => JSON.stringify([
    player.configVersion,
    rows.value[0]?.uid,
    nodes.value.map(n => [
      n.id,
      n.kind,
      n.varKind,
      n.hrid,
      n.level,
      n.count,
      n.obtain,
      n.sellMode,
      n.funcClass,
      n.mainItemHrid,
      n.actionHrid,
      n.catalystRank,
      n.enhanceLevel,
      n.protectLevel,
      n.protectionHrid,
      n.rowUid
    ]),
    wires.value.map(w => [w.fromPinId, w.toPinId]).sort()
  ]))
  watch(structureSig, (nv, ov) => {
    if (nv !== ov && !suppressReset) balanceResult.value = null
  })

  function balance() {
    const driver = drivers.value[0]
    if (!driver) {
      ElMessage.warning(getTrans("请选择起始物品或采集地点"))
      return
    }
    if (driver.kind === "var" && (rows.value[0]?.count ?? 0) < 1) {
      ElMessage.warning(getTrans("请将第一行数量改为大于1的数值"))
      return
    }
    suppressReset = true
    let result: BalanceResult
    try {
      result = balanceAndMutate(nodes.value, wires.value, rows.value)
    } catch (error) {
      suppressReset = false
      balanceResult.value = null
      ElMessage.warning(String(error instanceof Error ? error.message : error))
      return
    }
    // 红节点行数量同步（3 位小数）
    for (const n of nodes.value) {
      if (n.kind === "var" && n.rowUid != null && n.count != null) {
        const row = rows.value.find(r => r.uid === n.rowUid)
        if (row) row.count = Math.round(n.count * 1000) / 1000
      }
    }
    balanceResult.value = result
    if (result.noListing) {
      ElMessage.warning(getTrans("配方中有物品目前无挂单"))
    }
    nextTick(() => {
      suppressReset = false
    })
  }

  const summary = computed<UpupSummary>(() => {
    const r = balanceResult.value
    if (!r) {
      return {
        leafAfterTaxIncome: null,
        leafTax: null,
        totalCost: null,
        startItemCost: null,
        extraCost: null,
        batchProfit: null,
        profitRate: null,
        totalTime: null,
        processNodeCount: nodes.value.filter(isFuncResolved).length,
        sellLeafCount: nodes.value.filter(n => n.kind === "var" && n.varKind === "green" && !dormantLeaves.value.has(n.id)).length,
        hourlyProfit: null,
        dailyProfit: null
      }
    }
    return {
      leafAfterTaxIncome: r.income,
      leafTax: r.tax,
      totalCost: r.totalCost,
      startItemCost: r.startItemCost,
      extraCost: r.extraCost,
      batchProfit: r.profit,
      profitRate: r.profitRate,
      totalTime: r.totalTime,
      processNodeCount: r.processNodeCount,
      sellLeafCount: r.sellLeafCount,
      hourlyProfit: r.hourlyProfit,
      dailyProfit: r.dailyProfit
    }
  })

  const nodeResults = computed(() => balanceResult.value?.nodeInfo ?? new Map<string, NodeCalcResult>())
  /** 用时占比明细（配平后提供，未配平为空） */
  const steps = computed(() => balanceResult.value?.steps ?? [])

  return { summary, nodeResults, steps, balance, drivers }
}
