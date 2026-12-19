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
if (added) writeFileSync(table, `${JSON.stringify(ids, null, 2)}\n`)
console.log(`新增 ${added}，共 ${Object.keys(ids).length} 个配方编号`)
