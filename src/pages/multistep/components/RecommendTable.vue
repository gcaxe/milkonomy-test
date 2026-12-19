<script lang="ts" setup>
import type { RouteGrouping } from "../utils/routeRanking"
import type { Match, TaxMode } from "../utils/routeSearch"
import ItemIcon from "@@/components/ItemIcon/index.vue"
import * as Format from "@@/utils/format"
import { computed, ref, watch } from "vue"
import { getItemDetailOf } from "@/common/apis/game"
import { itemSearchText } from "@/common/utils/pinyin"
import { getTrans } from "@/locales"
import { branchProducts, selectRoutes } from "../utils/routeRanking"
import { longestBranch } from "../utils/routeSearch"
import RecommendDetails from "./RecommendDetails.vue"

const props = defineProps<{ rows: Match[], mode: TaxMode, primary?: string, branchTarget?: string, constrained: boolean, standbyProfit?: number }>()
const { t } = useI18n()
const page = ref(1)
const pageSize = 20
const query = ref("")
const grouping = ref<RouteGrouping>("all")
const minDepth = ref(2)
const depths = computed(() => props.rows.map(row => longestBranch(row.route, row.extra)))
const maxDepth = computed(() => Math.max(2, ...depths.value))
const branchesOnly = ref(false)
const sharedOnly = ref(false)
const betterOnly = ref(false)
const beatsStandby = ref(false)
function resetFilters() {
  query.value = ""
  minDepth.value = 2
  branchesOnly.value = false
  sharedOnly.value = false
  betterOnly.value = false
  beatsStandby.value = false
}
function branched(row: Match) {
  return row.extra.some(e => !e.rainbow)
}
function shared(row: Match) {
  return row.extra.some(e => e.rainbow)
}
const hasBranches = computed(() => props.rows.some(branched))
const hasShared = computed(() => props.rows.some(shared))
const groups = computed(() => {
  const choices = [["all", "全部路线"], ["steps", "相同步骤和连线"], ["ends", "相同起点和成品"]]
  if (hasBranches.value) choices.push(["products", "相同起点和各末端产物"])
  return choices
})
const initialSort = props.standbyProfit ? "combinedProfitPD" : props.constrained ? "limitedProfitPD" : "profitPD"
const sort = ref<{ prop: "profitPD" | "profitPH" | "profitRate" | "profitPerUnit" | "taxPD" | "costPD" | "primaryShare" | "limitedProfitPD" | "combinedProfitPD" | "hours" | "advantagePD", order: string }>({
  prop: initialSort,
  order: "descending"
})
const columns = [
  ["profitPD", "满负荷日利润"],
  ["advantagePD", "比单做末步 / 天"],
  ["profitPH", "利润 / h"],
  ["profitRate", "利润率"],
  ["costPD", "成本 / 天"],
  ["taxPD", "市场税 / 天"],
  ["profitPerUnit", "利润 / 次"]
] as const

function itemName(hrid: string) {
  return getTrans(getItemDetailOf(hrid)?.name ?? "")
}

const selected = computed(() => {
  const q = query.value.trim().toLowerCase()
  const names = new Map<string, string>()
  function matches(hrid: string) {
    if (!names.has(hrid)) {
      const label = itemName(hrid)
      names.set(hrid, itemSearchText(hrid, label))
    }
    return names.get(hrid)!.includes(q)
  }
  return selectRoutes(props.rows, grouping.value, (row, index) => {
    if (depths.value[index] < minDepth.value) return false
    if (beatsStandby.value && props.standbyProfit && row.combinedProfitPD <= props.standbyProfit) return false
    if (betterOnly.value && (row.advantagePD ?? 0) <= 0) return false
    if ((branchesOnly.value && !branched(row)) || (sharedOnly.value && !shared(row))) return false
    if (q && !row.route.some(n => n.step.inputs.some(i => matches(i.hrid))
      || n.step.outputs.some(o => o.main && o.count > 0 && matches(o.hrid)))) {
      return false
    }
    return true
  })
})
const sorted = computed(() => {
  const rows = selected.value.slice()
  // Element Plus 内置排序只会重排传入的当前页，必须先排序后分页。
  const { prop, order } = sort.value
  if (order) {
    rows.sort((a, b) => {
      const left = a[prop]
      const right = b[prop]
      // 缺报价无法比较，两个排序方向都放在最后。
      if (left == null || right == null) return Number(left == null) - Number(right == null)
      return (left - right) * (order === "ascending" ? 1 : -1)
    })
  }
  return rows
})
watch(sorted, () => {
  page.value = 1
})
const pagedRows = computed(() => sorted.value.slice((page.value - 1) * pageSize, page.value * pageSize))
</script>

