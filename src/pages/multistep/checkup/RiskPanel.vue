<script setup lang="ts">
import type { MultistepPlan } from "../types"
import type { BalanceResult } from "../utils/balance"
import type { Simulation } from "../utils/riskStats"
import type { SupplyLimits } from "../utils/supplies"
import { money, percent } from "@@/utils/format"
import { computed, onBeforeUnmount, onDeactivated, ref, shallowRef, watch } from "vue"
import { getItemDetailOf } from "@/common/apis/game"
import { getTrans } from "@/locales"
import { prepareRisk } from "../utils/riskPlan"
import { intervalCheck, simulateRisk } from "../utils/riskStats"

const props = defineProps<{ result: BalanceResult, plan: MultistepPlan, limits: SupplyLimits, batches: number }>()
const { t } = useI18n()
const target = ref(90)
const tolerance = ref(20)
const sameDay = ref(false)
const custom = ref<number>()
const simulation = shallowRef<Simulation>()
const progress = ref<number>()
const error = ref("")
let controller: AbortController | undefined
function label(hrid: string) {
  return getTrans(getItemDetailOf(hrid)?.name ?? hrid)
}
function explain(e: unknown) {
  if (e instanceof Error && e.message === "price") return t("存在缺价的外购物品或产物，请补全报价再模拟。")
  if (e instanceof Error && e.message === "gather") return t("暂不模拟自行采集的路线。")
  return t("当前连线、数量或配方暂不支持模拟。")
}
const model = computed(() => {
  try {
    return { ...prepareRisk(props.plan, props.result, props.limits), error: "" }
  } catch (e) {
    return { unit: 1, error: explain(e), sample: null }
  }
})
const suggested = computed(() => {
  const available = (props.result.driver?.count ?? 0) * props.batches
  return Math.floor(available / model.value.unit + 1e-9) * model.value.unit
})
const quantity = computed(() => custom.value ?? suggested.value)
const valid = computed(() => Number.isSafeInteger(quantity.value / model.value.unit) && quantity.value > 0)
function cancel() {
  controller?.abort()
  progress.value = undefined
}
function reset() {
  cancel()
  simulation.value = undefined
  error.value = ""
}
watch(() => props.plan, () => {
  custom.value = undefined
})
watch([model, quantity], reset, { flush: "sync" })
onBeforeUnmount(cancel)
onDeactivated(cancel)

async function run() {
  const { sample } = model.value
  if (!sample || !valid.value || progress.value != null) return
  reset()
  controller = new AbortController()
  const { signal } = controller
  const n = quantity.value
  progress.value = 0
  try {
    await new Promise(resolve => setTimeout(resolve, 20))
    const stats = await simulateRisk(r => sample(n, r), 10000, signal, fraction => progress.value = Math.floor(fraction * 100))
    if (!signal.aborted) simulation.value = stats
  } catch (e) {
    if (!signal.aborted) error.value = explain(e)
  } finally {
    if (!signal.aborted) progress.value = undefined
  }
}

const checks = computed(() => {
  const s = simulation.value
  const capital = props.limits.capitalM == null ? Infinity : props.limits.capitalM * 1e6
  const maxHours = sameDay.value ? 24 : Infinity
  // 先展示可选区间，模拟完成后才计算覆盖率和达标资金。未模拟和零收益分开显示。
  return [1, 2, 3, null].map((k) => {
    const name = k == null ? `±${tolerance.value}%` : `±${k}σ`
    if (!s || !target.value || !tolerance.value) return { name, stats: null }
    const width = k == null ? Math.abs(s.mean) * tolerance.value / 100 : k * s.sigma
    return { name, stats: intervalCheck(s, width, target.value / 100, capital, maxHours) }
  })
})
const summary = computed(() => {
  const s = simulation.value
  if (!s) return null
  const profit = s.validation.map(o => o.profit).sort((a, b) => a - b)
  return {
    loss: profit.filter(p => p < 0).length / profit.length,
    low: profit[Math.ceil(profit.length * 0.025) - 1],
    high: profit[Math.ceil(profit.length * 0.975) - 1],
    stocked: s.validation.filter(o => o.stocked).length / profit.length,
    day: s.validation.filter(o => o.hours <= 24).length / profit.length
  }
})
</script>

