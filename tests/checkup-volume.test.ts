import { expect, it } from "vitest"
import { createI18n } from "vue-i18n"
import messages from "@/locales/lang"
import { estimateDailyVolume } from "@/pages/multistep/checkup/volume"

const now = 100000
const history = [
  { ts: now - 86400, v: { "item@0": 999 } },
  { ts: now - 83000, v: { "item@0": 0, "item@1": 80 } },
  { ts: now - 45000, v: { "item@0": 12, "item@1": -1 } },
  { ts: now - 7200, v: { "other@0": 33 } },
  { ts: now, v: { "item@0": 6, "item@1": 20 } },
  { ts: now + 3600, v: { "item@0": 888 } }
]

it("同一批行情可按物品和等级使用不同数量的非连续样本，包含真实零成交", () => {
  expect(estimateDailyVolume(history, now, "item@0", 6)).toEqual({ day: 144, samples: 3 })
  expect(estimateDailyVolume(history, now, "item@1", 20)).toEqual({ day: 480, samples: 1 })
  expect(estimateDailyVolume([], now, "item@0", 0)).toEqual({ day: 0, samples: 1 })
  expect(estimateDailyVolume(history, now, "item@2", -1)).toEqual({ day: null, samples: 0 })
})

it("体检各语言的小时均值标签显示实际样本数", () => {
  for (const locale of Object.keys(messages)) {
    const { t } = createI18n({ legacy: false, locale, messages }).global
    const label = t("{0} 条均值 × 24", [7])
    expect(label).toContain("7")
    expect(label).not.toContain("{0}")
  }
})
