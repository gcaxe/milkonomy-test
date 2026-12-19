import { pinyin } from "@/vendor/pinyin-pro/index.mjs"

/** 汉字 → 无声调小写拼音串（如 太阳石 → taiyangshi），供搜索过滤用 */
export function pinyinOf(text: string): string {
  const r = pinyin(text, { toneType: "none", type: "string", separator: "" })
  return typeof r === "string" ? r.toLowerCase() : ""
}

/** 搜索兼容拼音输入法用 v 代替 ü，同时保留原拼音、物品名和英文标识。 */
export function itemSearchText(hrid: string, label: string) {
  const spelling = pinyinOf(label)
  const aliases = spelling.includes("ü") ? [spelling, spelling.replaceAll("ü", "v")] : [spelling]
  return [label, hrid, ...aliases].join(" ").toLowerCase()
}
