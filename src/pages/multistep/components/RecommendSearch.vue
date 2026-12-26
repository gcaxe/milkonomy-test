<script setup lang="ts">
import type { SearchProgress, TaxMode } from "../utils/routeSearch"
import { Delete } from "@element-plus/icons-vue"
import { ElMessage } from "element-plus"
import { computed, onBeforeUnmount, onDeactivated, ref, watch } from "vue"
import { useRouter } from "vue-router"
import { getActionConfigOf } from "@/common/apis/player"
import { usePriceStatus } from "@/common/composables/usePriceStatus"
import { itemSearchText } from "@/common/utils/pinyin"
import { getTrans } from "@/locales"
import ActionConfig from "@/pages/dashboard/components/ActionConfig.vue"
import GameInfo from "@/pages/dashboard/components/GameInfo.vue"
import PriceStatusSelect from "@/pages/dashboard/components/PriceStatusSelect.vue"
import { COIN_HRID, useGameStore } from "@/pinia/stores/game"
import { EXCLUDE_KEY, useMultistepRecommendStore } from "@/pinia/stores/multistep"
import { usePlayerStore } from "@/pinia/stores/player"
import { usePriceStore } from "@/pinia/stores/price"
import { getTradableItemOptions } from "../utils/items"
import { findProducingActionOf } from "../utils/recipes"
import { postMarketFilters, searchChains } from "../utils/recommend"
import { craftSkills, RESULT_LIMIT, searchSkills } from "../utils/routeSearch"
import { purchaseLimits } from "../utils/supplies"
import ExcludeItemsPanel from "./ExcludeItemsPanel.vue"
import RecommendTable from "./RecommendTable.vue"
import VolumeHint from "./VolumeHint.vue"

const props = defineProps<{ mode: TaxMode }>()
const { t } = useI18n()
const router = useRouter()
const game = useGameStore()
const player = usePlayerStore()
const prices = usePriceStore()
const store = useMultistepRecommendStore()
const f = store.filters
const onPriceStatusChange = usePriceStatus("recommend-pre-price-status")
// 职业限制仅属于税前页。保留玩家在税前的选择，切到税后时不传入任何职业条件。
const specialty = computed(() => props.mode === "post" ? "all" : f.specialty)
const enhancing = computed(() => specialty.value === "enhance")
const primary = computed(() => enhancing.value ? f.craft : specialty.value === "all" ? undefined : f.primary)
const modes = [
  ["all", "不限职业"],
  ["one", "单项专精"],
  ["two", "主修与辅修"],
  ["enhance", "三造加强化"]
]
function syncSkills() {
  if (f.secondary === f.primary) {
    f.secondary = f.primary === "alchemy" ? "crafting" : "alchemy"
  }
}
function changeMode() {
  if (enhancing.value) f.target = ""
  syncSkills()
}
const ready = computed(() => !!game.gameData && !!game.marketData)
const loadouts = computed(() => {
  if (!primary.value || !ready.value) return []
  const skills = [primary.value, ...(enhancing.value ? ["enhancing" as const] : specialty.value === "two" ? [f.secondary] : [])]
  const label = (hrid: string) => getTrans(game.gameData!.itemDetailMap[hrid]?.name ?? hrid)
  return skills.map((skill) => {
    const config = player.config.actionConfigMap.get(skill) ?? getActionConfigOf(skill)
    const tool = config.tool.hrid ? `${label(config.tool.hrid)} +${config.tool.enhanceLevel ?? 0}` : ""
    return { skill, level: config.playerLevel, house: config.houseLevel, items: [tool, ...config.tea.filter(Boolean).map(label)].filter(Boolean).join(" · ") }
  })
})
const computing = ref(false)
const progress = ref<SearchProgress>({ searched: 0, pre: 0, post: 0 })
const elapsed = ref(0)
const query = ref("")
const materialQuery = ref("")
const branchQuery = ref("")
const products = computed(() => {
  const items = getTradableItemOptions()
  const coin = game.gameData?.itemDetailMap["/items/coin"]
  if (coin && !coin.isTradable) items.unshift({ hrid: coin.hrid, label: getTrans(coin.name) })
  return items.map(item => ({
    ...item,
    value: item.hrid,
    search: itemSearchText(item.hrid, item.label)
  }))
})
const materials = computed(() => products.value.filter(p => p.search.includes(materialQuery.value)))
function filterMaterials(value: string) {
  materialQuery.value = value.toLowerCase().trim()
}
const branchTargets = computed(() => products.value.filter(p => p.search.includes(branchQuery.value)))
function filterBranchTargets(value: string) {
  branchQuery.value = value.toLowerCase().trim()
}
const targets = computed(() => products.value.filter((p) => {
  if (!p.search.includes(query.value)) return false
  if (!enhancing.value) return true
  const item = game.gameData?.itemDetailMap[p.hrid]
  return item?.enhancementCosts?.length && findProducingActionOf(p.hrid)?.split("/")[2] === f.craft
}))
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

