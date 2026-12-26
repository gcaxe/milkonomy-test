<script lang="ts" setup>
import type { MultistepPlan } from "../types"
import type { BalanceResult } from "../utils/balance"
import type { SupplyLimits } from "../utils/supplies"
import ItemIcon from "@@/components/ItemIcon/index.vue"
import * as Format from "@@/utils/format"
import { computed, nextTick, onActivated, onMounted, ref, watch } from "vue"
import { getItemDetailOf, getPriceOf } from "@/common/apis/game"
import { usePriceStatus } from "@/common/composables/usePriceStatus"
import { getTrans } from "@/locales"
import ActionConfig from "@/pages/dashboard/components/ActionConfig.vue"
import PriceStatusSelect from "@/pages/dashboard/components/PriceStatusSelect.vue"
import { COIN_HRID, useGameStore } from "@/pinia/stores/game"
import { useMultistepRecommendStore } from "@/pinia/stores/multistep"
import { usePlayerStore } from "@/pinia/stores/player"
import { usePriceStore } from "@/pinia/stores/price"
import { balanceAndMutate } from "../utils/balance"
import { dailyOutputs } from "../utils/outputs"
import { decodePlanCode } from "../utils/planCode"
import { planImportMessage } from "../utils/planImportError"
import { loadRecipes } from "../utils/planStore"
import { upgradeTransmuteOutputs } from "../utils/transmuteUpgrade"
import { planSupplies, withStandby } from "../utils/supplies"
import AttributionPanel from "./AttributionPanel.vue"
import RiskPanel from "./RiskPanel.vue"
import { estimateDailyVolume } from "./volume"

// 触发 player store 初始化（buffs/装备/等级），配平计算与多步蓝图同源
const player = usePlayerStore()
const recommendations = useMultistepRecommendStore()
const prices = usePriceStore()
const onPriceStatusChange = usePriceStatus("recommend-pre-price-status")
const gameStore = useGameStore()
const ready = computed(() => !!gameStore.gameData && !!gameStore.marketData)

const { t } = useI18n()
const plans = ref<MultistepPlan[]>([])
const selectedName = ref("")
const codeInput = ref("")
const codeLoading = ref(false)
const result = ref<BalanceResult | null>(null)
const analyzedPlan = ref<MultistepPlan | null>(null)
const error = ref("")
const limits = ref<SupplyLimits>({ quantities: {} })
function resetLimits(initial?: SupplyLimits) {
  limits.value = initial ?? { quantities: {} }
}

function refreshPlans() {
  plans.value = loadRecipes()
  if (!plans.value.some(p => p.name === selectedName.value)) {
    selectedName.value = plans.value[0]?.name ?? ""
  }
}

function runCheckup() {
  error.value = ""
  if (!ready.value) {
    error.value = t("游戏数据或行情还没加载完，请稍后再试")
    return
  }
  const plan = plans.value.find(p => p.name === selectedName.value)
  if (!plan) {
    error.value = t("没有找到已保存的多步配方，请先到「多步利润蓝图」保存一条")
    return
  }
  resetLimits()
  analyze(plan)
}

async function loadFromCode() {
  error.value = ""
  if (!ready.value) {
    error.value = t("游戏数据或行情还没加载完，请稍后再试")
    return
  }
  if (!codeInput.value.trim()) {
    error.value = t("请先粘贴配方码")
    return
  }
  codeLoading.value = true
  try {
    const plan = await decodePlanCode(codeInput.value)
    plan.name = plan.name || t("配方码导入")
    resetLimits()
    analyze(plan)
    selectedName.value = ""
  } catch (e: any) {
    console.error(e)
    error.value = t(planImportMessage(e))
    result.value = null
  } finally {
    codeLoading.value = false
  }
}

