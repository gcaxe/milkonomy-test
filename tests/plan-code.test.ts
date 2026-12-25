import type { MultistepPlan } from "@/pages/multistep/types"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { expect, it, vi } from "vitest"
import { PlanReader, PlanWriter } from "@/pages/multistep/utils/planBytes"
import { _compactifyPlan, decodePlanCode, encodePlanCode, encodeRouteCode } from "@/pages/multistep/utils/planCode"
import { buildPlan } from "@/pages/multistep/utils/planGraph"
import ids from "@/pages/multistep/utils/planIds.json"
import { planImportMessage } from "@/pages/multistep/utils/planImportError"

it("编号表覆盖全部物品和动作，历史编号不可重排或复用", () => {
  const data = JSON.parse(readFileSync("public/data/data.json", "utf8"))
  const entries = Object.entries(ids).sort((a, b) => a[1] - b[1])
  expect(entries.every(([, id], i) => id === i + 1)).toBe(true)
  const original = entries.slice(0, 1717).map(([name]) => name)
  expect(createHash("sha256").update(original.join("\n")).digest("hex"))
    .toBe("ec0e5bb116b2f823250f19bace400237fad84c9968f3bc9c87449c8f5928647d")
  const updated = entries.slice(0, 1822).map(([name]) => name)
  expect(createHash("sha256").update(updated.join("\n")).digest("hex"))
    .toBe("04d0799dc5f37be7f292d9d3a8dbb0fc24220aad5d33aae008a93b704b191349")
  const hrids = [...Object.keys(data.itemDetailMap), ...Object.keys(data.actionDetailMap)]
  expect(hrids.filter(id => !Object.hasOwn(ids, id))).toEqual([])
  const out = new PlanWriter()
  for (const hrid of hrids) out.id(hrid)
  const reader = new PlanReader(out.finish())
  expect(hrids.map(() => reader.id())).toEqual(hrids)
  reader.end()
})

