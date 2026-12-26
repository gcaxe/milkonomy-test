import { mount } from "@vue/test-utils"
import { expect, it, vi } from "vitest"
import { nextTick } from "vue"
import { createMemoryHistory, createRouter } from "vue-router"
import AppMain from "@/layouts/components/AppMain/index.vue"
import i18n from "@/locales"
import { pinia } from "@/pinia"
import { PriceStatus, useGameStore } from "@/pinia/stores/game"
import { useMultistepRecommendStore } from "@/pinia/stores/multistep"
import { publicRoutes } from "@/router/routes/public"

const search = vi.hoisted(() => vi.fn())
vi.mock("@/pages/multistep/utils/recommend", async importOriginal => ({
  ...await importOriginal<typeof import("@/pages/multistep/utils/recommend")>(),
  searchChains: search
}))
vi.mock("@/layouts/components", () => ({ Footer: { template: "<footer />" } }))
vi.mock("@/pages/dashboard/components/GameInfo.vue", () => ({ default: { template: "<div />" } }))
vi.mock("@/pages/dashboard/components/ActionConfig.vue", () => ({ default: { template: "<div />" } }))
vi.mock("@/common/apis/player", () => ({ getActionConfigOf: vi.fn() }))
vi.mock("@/pages/multistep/utils/recipes", () => ({ findProducingActionOf: vi.fn() }))
vi.mock("@/pages/multistep/components/RecommendTable.vue", () => ({
  default: { props: ["rows", "mode"], template: "<output>{{ mode }} {{ rows[0] }}</output>" }
}))

it("切榜复用表单和自选报价，重建本榜结果，导航中止旧搜索并在离开时重置报价", async () => {
  const routes = publicRoutes.find(route => route.path === "/multistep-tools")!.children!
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [...routes, { path: "/other", component: { template: "<div />" } }]
  })
  const game = useGameStore(pinia)
  game.$patch({ gameData: { itemDetailMap: {}, actionDetailMap: {} }, marketData: { timestamp: 1 } })
  const store = useMultistepRecommendStore(pinia)
  const key = "recommend-pre-price-status"
  localStorage.setItem(key, JSON.stringify({ buyStatus: PriceStatus.BID, sellStatus: PriceStatus.ASK }))
  await router.push("/recommend-post")
  const wrapper = mount(AppMain, {
    global: { plugins: [router, pinia, i18n], stubs: { ElBacktop: true, ExcludeItemsPanel: true } }
  })
  try {
    search.mockResolvedValueOnce({
      stats: { searched: 1, pre: 1, post: 1 },
      rejected: { pre: {}, post: {} },
      candidates: { pre: ["A"], post: ["B"] }
    })
    const form = wrapper.get(".fields")
    expect(wrapper.find(".specialties").exists()).toBe(false)
    expect(wrapper.text()).toContain("排除技能书")
    expect(wrapper.text()).toContain("排除成交量不足 1 小时的配方")
    // 上次在税前选择的强化条件不应限制税后，即使起保参数在税前无效。
    store.filters.specialty = "enhance"
    store.filters.protectLevel = 12
    await form.trigger("submit")
    await vi.waitFor(() => expect(wrapper.get("output").text()).toBe("post B"))
    expect(search.mock.calls[0][0]).toMatchObject({
      primary: undefined,
      secondary: undefined,
      minPrimaryShare: 0,
      enhance: undefined,
      sharedOutputs: true
    })
    store.filters.specialty = "two"
    store.filters.minShare = 75
    await nextTick()
    expect(wrapper.get("output").text()).toBe("post B")
    store.filters.specialty = "all"
    store.filters.protectLevel = 7
    store.filters.minShare = 0
    const table = wrapper.get("output").element
    await router.push({ name: "RecommendPre" })
    await nextTick()
    expect(wrapper.find(".specialties").exists()).toBe(true)
    expect(wrapper.text()).not.toContain("排除技能书")
    expect(wrapper.get(".fields").element).toBe(form.element)
    expect(wrapper.get("output").element).not.toBe(table)
    expect(wrapper.get("output").text()).toBe("pre A")
    expect([game.buyStatus, game.sellStatus]).toEqual([PriceStatus.BID, PriceStatus.ASK])
    expect(search).toHaveBeenCalledTimes(1)

    const previous = store.run
    let finish!: () => void
    search.mockImplementationOnce(() => new Promise<void>((resolve) => {
      finish = resolve
    }))
    await form.trigger("submit")
    await vi.waitFor(() => expect(search).toHaveBeenCalledTimes(2))
    const signal: AbortSignal = search.mock.calls[1][2]
    expect(signal.aborted).toBe(false)
    await router.push("/recommend-post")
    await nextTick()
    expect(signal.aborted).toBe(true)
    finish()
    await vi.waitFor(() => expect(wrapper.get("output").text()).toBe("post B"))
    expect(store.run).toBe(previous)
    await router.push("/recommend-pre")
    await router.push("/other")
    expect([game.buyStatus, game.sellStatus]).toEqual([PriceStatus.ASK, PriceStatus.BID])
    expect(wrapper.find(".fields").exists()).toBe(false)
  } finally {
    wrapper.unmount()
    localStorage.removeItem(key)
  }
}, 15000)
