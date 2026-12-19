import { PriceStatus, useGameStoreOutside } from "@/pinia/stores/game"

import { useMemory } from "./useMemory"
// 自定义 Hook
export function usePriceStatus(key: string, defaultValue?: { buyStatus?: PriceStatus, sellStatus?: PriceStatus }) {
  const priceStatus = useMemory(key, {
    buyStatus: defaultValue?.buyStatus || PriceStatus.ASK,
    sellStatus: defaultValue?.sellStatus || PriceStatus.BID
  }, 0)

  onBeforeMount(() => {
    useGameStoreOutside().buyStatus = priceStatus.value.buyStatus
    useGameStoreOutside().sellStatus = priceStatus.value.sellStatus
  })

  // 同一页面切换展示模式时不会重新挂载，保留当前报价，离开页面时才重置。
  onBeforeRouteLeave((to, from) => {
    if (from.meta.viewKey && from.meta.viewKey === to.meta.viewKey) return
    useGameStoreOutside().resetPriceStatus()
  })

  function onChange() {
    priceStatus.value = {
      buyStatus: useGameStoreOutside().buyStatus,
      sellStatus: useGameStoreOutside().sellStatus
    }
  }
  return onChange
}
