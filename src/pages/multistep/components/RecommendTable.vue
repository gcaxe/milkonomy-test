<script lang="ts" setup>
import type { Match, TaxMode } from "../utils/routeSearch"
import ItemIcon from "@@/components/ItemIcon/index.vue"
import * as Format from "@@/utils/format"
import { computed, ref, watch } from "vue"
import { getItemDetailOf } from "@/common/apis/game"
import { pinyinOf } from "@/common/utils/pinyin"
import { getTrans } from "@/locales"
import RecommendDetails from "./RecommendDetails.vue"

const props = defineProps<{ rows: Match[], mode: TaxMode }>()
const { t } = useI18n()
const page = ref(1)
const pageSize = 20
const query = ref("")
const grouped = ref(false)
const sort = ref<{ prop: "profitPD" | "profitPH" | "profitRate" | "profitPerUnit" | "taxPD" | "costPD", order: string }>({
  prop: "profitPD",
  order: "descending"
})
const columns = [
  ["profitPD", "利润 / 天"],
  ["profitPH", "利润 / h"],
  ["profitRate", "利润率"],
  ["costPD", "成本 / 天"],
  ["taxPD", "市场税 / 天"],
  ["profitPerUnit", "利润 / 次"]
] as const

function itemName(hrid: string) {
  return getTrans(getItemDetailOf(hrid)?.name ?? "")
}

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  const names = new Map<string, string>()
  function matches(hrid: string) {
    if (!names.has(hrid)) {
      const label = itemName(hrid)
      names.set(hrid, [hrid, label, pinyinOf(label)].join(" ").toLowerCase())
    }
    return names.get(hrid)!.includes(q)
  }
  const seen = new Set<string>()
  const rows = props.rows.filter((row) => {
    if (q && !matches(row.finalItem) && !row.route.some(n => n.step.inputs.some(i => matches(i.hrid)))) return false
    if (!grouped.value) return true
    const pair = `${row.startItem}>${row.finalItem}`
    if (seen.has(pair)) return false
    seen.add(pair)
    return true
  })
  // Element Plus 内置排序只会重排传入的当前页，必须先排序后分页。
  const { prop, order } = sort.value
  if (order) rows.sort((a, b) => (a[prop] - b[prop]) * (order === "ascending" ? 1 : -1))
  return rows
})
watch(filtered, () => {
  page.value = 1
})
const pagedRows = computed(() => filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize))
</script>

<template>
  <el-card class="mt-5">
    <div v-if="rows.length" class="tools">
      <el-input v-model="query" clearable :placeholder="t('筛选原料或成品，支持拼音')" style="width: 240px" />
      <el-checkbox v-model="grouped">
        {{ t('相同起点和成品只看日利润最高的路线') }}
      </el-checkbox>
    </div>
    <el-table
      :data="pagedRows"
      :default-sort="{ prop: 'profitPD', order: 'descending' }"
      :empty-text="rows.length ? t('没有匹配的结果') : t('未找到路线，可增加低利润步数或降低利润要求')"
      size="small"
      @sort-change="value => sort = value"
    >
      <el-table-column :label="t('展开')" width="58" align="center" type="expand">
        <template #default="{ row }">
          <RecommendDetails :row="row" :mode="mode" />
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
            {{ itemName(row.finalItem) }}
          </div>
        </template>
      </el-table-column>
      <el-table-column :label="t('步数')" width="60" align="center">
        <template #default="{ row }">
          {{ row.route.length }}
          <el-tag v-if="row.extra.length" size="small">
            {{ row.extra[0].rainbow ? t('共用') : t('分支') }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column v-for="[prop, label] in columns" :key="prop" :prop="prop" :label="t(label)" align="right" min-width="114" sortable="custom">
        <template #default="{ row }">
          {{ prop === 'profitRate' ? Format.percent(row[prop]) : Format.money(row[prop]) }}
        </template>
      </el-table-column>
    </el-table>
    <div v-if="filtered.length" class="pager-wrapper">
      <el-pagination v-model:current-page="page" background layout="total, prev, pager, next" :pager-count="5" :page-size="pageSize" :total="filtered.length" />
    </div>
  </el-card>
</template>

<style lang="scss" scoped>
.tools,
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
