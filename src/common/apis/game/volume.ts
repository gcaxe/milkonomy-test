import type { MarketData, VolSnapshot } from "~/market"

function valid(value: number | undefined): value is number {
  return value != null && value >= 0 && Number.isFinite(value)
}

/** 每小时一票。当前行情优先，存档缺一整小时就跳过，已有的完整快照未列出物品则该小时成交为零。 */
export function sampleVolume(history: VolSnapshot[], now: number, key: string, current: number | undefined, hours = 24) {
  let sum = 0
  let samples = 0
  let latest: number | null = null
  let latestAge = Infinity
  // 最长窗口 24 小时，一位代表一小时。逐格渲染排行榜时不为每件物品构造历史 Map。
  let seen = 0
  if (now > 0 && valid(current)) {
    sum = current
    samples = 1
    latest = current
    latestAge = 0
    seen = 1
  }
  if (now > 0 && samples < hours) {
    for (let i = history.length - 1; i >= 0; i--) {
      const { ts, v } = history[i]
      const age = (now - ts) / 3600
      if (!Number.isInteger(age) || age < 0 || age >= hours || (seen & (1 << age))) continue
      // 本小时行情和快照都没有该档位，不能凭空补出一条样本。
      if (age === 0 && v[key] == null) continue
      const value = v[key] ?? 0
      if (!valid(value)) continue
      seen |= 1 << age
      sum += value
      samples++
      if (age < latestAge) {
        latest = value
        latestAge = age
      }
      if (samples === hours) break
    }
  }
  return { sum, samples, latest }
}

/** 同一物品、同一强化等级，按行情时间戳取整小时快照。旧缓存回填的成交量不代表本小时有成交。 */
export function marketVolumeSamples(market: MarketData | null, history: VolSnapshot[], hrid: string, level: number, hours: number) {
  const key = `${hrid}@${level}`
  const raw = market?.feedVol
  const listed = market?.marketData?.[hrid]?.[level]
  const current = raw?.[key] ?? (listed && raw ? 0 : undefined)
  return sampleVolume(history, market?.timestamp ?? 0, key, current, hours)
}

export function estimateDailyVolume({ sum, samples, latest }: ReturnType<typeof sampleVolume>) {
  if (samples >= 3) return { day: sum / samples * 24, samples }
  if (latest != null) return { day: latest * 24, samples: 1 }
  return { day: null, samples: 0 }
}
