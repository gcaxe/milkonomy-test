import type { MultistepPlan } from "@/pages/multistep/types"
import type { BalanceResult } from "@/pages/multistep/utils/balance"
import { mount } from "@vue/test-utils"
import { expect, it, vi } from "vitest"
import i18n from "@/locales"
import RiskPanel from "@/pages/multistep/checkup/RiskPanel.vue"

const sample = vi.hoisted(() => vi.fn(() => ({
  profit: 0,
  cash: 0,
  hours: 0,
  stocked: true,
  byStep: [0],
  active: [true]
})))
vi.mock("@/common/apis/game", () => ({ getItemDetailOf: () => ({ name: "Sunstone" }) }))
vi.mock("@/pages/multistep/utils/riskPlan", () => ({
  prepareRisk: () => ({ unit: 1, sample })
}))

it("已体检就显示所有收益区间，点模拟才抽样，真实零值与未模拟分开显示", async () => {
  const wrapper = mount(RiskPanel, {
    props: {
      plan: {} as MultistepPlan,
      result: {
        driver: { hrid: "/items/sunstone", count: 10 },
        steps: [{ funcId: "f0", mainHrid: "/items/sunstone", actionLabel: "转化" }]
      } as BalanceResult,
      batches: 1,
      limits: { quantities: {} }
    },
    global: { plugins: [i18n] }
  })
  try {
    const metrics = () => wrapper.findAll(".metrics strong").map(el => el.text())
    const funds = () => wrapper.findAll(".fund strong").map(el => el.text())
    expect(metrics()).toEqual(Array.from({ length: 6 }, () => "—"))
    expect(wrapper.findAll(".band > strong").map(el => el.text())).toEqual(["±1σ", "±2σ", "±3σ", "±20%"])
    expect(funds()).toEqual(["—", "—", "—", "—"])
    expect(wrapper.get("details[open]").text()).toContain("未开工 —")
    expect(wrapper.text()).not.toContain("目标未达到")
    expect(sample).not.toHaveBeenCalled()
    await wrapper.get("button.el-button--primary").trigger("click")
    await vi.waitFor(() => expect(funds()).toEqual(["0", "0", "0", "0"]), { timeout: 5000 })
    expect(metrics()[3]).toBe("0%")
    expect(wrapper.get(".band").text()).toContain("100%")
    expect(sample).toHaveBeenCalledTimes(20000)
    await wrapper.setProps({ batches: 2 })
    expect(funds()).toEqual(["—", "—", "—", "—"])
    expect(sample).toHaveBeenCalledTimes(20000)
  } finally {
    wrapper.unmount()
  }
}, 15000)
