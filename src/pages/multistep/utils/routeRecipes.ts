import type { PlanReader } from "./planBytes"
import type { PlanGraph } from "./planGraph"
import { hridOf, idOf } from "./planBytes"
import { PlanImportError } from "./planImportError"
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

type Enhancement = NonNullable<Step["enhance"]>
const enhanceAction = "/actions/enhancing/enhance"

function validEnhancement({ enhanceLevel, protectLevel, protectionHrid }: Enhancement) {
  return Number.isInteger(enhanceLevel) && Number.isInteger(protectLevel)
    && enhanceLevel <= 20 && protectLevel >= 2 && protectLevel <= enhanceLevel
    && protectionHrid.startsWith("/items/") && idOf(protectionHrid) > 0
}

function enhancementInputs(inputs: number[], enhance: Enhancement) {
  const pins: Step["inputs"] = inputs.map((id) => {
    const hrid = hridOf(id)
    return { hrid, auto: hrid === "/items/coin" }
  })
  if (enhance.protectLevel < enhance.enhanceLevel) pins.push({ hrid: enhance.protectionHrid })
  return pins
}

function matches(step: Step, [, action, inputs, outputs, catalysts]: Recipe) {
  if (idOf(step.actionHrid) !== action) return false
  const rank = step.catalystRank
  if (rank && !catalysts) return false
  if (outputs.length !== step.outputs.length || outputs.some((id, i) => idOf(step.outputs[i].hrid) !== id)) return false
  // 末尾自动消耗的茶和金币不生成节点。保护材料前的金币空位则必须与编号表一致。
  let count = step.inputs.length
  while (count && step.inputs[count - 1].auto) count--
  if (step.actionHrid === enhanceAction) {
    if (step.funcClass !== "C" || !step.enhance || !validEnhancement(step.enhance)) return false
    const expected = enhancementInputs(inputs, step.enhance)
    if (count > expected.length) return false
    return expected.every((pin, i) => {
      const actual = step.inputs[i]
      if (pin.auto) return i >= count || (actual.auto && (!actual.hrid || actual.hrid === pin.hrid))
      return i < count && !actual.auto && actual.hrid === pin.hrid
    })
  }
  if (step.enhance || step.funcClass !== (catalysts ? "B" : "A")) return false
  if (count !== inputs.length + Number(!!rank)) return false
  for (let i = 0; i < count; i++) {
    const id = i < inputs.length ? inputs[i] : catalysts?.[rank - 1]
    if (step.inputs[i].auto || idOf(step.inputs[i].hrid) !== id) return false
  }
  return true
}

/** 全部动作与固定引脚匹配才写 03 或 04，未收录的配方仍由 02 逐个记录实际引脚。 */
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
  const code = reader.uint()
  if (code >= recipes.length * 3) throw new PlanImportError("unknown")
  const [main, action, inputs, outputs, catalysts] = recipes[Math.floor(code / 3)]
  const catalystRank = code % 3 as 0 | 1 | 2
  if (catalystRank && !catalysts) throw new Error("配方不支持催化剂")
  const pin = (id: number) => ({ hrid: hridOf(id) })
  const actionHrid = hridOf(action)
  const enhance = actionHrid === enhanceAction
    ? { enhanceLevel: reader.uint(20), protectLevel: reader.uint(20), protectionHrid: reader.id() }
    : undefined
  if (enhance && !validEnhancement(enhance)) throw new Error("强化设置无效")
  const materials = enhance ? enhancementInputs(inputs, enhance) : inputs.map(pin)
  if (catalystRank && catalysts) materials.push(pin(catalysts[catalystRank - 1]))
  return {
    funcClass: enhance ? "C" : catalysts ? "B" : "A",
    mainItemHrid: hridOf(main),
    actionHrid,
    enhance,
    catalystRank,
    inputs: materials,
    outputs: outputs.map(pin)
  }
}
