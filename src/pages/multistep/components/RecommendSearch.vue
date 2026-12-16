<script setup lang="ts">
import type { SearchProgress, TaxMode } from "../utils/routeSearch"
import { ElMessage } from "element-plus"
import { computed, onBeforeUnmount, onDeactivated, ref, watch } from "vue"
import { useRouter } from "vue-router"
import { usePriceStatus } from "@/common/composables/usePriceStatus"
import { pinyinOf } from "@/common/utils/pinyin"
import { getTrans } from "@/locales"
import ActionConfig from "@/pages/dashboard/components/ActionConfig.vue"
import GameInfo from "@/pages/dashboard/components/GameInfo.vue"
import PriceStatusSelect from "@/pages/dashboard/components/PriceStatusSelect.vue"
import { useGameStore } from "@/pinia/stores/game"
import { EXCLUDE_KEY, useMultistepRecommendStore } from "@/pinia/stores/multistep"
import { usePlayerStore } from "@/pinia/stores/player"
import { usePriceStore } from "@/pinia/stores/price"
import { getTradableItemOptions } from "../utils/items"
import { searchChains } from "../utils/recommend"
import { RESULT_LIMIT } from "../utils/routeSearch"
import ExcludeItemsPanel from "./ExcludeItemsPanel.vue"
import RecommendTable from "./RecommendTable.vue"

const props = defineProps<{ mode: TaxMode }>()
const { t } = useI18n()
const router = useRouter()
const game = useGameStore()
const player = usePlayerStore()
const prices = usePriceStore()
const store = useMultistepRecommendStore()
const f = store.filters
const onPriceStatusChange = usePriceStatus("recommend-pre-price-status")
const ready = computed(() => !!game.gameData && !!game.marketData)
const computing = ref(false)
const progress = ref<SearchProgress>({ searched: 0, pre: 0, post: 0 })
const elapsed = ref(0)
const query = ref("")
const materialQuery = ref("")
const products = computed(() => {
  const items = getTradableItemOptions()
  const coin = game.gameData?.itemDetailMap["/items/coin"]
  if (coin && !coin.isTradable) items.unshift({ hrid: coin.hrid, label: getTrans(coin.name) })
  return items.map(item => ({
    ...item,
    value: item.hrid,
    search: [item.label, item.hrid, pinyinOf(item.label)].join(" ").toLowerCase()
  }))
})
const materials = computed(() => products.value.filter(p => p.search.includes(materialQuery.value)))
function filterMaterials(value: string) {
  materialQuery.value = value.toLowerCase().trim()
}
const targets = computed(() => products.value.filter(p => p.search.includes(query.value)))
function filterTargets(value: string) {
  query.value = value.toLowerCase().trim()
}

watch(() => f.excludeItems, (items) => {
  try {
    localStorage.setItem(EXCLUDE_KEY, JSON.stringify(items.filter(Boolean)))
  } catch {
    ElMessage.warning(t("未能保存排除物品"))
  }
})

const options = computed(() => ({
  threshold: f.thresholdM * 1e6,
  maxII: f.maxII,
  maxPurpleNodes: f.maxPurpleNodes,
  minDaily: f.minDailyM * 1e6,
  profitRateMin: f.profitRateMin,
  maxPaths: f.pathLimitK * 1000,
  start: f.start || "",
  sharedOutputs: f.sharedOutputs,
  target: f.target || "",
  excludeEquipment: f.excludeEquipment,
  excludeCharms: f.excludeCharms,
  excludeItems: f.excludeItems.filter(hrid => hrid && hrid !== f.start)
}))
const valid = computed(() => [f.thresholdM, f.maxII, f.maxPurpleNodes, f.minDailyM, f.profitRateMin, f.pathLimitK].every(Number.isFinite))
const key = computed(() => JSON.stringify([
  game.gameData?.gameVersion,
  game.gameData?.versionTimestamp,
  game.marketData?.timestamp,
  game.buyStatus,
  game.sellStatus,
  player.configVersion,
  prices.activated,
  [...prices.map],
  options.value
]))
const run = computed(() => store.run?.key === key.value ? store.run : undefined)
const stats = computed(() => computing.value ? progress.value : run.value?.result.stats)
let controller: AbortController | undefined
function cancel() {
  controller?.abort()
}
onBeforeUnmount(cancel)
onDeactivated(cancel)
watch(key, cancel, { flush: "sync" })

async function start() {
  if (computing.value || !ready.value || !valid.value) return
  const snapshot = key.value
  controller = new AbortController()
  const { signal } = controller
  computing.value = true
  progress.value = { searched: 0, pre: 0, post: 0 }
  elapsed.value = 0
  const startTime = performance.now()
  const timer = window.setInterval(() => {
    elapsed.value = (performance.now() - startTime) / 1000
  }, 100)
  try {
    await new Promise(resolve => setTimeout(resolve, 20))
    const result = await searchChains(options.value, (p) => {
      progress.value = p
    }, signal)
    if (!signal.aborted && snapshot === key.value) {
      store.run = { key: snapshot, elapsed: (performance.now() - startTime) / 1000, result }
    }
  } catch (error) {
    if (signal.aborted) {
      ElMessage.info(t("搜索已取消"))
    } else {
      console.error(error)
      ElMessage.error(t("计算失败，请重试"))
    }
  } finally {
    window.clearInterval(timer)
    computing.value = false
    controller = undefined
  }
}
</script>

