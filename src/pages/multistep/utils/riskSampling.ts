/** 每次体检独立的可复现随机序列，避开 log(0) 和端点。 */
export function randomSource(seed: number) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0
    let z = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    z ^= z + Math.imul(z ^ (z >>> 7), 61 | z)
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296 + 0.5 / 4294967296
  }
}

export type Random = () => number

/** Marsaglia–Tsang，这里只用正整数形状参数。 */
function gamma(shape: number, random: Random) {
  const d = shape - 1 / 3
  for (;;) {
    const z = Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random())
    const v = (1 + z / Math.sqrt(9 * d)) ** 3
    if (v > 0 && Math.log(random()) < z * z / 2 + d * (1 - v + Math.log(v))) return d * v
  }
}

/** 按第 k 个均匀次序统计量拆分二项分布。小期望用几何等待，保留稀有事件的离散概率。 */
export function binomial(n: number, p: number, random: Random): number {
  if (!Number.isSafeInteger(n) || n < 0 || !Number.isFinite(p)) throw new RangeError("invalid binomial")
  if (!n || p <= 0) return 0
  if (p >= 1) return n
  if (p > 0.5) return n - binomial(n, 1 - p, random)
  if (n * p < 12) {
    let hits = 0
    const logMiss = Math.log1p(-p)
    while (n > 0) {
      n -= 1 + Math.floor(Math.log(random()) / logMiss)
      if (n >= 0) hits++
    }
    return hits
  }
  const k = Math.floor(n * p) + 1
  const a = gamma(k, random)
  const x = a / (a + gamma(n - k + 1, random))
  return x > p
    ? binomial(k - 1, p / x, random)
    : k + binomial(n - k, (p - x) / (1 - x), random)
}

/** 达到 n 次命中前的未命中次数。负二项 = Gamma 混合泊松，用到达时刻切分大参数。 */
export function misses(n: number, p: number, random: Random) {
  if (!Number.isSafeInteger(n) || n < 0 || !(p > 0 && p <= 1)) throw new RangeError("invalid stopping rule")
  if (n === 0 || p === 1) return 0
  let remaining = gamma(n, random) * (1 - p) / p
  let count = 0
  while (remaining > 20) {
    const k = Math.floor(remaining)
    if (!Number.isSafeInteger(k)) throw new RangeError("too many actions")
    const time = gamma(k, random)
    if (time > remaining) return count + binomial(k - 1, remaining / time, random)
    remaining -= time
    count += k
  }
  while (remaining > 0) {
    remaining += Math.log(random())
    if (remaining > 0) count++
  }
  return count
}

export interface Outcome {
  probability: number
  // 同一次判定中的输入消耗和联合产物。每个引脚至多属于一组随机事件。
  amounts: [number, number][]
}

export interface Roll {
  fixed: number[]
  groups: Outcome[][]
  hours: number
}

function draw(group: Outcome[], times: number, amounts: number[], random: Random) {
  let remaining = group.reduce((s, o) => s + o.probability, 0)
  for (let i = 0; i < group.length && times; i++) {
    const o = group[i]
    const count = i === group.length - 1 ? times : binomial(times, o.probability / remaining, random)
    for (const [slot, amount] of o.amounts) amounts[slot] += amount * count
    remaining -= o.probability
    times -= count
  }
}

/** 以指定输入用完（正向）或指定产物做够（反向）为停止条件。对驱动事件做条件抽样，其他掉落按实际尝试次数抽。 */
export function prepareRoll(roll: Roll, driver: number, reverse: boolean) {
  const groups = roll.groups.map((group) => {
    const sum = group.reduce((s, o) => s + o.probability, 0)
    if (group.some(o => !(o.probability >= 0)) || sum > 1 + 1e-10) throw new RangeError("invalid probabilities")
    return [...group, { probability: Math.max(0, 1 - sum), amounts: [] }].filter(o => o.probability > 0)
  })
  const quantity = (o: Outcome) => o.amounts.find(([slot]) => slot === driver)?.[1] ?? 0
  const driven = groups.find(g => g.some(o => quantity(o) > 0))
  const others = groups.filter(g => g !== driven)
  const hit = driven?.filter(o => quantity(o) > 0) ?? []
  const miss = driven?.filter(o => !quantity(o)) ?? []
  const unit = driven ? Math.min(...hit.map(quantity)) : roll.fixed[driver]
  if (!(unit > 0 && Number.isFinite(unit))) throw new RangeError("invalid driver")
  const p = Math.min(1, hit.reduce((s, o) => s + o.probability, 0))
  const double = hit.some(o => quantity(o) !== unit)
  if (double && (!reverse || hit.some(o => ![unit, 2 * unit].includes(quantity(o))))) throw new RangeError("unsupported output")
  function sample(available: number, random: Random) {
    const amounts = Array.from({ length: roll.fixed.length }, () => 0)
    const lots = reverse ? Math.ceil(available / unit) : Math.floor(available / unit)
    if (!Number.isSafeInteger(lots) || lots < 0) throw new RangeError("invalid lots")
    let actions = lots
    if (driven && lots) {
      if (double) {
        // 反向供应带双倍产出的食物/茶，一次最多做出两份，逐段逼近最后一批。
        actions = 0
        while (amounts[driver] < available) {
          const block = Math.max(1, Math.floor((available - amounts[driver]) / (2 * unit)))
          draw(hit, block, amounts, random)
          actions += block
        }
      } else {
        draw(hit, lots, amounts, random)
      }
      const extra = misses(actions, p, random)
      draw(miss, extra, amounts, random)
      actions += extra
    }
    for (const group of others) draw(group, actions, amounts, random)
    for (let i = 0; i < amounts.length; i++) amounts[i] += actions * roll.fixed[i]
    return { amounts, hours: actions * roll.hours }
  }
  return { sample, unit }
}
