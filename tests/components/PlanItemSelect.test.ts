import { mount } from "@vue/test-utils"
import { expect, it } from "vitest"
import { defineComponent, h } from "vue"
import PlanItemSelect from "@/pages/multistep/components/PlanItemSelect.vue"

it("物品下拉框只在展开时加载完整列表，收起后清空拼音查询并跟随选中值", async () => {
  const options = [
    { hrid: "/items/sunstone", label: "太阳石" },
    { hrid: "/items/moonstone", label: "月亮石" }
  ]
  const ElSelectV2 = defineComponent({
    props: { options: Array, filterMethod: Function },
    emits: ["visible-change", "update:modelValue"],
    setup(props, { emit }) {
      return () => h("button", {
        onFocus: () => emit("visible-change", true),
        onInput: () => props.filterMethod!(" yueLIANG "),
        onClick: () => emit("update:modelValue", options[1].hrid),
        onBlur: () => emit("visible-change", false)
      }, JSON.stringify(props.options))
    }
  })
  const wrapper = mount(PlanItemSelect, {
    props: { options, modelValue: options[0].hrid },
    global: { stubs: { ElSelectV2 } }
  })
  const shown = () => JSON.parse(wrapper.get("button").text())
  expect(shown()).toEqual([options[0]])
  await wrapper.get("button").trigger("focus")
  expect(shown()).toEqual(options)
  await wrapper.get("button").trigger("input")
  expect(shown()).toEqual([options[1]])
  await wrapper.get("button").trigger("click")
  expect(wrapper.emitted("update:modelValue")).toEqual([[options[1].hrid]])
  await wrapper.get("button").trigger("blur")
  await wrapper.setProps({ modelValue: options[1].hrid })
  expect(shown()).toEqual([options[1]])
  await wrapper.get("button").trigger("focus")
  expect(shown()).toEqual(options)
  wrapper.unmount()
})
