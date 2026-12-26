import type { VolSnapshot } from "~/market"
import { expect, it } from "vitest"
import { createI18n } from "vue-i18n"
import { estimateDailyVolume, sampleVolume } from "@/common/apis/game/volume"
import messages from "@/locales/lang"

const now = 100000
const hour = 3600
const history: VolSnapshot[] = [
  { ts: now - 24 * hour, v: { "item@0": 999 } },
  { ts: now - 23 * hour, v: { "item@0": 0, "item@1": 80 } },
  { ts: now - 12 * hour, v: { "item@0": 12, "item@1": -1 } },
  { ts: now - 2 * hour, v: { "other@0": 33 } },
  { ts: now, v: { "item@0": 66, "item@1": 20 } },
  { ts: now + hour, v: { "item@0": 888 } }
]

it("按强化等级和实际小时去重，完整快照内未成交记零，缺整小时不计入均值", () => {
  const sample = (key: string, current?: number) => estimateDailyVolume(sampleVolume(history, now, key, current))
  expect(sample("item@0", 6)).toEqual({ day: 108, samples: 4 })
  expect(sample("item@1", 20)).toEqual({ day: 800, samples: 3 })
  expect(sample("item@0")).toEqual({ day: 468, samples: 4 })
  expect(estimateDailyVolume(sampleVolume([], now, "item@0", 0))).toEqual({ day: 0, samples: 1 })
  expect(estimateDailyVolume(sampleVolume([], now, "item@0", -1))).toEqual({ day: null, samples: 0 })
})

it("样本少时只取最近有效小时，去除重复、错位和无效成交量", () => {
  const entries: VolSnapshot[] = [history[1], history[2], history[2], { ts: now - 10, v: { "item@0": 99 } }]
  expect(estimateDailyVolume(sampleVolume(entries, now, "item@0", undefined))).toEqual({ day: 288, samples: 1 })
  expect(estimateDailyVolume(sampleVolume(entries, now, "item@1", 0))).toEqual({ day: 0, samples: 1 })
})

it("体检各语言的小时均值标签显示实际样本数", () => {
  for (const locale of Object.keys(messages)) {
    const { t } = createI18n({ legacy: false, locale, messages }).global
    const label = t("{0} 条均值 × 24", [7])
    expect(label).toContain("7")
    expect(label).not.toContain("{0}")
  }
})