<template>
  <el-card class="risk-panel">
    <template #header>
      <div class="line">
        <strong>{{ t('利润方差与资金区间') }}</strong>
        <span class="note">{{ t('按起始数量模拟整批，不含备用项目。') }}</span>
      </div>
    </template>
    <div v-if="model.error" class="note">
      {{ model.error }}
    </div>
    <template v-else>
      <div class="line controls">
        <label>{{ t('起始数量') }} · {{ label(result.driver!.hrid) }}
          <el-input-number :model-value="quantity" :min="0" :step="model.unit" :precision="0" :controls="false" @change="v => custom = v ?? undefined" />
        </label>
        <el-button plain @click="custom = undefined">
          {{ t('按可做工时') }}
        </el-button>
        <el-button v-if="progress != null" @click="cancel">
          {{ t('取消') }} · {{ progress }}%
        </el-button>
        <el-button v-else type="primary" :disabled="!valid" @click="run">
          {{ t('模拟整批收益') }}
        </el-button>
      </div>
      <p v-if="!valid" class="warning">
        {{ t('请输入 {0} 的正整数倍。', [model.unit]) }}
      </p>
      <p v-if="error" class="warning">
        {{ error }}
      </p>
    </template>
    <div class="metrics">
      <div>{{ t('整批期望利润') }}<strong>{{ simulation ? money(simulation.mean) : '—' }}</strong></div>
      <div>{{ t('利润标准差 σ') }}<strong>{{ simulation ? money(simulation.sigma) : '—' }}</strong></div>
      <div>{{ t('利润方差（M²）') }}<strong>{{ simulation ? Number((simulation.variance / 1e12).toPrecision(4)) : '—' }}</strong></div>
      <div>{{ t('整批亏损概率') }}<strong :class="{ warning: summary && summary.loss > 0 }">{{ summary ? percent(summary.loss) : '—' }}</strong></div>
      <div>{{ t('平均备料费') }}<strong>{{ simulation ? money(simulation.meanCash) : '—' }}</strong></div>
      <div>{{ t('平均工时') }}<strong>{{ simulation ? `${Number(simulation.meanHours.toPrecision(4))} h` : '—' }}</strong></div>
    </div>
    <div class="line">
      <span>{{ t('利润中间 95%') }} <b>{{ summary ? `${money(summary.low)} ～ ${money(summary.high)}` : '—' }}</b></span>
      <span>{{ t('货量够用') }} <b>{{ summary ? percent(summary.stocked) : '—' }}</b></span>
      <span>{{ t('一天内做完') }} <b>{{ summary ? percent(summary.day) : '—' }}</b></span>
    </div>
    <div class="line controls">
      <label>{{ t('目标达标率（%）') }}
        <el-input-number v-model="target" :min="1" :max="99.9" :precision="1" :value-on-clear="90" controls-position="right" />
      </label>
      <label>{{ t('相对误差（±%）') }}
        <el-input-number v-model="tolerance" :min="0.1" :precision="1" :value-on-clear="20" controls-position="right" />
      </label>
      <el-checkbox v-model="sameDay">
        {{ t('达标须在 24 小时内做完') }}
      </el-checkbox>
    </div>
    <p class="note">
      {{ t('达标要求利润在区间内、货量够用且备料费不超预算。当前达标率沿用上方资金，留空视为不限。') }}
      <span v-if="sameDay">{{ t('超时批次计为未达标。区间覆盖率仍只看利润。') }}</span>
    </p>
    <div class="bands">
      <section v-for="{ name, stats: c } in checks" :key="name" class="band">
        <strong>{{ name }}</strong>
        <div>{{ c ? `${money(c.lower)} ～ ${money(c.upper)}` : '—' }}</div>
        <div class="pair">
          {{ t('区间覆盖率') }}<b>{{ c ? percent(c.coverage) : '—' }}</b>
        </div>
        <el-progress v-if="c" :percentage="100 * c.coverage" :show-text="false" />
        <div class="pair">
          {{ t('当前达标率') }}<b>{{ c ? percent(c.current) : '—' }}</b>
        </div>
        <div class="fund">
          {{ t('估算所需资金') }}
          <strong>{{ c ? (c.required != null ? c.required.toLocaleString() : t('目标未达到')) : '—' }}</strong>
        </div>
        <small v-if="c && !c.checked">{{ t('估算样本中，即使资金不限也只有 {0} 达标。', [percent(c.ceiling)]) }}</small>
        <template v-else>
          <div class="pair">
            {{ t('复验达标率') }}
            <b :class="{ warning: c?.checked && !c.checked.met }">{{ c?.checked ? percent(c.checked.rate) : '—' }}</b>
          </div>
          <small>95% CI · {{ c?.checked ? c.checked.range.map(v => percent(v)).join(' ～ ') : '—' }}</small>
        </template>
        <details v-if="c && simulation && c.current < 1" class="failures">
          <summary>{{ t('当前未达标原因') }}</summary>
          <small>{{ t('复验共 {0} 批，按下列顺序每批只计首个原因。', [simulation.validation.length.toLocaleString()]) }}</small>
          <div class="pair">
            {{ t('利润超出区间') }}<b>{{ c.failures.outside.toLocaleString() }}</b>
          </div>
          <div class="pair">
            {{ t('货量不足') }}<b>{{ c.failures.shortage.toLocaleString() }}</b>
          </div>
          <div v-if="sameDay" class="pair">
            {{ t('超过 24 小时') }}<b>{{ c.failures.overtime.toLocaleString() }}</b>
          </div>
          <div class="pair">
            {{ t('备料费超预算') }}<b>{{ c.failures.overBudget.toLocaleString() }}</b>
          </div>
        </details>
      </section>
    </div>
    <p class="note">
      {{ t('增加投入不一定提高 ±kσ 覆盖率。比较批量时，可看利润偏离期望绝对值的比例。') }}
    </p>
    <details open>
      <summary>{{ t('各步未开工概率与方差贡献') }}</summary>
      <div v-for="(step, i) in result.steps" :key="step.funcId" class="line detail">
        <b>{{ label(step.mainHrid) }} · {{ step.actionLabel }}</b>
        <span>{{ t('未开工') }} {{ simulation ? percent(simulation.idle[i]) : '—' }}</span>
        <span>{{ t('方差贡献') }} {{ simulation?.variance ? percent(simulation.contribution[i] / simulation.variance) : '—' }}</span>
      </div>
      <p class="note">
        {{ t('按各步对外净收支与总利润的协方差分摊。负值表示抵消部分波动，内部转移不重复计价。') }}
      </p>
    </details>
    <details class="note">
      <summary>{{ t('模拟方法与限制') }}</summary>
      <p>{{ t('先模拟 1 万批估算均值、样本方差和达标资金，再用另 1 万批复验。95% CI 只表示复验比例的抽样误差。极稀有事件可能未抽到。') }}</p>
      <p>{{ t('转化主产物互斥，同物返还继续做，成功才扣催化剂。精华、稀有掉落、整次节料及双倍产出分别独立判定。强化按逐级成功、祝福和保护回退模拟。') }}</p>
      <p>{{ t('按当前价和蓝图出售方式计价，备料资金按总外购支出估算，允许按需补货，不滚动回款。工时与茶按平均效率折算，未计余料价值、价格波动和切换损耗。') }}</p>
    </details>
  </el-card>
