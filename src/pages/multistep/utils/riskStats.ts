import type { Trial } from "./riskPlan"
import type { Random } from "./riskSampling"
import { randomSource } from "./riskSampling"

type Observation = Pick<Trial, "profit" | "cash" | "stocked" | "hours">
export interface Simulation {
  estimate: Observation[]
  validation: Observation[]
  mean: number
  variance: number
  sigma: number
  meanHours: number
  meanCash: number
  contribution: number[]
  idle: number[]
}

/** 在线更新样本方差和各步与整链的协方差，避免大额收支平方相减损失精度。 */
export async function simulateRisk(
  sample: (random: Random) => Trial,
  trials = 10000,
  signal?: AbortSignal,
  progress?: (fraction: number) => void
): Promise<Simulation> {
  if (!Number.isSafeInteger(trials) || trials < 2) throw new RangeError("invalid sample size")
  const random = randomSource(0x51A7C0DE)
  const estimate: Observation[] = []
  const validation: Observation[] = []
  const steps: number[] = []
  const covariance: number[] = []
  const idle: number[] = []
  let mean = 0
  let meanHours = 0
  let meanCash = 0
  let squares = 0
  let last = performance.now()
  signal?.throwIfAborted()
  for (let i = 1; i <= trials * 2; i++) {
    const { profit, cash, hours, stocked, byStep, active } = sample(random)
    const observation = { profit, cash, hours, stocked }
    if (i <= trials) {
      estimate.push(observation)
      const delta = profit - mean
      mean += delta / i
      squares += delta * (profit - mean)
      meanHours += (hours - meanHours) / i
      meanCash += (cash - meanCash) / i
      byStep.forEach((value, j) => {
        if (i === 1) steps[j] = covariance[j] = 0
        steps[j] += (value - steps[j]) / i
        covariance[j] += delta * (value - steps[j])
      })
    } else {
      validation.push(observation)
      active.forEach((ran, j) => {
        idle[j] = (idle[j] ?? 0) + Number(!ran)
      })
    }
    if (i % 32 === 0 && performance.now() - last >= 16) {
      progress?.(i / (trials * 2))
      await new Promise(resolve => setTimeout(resolve, 0))
      signal?.throwIfAborted()
      last = performance.now()
    }
  }
  const variance = squares / (trials - 1)
  return { estimate, validation, mean, meanHours, meanCash, variance, sigma: Math.sqrt(variance), idle: idle.map(v => v / trials), contribution: covariance.map(v => v / (trials - 1)) }
}

/** 只衡量固定区间和资金选定后，另一组模拟的命中率抽样误差。 */
export function wilson95(hits: number, n: number) {
  const rate = hits / n
  const z = 1.959963984540054
  const center = rate + z ** 2 / (2 * n)
  const radius = z * Math.sqrt((rate * (1 - rate) + z ** 2 / (4 * n)) / n)
  const scale = 1 + z ** 2 / n
  return [Math.max(0, (center - radius) / scale), Math.min(1, (center + radius) / scale)]
}

export function intervalCheck(s: Simulation, width: number, target: number, capital = Infinity) {
  if (!(width >= 0 && target > 0 && target <= 1)) throw new RangeError("invalid interval")
  const lower = s.mean - width
  const upper = s.mean + width
  const inside = (o: Observation) => o.profit >= lower && o.profit <= upper
  // 不在区间或货量不足的样本，即使无限资金也不达标。分母必须用全体模拟次数。
  const eligible = s.estimate.filter(o => o.stocked && inside(o)).map(o => o.cash).sort((a, b) => a - b)
  const rank = Math.ceil(s.estimate.length * target)
  const required = rank <= eligible.length ? Math.ceil(eligible[rank - 1]) : null
  let covered = 0
  let current = 0
  let hits = 0
  for (const o of s.validation) {
    if (!inside(o)) continue
    covered++
    if (!o.stocked) continue
    if (o.cash <= capital) current++
    if (required != null && o.cash <= required) hits++
  }
  const n = s.validation.length
  return {
    lower,
    upper,
    required,
    ceiling: eligible.length / s.estimate.length,
    coverage: covered / n,
    current: current / n,
    checked: required == null ? null : { rate: hits / n, range: wilson95(hits, n) }
  }
}