it("兼容旧版压缩配方码及井号后的公会注释", async () => {
  const old = "30V54ip7gQpB1mqponP424FhvvtArVyAm0MvT1zst8aXyjOmHglW4qwLKfxVwBzb3VJdncys4sigBniPDNkRnCY00BEn#"
  const plan = await decodePlanCode(` ${old} 旧码 #太阳石`)
  expect(plan.rows[0]).toMatchObject({ count: 2.5, hrid: "/items/sunstone" })
  expect(plan.nodes[0]).toMatchObject({ obtain: "backpack", rowUid: plan.rows[0].uid })
  const code = await encodePlanCode(plan)
  expect(code).toMatch(/^02[A-Z0-9]+#$/i)
  expect(code.length).toBeLessThan(old.length / 2)
  expect(_compactifyPlan(await decodePlanCode(code))).toEqual(_compactifyPlan(plan))
})

it("从公会消息复制的旧码和 02、03、04 码允许换行、零宽空格和全角注释，仍拒绝错字", async () => {
  for (const code of [
    "30V54ip7gQpB1mqponP424FhvvtArVyAm0MvT1zst8aXyjOmHglW4qwLKfxVwBzb3VJdncys4sigBniPDNkRnCY00BEn#",
    "0209PcNQSEMsLsVo0IcidRU2LKdyD6ERZ1OtADbstbXgAVj9Ai80003b9#",
    "030E6y1kOCiXfcH2001nj#",
    "040SAxlKaCiXfcH2006L5gy04ikXtF2r#"
  ]) {
    const original = _compactifyPlan(await decodePlanCode(code))
    const copied = `\u200B${code.slice(0, 1)}\u2060${code.slice(1, 6)}\r\n\u3000${code.slice(6, -1)} \t`
    for (const suffix of ["＃公会分享 #第二行", "#备注＃", ""]) {
      expect(_compactifyPlan(await decodePlanCode(copied + suffix))).toEqual(original)
    }
    await expect(decodePlanCode(`${code.slice(0, 5)}，${code.slice(5)}`)).rejects.toThrow()
    if (code.startsWith("0")) {
      const wrong = code[6] === "a" ? "b" : "a"
      await expect(decodePlanCode(`${code.slice(0, 6)}\n${wrong}${code.slice(7)}`)).rejects.toThrow()
    }
  }
})

it("历史短码不依赖当前物品顺序、装配、报价或搜索结果", async () => {
  const plan = await decodePlanCode("0209PcNQSEMsLsVo0IcidRU2LKdyD6ERZ1OtADbstbXgAVj9Ai80003b9#")
  expect(plan.rows[0].hrid).toBe("/items/pirate_refinement_shard")
  expect(plan.nodes.filter(n => n.kind === "func").map(n => n.actionHrid))
    .toEqual(["/actions/alchemy/coinify", "/actions/alchemy/decompose"])
  expect(plan.nodes.find(n => n.varKind === "blue")?.hrid).toBe("/items/pirate_essence")
  expect(plan.wires).toHaveLength(9)
})

it("蓝图保留未知物品和动作、同名行、强化等级、材料来源、长引脚及手填数量", async () => {
  const item = "/items/future_新矿"
  const plan: MultistepPlan = {
    name: "不会分享名称和坐标",
    savedAt: 0,
    rows: [{ uid: 27, hrid: item, count: 0.0000123 }, { uid: 45, hrid: item, count: 9876.54 }, { uid: 91, hrid: null, count: 0 }],
    nodes: [
      { id: "r", kind: "var", hrid: item, obtain: "gather", count: 0.0000123, rowUid: 27, x: 2, y: 3 },
      { id: "s", kind: "var", hrid: item, obtain: "npc", rowUid: 45, level: 15, x: 1, y: 0 },
      { id: "a", kind: "func", hrid: "", funcClass: "A", mainItemHrid: "/items/cheese", actionHrid: "/actions/crafting/future", x: 8, y: 0 },
      { id: "v", kind: "var", varKind: "rainbow", hrid: "/items/cheese", sellMode: "keep", createdBy: "a", x: 0, y: 1 }
    ],
    wires: [
      { id: "w", fromPinId: "r:out:main", toPinId: "a:in:12" },
      { id: "x", fromPinId: "s:out:main", toPinId: "a:in:15" },
      { id: "y", fromPinId: "a:out:123", toPinId: "v:in:main" }
    ]
  }
  const code = await encodePlanCode(plan)
  const restored = await decodePlanCode(`${code} 仅公会内分享`)
  expect(_compactifyPlan(restored)).toEqual(_compactifyPlan(plan))
  expect(restored.name).toBe("")
  expect(await encodePlanCode(restored)).toBe(code)
})

it("分块编码保留零字节和各种尾块，超长整数、损坏字符、截断和未知版本拒绝导入", async () => {
  for (let size = 0; size < 10; size++) {
    const out = new PlanWriter()
    for (let i = 0; i < size; i++) out.uint(0)
    out.uint(Number.MAX_SAFE_INTEGER)
    const reader = new PlanReader(out.finish())
    for (let i = 0; i < size; i++) expect(reader.uint()).toBe(0)
    expect(reader.uint()).toBe(Number.MAX_SAFE_INTEGER)
    reader.end()
  }
  expect(() => new PlanWriter().uint(Number.MAX_SAFE_INTEGER + 1)).toThrow()
  const code = await encodePlanCode({ rows: [], nodes: [], wires: [], savedAt: 0, name: "" })
  for (const bad of [code.slice(0, -2), `02!${code.slice(3)}`, `09${code.slice(2)}`, `02Z${code.slice(3)}`, "02zzzzzzz#"]) {
    await expect(decodePlanCode(bad)).rejects.toThrow()
  }
})

it("校验通过但编号或版本未知时提示刷新，损坏的短码仍提示检查", async () => {
  for (const [prefix, values] of [
    ["03", [3, 1, Number.MAX_SAFE_INTEGER]],
    ["02", [1, 1, 0, Number.MAX_SAFE_INTEGER]]
  ] as const) {
    const out = new PlanWriter()
    for (const value of values) out.uint(value)
    const body = out.finish()
    for (const version of [prefix, "09"]) {
      await expect(decodePlanCode(`${version}${body}#`)).rejects.toThrow("当前页面不认识此配方编号或版本")
    }
    const wrong = body.startsWith("1") ? "0" : "1"
    await expect(decodePlanCode(`${prefix}${wrong}${body.slice(1)}#`)).rejects.toThrow("配方码无效")
  }
  expect(planImportMessage(new Error("unexpected error"))).toBe("配方码无效，请检查后重试")
})

it("搜索配方只能追加，退役编号不能被重排或复用", () => {
  const recipes = JSON.parse(readFileSync("src/pages/multistep/utils/planRecipes.json", "utf8"))
  expect(createHash("sha256").update(JSON.stringify(recipes.slice(0, 3634))).digest("hex"))
    .toBe("180a839fb9e3d6831cff564436af39ce3ac73cee2872515114de1304d12f3f8a")
  expect(createHash("sha256").update(JSON.stringify(recipes.slice(0, 3444))).digest("hex"))
    .toBe("e3984775a2421beec27293292f954e4f940a1642be04bbd362dcd77d5e6a96f4")
  expect(createHash("sha256").update(JSON.stringify(recipes.slice(0, 2912))).digest("hex"))
    .toBe("bb3996368a0c49bc9615e0f2b4063001fa7e39fa0127a7342e4a71fedcf19621")
})

it("两代搜索码的税前、税后、多根和共用连线逐项一致，版本前缀不能互换", async () => {
  for (const [original, latest] of [
    ["0204ix8EOEMsLsVo0IcidRU2LKdyD6ERZ1OtADbstbXgAVj9Ai80003vT#", "030E6y1kOCiXfcH2001nj#"],
    ["0209PcNQSEMsLsVo0IcidRU2LKdyD6ERZ1OtADbstbXgAVj9Ai80003b9#", "030IndGwSCiXfcH2003NK#"],
    ["0204k5ibaEWFgYksDgZZaYUDJA8bOl0LIV5MG03Ci1Os09EGQfP0ByZLcq04gfFVf0Ve1KaV0VRVKpl0W5GCT0Ikk8aPX09NLJZp1O#", "030E8P6GGHJjQYlsDvjfldj009Pu#"],
    ["0209QkxneEWFgYksDgZZaYUDJA8bOl0LIV5MG03Ci1Os09EGQfP0ByZLcq04gfFVf0Ve1KaV0VRVKpl0W5GCT0Ikk8aPX09NLJXF21#", "030Ip4LSKHJjQYlsDvjfldj00FJV#"],
    ["0204mMESoEWFgHZa0o4DzpSCvimzu60CXleDaDNvSIiV005Jhp20Wrhd8n04oFBxI0CcKMpIAVj9Ai8000m7kq0kut2rTDETJjCt0ImvloqERYiz90ERYfxCwDNvW9RX0WfaneW2LO1mnAIWgPuJmIkkSNvPIWg9frv0IkfFxb04XuSA#", "030EAcJfMH65Xv9cHJjQpouDvjg2glHF51pdS0E8XlRX#"],
    ["0209T1TesEWFgHZa0o4DzpSCvimzu60CXleDaDNvSIiV005Jhp20Wrhd8n04oFBxI0CcKMpIAVj9Ai8000m7kq0kut2rTDETJjCt0ImvloqERYiz90ERYfxCwDNvW9RX0WfaneW2LO1mnAIWgPuJmIkkSNvPIWg9frv0IkfFxb04Y7Nt#", "030IrHYrQH65Xv9cHJjQpouDvjg2glHF51pdS0E8Xh2J#"]
  ]) {
    const previous = await decodePlanCode(original)
    const next = await decodePlanCode(`${latest} 公会备注`)
    expect(_compactifyPlan(next)).toEqual(_compactifyPlan(previous))
    expect(await encodePlanCode(previous)).toBe(latest)
    expect(await encodePlanCode(next)).toBe(latest)
    await expect(decodePlanCode(`04${latest.slice(2)}`)).rejects.toThrow()
    await expect(decodePlanCode(`02${latest.slice(2)}`)).rejects.toThrow()
    await expect(decodePlanCode(`03${original.slice(2)}`)).rejects.toThrow()
    await expect(decodePlanCode(latest.slice(0, -2))).rejects.toThrow()
  }
})

it("海盗配平码按固定顺序恢复跨组数量，省略的行和产物保持各自默认值", async () => {
  const code = "040SAxlKaCiXfcH2006L5gy04ikXtF2r#"
  const plan = await decodePlanCode(code)
  expect(plan.rows.map(row => row.count)).toEqual([852.5, 1])
  expect(plan.nodes.filter(n => n.kind === "var").map(n => n.count))
    .toEqual([852.5, 1, 0, undefined, undefined, undefined, undefined, 7.125])
  expect(await encodePlanCode(plan)).toBe(code)
})

it("多根蓝图转发只附加改过的数量，保留零、空值、同名原料和高精度", async () => {
  const plan = await decodePlanCode("030IrHYrQH65Xv9cHJjQpouDvjg2glHF51pdS0E8Xh2J#")
  expect(new Set(plan.rows.map(row => row.hrid)).size).toBeLessThan(plan.rows.length)
  for (const [i, row] of plan.rows.entries()) {
    row.count = [1234.567, 0, 0.0000123, 1][i]
    plan.nodes.find(node => node.rowUid === row.uid)!.count = row.count
  }
  plan.nodes.find(n => n.varKind === "blue")!.count = 0
  plan.nodes.at(-1)!.count = 10.25
  const original = _compactifyPlan(plan)
  const code = await encodePlanCode(plan)
  expect(code).toMatch(/^04[0-9a-z]+#$/i)
  expect(code.length).toBeLessThan(100)
  expect(_compactifyPlan(plan)).toEqual(original)
  const copy = await decodePlanCode(`${code} 配平备注`)
  expect(_compactifyPlan(copy)).toEqual(original)
  expect(await encodePlanCode(copy)).toBe(code)
  for (const bad of [`02${code.slice(2)}`, `03${code.slice(2)}`, code.slice(0, -3)]) {
    await expect(decodePlanCode(bad)).rejects.toThrow()
  }
})

it("蓝图的行、来源、出售设置、引脚或线序有差异时完整保留手工编辑", async () => {
  const edits: ((plan: MultistepPlan) => void)[] = [
    p => p.rows.reverse(),
    p => p.rows[1].count = 7,
    p => p.nodes.find(n => n.varKind === "red")!.obtain = "backpack",
    p => p.nodes.find(n => n.sellMode === "sell")!.sellMode = "keep",
    p => p.nodes.find(n => n.varKind === "blue")!.level = 3,
    p => p.nodes[0].actionHrid = "/actions/alchemy/future",
    p => p.wires.reverse(),
    p => p.wires[0].toPinId = p.wires[0].toPinId.replace(/:in:.+$/, ":in:999999999"),
    p => p.wires.push({ ...p.wires[0], id: "duplicate" }),
    p => p.wires.splice(0, 1)
  ]
  for (const edit of edits) {
    const plan = await decodePlanCode("030Ip4LSKHJjQYlsDvjfldj00FJV#")
    edit(plan)
    const code = await encodePlanCode(plan)
    expect(code).toMatch(/^02/)
    expect(_compactifyPlan(await decodePlanCode(code))).toEqual(_compactifyPlan(plan))
  }
})

it("动作引脚、催化剂或产物列表变更时回退到逐项记录，保留顺序和重复物品", async () => {
  const pin = (name: string) => ({ hrid: `/items/${name}` })
  const step = {
    funcClass: "B" as const,
    actionHrid: "/actions/alchemy/coinify",
    mainItemHrid: "/items/pirate_essence",
    catalystRank: 1 as const,
    inputs: [pin("pirate_essence"), pin("catalyst_of_coinification")],
    outputs: [pin("coin"), pin("large_artisans_crate"), pin("alchemy_essence")]
  }
  const route = (value: typeof step) => ({ route: [{ step: value, consumer: -1, input: -1, output: -1 }], extra: [] })
  expect(await encodeRouteCode(route(step), "post")).toMatch(/^03/)
  for (const variant of [
    { actionHrid: "/actions/alchemy/new_action" },
    { inputs: [step.inputs[0], pin("prime_catalyst")] },
    { inputs: [step.inputs[0], pin("new_input"), step.inputs[1]] },
    { outputs: [...step.outputs].reverse() },
    { outputs: [...step.outputs, pin("coin")] },
    { outputs: [pin("future_coin"), ...step.outputs.slice(1)] }
  ]) {
    const graph = route({ ...step, ...variant })
    const code = await encodeRouteCode(graph, "post")
    expect(code).toMatch(/^02/)
    expect(_compactifyPlan(await decodePlanCode(code))).toEqual(_compactifyPlan(buildPlan(graph, "post")))
  }
})

it("编号表覆盖当前数据中的全部强化材料及其顺序", async () => {
  const { recipeCodes } = await import("@/pages/multistep/utils/routeRecipes")
  const data = JSON.parse(readFileSync("public/data/data.json", "utf8"))
  const missing: string[] = []
  for (const gear of Object.keys(data.itemDetailMap)) {
    const costs: { itemHrid: string }[] = data.itemDetailMap[gear].enhancementCosts
    if (!costs?.length) continue
    const protectionHrid = "/items/mirror_of_protection"
    const step = {
      funcClass: "C" as const,
      actionHrid: "/actions/enhancing/enhance",
      mainItemHrid: gear,
      catalystRank: 0 as const,
      enhance: { enhanceLevel: 10, protectLevel: 7, protectionHrid },
      inputs: [gear, ...costs.map(c => c.itemHrid), protectionHrid].map(hrid => ({ hrid, auto: hrid === "/items/coin" })),
      outputs: [{ hrid: gear }]
    }
    if (!recipeCodes({ route: [{ step, consumer: -1, input: -1, output: -1 }], extra: [] })) missing.push(gear)
  }
  expect(missing).toEqual([])
})

it("历史强化码转发保留金币后的保护材料，起保等于目标时不产生多余引脚", async () => {
  for (const [old, current] of [
    ["0209QlWIU0l1OiWcDgbKquXD0OgwYW09PGetU03JWOeg0LPKRYA3Ta4WGL0ByZLcq04gfFCrEtkPYma3kJpsIrAVj0vJI000bw#", "030Ip9c7O0a72SAl0bWSM8G0Wpneym37f#"],
    ["0204ixsaA0l4nu5MDgbKquXD0OhPc2000nm340kxpudA0ADXaKJDgbJCNH0IlnNIWEe9#", "030E7LyP40oB2Bkx0bWSM4mGl6#"]
  ]) {
    const before = await decodePlanCode(old)
    const after = await decodePlanCode(current)
    expect(_compactifyPlan(after)).toEqual(_compactifyPlan(before))
    expect(await encodePlanCode(before)).toBe(current)
  }
})

it("固定强化配方不接受越界等级、错误的起保顺序或用动作编号作为保护物品", async () => {
  for (const [level, protect, hrid] of [
    [21, 7, "/items/cursed_ball"],
    [10, 1, "/items/cursed_ball"],
    [10, 11, "/items/cursed_ball"],
    [10, 7, "/actions/alchemy/coinify"]
  ] as const) {
    const out = new PlanWriter()
    for (const n of [4, 1, 3111 * 3, level, protect]) out.uint(n) // 单步咒怨之弓强化
    out.id(hrid)
    out.uint(0)
    out.uint(0)
    await expect(decodePlanCode(`03${out.finish()}#`)).rejects.toThrow()
  }
})

it("强化搜索码按本体、材料、自动金币和保护引脚顺序还原，配平后保留数量与等级", async () => {
  const data = JSON.parse(readFileSync("public/data/data.json", "utf8"))
  const gear = "/items/earrings_of_rare_find"
  const mirror = "/items/mirror_of_protection"
  const pin = (hrid: string) => ({ hrid, auto: hrid === "/items/coin" })
  const costs = data.itemDetailMap[gear].enhancementCosts.map((item: { itemHrid: string }) => pin(item.itemHrid))
  for (const [protectLevel, protectionHrid] of [[7, gear], [7, mirror], [10, mirror]] as const) {
    const step = {
      funcClass: "C" as const,
      actionHrid: "/actions/enhancing/enhance",
      mainItemHrid: gear,
      catalystRank: 0 as const,
      enhance: { enhanceLevel: 10, protectLevel, protectionHrid },
      inputs: [pin(gear), ...costs, ...(protectLevel < 10 ? [pin(protectionHrid)] : []), { hrid: "/items/efficiency_tea", auto: true }],
      outputs: [pin(gear)]
    }
    const graph = { route: [{ step, consumer: -1, input: -1, output: -1 }], extra: [] }
    for (const mode of ["pre", "post"] as const) {
      const code = await encodeRouteCode(graph, mode)
      expect(code).toMatch(/^03/)
      const plan = await decodePlanCode(code)
      expect(_compactifyPlan(plan)).toEqual(_compactifyPlan(buildPlan(graph, mode)))
      expect(await encodePlanCode(plan)).toBe(code)
      expect(plan.wires.some(w => w.toPinId === "f0:in:4")).toBe(protectLevel < 10)
      expect(plan.rows.map(r => r.hrid)).not.toContain("/items/coin")
      for (const [i, row] of plan.rows.entries()) {
        row.count = (i + 1) * 2.375
        plan.nodes.find(n => n.rowUid === row.uid)!.count = row.count
      }
      const counted = await encodePlanCode(plan)
      expect(counted).toMatch(/^04/)
      expect(_compactifyPlan(await decodePlanCode(counted))).toEqual(_compactifyPlan(plan))
    }
  }
})

it("强化材料、保护引脚或金币位置与固定编号不符时沿用完整码", async () => {
  const gear = "/items/cotton_gloves"
  const mirror = "/items/mirror_of_protection"
  const coin = { hrid: "/items/coin", auto: true }
  const fabric = { hrid: "/items/cotton_fabric" }
  const protection = { hrid: mirror }
  for (const materials of [
    [coin, fabric, protection],
    [fabric, protection],
    [fabric, coin, { hrid: gear }],
    [fabric, coin, { hrid: "/items/new_cost" }, protection],
    [fabric, { hrid: "/items/coin" }, protection]
  ]) {
    const step = {
      funcClass: "C" as const,
      actionHrid: "/actions/enhancing/enhance",
      mainItemHrid: gear,
      catalystRank: 0 as const,
      enhance: { enhanceLevel: 8, protectLevel: 4, protectionHrid: mirror },
      inputs: [{ hrid: gear }, ...materials],
      outputs: [{ hrid: gear }]
    }
    const graph = { route: [{ step, consumer: -1, input: -1, output: -1 }], extra: [] }
    const code = await encodeRouteCode(graph, "post")
    expect(code).toMatch(/^02/)
    expect(_compactifyPlan(await decodePlanCode(code))).toEqual(_compactifyPlan(buildPlan(graph, "post")))
  }
})

it("取表失败时仍可分享 02，网络恢复后主动导入 03 即可恢复短码", async () => {
  const graph = {
    route: [{
      step: {
        funcClass: "B" as const,
        actionHrid: "/actions/alchemy/coinify",
        mainItemHrid: "/items/pirate_essence",
        catalystRank: 0 as const,
        inputs: [{ hrid: "/items/pirate_essence" }],
        outputs: ["coin", "large_artisans_crate", "alchemy_essence"].map(name => ({ hrid: `/items/${name}` }))
      },
      consumer: -1,
      input: -1,
      output: -1
    }],
    extra: []
  }
  const indexed = await encodeRouteCode(graph, "post")
  expect(indexed).toMatch(/^03/)
  vi.doMock("@/pages/multistep/utils/routeRecipes", () => {
    throw new Error("模拟编号表下载失败")
  })
  try {
    await expect(decodePlanCode(indexed)).rejects.toThrow("配方数据加载失败")
    const fallback = await encodeRouteCode(graph, "post")
    expect(await encodePlanCode(buildPlan(graph, "post"))).toMatch(/^02/)
    expect(fallback).toMatch(/^02/)
    expect(_compactifyPlan(await decodePlanCode(fallback))).toEqual(_compactifyPlan(buildPlan(graph, "post")))
  } finally {
    vi.doUnmock("@/pages/multistep/utils/routeRecipes")
  }
  expect(await encodeRouteCode(graph, "pre")).toMatch(/^02/)
  expect(_compactifyPlan(await decodePlanCode(indexed))).toEqual(_compactifyPlan(buildPlan(graph, "post")))
  expect(await encodeRouteCode(graph, "post")).toBe(indexed)
})