<template>
  <el-card class="mt-5">
    <div class="tools">
      <el-input v-model="query" clearable :placeholder="t('筛选原料或成品，支持拼音')" style="width: 240px" />
      <label v-if="maxDepth > 2" class="depth-filter">
        {{ t('最长分支至少') }}
        <el-select v-model="minDepth" size="small" :aria-label="t('最长分支至少')" style="width: 95px">
          <el-option v-for="n in maxDepth - 1" :key="n" :value="n + 1" :label="t('{0} 步', [n + 1])" />
        </el-select>
      </label>
      <el-checkbox v-model="betterOnly">
        {{ t('只看优于单做末步') }}
      </el-checkbox>
      <el-checkbox v-if="standbyProfit" v-model="beatsStandby">
        {{ t('只看优于全天做备用项目') }}
      </el-checkbox>
      <el-checkbox v-if="hasBranches && !branchTarget" v-model="branchesOnly">
        {{ t('只看多根') }}
      </el-checkbox>
      <el-checkbox v-if="hasShared" v-model="sharedOnly">
        {{ t('只看共用') }}
      </el-checkbox>
      <el-radio-group v-model="grouping" size="small">
        <el-radio-button v-for="[value, label] in groups" :key="value" :value="value">
          {{ t(label) }}
        </el-radio-button>
      </el-radio-group>
      <span v-if="grouping !== 'all'" class="group-note">{{ t('显示 {0} 组，每组取日利润最高的路线', [selected.length.toLocaleString()]) }}</span>
    </div>
    <div v-if="!sorted.length" class="empty-filter" role="status">
      {{ t('本榜有 {0} 条候选，当前筛选没有匹配结果。', [rows.length.toLocaleString()]) }}
      <el-button type="primary" link @click="resetFilters">
        {{ t('清除表格筛选') }}
      </el-button>
    </div>
    <el-table
      v-show="sorted.length"
      :data="pagedRows"
      :default-sort="{ prop: initialSort, order: 'descending' }"
      size="small"
      @sort-change="value => sort = value"
    >
      <el-table-column :label="t('展开')" width="58" align="center" type="expand">
        <template #default="{ row }">
          <RecommendDetails :row="row" :mode="mode" :constrained="constrained" :standby-profit="standbyProfit" />
        </template>
      </el-table-column>
      <el-table-column :label="t('起始物品')" min-width="155">
        <template #default="{ row }">
          <div class="item-cell">
            <ItemIcon :hrid="row.startItem" :width="24" :height="24" />
            {{ itemName(row.startItem) }}
          </div>
        </template>
      </el-table-column>
      <el-table-column :label="t('目标产物')" min-width="155">
        <template #default="{ row }">
          <div class="item-cell">
            <ItemIcon :hrid="row.finalItem" :width="24" :height="24" />
            {{ itemName(row.finalItem) }}<strong v-if="row.route[0].step.enhance">+{{ row.route[0].step.enhance.enhanceLevel }}</strong>
          </div>
          <div v-if="row.route[0].step.enhance && row.route[0].step.enhance.protectLevel < row.route[0].step.enhance.enhanceLevel" class="branch-products">
            {{ t('保护材料') }} · {{ itemName(row.route[0].step.enhance.protectionHrid) }}
          </div>
          <template v-if="branched(row)">
            <div v-for="(products, index) in branchProducts(row)" :key="index" class="branch-products">
              <el-tooltip v-if="products.length" :content="products.map(itemName).join(' · ')" :disabled="products.length === 1">
                <span>{{ t('分支') }} · {{ itemName(branchTarget && products.includes(branchTarget) ? branchTarget : products[0]) }}<template v-if="products.length > 1"> +{{ products.length - 1 }}</template></span>
              </el-tooltip>
            </div>
          </template>
        </template>
      </el-table-column>
      <el-table-column :label="t('总步数 / 最长分支')" width="121" align="center">
        <template #default="{ row }">
          <div>{{ row.route.length }} / {{ longestBranch(row.route, row.extra) }}</div>
          <el-tag v-if="branched(row)" size="small" disable-transitions>
            {{ t('多根') }}
          </el-tag>
          <el-tag v-if="shared(row)" type="success" size="small" disable-transitions>
            {{ t('共用') }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column v-if="standbyProfit" prop="combinedProfitPD" :label="t('含备用项目的日利润')" min-width="157" align="right" sortable="custom">
        <template #default="{ row }">
          <span class="combined-profit">{{ Format.money(row.combinedProfitPD) }}</span>
        </template>
      </el-table-column>
      <el-table-column v-if="constrained" prop="limitedProfitPD" :label="t('受限日利润')" min-width="124" align="right" sortable="custom">
        <template #default="{ row }">
          {{ Format.money(row.limitedProfitPD) }}
        </template>
      </el-table-column>
      <el-table-column v-if="constrained" prop="hours" :label="t('可做工时')" min-width="110" align="right" sortable="custom">
        <template #default="{ row }">
          {{ Format.costTime(row.hours * 3600e9) }}
        </template>
      </el-table-column>
      <el-table-column v-if="primary" prop="primaryShare" :label="t('主修工时')" min-width="110" align="right" sortable="custom">
        <template #default="{ row }">
          {{ Format.percent(row.primaryShare) }}
        </template>
      </el-table-column>
      <el-table-column v-for="[prop, label] in columns" :key="prop" :prop="prop" :label="t(label)" align="right" :min-width="prop === 'advantagePD' ? 138 : 114" sortable="custom">
        <template #default="{ row }">
          <span v-if="prop === 'advantagePD'" class="advantage" :class="{ loss: row.advantagePD < 0 }">
            {{ row.advantagePD == null ? '—' : (row.advantagePD > 0 ? '+' : '') + Format.money(row.advantagePD) }}
          </span>
          <template v-else>
            {{ prop === 'profitRate' ? Format.percent(row[prop]) : Format.money(row[prop]) }}
          </template>
        </template>
      </el-table-column>
    </el-table>
    <div v-if="sorted.length" class="pager-wrapper">
      <el-pagination v-model:current-page="page" background layout="total, prev, pager, next" :pager-count="5" :page-size="pageSize" :total="sorted.length" />
    </div>
  </el-card>
</template>

<style lang="scss" scoped>
.advantage.loss {
  color: var(--el-color-danger);
}
.branch-products {
  color: var(--el-text-color-secondary);
  font-size: 12px;
}
.group-note {
  color: var(--el-text-color-regular);
  font-size: 13px;
}
.empty-filter {
  font-size: 14px;
  color: var(--el-text-color-regular);
  line-height: 1.8;
}
.tools,
.depth-filter,
.item-cell,
.pager-wrapper {
  display: flex;
  align-items: center;
  gap: 8px;
}
.tools {
  flex-wrap: wrap;
  margin-bottom: 12px;
  gap: 8px 20px;
}
.pager-wrapper {
  justify-content: safe center;
  overflow-x: auto;
  margin-top: 12px;
}
</style>
