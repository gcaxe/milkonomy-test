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
import { encodePlanCode } from "../utils/planCode"
import { evaluateMatch } from "../utils/recommend"
import TimeSharePanel from "./TimeSharePanel.vue"

const props = defineProps<{ row: Match, mode: TaxMode }>()
const { t } = useI18n()
const router = useRouter()
const store = useMultistepRecommendStore()
const detail = computed(() => evaluateMatch(props.row, props.mode))
const outputs = computed(() => dailyOutputs(detail.value.plan, detail.value.result))
const codes = ref<string[]>([])
const failed = ref(false)
const labels = ["税前配方码", "税后配方码"]

watch(detail, async ({ plan }, _, onCleanup) => {
  let active = true
  onCleanup(() => {
    active = false
  })
  codes.value = []
  failed.value = false
  try {
    const other = evaluateMatch(props.row, props.mode === "pre" ? "post" : "pre").plan
    const plans = props.mode === "pre" ? [plan, other] : [other, plan]
    const values = await Promise.all(plans.map(encodePlanCode))
    if (active) codes.value = values
  } catch {
    if (active) failed.value = true
  }
}, { immediate: true })

function checkup() {
  const plan = detail.value.plan
  store.checkupPlan = { ...plan, name: getTrans(getItemDetailOf(props.row.finalItem).name) }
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
      <span>{{ t('中间品省税 / 天') }} {{ Format.money(row.savedTaxPD) }}</span>
      <el-button size="small" type="primary" plain @click="checkup">
        {{ t('多步路线体检') }}
      </el-button>
    </div>
    <div class="overview">
      <strong>{{ t('主要产物日收入或估值') }}</strong>
      <span v-for="item in outputs.slice(0, 5)" :key="item.hrid">
        {{ getTrans(getItemDetailOf(item.hrid).name) }} {{ Format.money(item.revenueDay) }}
      </span>
    </div>
    <div class="overview">
      <small>{{ t('省税按链内自用数量和卖价估算，已计入路线收益，不可重复相加。') }}</small>
    </div>
    <TimeSharePanel :steps="detail.result.steps" />
    <div v-if="failed">
      {{ t('生成配方码失败') }}
    </div>
    <div v-else-if="!codes.length">
      {{ t('正在生成配方码') }}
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