</template>

<style lang="scss" scoped>
.risk-panel {
  margin-bottom: 16px;
  line-height: 1.65;
  font-size: 14px;
  .line,
  .pair,
  label {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px 16px;
  }
  .line {
    margin: 0;
  }
  .pair {
    margin-top: 8px;
    justify-content: space-between;
  }
  .controls {
    margin: 12px 0;
    .el-input-number {
      width: 128px;
    }
    .el-button {
      margin: 0;
    }
  }
  .metrics,
  .bands {
    display: grid;
    gap: 12px;
    margin: 14px 0;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 148px), 1fr));
  }
  .bands {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr));
  }
  .metrics div,
  .band {
    border-radius: 6px;
    padding: 12px;
    background-color: var(--el-fill-color-light);
  }
  .metrics strong,
  .fund strong {
    display: block;
    font-size: 18px;
    overflow-wrap: anywhere;
  }
  .band > strong,
  .fund strong {
    color: var(--el-color-primary);
  }
  .fund,
  .detail {
    margin-top: 12px;
    padding-top: 8px;
    border-top: 1px solid var(--el-border-color);
  }
  .note,
  small {
    color: var(--el-text-color-regular);
    font-size: 13px;
  }
  .failures {
    summary {
      margin-top: 12px;
    }
    .pair {
      margin-top: 4px;
    }
  }
  .warning {
    color: var(--el-color-danger);
  }
  summary {
    margin-top: 12px;
    cursor: pointer;
    color: var(--el-color-primary);
  }
}
</style>
