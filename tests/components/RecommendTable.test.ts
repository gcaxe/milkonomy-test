import type { Match, Step } from "@/pages/multistep/utils/routeSearch"
import { mount } from "@vue/test-utils"
import { expect, it, vi } from "vitest"
import i18n from "@/locales"
import RecommendTable from "@/pages/multistep/components/RecommendTable.vue"

vi.mock("@/common/apis/game", () => ({ getItemDetailOf: (name: string) => ({ name }) }))
vi.mock("@/pages/multistep/components/RecommendDetails.vue", () => ({
  default: { props: ["row"], template: "<output>{{ row.costPD }}</output>" }
}))

// 起点和成品相同，成本及利润不同。最低满负荷利润在第二页，受限后排名反转。
function match(id: number): Match {
  function part(input: string, output: string, consumer: number) {
    const step: Step = {
      mainItemHrid: output,
      actionHrid: output,
      funcClass: "A",
      catalystRank: 0,
      inputs: [{ hrid: input, count: 1, price: 10 }],
      outputs: [{ hrid: output, count: 1, price: 100, tax: 4, main: true }],
      hiddenCost: 0,
      time: 3600e9
    }
    return { step, consumer, input: 0, output: 0, actions: 1, depth: consumer + 2 }
  }
  return {
    startItem: "raw",
    startPD: 12,
    finalItem: "end",
    finalPin: 0,
    route: [part(`mid-${id}`, "end", -1), part("raw", `mid-${id}`, 0)],
    extra: [],
    direct: null,
    advantagePD: id === 1 ? null : 11 - id,
    combinedProfitPD: id + 10,
    limitedProfitPD: id,
    hours: 1.5,
    primaryShare: 0.25,
    profitPD: 22 - id,
    profitPH: (22 - id) / 24,
    profitRate: 0.1,
    profitPerUnit: 1,
    taxPD: 2,
    savedTaxPD: 1,
    costPD: id
  }
}

function table(constrained = false, standbyProfit?: number) {
  return mount(RecommendTable, {
    props: {
      rows: Array.from({ length: 21 }, (_, i) => match(i + 1)),
      mode: "post",
      primary: "alchemy",
      constrained,
      standbyProfit
    },
    global: { plugins: [i18n] }
  })
}

it("全榜排序后分页，点击箭头指定方向，两种排序均把不可比较的路线放在末尾", async () => {
  const wrapper = table()
  const header = (label: string) => wrapper.findAll("th").find(th => th.text() === label)!
  const first = (label: string) => wrapper.get(".route-row").findAll("td")[wrapper.findAll("th").findIndex(th => th.text() === label)].text()
  const profit = header("满负荷日利润")
  expect(wrapper.findAll(".route-row")).toHaveLength(20)
  expect(profit.attributes("aria-sort")).toBe("descending")
  await profit.get(".ascending").trigger("click")
  expect(profit.attributes("aria-sort")).toBe("ascending")
  expect(first("满负荷日利润")).toBe("1")
  await profit.get(".ascending").trigger("click")
  expect(profit.attributes("aria-sort")).toBeUndefined()
  expect(first("满负荷日利润")).toBe("21")
  const diff = "比单做末步 / 天"
  for (const value of ["-10", "+9"]) {
    await header(diff).get("button").trigger("click")
    expect(first(diff)).toBe(value)
    await wrapper.get(".btn-next").trigger("click")
    expect(wrapper.findAll(".route-row")).toHaveLength(1)
    expect(first(diff)).toBe("—")
  }
  wrapper.unmount()
})

it.each([undefined, 10])("按限制或备用项目选择默认排序，详情跨全部可见列，备用利润 %s", async (standby) => {
  const wrapper = table(true, standby)
  expect(wrapper.get("[aria-sort=descending]").text()).toBe(standby ? "含备用项目的日利润" : "受限日利润")
  const values = wrapper.get(".route-row").findAll("td").map(td => td.text())
  expect(values.slice(4, -7)).toEqual([...(standby ? ["31"] : []), "21", "1h30m", "25%"])
  await wrapper.get(".expand-button").trigger("click")
  expect(wrapper.get("td[colspan]").attributes("colspan")).toBe(String(values.length))
  expect(wrapper.get("output").text()).toBe("21")
  wrapper.unmount()
})

it("本页不变时保留多行详情，换页或筛选改变路线后不串用同名配方的详情", async () => {
  const wrapper = table()
  const input = wrapper.get(".tools input")
  const details = () => wrapper.findAll("output").map(el => el.text())
  await wrapper.findAll(".expand-button")[0].trigger("click")
  await wrapper.findAll(".expand-button")[1].trigger("click")
  await input.setValue("raw")
  expect(details()).toEqual(["1", "2"])
  await wrapper.get(".expand-button").trigger("click")
  expect(details()).toEqual(["2"])
  await wrapper.get(".btn-next").trigger("click")
  expect(details()).toEqual([])
  await wrapper.get(".expand-button").trigger("click")
  expect(details()).toEqual(["21"])
  await input.setValue("mid-15")
  expect(details()).toEqual([])
  expect(wrapper.get(".expand-button").attributes("aria-expanded")).toBe("false")
  await wrapper.get(".expand-button").trigger("click")
  expect(details()).toEqual(["15"])
  wrapper.unmount()
})
