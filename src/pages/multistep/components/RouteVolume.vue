<script lang="ts" setup>
import * as Format from "@@/utils/format"
import { computed } from "vue"
import { getDailyVolumeOf, getItemDetailOf } from "@/common/apis/game"
import { getTrans } from "@/locales"
import { COIN_HRID } from "@/pinia/stores/game"

interface Quantity {
  hrid: string
  level: number
  perDay: number
}

const props = defineProps<{
  purchases: (Quantity & { npc: boolean })[]
  outputs: (Quantity & { keep: boolean })[]
  hours: number
}>()
const { t } = useI18n()

// 只在展开一条路线时读取行情，沿用搜索配平后的市场外购和出售，避免把日成交量当作在售库存。
const rows = computed(() => {
  function traded(item: Quantity) {
    return item.perDay > 0 && item.hrid !== COIN_HRID && getItemDetailOf(item.hrid)?.isTradable
  }
  function summarize(item: Quantity, buying: boolean) {
    const { hrid, level } = item
    const amount = item.perDay * props.hours / 24
    const { day, samples } = getDailyVolumeOf(hrid, level)
    const share = day ? amount / day : null
    const name = getTrans(getItemDetailOf(hrid).name) + (level ? ` +${level}` : "")
    const ratio = day === 0 ? t("近期零成交") : share == null ? "—" : share < 0.001 ? "<0.1%" : Format.percent(share, 1)
    return {
      key: `${buying}:${hrid}@${level}`,
      name,
      buying,
      amount,
      day,
      samples,
      ratio,
      pressure: day === 0 ? Infinity : share ?? -1
    }
  }
  return [
    ...props.purchases.filter(i => !i.npc && traded(i)).map(i => summarize(i, true)),
    ...props.outputs.filter(i => !i.keep && traded(i)).map(i => summarize(i, false))
  ].sort((a, b) => b.pressure - a.pressure)
})
</script>

<template>
  <details v-if="rows.length" class="route-volume">
    <summary>
      {{ t('成交量参考') }} · {{ Format.costTime(hours * 3600e9) }}
      <span v-if="rows[0].day != null" :class="{ danger: rows[0].pressure >= 1 }">
        {{ t(rows[0].buying ? '预计买入' : '预计卖出') }} {{ rows[0].name }} · {{ rows[0].ratio }}
      </span>
      <span v-else>{{ t('无成交量数据') }}</span>
    </summary>
    <p>{{ t('按可做工时估算，列出市场外购和出售。全服成交量仅供参考，实际可购数量请手动填写。') }}</p>
    <div class="market-scroll">
      <table>
        <thead>
          <tr>
            <th>{{ t('物品') }}</th>
            <th>{{ t('预计数量') }}</th>
            <th>{{ t('估算日成交量') }}</th>
            <th>{{ t('占成交量') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in rows" :key="item.key">
            <td>{{ t(item.buying ? '预计买入' : '预计卖出') }} · {{ item.name }}</td>
            <td :data-label="t('预计数量')">
              {{ Format.number(item.amount, 3) }}
            </td>
            <td :data-label="t('估算日成交量')">
              {{ item.day == null ? '—' : Format.number(item.day) }}
              <small v-if="item.samples"> · {{ item.samples === 1 ? t('1h × 24') : t('{0} 条均值 × 24', [item.samples]) }}</small>
            </td>
            <td :class="{ danger: item.pressure >= 1 }">
              {{ item.ratio }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </details>
</template>

<style scoped lang="scss">
.route-volume {
  margin-top: 12px;
  white-space: normal;
  summary {
    cursor: pointer;
    color: var(--el-color-primary);
    span {
      margin-inline-start: 12px;
      display: inline-block;
      color: var(--el-text-color-regular);
    }
  }
  p,
  small {
    color: var(--el-text-color-secondary);
  }
  .danger {
    color: var(--el-color-danger);
  }
  .market-scroll {
    overflow-x: auto;
  }
  @container (max-width: 660px) {
    table,
    tbody {
      display: block;
    }
    thead {
      position: absolute;
      clip-path: inset(50%);
      width: 1px;
      height: 1px;
      overflow: hidden;
    }
    tbody tr {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 3px 8px;
      padding: 8px 0;
      border-bottom: 1px solid var(--el-border-color-lighter);
      td {
        padding: 0;
        white-space: normal;
        overflow-wrap: anywhere;
        text-align: left;
        border: none;
      }
      td[data-label] {
        grid-column: 1 / -1;
        &::before {
          content: attr(data-label);
          color: var(--el-text-color-regular);
          margin-inline-end: 6px;
        }
      }
      td:last-child {
        grid-area: 1 / 2;
        text-align: right;
      }
    }
  }
  table {
    width: 100%;
    border-collapse: collapse;
    white-space: nowrap;
  }
  th,
  td {
    text-align: right;
    padding: 6px 10px;
    border-bottom: 1px solid var(--el-border-color-lighter);
    &:first-child {
      text-align: left;
    }
  }
}
</style>
