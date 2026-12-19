import type { MultistepPlan } from "@/pages/multistep/types"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { expect, it } from "vitest"
import { PlanReader, PlanWriter } from "@/pages/multistep/utils/planBytes"
import { _compactifyPlan, decodePlanCode, encodePlanCode } from "@/pages/multistep/utils/planCode"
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