<template>
  <div class="app-container">
    <div class="toolbar">
      <GameInfo />
      <ActionConfig />
      <PriceStatusSelect @change="onPriceStatusChange" />
    </div>
    <el-card class="mt-5">
      <div class="toolbar">
        <h2>{{ t('多步配方搜索') }}</h2>
        <el-radio-group :model-value="props.mode" :disabled="computing" @change="value => router.push(`/recommend-${value}`)">
          <el-radio-button value="pre">
            {{ t('税前') }}
          </el-radio-button>
          <el-radio-button value="post">
            {{ t('税后') }}
          </el-radio-button>
        </el-radio-group>
        <span class="hint">{{ mode === 'pre' ? t('按保留产物估值，不扣市场税') : t('按出售产物估值，金币免税') }}</span>
      </div>
      <el-form class="fields" label-position="top" :disabled="computing" @submit.prevent="start">
        <el-form-item :label="t('起始物品')">
          <el-select-v2 v-model="f.start" :options="materials" clearable filterable :filter-method="filterMaterials" :placeholder="t('不限，可输入名称或拼音')" @visible-change="filterMaterials('')" />
        </el-form-item>
        <el-form-item :label="t('目标产物')">
          <el-select-v2 v-model="f.target" :options="targets" clearable filterable :filter-method="filterTargets" :placeholder="t('不限，可输入名称或拼音')" @visible-change="filterTargets('')" />
        </el-form-item>
        <el-form-item :label="t('最低日利润（M）')">
          <el-input-number v-model="f.minDailyM" :min="0" :controls="false" />
        </el-form-item>
        <el-form-item :label="t('利润率下限（%，不含）')">
          <el-input-number v-model="f.profitRateMin" :min="0" :controls="false" />
        </el-form-item>
        <el-form-item :label="t('单步税前日利润分界线（M）')">
          <el-input-number v-model="f.thresholdM" :min="0" :controls="false" />
        </el-form-item>
        <el-form-item :label="t('允许低于分界线的步数')">
          <el-select v-model="f.maxII">
            <el-option v-for="v in [0, 1, 2, 3, 4, 5]" :key="v" :value="v" :label="String(v)" />
          </el-select>
        </el-form-item>
        <el-form-item :label="t('最长分支加工次数')">
          <el-input-number v-model="f.maxPurpleNodes" :min="2" :max="15" :precision="0" />
        </el-form-item>
        <el-form-item :label="t('搜索上限（千条）')">
          <el-input-number v-model="f.pathLimitK" :min="1" :max="10000000" :precision="0" :controls="false" />
        </el-form-item>
      </el-form>
      <div class="toolbar">
        <el-checkbox v-model="f.sharedOutputs" :disabled="computing">
          {{ t('搜索副产物分支与共用原料') }}
        </el-checkbox>
        <el-checkbox v-model="f.excludeEquipment" :disabled="computing">
          {{ t('排除装备') }}
        </el-checkbox>
        <el-checkbox v-model="f.excludeCharms" :disabled="computing">
          {{ t('排除护符') }}
        </el-checkbox>
        <el-button v-if="computing" @click="cancel">
          {{ t('取消搜索') }}
        </el-button>
        <el-button v-else type="primary" :disabled="!ready || !valid" @click="start">
          {{ t('开始计算') }}
        </el-button>
        <span v-if="!ready" class="hint">{{ t('正在加载游戏数据与行情') }}</span>
        <span v-else-if="!valid" class="hint">{{ t('请补全搜索条件') }}</span>
        <span v-else-if="stats" class="hint" role="status">
          {{ computing ? t('计算中') : t('计算用时') }} {{ (computing ? elapsed : run?.elapsed ?? 0).toFixed(1) }}s
          · {{ t('已搜索') }} {{ stats.searched.toLocaleString() }}
          · {{ t('税前') }} {{ stats.pre.toLocaleString() }} · {{ t('税后') }} {{ stats.post.toLocaleString() }}
        </span>
        <span v-else-if="store.run" class="hint">{{ t('条件或行情已变化，请重新计算') }}</span>
      </div>
      <div v-if="f.start && f.excludeItems.includes(f.start)" class="hint mt-2">
        {{ t('指定的起始物品本轮允许使用，已保存的排除清单不变。') }}
      </div>
      <el-progress v-if="computing" class="mt-3" :percentage="Math.floor(progress.searched / options.maxPaths * 100)" :show-text="false" />
      <div v-else-if="run" class="hint mt-2">
        <span v-if="run.result.truncated">{{ t('已到搜索上限，可能还有未搜索的路线。') }}</span>
        <span v-if="run.result.stats[mode] > RESULT_LIMIT">{{ t('按日利润保留前 {0} 条。', [RESULT_LIMIT]) }}</span>
      </div>
      <details class="help">
        <summary>{{ t('使用说明') }}</summary>
        {{ t('多步配方搜索说明') }}
      </details>
    </el-card>
    <RecommendTable v-if="run && !computing" :rows="run.result[mode]" :mode="mode" />
    <ExcludeItemsPanel v-model="f.excludeItems" :disabled="computing" />
  </div>
</template>

<style scoped lang="scss">
.toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 16px;
  h2 {
    font-size: 17px;
    margin: 0;
  }
}
.fields {
  margin-top: 18px;
  display: grid;
  column-gap: 16px;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  @media (max-width: 1100px) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  @media (max-width: 460px) {
    grid-template-columns: minmax(0, 1fr);
  }
  .el-input-number {
    width: 100%;
  }
}
.hint,
.help {
  font-size: 13px;
  color: var(--el-text-color-regular);
  line-height: 1.7;
}
.help {
  margin-top: 12px;
  white-space: pre-line;
  summary {
    cursor: pointer;
    color: var(--el-color-primary);
  }
}
</style>
