import type { MultistepPlan } from "@/pages/multistep/types"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { expect, it, vi } from "vitest"
import { PlanReader, PlanWriter } from "@/pages/multistep/utils/planBytes"
import { _compactifyPlan, decodePlanCode, encodePlanCode, encodeRouteCode } from "@/pages/multistep/utils/planCode"
import { buildPlan } from "@/pages/multistep/utils/planGraph"
import ids from "@/pages/multistep/utils/planIds.json"

it("编号表覆盖全部物品和动作，历史编号不可重排或复用", () => {
  const data = JSON.parse(readFileSync("public/data/data.json", "utf8"))
  const entries = Object.entries(ids).sort((a, b) => a[1] - b[1])
  expect(entries.every(([, id], i) => id === i + 1)).toBe(true)
  const original = entries.slice(0, 1717).map(([name]) => name)
  expect(createHash("sha256").update(original.join("\n")).digest("hex"))
    .toBe("ec0e5bb116b2f823250f19bace400237fad84c9968f3bc9c87449c8f5928647d")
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

it("搜索配方只能追加，退役编号不能被重排或复用", () => {
  const recipes = JSON.parse(readFileSync("src/pages/multistep/utils/planRecipes.json", "utf8"))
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
