<script lang="ts" setup>
import type { Match, TaxMode } from "../utils/routeSearch"
import * as Format from "@@/utils/format"
import { ElMessage } from "element-plus"
import { computed, ref, watch } from "vue"
import { useRouter } from "vue-router"
import { getItemDetailOf } from "@/common/apis/game"
import { getTrans } from "@/locales"
import { useMultistepRecommendStore } from "@/pinia/stores/multistep"
import { dailyOutputs } from "../utils/outputs"
import { encodeRouteCode } from "../utils/planCode"
import { evaluateMatch } from "../utils/recommend"
import { compareProcessing } from "../utils/routeSearch"
import { planSupplies, purchaseKey, purchaseLimits } from "../utils/supplies"
import RouteVolume from "./RouteVolume.vue"
import TimeSharePanel from "./TimeSharePanel.vue"

const props = defineProps<{ row: Match, mode: TaxMode, constrained: boolean, standbyProfit?: number }>()
const { t } = useI18n()
const router = useRouter()
const store = useMultistepRecommendStore()
const detail = computed(() => evaluateMatch(props.row, props.mode))
const outputs = computed(() => dailyOutputs(detail.value.plan, detail.value.result))
const enhance = computed(() => props.row.route[0].step.enhance)
const comparison = computed(() => compareProcessing(props.row, props.mode))
function dailyProfit(value: number | null) {
  return value == null ? "—" : Format.money(value)
}
function actionLabel(index: number) {
  return detail.value.result.steps.find(s => s.funcId === `f${index}`)?.actionLabel
}
const codes = ref<string[]>([])
const failed = ref(false)
const labels = ["税前配方码", "税后配方码"]

watch(detail, async (_detail, _, onCleanup) => {
  let active = true
  onCleanup(() => {
    active = false
  })
  codes.value = []
  failed.value = false
  try {
    const values = await Promise.all([encodeRouteCode(props.row, "pre"), encodeRouteCode(props.row, "post")])
    if (active) codes.value = values
  } catch {
    if (active) failed.value = true
  }
}, { immediate: true })

function currentLimits() {
  return {
    capitalM: store.filters.capitalM,
    standbyM: props.standbyProfit ? props.standbyProfit / 1e6 : undefined,
    quantities: Object.fromEntries(purchaseLimits(store.filters).map(([hrid, count]) => [purchaseKey(hrid), count]))
  }
}

const supply = computed(() => {
  const { purchases, totalTime } = detail.value.result
  const limits = currentLimits()
  const { items, limiting, budgetLimited } = planSupplies(purchases, 86400e9 / totalTime, limits)
  return { budgetLimited, purchases: items, items: items.filter(i => limiting.includes(i.key)).map(i => ({ ...i, available: limits.quantities[i.key] })) }
})

function checkup() {
  const plan = detail.value.plan
  store.checkupPlan = {
    plan: { ...plan, name: getTrans(getItemDetailOf(props.row.finalItem).name) + (enhance.value ? ` +${enhance.value.enhanceLevel}` : "") },
    limits: currentLimits()
  }
  router.push({ name: "MultistepCheckup" })
}

async function copyCode(code: string) {
  try {
    await navigator.clipboard.writeText(code)
    ElMessage.success(t("已复制配方码"))
  } catch {
    ElMessage.error(t("复制失败"))
  }
}
</script>

