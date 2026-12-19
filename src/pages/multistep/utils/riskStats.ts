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

/** 例如 99.9 / 100 × 10000 在双精度中略大于 9990。只对整数附近的乘除尾差取整。 */
function requiredHits(n: number, target: number) {
  const count = n * target
  return Math.max(1, Math.ceil(count - 2 * Number.EPSILON * count))
}

export function intervalCheck(s: Simulation, width: number, target: number, capital = Infinity, maxHours = Infinity) {
  if (!(width >= 0 && target > 0 && target <= 1 && maxHours > 0)) throw new RangeError("invalid interval")
  const lower = s.mean - width
  const upper = s.mean + width
  const inside = (o: Observation) => o.profit >= lower && o.profit <= upper
  // 分母始终是全体批次。只有同时满足利润、货量和工时的样本才有可能通过备料资金要求。
  const eligible = s.estimate.filter(o => o.stocked && o.hours <= maxHours && inside(o)).map(o => o.cash).sort((a, b) => a - b)
  const rank = requiredHits(s.estimate.length, target)
  const required = rank <= eligible.length ? Math.ceil(eligible[rank - 1]) : null
  // 当前预算下按固定顺序归因，每个未达标批次只统计一次。
  const failures = { outside: 0, shortage: 0, overtime: 0, overBudget: 0 }
  let current = 0
  let hits = 0
  for (const o of s.validation) {
    if (!inside(o)) {
      failures.outside++
      continue
    }
    if (!o.stocked) {
      failures.shortage++
      continue
    }
    if (o.hours > maxHours) {
      failures.overtime++
      continue
    }
    if (o.cash <= capital) current++
    else failures.overBudget++
    if (required != null && o.cash <= required) hits++
  }
  const n = s.validation.length
  return {
    lower,
    upper,
    required,
    ceiling: eligible.length / s.estimate.length,
    coverage: (n - failures.outside) / n,
    failures,
    current: current / n,
    checked: required == null ? null : { rate: hits / n, range: wilson95(hits, n), met: hits >= requiredHits(n, target) }
  }
}