function analyze(plan: MultistepPlan) {
  try {
    // 深拷贝，避免体检把用户保存的配方数量改掉
    const clone = JSON.parse(JSON.stringify(plan)) as MultistepPlan
    upgradeTransmuteOutputs(clone)
    const balanced = balanceAndMutate(clone.nodes, clone.wires, clone.rows)
    if (!balanced.driver || !balanced.totalTime || !Number.isFinite(balanced.dailyProfit)
      || balanced.steps.length !== clone.nodes.filter(n => n.kind === "func").length) {
      error.value = t("配方未能完整配平，请检查原料数量与连线")
      result.value = null
      return
    }
    analyzedPlan.value = clone
    result.value = balanced
  } catch (e: any) {
    console.error(e)
    error.value = String(e?.message ?? e)
    result.value = null
  }
}

async function openCheckup() {
  refreshPlans()
  const incoming = recommendations.checkupPlan
  if (!incoming) return
  recommendations.checkupPlan = undefined
  selectedName.value = ""
  codeInput.value = ""
  await nextTick()
  resetLimits(incoming.limits)
  analyze(incoming.plan)
}
onMounted(openCheckup)
onActivated(openCheckup)

// 等行情和玩家 API 的 watcher 更新价格、buff 后重算，包括从搜索页带入的配方。
watch(() => [gameStore.gameData?.gameVersion, gameStore.gameData?.versionTimestamp, gameStore.marketData?.timestamp, gameStore.buyStatus, gameStore.sellStatus, player.configVersion, prices.activated, ...prices.map], () => {
  if (ready.value && result.value && analyzedPlan.value) analyze(analyzedPlan.value)
}, { deep: true, flush: "post" })

function itemName(hrid?: string) {
  if (!hrid) return "—"
  return getTrans(getItemDetailOf(hrid)?.name ?? hrid)
}

function money(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n)) return "—"
  return Format.money(n)
}

function percent(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n)) return "—"
  return Format.percent(n)
}

function number(n: number | null | undefined, digits = 3) {
  if (n == null || !Number.isFinite(n)) return "—"
  return Format.number(n, digits)
}

function costTime(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n)) return "—"
  return Format.costTime(n)
}

const batchesPerDay = computed(() => {
  const t = result.value?.totalTime ?? 0
  return t > 0 ? (86400 * 1e9) / t : 0
})

interface LeafRow {
  hrid: string
  level: number
  name: string
  keep: boolean
  perBatch: number
  perDay: number
  volumeDay: number | null
  volumeSamples: number
  coverage: number | null
  revenueDay: number
}

function volumeInfo(hrid: string, level: number) {
  return estimateDailyVolume(gameStore.volHistory, gameStore.marketData?.timestamp ?? 0, `${hrid}@${level}`, getPriceOf(hrid, level).vol)
}

function volumeSourceText(samples: number) {
  if (samples === 0) return "—"
  return samples === 1 ? t("1h × 24") : t("{0} 条均值 × 24", [samples])
}

const leafRows = computed<LeafRow[]>(() => {
  const plan = analyzedPlan.value
  const r = result.value
  if (!plan || !r) return []
  return dailyOutputs(plan, r).map((output) => {
    const { hrid, level, perDay, keep } = output
    const volume = volumeInfo(hrid, level)
    return {
      ...output,
      name: itemName(hrid),
      volumeDay: volume.day,
      volumeSamples: volume.samples,
      coverage: keep || !volume.day ? null : perDay / volume.day
    }
  })
})

const supply = computed(() => planSupplies(result.value?.purchases ?? new Map(), batchesPerDay.value, limits.value))
const shoppingRows = computed(() => supply.value.items.map((item) => {
  const market = !item.npc && item.hrid !== COIN_HRID
  const volume = market ? volumeInfo(item.hrid, item.level) : null
  return {
    ...item,
    volumeDay: volume?.day,
    volumeSamples: volume?.samples ?? 0,
    bottleneck: supply.value.limiting.includes(item.key)
  }
}))
const limitedProfit = computed(() => supply.value.missing ? null : (result.value?.dailyProfit ?? 0) * supply.value.fraction)
const combinedProfit = computed(() => limitedProfit.value == null ? null : withStandby(limitedProfit.value, supply.value.fraction, (limits.value.standbyM ?? 0) * 1e6))

