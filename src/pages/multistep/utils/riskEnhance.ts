import type { Random } from "./riskSampling"
import { binomial, misses } from "./riskSampling"

interface Via {
  from: number
  to: number
  chance: number
}

/**
 * 逐级消去暂态，再逆序把路径上的转移拆回去。这样可以同时抽出尝试次数和保护次数，
 * 不必逐次模拟高等级强化，也不会把相关的两种成本当作独立事件。
 */
export function prepareEnhancement(rates: number[], blessed: number, protect: number) {
  const goal = rates.length
  const start = goal + 1
  const matrix = () => Array.from({ length: goal + 2 }, () => Array.from({ length: goal + 1 }, () => 0))
  const prob = matrix()
  prob[start][0] = 1
  if (!(blessed >= 0 && blessed <= 1)) throw new RangeError("invalid blessing")
  rates.forEach((p, i) => {
    if (!(p > 0 && p <= 1)) throw new RangeError("invalid enhancement")
    prob[i][i + 1] += p * (1 - blessed)
    prob[i][Math.min(goal, i + 2)] += p * blessed
    prob[i][i >= protect ? i - 1 : 0] += 1 - p
  })
  const stages = rates.map((_, i) => {
    const via: Via[] = []
    const exit = Math.min(1, prob[i].slice(i + 1).reduce((a, b) => a + b, 0))
    if (!exit) throw new RangeError("unreachable enhancement")
    for (let from = i + 1; from <= start; from++) {
      if (!prob[from][i]) continue
      for (let to = i + 1; to <= goal; to++) {
        const indirect = prob[from][i] * prob[i][to] / exit
        if (!indirect) continue
        prob[from][to] += indirect
        via.push({ from, to, chance: indirect / prob[from][to] })
      }
    }
    return { i, via, exit }
  }).reverse()
  return (items: number, random: Random) => {
    const counts = matrix()
    counts[start][goal] = items
    let actions = 0
    let protects = 0
    for (const { i, via, exit } of stages) {
      let visits = 0
      for (const { from, to, chance } of via) {
        const through = binomial(counts[from][to], chance, random)
        counts[from][to] -= through
        counts[from][i] += through
        counts[i][to] += through
        visits += through
      }
      counts[i][i] = misses(visits, exit, random)
    }
    for (let i = 0; i < goal; i++) {
      actions += counts[i].reduce((a, b) => a + b, 0)
      if (i >= protect) protects += counts[i][i - 1]
    }
    return { actions, protects }
  }
}
