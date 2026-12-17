import { expect, it } from "vitest"
import { itemSearchText } from "@/common/utils/pinyin"

it("效率茶可通过名称、英文标识、原拼音或输入法的 v 搜到", () => {
  const text = itemSearchText("/items/efficiency_tea", "效率茶")
  for (const term of ["效率茶", "efficiency_tea", "xiaolücha", "xiaolvcha"]) expect(text).toContain(term)
  expect(itemSearchText("/items/sunstone", "太阳石")).toContain("taiyangshi")
})