const limitQuery = ref("")
const limitOptions = computed(() => products.value.filter(p =>
  p.hrid !== COIN_HRID && p.hrid !== f.start && !(p.hrid in f.materialLimits) && p.search.includes(limitQuery.value)
))
function filterLimits(value: string) {
  limitQuery.value = value.toLowerCase().trim()
}
function addLimit(hrid: string) {
  f.materialLimits[hrid] = undefined
  filterLimits("")
}
const limits = computed(() => purchaseLimits(f))
const constrained = computed(() => f.capitalM != null || limits.value.length > 0)
// 同一轮生成两榜。仅税后榜使用这两项筛选，税前按职业限定的结果不可冒充税后搜索结果。
const postFilters = computed(() => ready.value && specialty.value === "all" ? postMarketFilters(f.excludeBooks, f.excludeLowVolume) : {})
const options = computed(() => ({
  ...postFilters.value,
  threshold: f.thresholdM * 1e6,
  maxII: f.maxII,
  maxPurpleNodes: f.maxPurpleNodes,
  minDaily: f.minDailyM * 1e6,
  capital: f.capitalM == null ? undefined : f.capitalM * 1e6,
  standbyPD: constrained.value && f.standbyM != null ? f.standbyM * 1e6 : undefined,
  materialLimits: Object.fromEntries(limits.value),
  profitRateMin: f.profitRateMin,
  maxPaths: f.pathLimitK * 1000,
  start: f.start || "",
  sharedOutputs: !enhancing.value && f.sharedOutputs,
  primary: primary.value,
  secondary: specialty.value === "two" ? f.secondary : undefined,
  minPrimaryShare: specialty.value === "two" ? f.minShare / 100 : 0,
  enhance: enhancing.value ? { enhanceLevel: f.enhanceLevel, protectLevel: f.protectLevel } : undefined,
  target: f.target || "",
  branchTarget: !enhancing.value && f.sharedOutputs ? f.branchTarget || "" : undefined,
  excludeEquipment: !enhancing.value && f.excludeEquipment,
  excludeCharms: f.excludeCharms,
  excludeItems: f.excludeItems.filter(hrid => hrid && hrid !== f.start)
}))
const supplyError = computed(() => {
  if (f.capitalM != null && !(f.capitalM > 0)) return t("可用资金须大于 0，留空不限。")
  if (store.startLimit != null && !(store.startLimit > 0)) return t("起始物品可购数量须大于 0，留空不限。")
  return ""
})
const valid = computed(() => (!enhancing.value || (Number.isInteger(f.enhanceLevel) && Number.isInteger(f.protectLevel) && f.protectLevel <= f.enhanceLevel))
  && (options.value.standbyPD == null || (Number.isFinite(options.value.standbyPD) && options.value.standbyPD >= 0))
  && limits.value.every(([, count]) => Number.isFinite(count) && count >= 0)
  && !supplyError.value && (options.value.capital == null || Number.isFinite(options.value.capital))
  && (specialty.value !== "two" || Number.isFinite(f.minShare))
  && [f.thresholdM, f.maxII, f.maxPurpleNodes, f.minDailyM, f.profitRateMin, f.pathLimitK].every(Number.isFinite))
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
const otherMode = computed(() => props.mode === "post" ? "pre" : "post")
const rejections = computed(() => {
  if (!run.value || computing.value) return []
  const counts = run.value.result.rejected[props.mode]
  const labels: Record<keyof typeof counts, string> = {
    branch: t("主干未能接出符合条件的目标分支"),
    missing: t("仍需外购的原料缺少报价"),
    rate: t("整链利润率未超过下限"),
    daily: t("日利润未达标"),
    primary: t("主修未参与或工时占比不足"),
    books: t("配方涉及技能书"),
    volume: t("估算日成交量不足以支持 1 小时加工"),
    invalid: t("无法计算有效收益"),
    unavailable: t("资金或货量不足，无法开工"),
    limited: t("满负荷达标，受资金或货量限制后日利润不足")
  }
  return (Object.keys(counts) as (keyof typeof counts)[])
    .filter(key => counts[key] > 0)
    .sort((a, b) => counts[b] - counts[a])
    .map(key => ({ label: labels[key], count: counts[key] }))
})
let controller: AbortController | undefined
function cancel() {
  controller?.abort()
}
onBeforeUnmount(cancel)
onDeactivated(cancel)
// 搜索中仍可通过侧栏或浏览器前进后退切榜。复用表单时也要中止旧任务。
watch(() => props.mode, cancel, { flush: "sync" })
watch(key, cancel, { flush: "sync" })

