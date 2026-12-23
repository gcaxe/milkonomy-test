<script setup lang="ts">
import type { MultistepPlan } from "../types"
import type { BalanceResult } from "../utils/balance"
import ItemIcon from "@@/components/ItemIcon/index.vue"
import { costTime, money, number, percent } from "@@/utils/format"
import { computed } from "vue"
import { getItemDetailOf } from "@/common/apis/game"
import { getTrans } from "@/locales"
import { attributePlan } from "./planAttribution"

const props = defineProps<{ result: BalanceResult, plan: MultistepPlan }>()
const { t } = useI18n()
const report = computed(() => attributePlan(props.plan, props.result))
const total = computed(() => report.value.total)
const sides = ["input", "output"] as const
function label(hrid: string, level = 0) {
  const name = getTrans(getItemDetailOf(hrid)?.name ?? hrid)
  return level ? `${name} +${level}` : name
}
function share(value: number) {
  if (value > 0 && value < 0.00001) return "<0.001%"
  return percent(value, value < 0.01 ? 3 : 1)
}
function change(value: number) {
  return (value > 0 ? "+" : "") + money(value)
}
</script>

<template>
  <el-card class="attribution">
    <template #header>
      <div class="heading">
        <strong>{{ t('分步归因') }}</strong>
        <span>{{ t('按各步在整条路线中的工时折算，每天按 24 小时计算。') }}</span>
      </div>
    </template>
    <p class="note">
      {{ t('单做按左买、右卖扣税。核心原料接上游时按右买，核心产物接下游时按右卖免税。只调整实际自用量。') }}
    </p>
    <article v-for="row in report.rows" :key="row.funcId" class="step">
      <div class="identity">
        <strong>
          <ItemIcon :hrid="row.mainHrid" :width="22" :height="22" />
          {{ label(row.mainHrid) }}
        </strong>
        <span>{{ row.actionLabel }} · {{ t('时间占比') }} {{ share(row.share) }}</span>
        <small>{{ t('每批 {0} 次', [number(row.actions, 3)]) }} · {{ costTime(row.batchTime) }}</small>
      </div>
      <template v-if="row.attribution">
        <div class="amount base">
          <span>{{ t('单做基准 / 天') }}</span>
          <strong :class="{ negative: row.attribution.base < 0 }">{{ money(row.attribution.base) }}</strong>
          <small v-if="row.share">{{ t('单做 24h') }} {{ money(row.attribution.base / row.share) }}</small>
        </div>
        <div v-for="side in sides" :key="side" class="core">
          <span>{{ side === 'input' ? t('核心原料') : t('核心产物') }}</span>
          <template v-if="row.attribution[side]">
            <b>{{ label(row.attribution[side].hrid, row.attribution[side].level) }} · {{ share(row.attribution[side].share) }}</b>
            <template v-if="row.attribution[side].linked > 0">
              <span :class="row.attribution[side].gain < 0 ? 'negative' : 'saving'">
                {{ side === 'input' ? t('右买价差') : t('右卖免税') }} {{ change(row.attribution[side].gain) }}
              </span>
              <small>{{ t('每日自用') }} {{ number(row.attribution[side].linked, 4) }} / {{ number(row.attribution[side].quantity, 4) }}</small>
            </template>
            <small v-else>{{ t('无内部交付') }}</small>
          </template>
          <b v-else>—</b>
        </div>
        <div class="amount result">
          <span>{{ t('归因贡献 / 天') }}</span>
          <strong :class="{ negative: row.attribution.adjusted < 0 }">{{ money(row.attribution.adjusted) }}</strong>
          <small v-if="row.attribution.base < 0 && row.attribution.adjusted >= 0" class="saving">{{ t('自用后扭亏') }}</small>
        </div>
      </template>
      <div v-else class="missing">
        <span>{{ t('缺少报价，无法比较') }}</span>
        <span v-for="q in row.missing" :key="`${q.hrid}@${q.level}:${q.side}`">
          {{ label(q.hrid, q.level) }} · {{ q.side === 'ask' ? t('左价') : t('右价') }}
        </span>
      </div>
    </article>
    <div v-if="total" class="totals">
      <span>{{ t('单做基准合计') }} <b>{{ money(total.base) }}</b></span>
      <span>{{ t('核心原料价差') }} <b>{{ change(total.inputGain) }}</b></span>
      <span>{{ t('核心产物省税') }} <b>{{ change(total.outputGain) }}</b></span>
      <span>{{ t('归因贡献合计') }} <b>{{ money(total.adjusted) }}</b></span>
      <span v-if="total.otherLinks">{{ t('非核心连线') }} <b>{{ change(total.otherLinks) }}</b></span>
      <span v-if="total.retainedTax">{{ t('保留产物未扣税') }} <b>{{ change(total.retainedTax) }}</b></span>
      <span v-if="total.difference">{{ t('其他结算差额') }} <b>{{ change(total.difference) }}</b></span>
      <span>{{ t('整链日利润') }} <b>{{ money(result.dailyProfit!) }}</b></span>
    </div>
    <p v-else class="missing">
      {{ t('部分步骤缺少报价，暂停汇总。可补全手动价后再比较。') }}
    </p>
    <details>
      <summary>{{ t('核心物品和归因贡献怎么算？') }}</summary>
      <p>{{ t('原料按用量乘左价、产物按期望产量乘右价分别排名。同物同级先合并，取价值占比第一名。茶和金币等自动开销只计成本，点金所得金币免税。手动报价优先。') }}</p>
      <p>{{ t('归因贡献等于单做基准加核心原料价差和核心产物省税。非核心连线和保留产物未扣的税单列。背包、采集或报价设置等差异列入其他结算差额。') }}</p>
    </details>
  </el-card>
</template>

<style lang="scss" scoped>
.attribution {
  margin-bottom: 16px;
  font-variant-numeric: tabular-nums;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.heading,
.totals,
.identity strong {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 16px;
}
.identity strong {
  gap: 6px;
}
.heading span,
.note,
small,
.amount span,
.core > span:first-child,
details {
  color: var(--el-text-color-secondary);
  font-size: 13px;
}
.note {
  margin: 0 0 12px;
}
.step {
  display: grid;
  grid-template-columns: 1.3fr 1fr 1.3fr 1.3fr 1fr;
  gap: 10px 16px;
  padding: 14px 0;
  border-top: 1px solid var(--el-border-color-lighter);
}
.step > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.amount strong {
  font-size: 18px;
}
.negative,
.missing {
  color: var(--el-color-danger);
}
.saving {
  color: var(--el-color-success);
}
.missing {
  grid-column: 2 / -1;
}
.totals {
  padding: 12px;
  background: var(--el-fill-color-light);
  border-radius: 6px;
}
.totals span:last-child {
  color: var(--el-color-primary);
}
details {
  margin-top: 12px;
}
summary {
  cursor: pointer;
}
@media (max-width: 960px) {
  .step {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .identity,
  .missing {
    grid-column: 1 / -1;
  }
  .result {
    grid-area: 2 / 2;
  }
}
</style>
