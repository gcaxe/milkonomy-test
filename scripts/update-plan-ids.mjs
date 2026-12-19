import { readFileSync, writeFileSync } from "node:fs"

// 配方码的永久编号。只在末尾追加，保留退役物品。不得按新版的顺序重新编号。
// 运行 node scripts/update-plan-ids.mjs [游戏数据 JSON 路径]
const table = new URL("../src/pages/multistep/utils/planIds.json", import.meta.url)
const data = JSON.parse(readFileSync(process.argv[2] ?? new URL("../public/data/data.json", import.meta.url), "utf8"))
const ids = JSON.parse(readFileSync(table, "utf8"))
const seen = new Set(Object.values(ids))
if (seen.size !== Object.keys(ids).length || [...seen].some(id => !Number.isSafeInteger(id) || id <= 0)) {
  throw new Error("配方编号表存在冲突")
}
let next = Math.max(0, ...seen)
for (const [prefix, map] of [["/items/", data.itemDetailMap], ["/actions/", data.actionDetailMap]]) {
  for (const hrid of Object.keys(map).sort()) {
    if (!hrid.startsWith(prefix) || map[hrid].hrid !== hrid) throw new Error(`数据标识不一致 ${hrid}`)
    if (!Object.hasOwn(ids, hrid)) ids[hrid] = ++next
  }
}
const added = Object.keys(ids).length - seen.size

// 搜索配方表按行号引用，历史行永不改写。配方变更时连同新的引脚顺序另加一行。
// 每行 [主物品, 动作, 输入, 输出, 可选的两档催化剂]，只存编号，不依赖行情与装配。
const recipesFile = new URL("../src/pages/multistep/utils/planRecipes.json", import.meta.url)
const recipes = JSON.parse(readFileSync(recipesFile, "utf8"))
const initial = recipes.length
const keys = new Set(recipes.map(row => JSON.stringify(row)))
if (keys.size !== initial) throw new Error("配方表存在重复行")
function addRecipe(main, action, inputs, outputs, catalysts) {
  const row = [ids[main], ids[action], inputs.map(k => ids[k]), outputs.map(k => ids[k])]
  if (catalysts) row.push(catalysts.map(k => ids[k]))
  if (row.flat().some(id => !id)) throw new Error(`配方引用了无编号物品或动作 ${main} ${action}`)
  const key = JSON.stringify(row)
  if (keys.has(key)) return
  recipes.push(row)
  keys.add(key)
}

function items(list) {
  return (list ?? []).map(item => item.itemHrid)
}
const crafts = new Set(["brewing", "cooking", "cheesesmithing", "crafting", "tailoring"])
for (const action of Object.keys(data.actionDetailMap).sort()) {
  if (!crafts.has(action.split("/")[2])) continue
  const detail = data.actionDetailMap[action]
  const inputs = items(detail.inputItems)
  if (detail.upgradeItemHrid) inputs.unshift(detail.upgradeItemHrid)
  const products = items(detail.outputItems)
  for (const main of products) {
    addRecipe(main, action, inputs, [...products, ...items(detail.essenceDropTable), ...items(detail.rareDropTable)])
  }
}

for (const main of Object.keys(data.itemDetailMap).sort()) {
  const { alchemyDetail: alchemy, itemLevel } = data.itemDetailMap[main]
  if (!alchemy) continue
  // 与炼金计算器的非强化产物顺序一致。运行时会逐个验证引脚，未匹配时仍能生成 02 码。
  const crate = itemLevel < 35 ? "small" : itemLevel < 70 ? "medium" : "large"
  const rare = [`/items/${crate}_artisans_crate`, "/items/alchemy_essence"]
  function addAlchemy(action, catalyst, outputs) {
    const catalysts = [`/items/catalyst_of_${catalyst}`, "/items/prime_catalyst"]
    addRecipe(main, `/actions/alchemy/${action}`, [main], [...outputs, ...rare], catalysts)
  }
  if (alchemy.isCoinifiable) addAlchemy("coinify", "coinification", ["/items/coin"])
  if (alchemy.decomposeItems) addAlchemy("decompose", "decomposition", items(alchemy.decomposeItems))
  if (alchemy.transmuteDropTable) addAlchemy("transmute", "transmutation", items(alchemy.transmuteDropTable))
}

// 强化以本体和强化材料为固定引脚，保留自动金币所在的位置。
// 目标等级、起保等级与保护物品随每条路线保存，不为每种组合重复分配编号。
for (const main of Object.keys(data.itemDetailMap).sort()) {
  const costs = data.itemDetailMap[main].enhancementCosts
  if (costs?.length) addRecipe(main, "/actions/enhancing/enhance", [main, ...items(costs)], [main])
}

if (added) writeFileSync(table, `${JSON.stringify(ids, null, 2)}\n`)
console.log(`新增 ${added}，共 ${Object.keys(ids).length} 个配方编号`)
if (recipes.length > initial) {
  const lines = recipes.map(row => `  ${JSON.stringify(row).replaceAll(",", ", ")}`)
  writeFileSync(recipesFile, `[\n${lines.join(",\n")}\n]\n`)
}
console.log(`新增 ${recipes.length - initial}，共 ${recipes.length} 个搜索配方编号`)