function onFallback() {
  store.backgroundSearch = false
  progress.value = { searched: 0, pre: 0, post: 0 }
  ElMessage.warning(t("后台线程不可用，已切回普通搜索。"))
}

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
    }, signal, store.backgroundSearch ? { onFallback } : undefined)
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
      <span v-if="mode === 'post'" class="hint mt-2 active-preset">
        {{ t('按当前装配搜索') }} · {{ player.config.name || t('预设') + (player.presetIndex + 1) }}
      </span>
      <div v-else class="toolbar specialties">
        <el-radio-group v-model="f.specialty" size="small" :disabled="computing" @change="changeMode">
          <el-radio-button v-for="[id, label] in modes" :key="id" :value="id">
            {{ t(label) }}
          </el-radio-button>
        </el-radio-group>
        <template v-if="enhancing">
          <el-select v-model="f.craft" :disabled="computing" style="width: 116px" @change="f.target = ''">
            <el-option v-for="skill in craftSkills" :key="skill" :label="t(skill)" :value="skill" />
          </el-select>
          <label>{{ t('强化到') }} <el-input-number v-model="f.enhanceLevel" :disabled="computing" :min="2" :max="20" :precision="0" controls-position="right" @change="v => f.protectLevel = Math.min(v ?? 20, f.protectLevel)" /></label>
          <label>{{ t('起保等级') }} <el-input-number v-model="f.protectLevel" :disabled="computing" :min="2" :max="f.enhanceLevel" :precision="0" controls-position="right" /></label>
          <span class="hint">{{ t('自制本体后强化。优先用最低价保护材料，限购时也比较替代品。起保等于目标时不保护。') }}</span>
        </template>
        <template v-else-if="specialty !== 'all'">
          <label>{{ t('主修') }}
            <el-select v-model="f.primary" :disabled="computing" style="width: 116px" @change="syncSkills">
              <el-option v-for="skill in searchSkills" :key="skill" :label="t(skill)" :value="skill" />
            </el-select>
          </label>
          <template v-if="specialty === 'two'">
            <label>{{ t('辅修') }}
              <el-select v-model="f.secondary" :disabled="computing" style="width: 116px">
                <el-option v-for="skill in searchSkills" :key="skill" :label="t(skill)" :value="skill" :disabled="skill === f.primary" />
              </el-select>
            </label>
            <label>{{ t('主修工时至少（%）') }} <el-input-number v-model="f.minShare" :disabled="computing" :min="0" :max="100" controls-position="right" /></label>
          </template>
          <span class="hint">{{ t('沿用当前装配，只搜所选职业，主修必须参与。') }}</span>
        </template>
      </div>
      <div v-for="l in loadouts" :key="l.skill" class="hint mt-2">
        <strong>{{ t(l.skill) }} Lv.{{ l.level }}</strong> · {{ t('房屋等级') }} {{ l.house }} · {{ l.items }}
      </div>
      <el-form class="fields" label-position="top" :disabled="computing" @submit.prevent="start">
        <el-form-item :label="t('起始物品')">
          <el-select-v2 v-model="f.start" :options="materials" clearable filterable :filter-method="filterMaterials" :placeholder="t('不限，可输入名称或拼音')" @visible-change="filterMaterials('')" />
        </el-form-item>
        <el-form-item :label="t('目标产物')">
          <el-select-v2 v-model="f.target" :options="targets" clearable filterable :filter-method="filterTargets" :placeholder="t('不限，可输入名称或拼音')" @visible-change="filterTargets('')" />
        </el-form-item>
        <el-form-item v-if="!enhancing && f.sharedOutputs" :label="t('分支目标产物')">
          <el-select-v2 v-model="f.branchTarget" :options="branchTargets" clearable filterable :filter-method="filterBranchTargets" :placeholder="t('不限，可输入名称或拼音')" @visible-change="filterBranchTargets('')" />
        </el-form-item>
        <el-form-item :label="t('多步最低日利润（M）')">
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
        <el-form-item :label="t('可用资金（M）')">
          <el-input-number v-model="f.capitalM" :min="0" :controls="false" :placeholder="t('留空不限')" />
        </el-form-item>
        <el-form-item :label="t('起始物品可购数量')">
          <el-input-number :key="f.start" v-model="store.startLimit" :min="0" :controls="false" :disabled="!f.start" :placeholder="f.start ? t('留空不限') : t('先选起始物品')" />
          <VolumeHint v-if="f.start && ready" :hrid="f.start" />
        </el-form-item>
        <el-form-item :label="t('添加限量原料')">
          <el-select-v2 :key="store.otherLimitItems.length" model-value="" :options="limitOptions" filterable :filter-method="filterLimits" :placeholder="t('不限，可输入名称或拼音')" @change="addLimit" @visible-change="filterLimits('')" />
        </el-form-item>
        <el-form-item v-if="constrained" :label="t('备用项目日利润（M）')">
          <el-input-number v-model="f.standbyM" :min="0" :controls="false" placeholder="0" />
        </el-form-item>
        <el-form-item v-for="hrid in store.otherLimitItems" :key="hrid" class="material-limit" :label="getTrans(game.gameData?.itemDetailMap[hrid]?.name ?? hrid)">
          <el-input-number v-model="f.materialLimits[hrid]" :min="0" :controls="false" :placeholder="t('可购数量')" />
          <el-button :icon="Delete" plain :aria-label="t('移除限量原料 {0}', [getTrans(game.gameData?.itemDetailMap[hrid]?.name ?? hrid)])" @click="delete f.materialLimits[hrid]" />
          <VolumeHint v-if="ready" :hrid="hrid" />
        </el-form-item>
        <div v-if="store.otherLimitItems.length" class="hint constraint-note">
          {{ t('限量原料只统计整条路线的外购总量，含茶和催化剂。留空不限，填 0 仍可自制。') }}
        </div>
        <div v-if="constrained" class="hint constraint-note">
          <template v-if="options.standbyPD">
            {{ t('按含备用项目的日利润筛选和排名。两榜使用同一备用收益，假设另行备料。') }}
            {{ t('一次备料，当天不回款。剩余时间按备用项目日利润等比例折算，未计切换损耗。') }}
          </template>
          <template v-else>
            {{ t('按资金和货量可支持的工时筛选和排名。按一次备料、当天不回款、空余时间无收益估算。') }}
          </template>
        </div>
      </el-form>
      <div class="toolbar">
        <el-checkbox v-if="!enhancing" v-model="f.sharedOutputs" :disabled="computing">
          {{ t('搜索副产物分支与共用原料') }}
        </el-checkbox>
        <el-checkbox v-if="!enhancing" v-model="f.excludeEquipment" :disabled="computing">
          {{ t('排除装备') }}
        </el-checkbox>
        <el-checkbox v-model="f.excludeCharms" :disabled="computing">
          {{ t('排除护符') }}
        </el-checkbox>
        <template v-if="mode === 'post'">
          <el-checkbox v-model="f.excludeBooks" :disabled="computing">
            {{ t('排除技能书') }}
          </el-checkbox>
          <el-checkbox v-model="f.excludeLowVolume" :disabled="computing">
            {{ t('排除成交量不足 1 小时的配方') }}
          </el-checkbox>
        </template>
        <el-checkbox v-model="store.backgroundSearch" :disabled="computing">
          {{ t('CPU 后台搜索') }}
        </el-checkbox>
        <el-button v-if="computing" @click="cancel">
          {{ t('取消搜索') }}
        </el-button>
        <el-button v-else type="primary" :disabled="!ready || !valid" @click="start">
          {{ t('开始计算') }}
        </el-button>
        <span v-if="!ready" class="hint">{{ t('正在加载游戏数据与行情') }}</span>
        <span v-else-if="!valid" class="hint" role="status">{{ supplyError || t('请补全搜索条件') }}</span>
        <span v-else-if="stats" class="hint" role="status">
          {{ computing ? t('计算中') : t('计算用时') }} {{ (computing ? elapsed : run?.elapsed ?? 0).toFixed(1) }}s
          · {{ t('已搜索') }} {{ stats.searched.toLocaleString() }}
          · {{ t('税前') }} {{ stats.pre.toLocaleString() }}
          <template v-if="specialty === 'all'">
            · {{ t('税后') }} {{ stats.post.toLocaleString() }}
          </template>
        </span>
        <span v-else-if="store.run" class="hint">{{ t('条件或行情已变化，请重新计算') }}</span>
      </div>
      <div v-if="mode === 'post' && f.excludeLowVolume" class="hint mt-2">
        <template v-if="postFilters.postDailyVolumes">
          {{ t('逐项比较全服估算日成交量与加工 1 小时的外购量、出售量。近 24 小时少于 3 个小时样本的物品跳过。') }}
        </template>
        <template v-else-if="ready">
          {{ t('近期成交量样本不足，暂不按成交量排除配方。') }}
        </template>
      </div>
      <div v-if="store.backgroundSearch" class="hint mt-2">
        {{ t('使用 1 个 CPU 线程与页面并行搜索，会额外占用内存。搜索上限不变，小范围搜索可能更慢。') }}
      </div>
      <div v-if="options.branchTarget" class="hint mt-2">
        {{ t('只搜索多根路线。分支目标须由第二个末端动作产出，不含平凡掉落。') }}
      </div>
      <div v-if="f.start && f.excludeItems.includes(f.start)" class="hint mt-2">
        {{ t('指定的起始物品本轮允许使用，已保存的排除清单不变。') }}
      </div>
      <el-progress v-if="computing" class="mt-3" :percentage="Math.floor(progress.searched / options.maxPaths * 100)" :show-text="false" />
      <div v-else-if="run" class="hint mt-2">
        <span v-if="run.result.truncated">{{ t('已到搜索上限，可能还有未搜索的路线。') }}</span>
        <span v-if="run.result.stats[mode] > RESULT_LIMIT">{{ t('全部路线和各分组分别按日利润取前 {0} 名。', [RESULT_LIMIT.toLocaleString()]) }}</span>
        <span v-if="run.result.stats[mode] > run.result.candidates[mode].length">{{ t('候选较多，表格筛选仅覆盖保留的 {0} 条路线。', [run.result.candidates[mode].length.toLocaleString()]) }}</span>
        <div v-if="!run.result.stats[mode]" class="toolbar mt-2" role="status">
          <strong v-if="!run.result.stats.searched">{{ mode === 'post' ? t('没有找到可连接的多步组合，请检查起点、目标、排除项和步数限制。') : t('没有找到可连接的多步组合，请检查职业、起点、目标、排除项和步数限制。') }}</strong>
          <strong v-else>{{ t('本轮没有路线进入当前榜单。') }}</strong>
          <el-button v-if="f.specialty === 'all' && run.result.stats[otherMode]" type="primary" plain size="small" @click="router.push(`/recommend-${otherMode}`)">
            {{ otherMode === 'pre' ? t('查看税前结果') : t('查看税后结果') }}
          </el-button>
        </div>
        <details v-if="rejections.length" :key="mode" class="diagnostics" :open="!run.result.stats[mode]">
          <summary>{{ t('未入榜原因') }} · {{ (run.result.stats.searched - run.result.stats[mode]).toLocaleString() }}</summary>
          <ul>
            <li v-for="reason in rejections" :key="reason.label">
              {{ reason.label }} · <strong>{{ reason.count.toLocaleString() }}</strong>
            </li>
          </ul>
          {{ t('每次搜索尝试只记首个未通过的条件，不含剪枝跳过的组合。') }}
        </details>
      </div>
      <details class="help">
        <summary>{{ t('使用说明') }}</summary>
        {{ t('多步配方搜索说明') }}
      </details>
    </el-card>
    <!-- 两榜共用表单和搜索结果，表格筛选、排序和展开的配方码仅属于当前榜。 -->
    <RecommendTable v-if="run && !computing && run.result.stats[mode]" :key="mode" :rows="run.result.candidates[mode]" :branch-target="options.branchTarget" :mode="mode" :primary="primary" :constrained="constrained" :standby-profit="options.standbyPD" />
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
.active-preset {
  display: block;
  overflow-wrap: anywhere;
}
.specialties {
  margin-top: 16px;
  font-size: 14px;
  label {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .el-input-number {
    width: 94px;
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
.material-limit .el-input-number {
  flex: 1;
  min-width: 0;
  margin-right: 6px;
}
.constraint-note {
  grid-column: 1 / -1;
  margin-bottom: 12px;
}
.hint,
.help {
  font-size: 13px;
  color: var(--el-text-color-regular);
  line-height: 1.7;
}
.help,
.diagnostics {
  margin-top: 12px;
  summary {
    cursor: pointer;
    color: var(--el-color-primary);
  }
}
.help {
  white-space: pre-line;
}
.diagnostics ul {
  margin: 4px 0;
  padding-inline-start: 20px;
}
</style>
