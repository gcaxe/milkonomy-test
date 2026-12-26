import { mount } from "@vue/test-utils"
import { expect, it, vi } from "vitest"
import i18n from "@/locales"
import RouteVolume from "@/pages/multistep/components/RouteVolume.vue"
import VolumeHint from "@/pages/multistep/components/VolumeHint.vue"

const lookup = vi.hoisted(() => vi.fn((hrid: string, level = 0) => {
  if (hrid === "unknown") return { day: null, samples: 0 }
  if (hrid === "quiet") return { day: 0, samples: 1 }
  return { day: level ? 10 : 100, samples: 4 }
}))
vi.mock("@/common/apis/game", () => ({ getDailyVolumeOf: lookup, getItemDetailOf: (hrid: string) => ({ name: hrid, isTradable: hrid !== "crate" }) }))
vi.mock("@/pinia/stores/game", () => ({ COIN_HRID: "/items/coin" }))

const global = { plugins: [i18n] }
function input(hrid: string, npc = false) {
  return { hrid, npc, level: 0, perDay: 20 }
}
function output(hrid: string, keep = false) {
  return { hrid, keep, level: 3, perDay: 30 }
}

it("搜索详情按可做工时列市场交易，忽略金币、商店和保留产物，高占比优先", async () => {
  const wrapper = mount(RouteVolume, { global, props: {
    hours: 12,
    purchases: [input("/items/coin"), input("npc", true), input("raw")],
    outputs: [output("kept", true), output("/items/coin"), output("crate"), output("enhanced")]
  } })
  const rows = wrapper.findAll("tbody tr")
  expect(rows).toHaveLength(2)
  expect(rows[0].text()).toContain("enhanced +3")
  expect(rows[0].text()).toContain("150%")
  expect(rows[1].text()).toContain("10%")
  expect(wrapper.get("summary").text()).toContain("150%")
  await wrapper.setProps({ hours: 6 })
  expect(wrapper.get("summary").text()).toContain("75%")
  expect(wrapper.find(".danger").exists()).toBe(false)
  await wrapper.setProps({ hours: 0.001 })
  expect(wrapper.get("summary").text()).toContain("<0.1%")
  await wrapper.setProps({ outputs: [output("kept", true)], purchases: [] })
  expect(wrapper.find("details").exists()).toBe(false)
})

it("零成交与缺少记录分别显示，选料提示显示样本来源", async () => {
  const wrapper = mount(RouteVolume, { global, props: {
    hours: 24,
    purchases: [input("unknown"), input("quiet")],
    outputs: []
  } })
  expect(wrapper.get("summary").text()).toContain("近期零成交")
  expect(wrapper.findAll("tbody tr")[1].text()).toContain("—")
  expect(wrapper.text()).not.toMatch(/NaN|Infinity|undefined/)
  const hint = mount(VolumeHint, { global, props: { hrid: "raw" } })
  expect(hint.text()).toContain("4 条均值 × 24")
  await hint.setProps({ hrid: "quiet" })
  expect(hint.text()).toMatch(/0\s+· 1h × 24/)
  await hint.setProps({ hrid: "unknown" })
  expect(hint.text()).toContain("—")
  expect(hint.text()).not.toContain("× 24")
})
