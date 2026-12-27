<script lang="ts" setup>
import type { GraphNode, GraphPin, NodeCalcResult } from "../types"
import ItemIcon from "@@/components/ItemIcon/index.vue"
import { ArrowDown, ArrowUp, Close } from "@element-plus/icons-vue"
import { computed } from "vue"
import { gatheringSkills, isGatherLocation } from "@/calculator/gather"
import { getItemDetailOf } from "@/common/apis/game"
import { getTrans } from "@/locales"
import { useGameStore } from "@/pinia/stores/game"

const props = defineProps<{
  node: GraphNode
  pins: GraphPin[]
  driver: boolean
  result?: NodeCalcResult
}>()
const emit = defineEmits<{
  dragStart: [node: GraphNode, event: PointerEvent]
  pinDragStart: [id: string, event: PointerEvent]
  toggleCollapse: []
  delete: []
  location: [node: GraphNode, hrid: string]
  count: [actions: number]
}>()

const { t } = useI18n()
const game = useGameStore()
function itemName(hrid: string) {
  return getTrans(getItemDetailOf(hrid)?.name ?? hrid)
}
const groups = computed(() => {
  const locations = Object.values(game.gameData?.actionDetailMap ?? {}).filter(isGatherLocation)
  return gatheringSkills.map(skill => ({
    skill,
    options: locations.filter(a => a.hrid.startsWith(`/actions/${skill}/`))
      .sort((a, b) => a.sortIndex - b.sortIndex)
      .map((action) => {
        const name = getTrans(action.name)
        const drops = action.dropTable!
        const outputs = drops.map(d => itemName(d.itemHrid) + (d.dropRate < 1 ? ` ${Math.round(d.dropRate * 100)}%` : "")).join(" · ")
        return {
          hrid: action.hrid,
          name,
          level: action.levelRequirement.level,
          outputs: outputs === name ? "" : outputs
        }
      })
  }))
})
const selected = computed(() => props.node.actionHrid && game.gameData?.actionDetailMap[props.node.actionHrid])
const skill = computed(() => props.node.actionHrid?.split("/")[2])
</script>

<template>
  <div
    class="func-node gather-node"
    :class="{ collapsed: node.collapsed }"
    :style="{ left: `${node.x}px`, top: `${node.y}px` }"
    @pointerdown="emit('dragStart', node, $event)"
  >
    <div class="head">
      <ItemIcon v-if="skill" :hrid="`/actions/${skill}`" :width="20" :height="20" />
      <strong>{{ skill ? t(skill) : t('三采集') }}</strong>
      <span v-if="selected" class="location">{{ getTrans(selected.name) }}</span>
      <el-button
        size="small" text :icon="node.collapsed ? ArrowDown : ArrowUp"
        :aria-label="node.collapsed ? t('展开') : t('折叠')"
        @pointerdown.stop @click.stop="emit('toggleCollapse')"
      />
      <el-button size="small" text :icon="Close" :aria-label="t('删除')" @pointerdown.stop @click.stop="emit('delete')" />
    </div>
    <div v-if="!node.collapsed" class="controls" @pointerdown.stop>
      <el-select
        :model-value="node.actionHrid"
        filterable size="small" :placeholder="t('选择采集地点或产物')"
        @change="hrid => emit('location', node, hrid)"
      >
        <template #label>
          <span v-if="selected">Lv.{{ selected.levelRequirement.level }} · {{ getTrans(selected.name) }}</span>
        </template>
        <el-option-group v-for="group in groups" :key="group.skill" :label="t(group.skill)">
          <el-option
            v-for="opt in group.options"
            :key="opt.hrid" :value="opt.hrid"
            :label="[t(group.skill), opt.name, opt.outputs].join(' ')"
            class="gather-location"
          >
            <span>Lv.{{ opt.level }} · {{ opt.name }}</span>
            <small v-if="opt.outputs">{{ opt.outputs }}</small>
          </el-option>
        </el-option-group>
      </el-select>
      <div v-if="selected" class="actions">
        <span>{{ t('采集次数') }}</span>
        <el-input-number
          v-if="driver" :model-value="node.count ?? 100" :aria-label="t('采集次数')"
          size="small" :min="1" :precision="0" :value-on-clear="100"
          @update:model-value="n => emit('count', n ?? 100)"
        />
        <span v-else>{{ result?.actions?.toLocaleString(undefined, { maximumFractionDigits: 3 }) ?? t('按连线配平') }}</span>
      </div>
    </div>
    <div v-if="pins.length" class="outputs">
      <div
        v-for="pin in pins" :key="pin.id" class="output"
        :title="itemName(pin.itemHrid)" :data-pin-id="pin.id"
        @pointerdown.stop="emit('pinDragStart', pin.id, $event)"
      >
        <ItemIcon v-if="!node.collapsed" :hrid="pin.itemHrid" :width="20" :height="20" />
        <span class="pin" />
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.gather-node {
  position: absolute;
  width: 272px;
  padding: 8px 12px;
  border-radius: 8px;
  border: 2px solid #d6ab13;
  background: var(--el-bg-color);
  background: color-mix(in srgb, #facc15 14%, var(--el-bg-color));
  color: var(--el-text-color-primary);
  cursor: grab;
  user-select: none;
}
.head,
.actions,
.outputs {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}
.head {
  .location {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .el-button {
    margin: 0;
    padding: 4px;
  }
  .el-button:first-of-type {
    margin-left: auto;
  }
}
.controls {
  cursor: default;
  margin-top: 6px;
}
.actions {
  margin-top: 6px;
  justify-content: space-between;
}
.outputs {
  justify-content: space-around;
  margin: 8px 0 -17px;
  gap: 2px;
}
.output {
  cursor: crosshair;
  display: grid;
  justify-items: center;
  gap: 3px;
}
.pin {
  display: block;
  width: 14px;
  height: 14px;
  background: #fde047;
  border: 2px solid #987600;
  border-radius: 50%;
}
.gather-location {
  height: auto;
  line-height: 20px;
  padding-block: 6px;
  max-width: min(400px, 88vw);
  small {
    white-space: normal;
    display: block;
    color: var(--el-text-color-secondary);
  }
}
</style>
