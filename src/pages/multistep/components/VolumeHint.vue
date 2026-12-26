<script lang="ts" setup>
import * as Format from "@@/utils/format"
import { computed } from "vue"
import { getDailyVolumeOf } from "@/common/apis/game"

const props = defineProps<{ hrid: string }>()
const { t } = useI18n()
const volume = computed(() => getDailyVolumeOf(props.hrid))
</script>

<template>
  <small class="volume-hint">
    {{ t('估算日成交量') }} {{ volume.day == null ? '—' : Format.number(volume.day) }}
    <template v-if="volume.samples">
      · {{ volume.samples === 1 ? t('1h × 24') : t('{0} 条均值 × 24', [volume.samples]) }}
    </template>
  </small>
</template>

<style scoped>
.volume-hint {
  flex-basis: 100%;
  line-height: 1.5;
  margin-top: 4px;
  color: var(--el-text-color-regular);
}
</style>
