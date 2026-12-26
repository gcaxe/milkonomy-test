interface Snapshot {
  ts: number
  v: Partial<Record<string, number>>
}

/** 只数该物品、该强化等级实际有记录的小时。快照可能不连续，缺报不能当作零成交。 */
export function estimateDailyVolume(history: Snapshot[], now: number, key: string, current: number | undefined) {
  let sum = 0
  let samples = 0
  for (let i = history.length - 1; i >= 0 && samples < 24; i--) {
    const { ts, v } = history[i]
    const value = v?.[key]
    if (ts > now - 86400 && ts <= now && value != null && Number.isFinite(value) && value >= 0) {
      sum += value
      samples++
    }
  }
  if (samples >= 3) return { day: sum / samples * 24, samples }
  if (current != null && Number.isFinite(current) && current >= 0) return { day: current * 24, samples: 1 }
  return { day: null, samples: 0 }
}
