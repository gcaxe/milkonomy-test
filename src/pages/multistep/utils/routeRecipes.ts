import type { PlanReader } from "./planBytes"
import type { PlanGraph } from "./planGraph"
import { hridOf, idOf } from "./planBytes"
import rows from "./planRecipes.json"

type Step = PlanGraph["route"][number]["step"]
type Recipe = [main: number, action: number, inputs: number[], outputs: number[], catalysts?: number[]]
const recipes = rows as Recipe[]

// 只在生成搜索码时建索引。主物品相同的多种动作和历代引脚顺序都需要保留。
let byItem: Map<number, number[]> | undefined
function indexByItem() {
  const index = new Map<number, number[]>()
  recipes.forEach(([main], id) => {
    const list = index.get(main)
    if (list) list.push(id)
    else index.set(main, [id])
  })
  return index
}

function matches(step: Step, [, action, inputs, outputs, catalysts]: Recipe) {
  if (idOf(step.actionHrid) !== action || step.funcClass !== (catalysts ? "B" : "A")) return false
  const rank = step.catalystRank
  if (rank && !catalysts) return false
  if (outputs.length !== step.outputs.length || outputs.some((id, i) => idOf(step.outputs[i].hrid) !== id)) return false
  // 只省略末尾自动消耗的茶。新材料、空位、同名产物的数量和顺序都不能猜。
  let count = step.inputs.length
  while (count && step.inputs[count - 1].auto) count--
  if (count !== inputs.length + Number(!!rank)) return false
  for (let i = 0; i < count; i++) {
    const id = i < inputs.length ? inputs[i] : catalysts?.[rank - 1]
    if (step.inputs[i].auto || idOf(step.inputs[i].hrid) !== id) return false
  }
  return true
}

/** 全部动作均完全匹配才写 03。强化和未收录的配方仍由 02 逐个记录实际引脚。 */
export function recipeCodes(graph: PlanGraph) {
  byItem ??= indexByItem()
  const codes: number[] = []
  for (const { step } of graph.route) {
    const id = byItem.get(idOf(step.mainItemHrid))?.find(i => matches(step, recipes[i]))
    if (id == null) return
    codes.push(id * 3 + step.catalystRank)
  }
  return codes
}

export function readRecipe(reader: PlanReader): Step {
  const code = reader.uint(recipes.length * 3 - 1)
  const [main, action, inputs, outputs, catalysts] = recipes[Math.floor(code / 3)]
  const catalystRank = code % 3 as 0 | 1 | 2
  if (catalystRank && !catalysts) throw new Error("配方不支持催化剂")
  const pin = (id: number) => ({ hrid: hridOf(id) })
  const materials = inputs.map(pin)
  if (catalystRank && catalysts) materials.push(pin(catalysts[catalystRank - 1]))
  return {
    funcClass: catalysts ? "B" : "A",
    mainItemHrid: hridOf(main),
    actionHrid: hridOf(action),
    catalystRank,
    inputs: materials,
    outputs: outputs.map(pin)
  }
}