const priceDrop = ref(5)
const incomeAtRisk = computed(() => leafRows.value
  .filter(r => r.hrid !== COIN_HRID)
  .reduce((sum, row) => sum + row.revenueDay, 0))
const stressedProfit = computed(() => (result.value?.dailyProfit ?? 0) - incomeAtRisk.value * (priceDrop.value ?? 0) / 100)
const breakEven = computed(() => incomeAtRisk.value > 0 ? (result.value?.dailyProfit ?? 0) / incomeAtRisk.value : null)

function leafTagType(row: LeafRow) {
  if (row.keep || row.hrid === COIN_HRID) return "info"
  if (row.volumeDay === 0) return "danger"
  if (row.coverage == null) return "info"
  if (row.coverage >= 1) return "danger"
  if (row.coverage >= 0.3) return "warning"
  return "success"
}

function leafTagText(row: LeafRow) {
  if (row.hrid === COIN_HRID) return t("金币免税")
  if (row.keep) return t("保留于背包")
  if (row.volumeDay === 0) return t("近期零成交")
  if (row.coverage == null) return t("无成交量数据")
  if (row.coverage >= 1) return t("超过估算成交量")
  if (row.coverage >= 0.3) return t("产能偏紧")
  return t("产能充足")
}
</script>

<template>
  <div class="app-container checkup-page">
    <div class="page-head">
      <h1>{{ t('多步路线体检') }}</h1>
      <p class="sub-title">
        {{ t('看每步自用原料省下的价差和卖出税，再检查资金、货量和整批利润波动。') }}
      </p>
    </div>

    <el-card class="mb-4">
      <div class="toolbar mb-4">
        <ActionConfig />
        <PriceStatusSelect @change="onPriceStatusChange" />
      </div>
      <div class="toolbar">
        <el-select v-model="selectedName" class="plan-select" :placeholder="t('选择已保存的多步配方')">
          <el-option v-for="p in plans" :key="p.name" :label="p.name" :value="p.name" />
        </el-select>
        <el-button type="primary" :disabled="!ready" @click="runCheckup">
          {{ t('开始体检') }}
        </el-button>
        <el-button @click="refreshPlans">
          {{ t('刷新配方列表') }}
        </el-button>
      </div>
      <div class="code-row">
        <el-input
          v-model="codeInput"
          type="textarea"
          :rows="2"
          :placeholder="t('或者粘贴多步蓝图生成的配方码（# 后是注释）')"
        />
        <el-button :loading="codeLoading" :disabled="!ready" @click="loadFromCode">
          {{ t('从配方码体检') }}
        </el-button>
      </div>
      <el-alert
        v-if="!ready"
        class="mt-3"
        type="warning"
        :closable="false"
        show-icon
        :title="t('正在加载游戏数据与行情')"
        :description="t('加载完成后「开始体检」按钮才会可用。')"
      />
      <el-alert
        v-if="!plans.length && !result"
        class="mt-3"
        type="info"
        :closable="false"
        show-icon
        :title="t('还没有保存的多步配方')"
        :description="t('请先到「多步利润蓝图」搭好一条链并保存，再回来体检。')"
      />
      <el-alert
        v-if="error"
        class="mt-3"
        type="error"
        :closable="false"
        show-icon
        :title="error"
      />
    </el-card>

    <template v-if="result">
      <h2>{{ analyzedPlan?.name }}</h2>
      <el-alert v-if="result.noListing" class="mb-4" :closable="false" type="warning" show-icon :title="t('存在无挂单物品，请核对自定义价格和实际成交情况')" />
      <el-row :gutter="12" class="mb-4">
        <el-col :xs="12" :sm="8" :md="6">
          <el-card class="stat-card">
            <div class="stat-label">
              {{ t('满负荷日利润') }}
            </div>
            <div class="stat-value" :class="{ negative: (result.dailyProfit ?? 0) < 0 }">
              {{ money(result.dailyProfit) }}
            </div>
          </el-card>
        </el-col>
        <el-col :xs="12" :sm="8" :md="6">
          <el-card class="stat-card">
            <div class="stat-label">
              {{ t('利润率') }}
            </div>
            <div class="stat-value" :class="{ negative: (result.profitRate ?? 0) < 0 }">
              {{ percent(result.profitRate) }}
            </div>
          </el-card>
        </el-col>
        <el-col :xs="12" :sm="8" :md="6">
          <el-card class="stat-card">
            <div class="stat-label">
              {{ t('单批利润') }}
            </div>
            <div class="stat-value" :class="{ negative: (result.profit ?? 0) < 0 }">
              {{ money(result.profit) }}
            </div>
          </el-card>
        </el-col>
        <el-col :xs="12" :sm="8" :md="6">
          <el-card class="stat-card">
            <div class="stat-label">
              {{ t('单批耗时') }}
            </div>
            <div class="stat-value">
              {{ costTime(result.totalTime) }}
            </div>
          </el-card>
        </el-col>
        <el-col :xs="12" :sm="8" :md="6">
          <el-card class="stat-card">
            <div class="stat-label">
              {{ t('单批总成本') }}
            </div>
            <div class="stat-value">
              {{ money(result.totalCost) }}
            </div>
          </el-card>
        </el-col>
        <el-col :xs="12" :sm="8" :md="6">
          <el-card class="stat-card">
            <div class="stat-label">
              {{ t('单批税后收入') }}
            </div>
            <div class="stat-value">
              {{ money(result.income) }}
            </div>
          </el-card>
        </el-col>
        <el-col :xs="12" :sm="8" :md="6">
          <el-card class="stat-card">
            <div class="stat-label">
              {{ t('市场税') }}
            </div>
            <div class="stat-value">
              {{ money(result.tax) }}
            </div>
          </el-card>
        </el-col>
        <el-col :xs="12" :sm="8" :md="6">
          <el-card class="stat-card">
            <div class="stat-label">
              {{ t('每天批次数') }}
            </div>
            <div class="stat-value">
              {{ number(batchesPerDay, 1) }}
            </div>
          </el-card>
        </el-col>
      </el-row>

      <el-card class="mb-4 supplies">
        <template #header>
          <div class="card-head">
            <span>{{ t('备料与可做工时') }}</span>
            <el-button size="small" plain @click="resetLimits()">
              {{ t('清除限制') }}
            </el-button>
          </div>
        </template>
        <div class="toolbar">
          <label>{{ t('可用资金（M）') }}
            <el-input-number v-model="limits.capitalM" :min="0" :controls="false" :placeholder="t('留空不限')" />
          </label>
          <label>{{ t('备用项目日利润（M）') }}
            <el-input-number v-model="limits.standbyM" :min="0" :controls="false" placeholder="0" />
          </label>
          <span>{{ t('满负荷备料费') }} <strong>{{ supply.missing ? '—' : money(supply.costPD) }}</strong></span>
          <span v-if="supply.budgetLimited" class="negative">{{ t('资金不足一天') }}</span>
        </div>
        <div class="supply-summary toolbar">
          <span>{{ t('可做工时') }} <strong>{{ supply.missing ? '—' : supply.fraction ? costTime(86400e9 * supply.fraction) : '0h' }}</strong></span>
          <span>{{ t('受限日利润') }} <strong>{{ money(limitedProfit) }}</strong></span>
          <span v-if="limits.standbyM">{{ t('含备用项目的日利润') }} <strong>{{ money(combinedProfit) }}</strong></span>
          <span v-if="supply.missing" class="negative">{{ t('外购原料缺价，请先补全买价') }}</span>
        </div>
        <el-table :data="shoppingRows" row-key="key" size="small">
          <el-table-column :label="t('外购物品')" min-width="160">
            <template #default="{ row }">
              <div class="item-cell">
                <ItemIcon :hrid="row.hrid" :width="20" :height="20" />
                {{ itemName(row.hrid) }}{{ row.level ? ` +${row.level}` : '' }}{{ row.npc ? ' · NPC' : '' }}
              </div>
            </template>
          </el-table-column>
          <el-table-column :label="t('满负荷日需求')" min-width="120" align="right">
            <template #default="{ row }">
              {{ number(row.perDay, 4) }}
            </template>
          </el-table-column>
          <el-table-column :label="t('成本 / 天')" min-width="110" align="right">
            <template #default="{ row }">
              {{ row.missing ? '—' : money(row.costPD) }}
            </template>
          </el-table-column>
          <el-table-column :label="t('估算日成交量')" min-width="160" align="right">
            <template #default="{ row }">
              <span :class="{ negative: row.volumeDay != null && row.volumeDay < row.perDay }">{{ number(row.volumeDay) }}</span>
              <small v-if="row.volumeDay != null"> · {{ volumeSourceText(row.volumeSamples) }}</small>
            </template>
          </el-table-column>
          <el-table-column :label="t('可购数量')" min-width="150" align="right">
            <template #default="{ row }">
              <el-input-number v-if="row.hrid !== COIN_HRID" v-model="limits.quantities[row.key]" size="small" :aria-label="itemName(row.hrid)" :min="0" :controls="false" :placeholder="t('留空不限')" />
              <span v-else>—</span>
            </template>
          </el-table-column>
          <el-table-column :label="t('预计用量')" min-width="135" align="right">
            <template #default="{ row }">
              <strong :class="{ negative: row.bottleneck }">{{ supply.missing ? '—' : number(row.perDay * supply.fraction, 4) }}</strong>
              <el-tag v-if="row.bottleneck" type="warning" size="small">
                {{ t('限量') }}
              </el-tag>
            </template>
          </el-table-column>
        </el-table>
        <p class="footnote">
          {{ t('同一物品和强化等级，近 24 小时有至少 3 条记录时取小时均值乘 24，否则用最近可用的单小时成交量乘 24。缺失不算零成交。') }}
          {{ t('只统计外购、茶和金币，背包原料不占采购预算。成交量仅供参考，填写可购数量才会限制工时。') }}
        </p>
        <p class="footnote">
          {{ t('一次备料，当天不回款。剩余时间按备用项目日利润等比例折算，未计切换损耗。') }}
        </p>
      </el-card>

      <AttributionPanel v-if="analyzedPlan" :plan="analyzedPlan" :result="result" />
      <RiskPanel v-if="analyzedPlan" :plan="analyzedPlan" :result="result" :limits="limits" :batches="batchesPerDay * supply.fraction" />

      <el-card class="mb-4">
        <template #header>
          <div class="card-head">
            <span>{{ t('售价压力测试') }}</span>
          </div>
        </template>
        <div class="toolbar">
          <span>{{ t('非金币产物估值下跌（%）') }}</span>
          <el-input-number v-model="priceDrop" :min="0" :max="100" :precision="1" :value-on-clear="5" />
          <span>{{ t('调整后日利润') }} <strong :class="{ negative: stressedProfit < 0 }">{{ money(stressedProfit) }}</strong></span>
          <span v-if="breakEven != null && breakEven >= 0">{{ t('保本跌幅') }} {{ percent(breakEven) }}</span>
        </div>
        <p class="footnote">
          {{ t('假设原料成本、工时和税率不变，所有非金币产物（含保留）按相同比例降价。') }}
        </p>
      </el-card>

      <el-card class="mb-4">
        <template #header>
          <div class="card-head">
            <span>{{ t('最终叶子与产能') }}</span>
            <span class="hint">{{ t('同一物品和强化等级，近 24 小时有至少 3 条记录时取小时均值乘 24，否则用最近可用的单小时成交量乘 24。缺失不算零成交。') }}</span>
          </div>
        </template>
        <el-table :data="leafRows" size="small" style="width: 100%">
          <el-table-column :label="t('产物')" min-width="180">
            <template #default="{ row }">
              <div class="item-cell">
                <ItemIcon :hrid="row.hrid" :width="22" :height="22" />
                <span>{{ row.name }}<template v-if="row.level"> +{{ row.level }}</template></span>
                <el-tag v-if="row.keep" size="small" type="info">
                  {{ t('保留') }}
                </el-tag>
              </div>
            </template>
          </el-table-column>
          <el-table-column :label="t('单批产出')" align="right" min-width="110">
            <template #default="{ row }">
              {{ number(row.perBatch, 3) }}
            </template>
          </el-table-column>
          <el-table-column :label="t('日产出（理论）')" align="right" min-width="130">
            <template #default="{ row }">
              {{ number(row.perDay, 1) }}
            </template>
          </el-table-column>
          <el-table-column :label="t('成交量样本')" align="center" min-width="140">
            <template #default="{ row }">
              {{ volumeSourceText(row.volumeSamples) }}
            </template>
          </el-table-column>
          <el-table-column :label="t('估算日成交量')" align="right" min-width="150">
            <template #default="{ row }">
              {{ row.volumeDay == null ? '—' : number(row.volumeDay, 0) }}
            </template>
          </el-table-column>
          <el-table-column :label="t('占成交量')" align="right" min-width="110">
            <template #default="{ row }">
              {{ row.coverage == null ? '—' : percent(row.coverage) }}
            </template>
          </el-table-column>
          <el-table-column :label="t('产能判断')" width="140">
            <template #default="{ row }">
              <el-tag :type="leafTagType(row)" size="small">
                {{ leafTagText(row) }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column :label="t('日收入或保留估值')" align="right" min-width="130">
            <template #default="{ row }">
              {{ money(row.revenueDay) }}
            </template>
          </el-table-column>
        </el-table>
      </el-card>

      <el-card>
        <template #header>
          <div class="card-head">
            <span>{{ t('怎么看这张表') }}</span>
          </div>
        </template>
        <ol class="guide">
          <li>{{ t('单做亏损的步骤仍可能让整条路线盈利。比较时请同时看时间占比、少付的买入价差和省下的卖出税。') }}</li>
          <li>{{ t('最终叶子看「占成交量」：超过 30% 就要小心，超过 100% 说明理论日利润卖不出去。') }}</li>
          <li>{{ t('日利润是「叶子税后收入 − 外部投入」，没有把中间品库存占用算进分母；要做资金回报率，需要另加中间品占用。') }}</li>
        </ol>
      </el-card>
    </template>
  </div>
</template>

<style lang="scss" scoped>
.supplies .el-input-number {
  width: 125px;
}
.supply-summary {
  margin: 12px 0;
  gap: 12px 24px;
  strong {
    color: var(--el-color-primary);
  }
}
.checkup-page {
  max-width: 1500px;
}

.page-head {
  margin-bottom: 16px;
}

.page-head h1 {
  margin: 0 0 8px;
  font-size: 26px;
}

.sub-title {
  margin: 0;
  color: var(--el-text-color-secondary);
  line-height: 1.7;
}

.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.plan-select {
  width: 320px;
}

.code-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-top: 12px;
}

.code-row :deep(.el-textarea) {
  flex: 1;
}

.mb-4 {
  margin-bottom: 16px;
}

.mt-3 {
  margin-top: 12px;
}

.stat-card {
  height: 100%;
}

.stat-label {
  color: var(--el-text-color-secondary);
  font-size: 13px;
}

.stat-value {
  margin-top: 6px;
  font-size: 22px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.negative {
  color: var(--el-color-danger);
}

.card-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-weight: 600;
}

.hint {
  color: var(--el-text-color-secondary);
  font-size: 12px;
  font-weight: 400;
}

.item-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}

.footnote {
  padding-top: 10px;
  color: var(--el-text-color-secondary);
  font-size: 12px;
  line-height: 1.8;
}

.guide {
  padding-left: 20px;
  margin: 0;
  color: var(--el-text-color-regular);
  line-height: 1.9;
}
</style>
