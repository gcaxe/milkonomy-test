<script lang="ts" setup>
import type { RouteGrouping } from "../utils/routeRanking"
import type { Match, TaxMode } from "../utils/routeSearch"
import ItemIcon from "@@/components/ItemIcon/index.vue"
import * as Format from "@@/utils/format"
import { computed, onDeactivated, ref, shallowReactive, shallowRef, watch } from "vue"
import { getItemDetailOf } from "@/common/apis/game"
import { itemSearchText } from "@/common/utils/pinyin"
import { getTrans } from "@/locales"
import { branchProducts, routeItemFilter, selectRoutes } from "../utils/routeRanking"
import { longestBranch } from "../utils/routeSearch"
import RecommendDetails from "./RecommendDetails.vue"

const props = defineProps<{ rows: Match[], mode: TaxMode, primary?: string, branchTarget?: string, constrained: boolean, standbyProfit?: number }>()
const { t } = useI18n()
const page = ref(1)
const pageSize = 20
const query = ref("")
const grouping = ref<RouteGrouping>("all")
const minDepth = ref(2)
// 主干深度在搜索时已经算好。若每条额外连线都指向更浅的一步，最长路径不变。
function routeDepth({ route, extra }: Match) {
  for (const { producer, consumer } of extra) {
    if (route[producer].depth <= route[consumer].depth) return longestBranch(route, extra)
  }
  let max = 0
  for (const node of route) max = Math.max(max, node.depth)
  return max
}
const depths = computed(() => props.rows.map(routeDepth))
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

type SortProp = "profitPD" | "profitPH" | "profitRate" | "profitPerUnit" | "taxPD" | "costPD" | "primaryShare" | "limitedProfitPD" | "combinedProfitPD" | "hours" | "advantagePD"
type SortOrder = "ascending" | "descending"
const sort = ref<{ prop: SortProp, order?: SortOrder }>({
  prop: props.standbyProfit ? "combinedProfitPD" : props.constrained ? "limitedProfitPD" : "profitPD",
  order: "descending"
})
function sortBy(prop: SortProp, direction?: SortOrder) {
  const current = sort.value.prop === prop ? sort.value.order : undefined
  // 点击标题循环切换升序、降序和原顺序。点击箭头可直接选择或取消该方向。
  if (direction) {
    sort.value = { prop, order: direction === current ? undefined : direction }
  } else {
    sort.value = { prop, order: current === "ascending" ? "descending" : current === "descending" ? undefined : "ascending" }
  }
}

const columns = computed(() => {
  const values: [SortProp, string, number][] = []
  if (props.standbyProfit) values.push(["combinedProfitPD", "含备用项目的日利润", 157])
  if (props.constrained) values.push(["limitedProfitPD", "受限日利润", 124], ["hours", "可做工时", 110])
  if (props.primary) values.push(["primaryShare", "主修工时", 110])
  values.push(
    ["profitPD", "满负荷日利润", 114],
    ["advantagePD", "比单做末步 / 天", 138],
    ["profitPH", "利润 / h", 114],
    ["profitRate", "利润率", 114],
    ["costPD", "成本 / 天", 114],
    ["taxPD", "市场税 / 天", 114],
    ["profitPerUnit", "利润 / 次", 114]
  )
  return values
})

function formatMetric(row: Match, prop: SortProp) {
  const value = row[prop]
  if (value == null) return "—"
  if (prop === "hours") return Format.costTime(value * 3600e9)
  if (prop === "primaryShare" || prop === "profitRate") return Format.percent(value)
  return (prop === "advantagePD" && value > 0 ? "+" : "") + Format.money(value)
}

function itemName(hrid: string) {
  return getTrans(getItemDetailOf(hrid)?.name ?? "")
}