<template>
  <div class="details">
    <div class="overview">
      <span>{{ t('税前日利润') }} {{ Format.money(row.profitPD + (mode === 'post' ? row.taxPD : 0)) }}</span>
      <span>{{ t('市场税 / 天') }} {{ Format.money(row.taxPD) }}</span>
      <span>{{ t('税后日利润') }} {{ Format.money(row.profitPD - (mode === 'pre' ? row.taxPD : 0)) }}</span>
      <span v-if="mode === 'post'">{{ t('中间品省税 / 天') }} {{ Format.money(row.savedTaxPD) }}</span>
      <el-button size="small" type="primary" plain @click="checkup">
        {{ t('多步路线体检') }}
      </el-button>
    </div>
    <div v-if="constrained" class="overview compare limited-compare">
      <strong>{{ t('受限对照') }} · {{ mode === 'post' ? t('税后') : t('税前') }}</strong>
      <span>{{ standbyProfit ? t('整链加备用项目') : t('整链日利润') }} {{ Format.money(row.combinedProfitPD) }}（{{ Format.costTime(row.hours * 3600e9) }}）</span>
      <span>{{ standbyProfit ? t('目标末步加备用项目') : t('只做目标末步') }} {{ dailyProfit(row.direct?.combinedProfitPD ?? null) }}<template v-if="row.direct">（{{ row.direct.hours ? Format.costTime(row.direct.hours * 3600e9) : '0h' }}）</template></span>
      <span>{{ t('整链日利润差额') }}
        <strong :class="{ loss: (row.advantagePD ?? 0) < 0 }">{{ (row.advantagePD ?? 0) > 0 ? '+' : '' }}{{ dailyProfit(row.advantagePD) }}</strong>
      </span>
      <span v-if="supply.budgetLimited">{{ t('资金不足一天') }}</span>
      <span v-for="item in supply.items" :key="item.key" class="limiting-item">
        {{ getTrans(getItemDetailOf(item.hrid).name) }} · {{ t('可购数量') }} {{ item.available }} / {{ t('满负荷日需求') }} {{ Format.number(item.perDay, 4) }}
      </span>
      <template v-if="standbyProfit">
        <span>{{ t('比全天做备用项目') }}
          <strong :class="{ loss: row.combinedProfitPD < standbyProfit }">{{ row.combinedProfitPD > standbyProfit ? '+' : '' }}{{ Format.money(row.combinedProfitPD - standbyProfit) }}</strong>
        </span>
        <small>{{ t('括号内是主项目工时，两种方案分别用备用项目补足剩余时间。') }}</small>
      </template>
      <small v-else>{{ t('整链和单做按各自的采购需求计算可做工时，剩余时间不计收益。') }}</small>
    </div>
    <div class="overview compare">
      <strong>{{ t('满负荷对照') }} · {{ mode === 'post' ? t('税后') : t('税前') }}</strong>
      <span>{{ t('只做目标末步') }}（{{ getTrans(getItemDetailOf(row.route[0].step.mainItemHrid).name) }} · {{ actionLabel(0) }}）{{ dailyProfit(comparison.direct) }}</span>
      <span>{{ t('整链日利润差额') }}
        <strong :class="{ loss: (comparison.difference ?? 0) < 0 }">{{ (comparison.difference ?? 0) > 0 ? '+' : '' }}{{ dailyProfit(comparison.difference) }}</strong>
      </span>
    </div>
    <div class="overview">
      <span>{{ t('起始物品日需求') }} {{ getTrans(getItemDetailOf(row.startItem).name) }} × {{ Format.number(row.startPD, 3) }}</span>
      <span v-if="enhance && enhance.protectLevel < enhance.enhanceLevel">{{ t('保护材料') }} {{ getTrans(getItemDetailOf(enhance.protectionHrid).name) }} · {{ t('起保等级') }} +{{ enhance.protectLevel }}</span>
    </div>
    <div class="overview">
      <strong>{{ t('主要产物日收入或估值') }}</strong>
      <span v-for="item in outputs.slice(0, 5)" :key="item.hrid + item.level">
        {{ getTrans(getItemDetailOf(item.hrid).name) }}<template v-if="item.level"> +{{ item.level }}</template> {{ Format.money(item.revenueDay) }}
      </span>
    </div>
    <RouteVolume :purchases="supply.purchases" :outputs="outputs" :hours="row.hours" />
    <el-table class="mt-3" :data="comparison.links" size="small">
      <el-table-column :label="t('中间品')" min-width="160">
        <template #default="{ row: link }">
          {{ getTrans(getItemDetailOf(link.hrid).name) }}
        </template>
      </el-table-column>
      <el-table-column :label="t('加工流向')" min-width="220">
        <template #default="{ row: link }">
          {{ actionLabel(link.producer) }} → {{ actionLabel(link.consumer) }}
        </template>
      </el-table-column>
      <el-table-column :label="t('每日自用')" align="right" min-width="110">
        <template #default="{ row: link }">
          {{ Format.number(link.perDay, 4) }}
        </template>
      </el-table-column>
      <el-table-column :label="t('买卖价差 / 天')" align="right" min-width="130">
        <template #default="{ row: link }">
          {{ link.spread == null ? '—' : Format.money(link.spread) }}
        </template>
      </el-table-column>
      <el-table-column v-if="mode === 'post'" :label="t('中间品省税 / 天')" align="right" min-width="130">
        <template #default="{ row: link }">
          {{ Format.money(link.savedTax) }}
        </template>
      </el-table-column>
    </el-table>
    <div class="overview">
      <template v-if="comparison.separate != null">
        <span>{{ t('按原工时分开交易') }} {{ dailyProfit(comparison.separate) }}</span>
        <span>{{ t('买卖价差 / 天') }} {{ dailyProfit(comparison.spread) }}</span>
        <span v-if="mode === 'post'">{{ t('中间品省税 / 天') }} {{ Format.money(comparison.savedTax) }}</span>
        <strong>{{ t('整链日利润') }} {{ Format.money(row.profitPD) }}</strong>
      </template>
      <small v-else>{{ t('中间品缺少报价，无法完整比较单做收益。') }}</small>
    </div>
    <div class="overview">
      <small>{{ t('单做按该步骤做满一天估算。分开交易按原工时占比买卖中间品，整链已计入价差和适用的省税额。') }}</small>
    </div>
    <TimeSharePanel :steps="detail.result.steps" :solo="comparison.daily" />
    <div v-if="failed">
      {{ t('生成配方码失败') }}
    </div>
    <div v-else-if="!codes.length">
      {{ t('正在生成配方码') }}
    </div>
    <div v-else class="overview">
      <small>{{ t('分享短码后，其他玩家可在蓝图或体检中按自己的装配和行情重算。资金和限购需另填。') }}</small>
    </div>
    <div v-for="(code, i) in codes" :key="i" class="code-row">
      <span>{{ t(labels[i]) }}</span>
      <el-input :model-value="code" readonly size="small" style="flex: 1" />
      <el-button size="small" @click="copyCode(code)">
        {{ t('复制') }}
      </el-button>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.details {
  padding: 8px 16px;
}
.compare {
  background: var(--el-fill-color-light);
  padding: 10px 12px;
  border-radius: 4px;
  .loss {
    color: var(--el-color-danger);
  }
}
.overview,
.code-row {
  display: flex;
  align-items: center;
  gap: 10px 22px;
  margin-top: 12px;
}
.overview {
  flex-wrap: wrap;
}
</style>
