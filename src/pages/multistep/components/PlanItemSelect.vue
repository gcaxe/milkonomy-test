<script lang="ts" setup>
import type { ItemOption } from "../utils/items"
import ItemIcon from "@@/components/ItemIcon/index.vue"
import { computed, ref } from "vue"
import { itemSearchText } from "@/common/utils/pinyin"

const props = defineProps<{ options: ItemOption[], modelValue?: string }>()
const emit = defineEmits<{ (e: "update:modelValue", value: string): void }>()
// 禁用状态变化时保持字段映射不变，避免每个选择器重新过滤和测量下拉框。
const optionProps = { value: "hrid" }
const open = ref(false)
const query = ref("")

// 同张蓝图中，每行原料、每个红节点和每个加工动作都各有一个选择器。
// 关闭时只给组件当前项，点开时按需显示可见行，开始输入后才计算拼音。
const searchable = computed(() => props.options.map(item => ({
  item,
  text: itemSearchText(item.hrid, item.label)
})))
const options = computed(() => {
  if (!open.value) {
    const selected = props.modelValue && props.options.find(item => item.hrid === props.modelValue)
    return selected ? [selected] : []
  }
  if (!query.value) return props.options
  return searchable.value.filter(entry => entry.text.includes(query.value)).map(entry => entry.item)
})

function onVisible(visible: boolean) {
  open.value = visible
  if (!visible) query.value = ""
}

function filter(value: string) {
  query.value = value.trim().toLowerCase()
}
</script>

<template>
  <el-select-v2
    :model-value="modelValue"
    :options="options"
    :props="optionProps"
    :persistent="false"
    filterable
    :filter-method="filter"
    @visible-change="onVisible"
    @update:model-value="value => emit('update:modelValue', value)"
  >
    <template #default="{ item }">
      <div class="option-item">
        <ItemIcon :hrid="item.hrid" :width="20" :height="20" />
        <span>{{ item.label }}</span>
      </div>
    </template>
  </el-select-v2>
</template>

<style scoped lang="scss">
.option-item {
  display: flex;
  align-items: center;
  gap: 6px;
}
</style>