const selected = computed(() => {
  const q = query.value.trim().toLowerCase()
  const matches = q ? routeItemFilter(hrid => itemSearchText(hrid, itemName(hrid)).includes(q)) : undefined
  const min = minDepth.value
  const lengths = depths.value
  const standby = beatsStandby.value && props.standbyProfit
  const better = betterOnly.value
  const branches = branchesOnly.value
  const sharing = sharedOnly.value
  return selectRoutes(props.rows, grouping.value, (row, index) => {
    if (lengths[index] < min) return false
    if (standby && row.combinedProfitPD <= standby) return false
    if (better && (row.advantagePD ?? 0) <= 0) return false
    if ((branches && !branched(row)) || (sharing && !shared(row))) return false
    return !matches || matches(row)
  })
})
const sorted = computed(() => {
  const rows = selected.value.slice()
  // 先对全部入选路线排序，再分页。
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
const pagedRows = computed<Match[]>((previous) => {
  const rows = sorted.value.slice((page.value - 1) * pageSize, page.value * pageSize)
  // 筛选后本页路线和顺序未变时保留展开的配方码。
  if (previous?.length === rows.length && rows.every((row, i) => row === previous[i])) return previous
  return rows
})

// 所有分支共用一个提示框，只在查看时翻译完整产物列表。
const tip = shallowRef<{ target: HTMLElement, products: string[] }>()
// 横向滚动也会触发静止鼠标的 pointerenter。只响应指针移动、聚焦和点按。
function showTip(event: Event, products: string[]) {
  const target = event.currentTarget as HTMLElement
  if (target !== tip.value?.target) tip.value = { target, products }
}
function hideTip(event: Event) {
  if (event.currentTarget === tip.value?.target) dismissTip()
}
function dismissTip() {
  tip.value = undefined
}
watch(pagedRows, dismissTip)
onDeactivated(dismissTip)
watch(tip, (current, _, cleanup) => {
  if (!current) return
  const { target } = current
  function outside(event: PointerEvent) {
    if (!target.contains(event.target as Node)) dismissTip()
  }
  function escape(event: KeyboardEvent) {
    if (event.key === "Escape") dismissTip()
  }
  document.addEventListener("pointerdown", outside)
  document.addEventListener("keydown", escape)
  cleanup(() => {
    document.removeEventListener("pointerdown", outside)
    document.removeEventListener("keydown", escape)
  })
})

// 展开状态只属于当前页。即使不同路线有相同的起点和产物，也不能串用配方码。
const expanded = shallowReactive(new Set<number>())
watch(pagedRows, () => expanded.clear())
function toggleDetails(index: number) {
  if (expanded.has(index)) expanded.delete(index)
  else expanded.add(index)
}
</script>

<template>
  <el-card class="mt-5">
    <div class="tools">
      <el-input v-model="query" clearable :placeholder="t('筛选原料或成品，支持拼音')" style="width: 240px" />
      <label v-if="maxDepth > 2" class="depth-filter">
        {{ t('最长分支至少') }}
        <select v-model="minDepth" :aria-label="t('最长分支至少')">
          <option v-for="n in maxDepth - 1" :key="n" :value="n + 1">
            {{ t('{0} 步', [n + 1]) }}
          </option>
        </select>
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
    <div v-show="sorted.length" class="route-scroll" @scroll="dismissTip">
      <table class="route-table" :aria-label="t('多步配方搜索')">
        <thead>
          <tr>
            <th scope="col" style="width: 58px">
              {{ t('展开') }}
            </th>
            <th scope="col" class="item-heading">
              {{ t('起始物品') }}
            </th>
            <th scope="col" class="item-heading">
              {{ t('目标产物') }}
            </th>
            <th scope="col" style="width: 121px">
              {{ t('总步数 / 最长分支') }}
            </th>
            <th v-for="[prop, label, width] in columns" :key="prop" scope="col" :style="{ width: `${width}px` }" :aria-sort="sort.prop === prop ? sort.order : undefined">
              <button type="button" class="sort-button" @click="sortBy(prop)">
                {{ t(label) }}
                <span class="arrows" aria-hidden="true">
                  <span class="ascending" @click.stop="sortBy(prop, 'ascending')" />
                  <span class="descending" @click.stop="sortBy(prop, 'descending')" />
                </span>
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          <template v-for="(row, index) in pagedRows" :key="index">
            <tr class="route-row">
              <td>
                <button
                  type="button"
                  class="expand-button"
                  :aria-expanded="expanded.has(index)"
                  :aria-label="`${t('展开')} ${(page - 1) * pageSize + index + 1} · ${itemName(row.startItem)} → ${itemName(row.finalItem)}`"
                  @click="toggleDetails(index)"
                />
              </td>
              <td>
                <div class="item-cell">
                  <ItemIcon :hrid="row.startItem" :width="24" :height="24" />
                  {{ itemName(row.startItem) }}
                </div>
              </td>
              <td>
                <div class="item-cell">
                  <ItemIcon :hrid="row.finalItem" :width="24" :height="24" />
                  {{ itemName(row.finalItem) }}<strong v-if="row.route[0].step.enhance">+{{ row.route[0].step.enhance.enhanceLevel }}</strong>
                </div>
                <div v-if="row.route[0].step.enhance && row.route[0].step.enhance.protectLevel < row.route[0].step.enhance.enhanceLevel" class="branch-products">
                  {{ t('保护材料') }} · {{ itemName(row.route[0].step.enhance.protectionHrid) }}
                </div>
                <template v-if="branched(row)">
                  <div v-for="(products, branch) in branchProducts(row)" :key="branch" class="branch-products">
                    <button
                      v-if="products.length > 1"
                      type="button"
                      @pointermove="$event.pointerType !== 'touch' && showTip($event, products)"
                      @pointerleave="$event.pointerType !== 'touch' && hideTip($event)"
                      @focus="showTip($event, products)"
                      @blur="hideTip"
                      @click="showTip($event, products)"
                    >
                      {{ t('分支') }} · {{ itemName(branchTarget && products.includes(branchTarget) ? branchTarget : products[0]) }} +{{ products.length - 1 }}
                    </button>
                    <span v-else-if="products.length">{{ t('分支') }} · {{ itemName(products[0]) }}</span>
                  </div>
                </template>
              </td>
              <td>
                <div>{{ row.route.length }} / {{ routeDepth(row) }}</div>
                <el-tag v-if="branched(row)" size="small" disable-transitions>
                  {{ t('多根') }}
                </el-tag>
                <el-tag v-if="shared(row)" type="success" size="small" disable-transitions>
                  {{ t('共用') }}
                </el-tag>
              </td>
              <td v-for="[prop] in columns" :key="prop" class="metric" :class="{ loss: prop === 'advantagePD' && (row.advantagePD ?? 0) < 0 }">
                {{ formatMetric(row, prop) }}
              </td>
            </tr>
            <tr v-if="expanded.has(index)">
              <td class="detail-cell" :colspan="4 + columns.length">
                <RecommendDetails class="route-details" :row="row" :mode="mode" :constrained="constrained" :standby-profit="standbyProfit" />
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>
    <div v-if="sorted.length" class="pager-wrapper">
      <el-pagination v-model:current-page="page" background layout="total, prev, pager, next" :pager-count="5" :page-size="pageSize" :total="sorted.length" />
    </div>
  </el-card>
  <el-tooltip
    virtual-triggering
    :visible="!!tip"
    :virtual-ref="tip?.target"
    :content="tip?.products.map(itemName).join(' · ')"
    :popper-style="{ maxWidth: 'min(360px, calc(100vw - 32px))', overflowWrap: 'anywhere' }"
  />
</template>

<style lang="scss" scoped>
.route-scroll {
  container-type: inline-size;
  overflow-x: auto;
}
.route-table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  font-size: 12px;
  color: var(--el-text-color-regular);
  th,
  .route-row > td {
    line-height: 23px;
  }
  th,
  td {
    border-bottom: 1px solid var(--el-border-color-lighter);
    padding: 4px 8px;
    overflow-wrap: anywhere;
  }
  th {
    color: var(--el-text-color-secondary);
  }
  .detail-cell {
    padding: 4px 0;
  }
  // 详情随可见区域排版，横向看利润列时仍能看到配方码与操作按钮。
  .route-details {
    width: 100cqi;
    position: sticky;
    left: 0;
  }
  .item-heading {
    width: 155px;
    text-align: left;
  }
  .route-row:hover {
    background: var(--el-fill-color-light);
  }
  .route-row > td:first-child,
  .route-row > td:nth-child(4) {
    text-align: center;
  }
  button {
    background: transparent;
    color: inherit;
    font: inherit;
    padding: 0;
    border: 0;
    cursor: pointer;
  }
}
.expand-button {
  width: 32px;
  height: 32px;
  vertical-align: middle;
  &::before {
    content: "";
    display: inline-block;
    width: 6px;
    height: 6px;
    border: solid currentColor;
    border-width: 1px 1px 0 0;
    transform: rotate(45deg);
  }
  &[aria-expanded="true"]::before {
    transform: rotate(135deg);
  }
}
.sort-button {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: flex-end;
  text-align: right;
  gap: 6px;
}
.arrows {
  flex: none;
  span {
    display: block;
    border: 5px solid transparent;
  }
  .ascending {
    border-bottom-color: var(--el-text-color-placeholder);
    margin-bottom: 2px;
  }
  .descending {
    border-top-color: var(--el-text-color-placeholder);
  }
}
[aria-sort="ascending"] .ascending {
  border-bottom-color: var(--el-color-primary);
}
[aria-sort="descending"] .descending {
  border-top-color: var(--el-color-primary);
}
.metric {
  text-align: right;
}
.metric.loss {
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
.depth-filter select {
  width: 95px;
  height: 24px;
  border: 1px solid var(--el-border-color);
  border-radius: var(--el-border-radius-base);
  color: var(--el-text-color-regular);
  background-color: var(--el-fill-color-blank);
  padding: 0 6px;
  font-size: 12px;
  cursor: pointer;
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
