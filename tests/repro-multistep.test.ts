import type { Match, TaxMode } from "@/pages/multistep/utils/routeSearch"
import * as fs from "node:fs"
import * as path from "node:path"
/**
 * 多步利润蓝图回归（task01）：
 * 1) 冲泡产茶单步配方修复：究极茶能解析到唯一冲泡配方（item 8）
 * 2) 强化节点配方：材料/保护数量按期望次数折算、产物为 +x（item 3）
 * 3) 端到端配平：驱动数量传播、强化材料成本 ≈ 强化计算页「材料费用」口径、税后叶子收入
 * 4) 来自背包 ×(1-税率)、保留于背包不计税（item 6）
 * 5) 价格为 -1 时 noListing 标记（item 7）
 * 运行：npx vitest run tests/repro-multistep.test.ts
 */
import { expect, it } from "vitest"

async function boot() {
  const fakeReq = (result: unknown) => {
    const r: any = { result, error: null }
    setTimeout(() => r.onsuccess && r.onsuccess({ target: r }), 0)
    return r
  }
  const fakeStore = { get: () => fakeReq(undefined), put: () => fakeReq(undefined), delete: () => fakeReq(undefined) }
  const fakeTx: any = { objectStore: () => fakeStore, onerror: null, oncomplete: null, onabort: null }
  const fakeDb: any = {
    transaction: () => fakeTx,
    close: () => {},
    objectStoreNames: { contains: () => false },
    createObjectStore: () => {}
  }
  ;(globalThis as any).indexedDB = { open: () => fakeReq(fakeDb) }

  const { pinia } = await import("@/pinia")
  const { setActivePinia } = await import("pinia")
  const { useGameStore, updateMarketData } = await import("@/pinia/stores/game")
  const { usePlayerStore, defaultActionConfig } = await import("@/pinia/stores/player")
  const { usePriceStore } = await import("@/pinia/stores/price")

  const root = process.cwd()
  const dataJson = JSON.parse(fs.readFileSync(path.join(root, "public/data/data.json"), "utf8"))
  const marketJson = JSON.parse(fs.readFileSync(path.join(root, "public/data/market.json"), "utf8"))

  setActivePinia(pinia)
  const game = useGameStore(pinia)
  game.gameData = dataJson
  await new Promise(resolve => setTimeout(resolve, 50))
  game.marketData = await updateMarketData(null, marketJson, dataJson)
  game.clearAllCaches()

  // 实例化 player/price store，触发 buffs 与价格库初始化
  const playerStore = usePlayerStore(pinia)
  playerStore.config = defaultActionConfig("回归预设", "#409eff") as any
  const priceStore = usePriceStore(pinia)

  const { findProducingActionOf, resolveEnhanceRecipe } = await import("@/pages/multistep/utils/recipes")
  const { balanceAndMutate } = await import("@/pages/multistep/utils/balance")
  return { game, priceStore, findProducingActionOf, resolveEnhanceRecipe, balanceAndMutate }
}

it("冲泡可以生产各种究极茶（item 8）", async () => {
  const { findProducingActionOf } = await boot()
  const ultraTeas = [
    "ultra_alchemy_tea",
    "ultra_brewing_tea",
    "ultra_cheesesmithing_tea",
    "ultra_cooking_tea",
    "ultra_crafting_tea",
    "ultra_enhancing_tea",
    "ultra_foraging_tea",
    "ultra_milking_tea",
    "ultra_tailoring_tea",
    "ultra_woodcutting_tea"
  ]
  for (const key of ultraTeas) {
    const action = findProducingActionOf(`/items/${key}`)
    console.log(`[究极茶] ${key} -> ${action ?? "无配方"}`)
    expect(action).toBe(`/actions/brewing/${key}`)
  }
}, 600000)

it("强化节点配方按期望次数折算（item 3）", async () => {
  const { resolveEnhanceRecipe } = await boot()
  const node = {
    mainItemHrid: "/items/chaotic_flail_refined",
    enhanceLevel: 10,
    protectLevel: 7,
    protectionHrid: "/items/chaotic_chain"
  } as any
  const r = resolveEnhanceRecipe(node)
  console.log(`[强化] actions=${r.actions.toFixed(2)} protects=${r.protects.toFixed(2)}`)
  // 输入顺序：正上方本体 + 5 种材料（金币自动）+ 正右侧保护
  expect(r.inputs[0]).toMatchObject({ hrid: "/items/chaotic_flail_refined", count: 1, position: "top" })
  const left = r.inputs.filter(i => i.position === "left")
  expect(left.map(i => i.hrid)).toEqual([
    "/items/sinister_essence",
    "/items/holy_cheese",
    "/items/arcane_log",
    "/items/crushed_garnet",
    "/items/coin"
  ])
  // 材料数量 = 基础数量 × 期望次数
  expect(left[0].count).toBeCloseTo(18 * r.actions, 3)
  expect(left.find(i => i.hrid === "/items/coin")!.auto).toBe(true)
  const right = r.inputs.filter(i => i.position === "right")
  expect(right).toHaveLength(1)
  expect(right[0]).toMatchObject({ hrid: "/items/chaotic_chain" })
  expect(right[0].count).toBeCloseTo(r.protects, 3)
  // 产物：+10 本体
  expect(r.outputs).toEqual([{ hrid: "/items/chaotic_flail_refined", count: 1, level: 10 }])
  expect(r.actions).toBeGreaterThan(1)
  expect(r.protects).toBeGreaterThan(0)
}, 600000)

it("端到端配平：三造得到+0 → 强化+10 → 出售（含自定义价格/背包/保留于背包/无挂单）", async () => {
  const { balanceAndMutate, priceStore } = await boot()
  const gear = "/items/chaotic_flail_refined"
  // 市场快照中 +0 无挂单：用自定义价格（item 5，与首页同一价格库）给本体定价 300M
  // 注意：不开启首页「已开启」总开关也应当生效（task08 修复：多步直接读价格库，勾选与计算始终跟随首页清单）
  priceStore.setPrice({ hrid: gear, ask: { manual: true, manualPrice: 300_000_000 } })
  priceStore.commit()
  // 价格 API 的快照经 watch 异步同步，等一个微任务
  await new Promise(resolve => setTimeout(resolve, 0))

  // 手工构造 applyResolvedRecipe 等价图：驱动红节点（本体）+ 强化节点 + 材料/保护红节点 + 产物绿节点
  const rows = [{ uid: 1, hrid: gear, count: 1 }]
  const nodes = [
    { id: "red-1", kind: "var", varKind: "red", hrid: gear, level: 0, rowUid: 1, obtain: "buy", x: 0, y: 0 },
    { id: "enh-1", kind: "func", funcClass: "C", hrid: "", mainItemHrid: gear, enhanceLevel: 10, protectLevel: 7, protectionHrid: "/items/chaotic_chain", x: 0, y: 0 }
  ] as any[]
  const wires = [{ id: "w1", fromPinId: "red-1:out:main", toPinId: "enh-1:in:main" }] as any[]
  const materialHrids = ["/items/sinister_essence", "/items/holy_cheese", "/items/arcane_log", "/items/crushed_garnet"]
  materialHrids.forEach((hrid, i) => {
    const uid = 2 + i
    rows.push({ uid, hrid, count: 0 })
    nodes.push({ id: `red-${uid}`, kind: "var", varKind: "red", hrid, level: 0, rowUid: uid, obtain: "buy", x: 0, y: 0 })
    wires.push({ id: `w${uid}`, fromPinId: `red-${uid}:out:main`, toPinId: `enh-1:in:${i + 1}` })
  })
  rows.push({ uid: 6, hrid: "/items/chaotic_chain", count: 0 })
  nodes.push({ id: "red-6", kind: "var", varKind: "red", hrid: "/items/chaotic_chain", level: 0, rowUid: 6, obtain: "buy", x: 0, y: 0 })
  wires.push({ id: "w6", fromPinId: "red-6:out:main", toPinId: "enh-1:in:6" })
  nodes.push({ id: "green-1", kind: "var", varKind: "green", hrid: gear, level: 10, sellMode: "sell", x: 0, y: 0 })
  wires.push({ id: "w7", fromPinId: "enh-1:out:main", toPinId: "green-1:in:main" })

  const r1 = balanceAndMutate(nodes, wires, rows)
  console.log(`[配平] 成本=${r1.totalCost.toFixed(0)} 起始=${r1.startItemCost.toFixed(0)} 收入=${r1.income.toFixed(0)} 利润=${r1.profit.toFixed(0)} noListing=${r1.noListing}`)
  expect(r1.driver?.id).toBe("red-1")
  expect(r1.totalCost).toBeGreaterThan(0)
  expect(r1.income).toBeGreaterThan(0)
  // 自定义买价生效：本体 1 × 300M
  expect(r1.startItemCost).toBeCloseTo(300_000_000, 0)
  expect(r1.noListing).toBe(false)
  // 材料+保护成本 = Σ 数量×单价（强化计算页「材料费用」口径）
  const matCost = r1.totalCost - r1.startItemCost
  console.log(`[配平] 材料+保护=${matCost.toFixed(0)}（快照市场价，应为 4 亿级）`)
  expect(matCost).toBeGreaterThan(300_000_000)
  expect(matCost).toBeLessThan(500_000_000)
  // 用时占比明细包含强化行
  expect(r1.steps.some(s => s.funcId === "enh-1")).toBe(true)
  const { attributePlan } = await import("@/pages/multistep/checkup/planAttribution")
  const attribution = attributePlan({ nodes, wires }, r1)
  expect(attribution.rows[0].attribution?.output?.level).toBe(10)
  expect(attribution.total?.base).toBeCloseTo(r1.dailyProfit!, 2)
  // 材料红节点数量被回写（阴森精华 = 18 × 期望次数）
  const sinister = nodes.find(n => n.id === "red-2")
  expect(sinister.count).toBeGreaterThan(0)

  // item 6a：驱动改为来自背包 → 本体成本 ×(1-税率)（默认左价 ASK，税率 4% → ×0.96）
  const backpackNodes = structuredClone(nodes)
  backpackNodes.find((n: any) => n.id === "red-1").obtain = "backpack"
  const r2 = balanceAndMutate(backpackNodes, wires, rows)
  expect(r2.startItemCost).toBeCloseTo(r1.startItemCost * 0.96, 0)
  expect(r2.purchases.has(`${gear}@0`)).toBe(false)
  const backpack = attributePlan({ nodes: backpackNodes, wires }, r2).total!
  expect(backpack.base).toBeCloseTo(r1.dailyProfit!, 2)
  expect(backpack.difference).toBeCloseTo(r2.dailyProfit! - r1.dailyProfit!, 2)
  expect([...r2.purchases.values()].reduce((sum, p) => sum + p.cost, 0)).toBeCloseTo(r2.totalCost - r2.startItemCost, 2)
  expect([...r2.purchases.values()].some(p => p.hrid.endsWith("_tea") && p.cost > 0)).toBe(true)
  console.log(`[背包] 本体成本 ${r1.startItemCost.toFixed(0)} -> ${r2.startItemCost.toFixed(0)}（×0.96）`)

  // item 6b：叶子保留于背包 → 不计税（税后=税前）
  const keepNodes = structuredClone(nodes)
  keepNodes.find((n: any) => n.id === "green-1").sellMode = "keep"
  const r3 = balanceAndMutate(keepNodes, wires, rows)
  const kept = attributePlan({ nodes: keepNodes, wires }, r3).total!
  expect(kept.retainedTax).toBeCloseTo(r3.dailyProfit! - r1.dailyProfit!, 2)
  expect(kept.difference).toBe(0)
  const sellLeaf = r1.nodeInfo.get("green-1")!
  const keepLeaf = r3.nodeInfo.get("green-1")!
  expect(keepLeaf.afterTaxIncome).toBeCloseTo(keepLeaf.preTaxIncome!, 3)
  expect(keepLeaf.preTaxIncome).toBeCloseTo(sellLeaf.preTaxIncome!, 3)
  expect(sellLeaf.afterTaxIncome).toBeCloseTo(sellLeaf.preTaxIncome! * 0.96, 3)
  console.log(`[保留背包] 出售税后=${sellLeaf.afterTaxIncome?.toFixed(0)} 保留=${keepLeaf.afterTaxIncome?.toFixed(0)}（无税）`)

  // item 7：移除本体的自定义价 → +0 无挂单（ask=-1）→ noListing 提示标记
  priceStore.deletePrice({ hrid: gear })
  await new Promise(resolve => setTimeout(resolve, 0))
  const r4 = balanceAndMutate(structuredClone(nodes), wires, rows)
  console.log(`[无挂单] noListing=${r4.noListing}（精炼混沌连枷+0 快照无卖单）`)
  expect(r4.noListing).toBe(true)
  const missing = attributePlan({ nodes, wires }, r4)
  expect(missing.total).toBeNull()
  expect(missing.rows[0].missing).toContainEqual({ hrid: gear, level: 0, side: "ask" })
}, 600000)

it("精炼披风等不可交易产物的三造配方可用（task05-1）", async () => {
  const { findProducingActionOf } = await boot()
  const { getProcessItemOptions } = await import("@/pages/multistep/utils/items")
  const { ManufactureCalculator } = await import("@/calculator/manufacture")
  // 数据中 isTradable=false 的精炼装备（披风 + 战斗装备）：A 类下拉必须提供
  const nonTradable = [
    "/items/artificer_cape_refined",
    "/items/chance_cape_refined",
    "/items/culinary_cape_refined",
    "/items/gatherer_cape_refined",
    "/items/sinister_cape_refined",
    "/items/enchanted_cloak_refined",
    "/items/chimerical_quiver_refined"
  ]
  const opts = getProcessItemOptions("A").map(o => o.hrid)
  for (const hrid of nonTradable) {
    expect(opts).toContain(hrid)
    const action = findProducingActionOf(hrid)
    expect(action).toBeTruthy()
    const calc = new ManufactureCalculator({ hrid, project: "处理方式", action: action!.split("/")[2] as any })
    expect(calc.available).toBe(true)
    console.log(`[精炼] ${hrid} -> ${action}（available=${calc.available}）`)
  }
}, 600000)

it("默认配方机制：当前数据无重盾链时不误建、不报错（task05-3）", async () => {
  await boot()
  localStorage.clear()
  const { useMultistepGraph } = await import("@/pages/multistep/composables/useMultistepGraph")
  const graph = useMultistepGraph()
  // 数据中暂无 Holy Heavy Shield / Cheese Heavy Shield → 不创建、不写标记
  expect(graph.nodes.value.length).toBe(0)
  expect(localStorage.getItem("multistep-default-plan-created")).toBeNull()
  console.log("[默认配方] 无重盾链数据时画布为空且未写创建标记（数据更新后首次进入会自动创建「配方一」）")
}, 600000)

it("分解产物同名不混淆：两种炼金精华数量各归其位（task06）", async () => {
  const { balanceAndMutate } = await boot()
  const { DecomposeCalculator } = await import("@/calculator/alchemy")
  const catalyst = "/items/catalyst_of_decomposition"
  // 手工构造：驱动红节点 1×分解催化剂 → 炼金-分解（分解催化剂）→ 三个绿色叶子
  const rows = [{ uid: 1, hrid: catalyst, count: 1 }, { uid: 2, hrid: catalyst, count: 0 }]
  const nodes = [
    { id: "red-1", kind: "var", varKind: "red", hrid: catalyst, level: 0, rowUid: 1, obtain: "buy", x: 0, y: 0 },
    { id: "red-2", kind: "var", varKind: "red", hrid: catalyst, level: 0, rowUid: 2, obtain: "buy", x: 0, y: 0 },
    { id: "func-1", kind: "func", funcClass: "B", hrid: "", mainItemHrid: catalyst, actionHrid: "/actions/alchemy/decompose", catalystRank: 1, x: 0, y: 0 },
    { id: "green-1", kind: "var", varKind: "green", hrid: "/items/alchemy_essence", level: 0, sellMode: "sell", x: 0, y: 0 },
    { id: "green-2", kind: "var", varKind: "green", hrid: "/items/medium_artisans_crate", level: 0, sellMode: "sell", x: 0, y: 0 },
    { id: "green-3", kind: "var", varKind: "green", hrid: "/items/alchemy_essence", level: 0, sellMode: "sell", x: 0, y: 0 }
  ] as any[]
  const wires = [
    { id: "w1", fromPinId: "red-1:out:main", toPinId: "func-1:in:main" },
    { id: "w2", fromPinId: "red-2:out:main", toPinId: "func-1:in:1" },
    { id: "w3", fromPinId: "func-1:out:main", toPinId: "green-1:in:main" },
    { id: "w4", fromPinId: "func-1:out:1", toPinId: "green-2:in:main" },
    { id: "w5", fromPinId: "func-1:out:2", toPinId: "green-3:in:main" }
  ] as any[]
  void balanceAndMutate(nodes, wires, rows)
  // 计算器口径（与首页配方数量/h 一致）：
  // 成功流 = 25 × 成功率；平凡掉落流 = count × rate × 成功率（条目 count 已 ÷成功率，
  // 相乘后即「不考虑成功失败」的最终期望值，如 1.576 × 9.3333% × 63.43% ≈ 0.0933）
  const calc = new DecomposeCalculator({ hrid: catalyst, project: "处理方式", catalystRank: 1 })
  const successEssence = calc.productList[0]
  const mundaneEssence = calc.productList[2]
  const expectedSuccess = 1 * successEssence.count * (successEssence.rate ?? 1) * calc.successRate
  const expectedMundane = 1 * mundaneEssence.count * (mundaneEssence.rate ?? 1) * calc.successRate
  const qSuccess = nodes.find((n: any) => n.id === "green-1").count
  const qMundane = nodes.find((n: any) => n.id === "green-3").count
  console.log(`[分解] 成功率=${(calc.successRate * 100).toFixed(2)}% 成功流=${qSuccess.toFixed(4)}（期望 ${expectedSuccess.toFixed(4)}） 平凡流=${qMundane.toFixed(4)}（期望 ${expectedMundane.toFixed(4)}）`)
  expect(qSuccess).toBeCloseTo(expectedSuccess, 2)
  expect(qMundane).toBeCloseTo(expectedMundane, 3)
  // 修复前两者相等（≈15.8）；修复后必须不同且平凡流远小于成功流
  expect(Math.abs(qSuccess - qMundane)).toBeGreaterThan(1)
}, 600000)

it("配方码编解码往返（task07-1）", async () => {
  await boot()
  const { decodePlanCode, encodePlanCode } = await import("@/pages/multistep/utils/planCode")
  const plan = {
    name: "配方一",
    rows: [
      { uid: 1, hrid: "/items/cheese_sword", count: 2.5 },
      { uid: 2, hrid: null, count: 1 }
    ],
    nodes: [
      { id: "red-1", kind: "var", varKind: "red", hrid: "/items/cheese_sword", level: 4, count: 2.5, rowUid: 1, obtain: "npc", sellMode: "keep", x: 10, y: 20 },
      { id: "func-1", kind: "func", funcClass: "A", hrid: "", mainItemHrid: "/items/arcane_crossbow", actionHrid: "/actions/crafting/arcane_crossbow", x: 0, y: 0 },
      { id: "green-1", kind: "var", varKind: "green", hrid: "/items/arcane_crossbow", level: 3, count: 0.8, sellMode: "sell", createdBy: "func-1", x: 0, y: 0 },
      { id: "green-2", kind: "var", varKind: "green", hrid: "/items/arcane_crossbow", level: 2, count: 0.2, sellMode: "sell", createdBy: "func-1", x: 0, y: 0 },
      { id: "enh-1", kind: "func", funcClass: "C", hrid: "", mainItemHrid: "/items/cheese_sword", enhanceLevel: 5, protectLevel: 5, protectionHrid: "/items/mirror_of_protection", x: 0, y: 0 }
    ],
    wires: [
      { id: "w1", fromPinId: "func-1:out:main", toPinId: "green-1:in:main" },
      { id: "w2", fromPinId: "func-1:out:1", toPinId: "green-2:in:main" },
      { id: "w3", fromPinId: "red-1:out:main", toPinId: "enh-1:in:main" }
    ],
    savedAt: 123
  } as any
  const code = await encodePlanCode(plan)
  expect(code).toMatch(/^02/)
  const hydrated = await decodePlanCode(code)

  expect(hydrated.rows.length).toBe(2)
  expect(hydrated.rows[0]).toMatchObject({ hrid: "/items/cheese_sword", count: 2.5 })
  expect(hydrated.rows[1].hrid).toBeNull()
  expect(hydrated.nodes.length).toBe(5)
  const red = hydrated.nodes.find((n: any) => n.kind === "var" && n.varKind === "red") as any
  expect(red.level).toBe(4)
  expect(red.obtain).toBe("npc")
  expect(red.rowUid).toBe(hydrated.rows[0].uid)
  const func = hydrated.nodes.find((n: any) => n.kind === "func" && n.funcClass === "A") as any
  expect(func.mainItemHrid).toBe("/items/arcane_crossbow")
  const enh = hydrated.nodes.find((n: any) => n.funcClass === "C") as any
  expect(enh.enhanceLevel).toBe(5)
  expect(enh.protectionHrid).toBe("/items/mirror_of_protection")
  // createdBy 重映射到新节点 id
  const greens = hydrated.nodes.filter((n: any) => n.kind === "var" && n.varKind === "green") as any[]
  expect(greens.every(g => g.createdBy === func.id)).toBe(true)
  // wires 端点按新 id 重映射
  expect(hydrated.wires.length).toBe(3)
  const g1 = greens.find(g => g.level === 3)!
  expect(hydrated.wires.some(w => w.fromPinId === `${func.id}:out:main` && w.toPinId === `${g1.id}:in:main`)).toBe(true)
  expect(hydrated.wires.some(w => w.fromPinId === `${red.id}:out:main` && w.toPinId === `${enh.id}:in:main`)).toBe(true)
  // 无效字符报错
  await expect(decodePlanCode("abc$def")).rejects.toThrow()
  console.log(`[配方码] 往返成功，编码长度 ${code.length}`)
}, 600000)

it("nPC 固定价格购买：3×奶酪剑 = 15000（task07-3）", async () => {
  const { balanceAndMutate } = await boot()
  const rows = [{ uid: 1, hrid: "/items/cheese_sword", count: 3 }]
  const nodes = [{ id: "red-1", kind: "var", varKind: "red", hrid: "/items/cheese_sword", level: 0, rowUid: 1, obtain: "npc", x: 0, y: 0 }] as any[]
  const r = balanceAndMutate(nodes, [], rows)
  expect(r.totalCost).toBeCloseTo(3 * 5000, 3)
  expect(r.startItemCost).toBeCloseTo(15000, 3)
  // 实习护符 250000
  const rows2 = [{ uid: 1, hrid: "/items/trainee_alchemy_charm", count: 2 }]
  const nodes2 = [{ id: "red-1", kind: "var", varKind: "red", hrid: "/items/trainee_alchemy_charm", level: 0, rowUid: 1, obtain: "npc", x: 0, y: 0 }] as any[]
  const r2 = balanceAndMutate(nodes2, [], rows2)
  expect(r2.totalCost).toBeCloseTo(2 * 250000, 3)
  console.log(`[NPC] 3×奶酪剑=${r.totalCost} 2×实习炼金护符=${r2.totalCost}`)
}, 600000)

it("三造继承强化等级：+4 红杉弩 → 0.8×+3 奥术弩 + 0.2×+2 奥术弩（task07-2）", async () => {
  const { balanceAndMutate } = await boot()
  const rows = [
    { uid: 1, hrid: "/items/redwood_crossbow", count: 1 },
    { uid: 2, hrid: "/items/arcane_lumber", count: 0 }
  ]
  const nodes = [
    { id: "red-1", kind: "var", varKind: "red", hrid: "/items/redwood_crossbow", level: 4, rowUid: 1, obtain: "buy", x: 0, y: 0 },
    { id: "red-2", kind: "var", varKind: "red", hrid: "/items/arcane_lumber", level: 0, rowUid: 2, obtain: "buy", x: 0, y: 0 },
    { id: "func-1", kind: "func", funcClass: "A", hrid: "", mainItemHrid: "/items/arcane_crossbow", actionHrid: "/actions/crafting/arcane_crossbow", x: 0, y: 0 },
    { id: "green-2", kind: "var", varKind: "green", hrid: "/items/arcane_crossbow", level: 2, sellMode: "sell", x: 0, y: 0 },
    { id: "green-3", kind: "var", varKind: "green", hrid: "/items/arcane_crossbow", level: 3, sellMode: "sell", x: 0, y: 0 }
  ] as any[]
  const wires = [
    { id: "w1", fromPinId: "red-1:out:main", toPinId: "func-1:in:main" },
    { id: "w2", fromPinId: "red-2:out:main", toPinId: "func-1:in:1" },
    { id: "w3", fromPinId: "func-1:out:main", toPinId: "green-2:in:main" },
    { id: "w4", fromPinId: "func-1:out:1", toPinId: "green-3:in:main" }
  ] as any[]
  void balanceAndMutate(nodes, wires, rows)
  const q2 = nodes.find((n: any) => n.id === "green-2").count
  const q3 = nodes.find((n: any) => n.id === "green-3").count
  console.log(`[继承] +4 红杉弩 → +2 奥术弩=${q2.toFixed(4)}（期望 0.2） +3 奥术弩=${q3.toFixed(4)}（期望 0.8）`)
  expect(q2).toBeCloseTo(0.2, 3)
  expect(q3).toBeCloseTo(0.8, 3)
}, 600000)

it("强化分解：+14 棉花手套分解产出强化精华 19825×成功率（task07-4）", async () => {
  const { balanceAndMutate } = await boot()
  const { DecomposeCalculator } = await import("@/calculator/alchemy")
  const gloves = "/items/cotton_gloves"
  const rows = [{ uid: 1, hrid: gloves, count: 1 }]
  const nodes = [
    { id: "red-1", kind: "var", varKind: "red", hrid: gloves, level: 14, rowUid: 1, obtain: "buy", x: 0, y: 0 },
    { id: "func-1", kind: "func", funcClass: "B", hrid: "", mainItemHrid: gloves, actionHrid: "/actions/alchemy/decompose", catalystRank: 0, x: 0, y: 0 },
    { id: "green-1", kind: "var", varKind: "green", hrid: "/items/enhancing_essence", level: 0, sellMode: "sell", x: 0, y: 0 },
    { id: "green-2", kind: "var", varKind: "green", hrid: "/items/cotton_fabric", level: 0, sellMode: "sell", x: 0, y: 0 }
  ] as any[]
  const wires = [
    { id: "w1", fromPinId: "red-1:out:main", toPinId: "func-1:in:main" },
    { id: "w2", fromPinId: "func-1:out:main", toPinId: "green-1:in:main" },
    { id: "w3", fromPinId: "func-1:out:1", toPinId: "green-2:in:main" }
  ] as any[]
  void balanceAndMutate(nodes, wires, rows)
  const calc = new DecomposeCalculator({ hrid: gloves, project: "处理方式", catalystRank: 0, enhanceLevel: 14 })
  const expected = calc.productList[0].count * calc.successRate
  const q = nodes.find((n: any) => n.id === "green-1").count
  console.log(`[强化分解] +14 棉花手套 → 强化精华=${q.toFixed(2)}（期望 ${expected.toFixed(2)}，19825×成功率）`)
  expect(calc.productList[0].count).toBeCloseTo(19825, 0)
  expect(q).toBeCloseTo(expected, 1)
}, 600000)

it("彩虹节点：产量有剩余时 蓝0/绿=剩余/红0，并计入收入（task08-2）", async () => {
  const { balanceAndMutate } = await boot()
  // X1=1×棉花靴 → A1 分解 → 彩虹(棉花布料) → F 转化(未驱动)
  const rows = [
    { uid: 1, hrid: "/items/cotton_boots", count: 1 },
    { uid: 2, hrid: "/items/catalyst_of_transmutation", count: 0 }
  ]
  const nodes = [
    { id: "red-1", kind: "var", varKind: "red", hrid: "/items/cotton_boots", level: 0, rowUid: 1, obtain: "buy", x: 0, y: 0 },
    { id: "red-2", kind: "var", varKind: "red", hrid: "/items/catalyst_of_transmutation", level: 0, rowUid: 2, obtain: "buy", x: 0, y: 0 },
    { id: "func-A1", kind: "func", funcClass: "B", hrid: "", mainItemHrid: "/items/cotton_boots", actionHrid: "/actions/alchemy/decompose", catalystRank: 0, x: 0, y: 0 },
    { id: "rainbow-1", kind: "var", varKind: "rainbow", hrid: "/items/cotton_fabric", level: 0, count: 0, sellMode: "sell", x: 0, y: 0 },
    { id: "func-F", kind: "func", funcClass: "B", hrid: "", mainItemHrid: "/items/cotton_fabric", actionHrid: "/actions/alchemy/transmute", catalystRank: 1, x: 0, y: 0 }
  ] as any[]
  const wires = [
    { id: "w1", fromPinId: "red-1:out:main", toPinId: "func-A1:in:main" },
    { id: "w2", fromPinId: "func-A1:out:main", toPinId: "rainbow-1:in:main" },
    { id: "w3", fromPinId: "rainbow-1:out:main", toPinId: "func-F:in:main" },
    { id: "w4", fromPinId: "red-2:out:main", toPinId: "func-F:in:1" }
  ] as any[]
  const r = balanceAndMutate(nodes, wires, rows)
  const rb = nodes.find((n: any) => n.id === "rainbow-1")
  const { DecomposeCalculator } = await import("@/calculator/alchemy")
  const calc = new DecomposeCalculator({ hrid: "/items/cotton_boots", project: "处理方式", catalystRank: 0 })
  const prod = calc.productList[0].count * calc.successRate
  console.log(`[彩虹-剩余] 蓝=${rb.count} 绿=${rb.greenPart} 红=${rb.redPart}（产量 ${prod.toFixed(4)}，消耗 0）`)
  expect(rb.count).toBeCloseTo(0, 3)
  expect(rb.greenPart).toBeCloseTo(prod, 3)
  expect(rb.redPart).toBeCloseTo(0, 3)
  // 绿色部分计入收入（出售，扣 4% 税；价格 = 布料卖价）
  const { getPriceOf } = await import("@/common/apis/game")
  const fabricBid = getPriceOf("/items/cotton_fabric", 0).bid
  expect(r.nodeInfo.get("rainbow-1")!.afterTaxIncome).toBeCloseTo(prod * fabricBid * 0.96, 0)
}, 600000)

it("彩虹节点：产量不足时 蓝0/绿0/红=缺额，并计入购买成本（task08-2）", async () => {
  const { balanceAndMutate } = await boot()
  // X1=2×转化催化剂 → F 被催化剂 pin 驱动；A1（彩虹的生产者）未驱动 → 产量 0，缺额=消耗
  const rows = [
    { uid: 1, hrid: "/items/catalyst_of_transmutation", count: 2 },
    { uid: 2, hrid: "/items/cotton_boots", count: 0 }
  ]
  const nodes = [
    { id: "red-1", kind: "var", varKind: "red", hrid: "/items/catalyst_of_transmutation", level: 0, rowUid: 1, obtain: "buy", x: 0, y: 0 },
    { id: "red-2", kind: "var", varKind: "red", hrid: "/items/cotton_boots", level: 0, rowUid: 2, obtain: "buy", x: 0, y: 0 },
    { id: "func-A1", kind: "func", funcClass: "B", hrid: "", mainItemHrid: "/items/cotton_boots", actionHrid: "/actions/alchemy/decompose", catalystRank: 0, x: 0, y: 0 },
    { id: "rainbow-1", kind: "var", varKind: "rainbow", hrid: "/items/cotton_fabric", level: 0, count: 0, sellMode: "sell", x: 0, y: 0 },
    { id: "func-F", kind: "func", funcClass: "B", hrid: "", mainItemHrid: "/items/cotton_fabric", actionHrid: "/actions/alchemy/transmute", catalystRank: 1, x: 0, y: 0 }
  ] as any[]
  const wires = [
    { id: "w1", fromPinId: "red-2:out:main", toPinId: "func-A1:in:main" },
    { id: "w2", fromPinId: "func-A1:out:main", toPinId: "rainbow-1:in:main" },
    { id: "w3", fromPinId: "rainbow-1:out:main", toPinId: "func-F:in:main" },
    { id: "w4", fromPinId: "red-1:out:main", toPinId: "func-F:in:1" }
  ] as any[]
  const r = balanceAndMutate(nodes, wires, rows)
  const rb = nodes.find((n: any) => n.id === "rainbow-1")
  const { TransmuteCalculator } = await import("@/calculator/alchemy")
  const calc = new TransmuteCalculator({ hrid: "/items/cotton_fabric", project: "处理方式", catalystRank: 1 })
  // 催化剂消耗 = 计算器条目数量/次；2 个催化剂驱动的批次数 × 每批 1 布料
  // 消耗 = 批次数 × 每批布料数量（转化批量系数 bulk）
  const catalystEntry = calc.ingredientList.find(i => i.hrid === "/items/catalyst_of_transmutation")
  const bulk = calc.ingredientList.find(i => i.hrid === "/items/cotton_fabric")?.count ?? 1
  const catalystCount = catalystEntry?.count ?? calc.successRate
  const cons = (2 / catalystCount) * bulk
  console.log(`[彩虹-缺额] 蓝=${rb.count} 绿=${rb.greenPart} 红=${rb.redPart}（产量 0，消耗 ${cons.toFixed(4)}）`)
  expect(rb.count).toBeCloseTo(0, 3)
  expect(rb.greenPart).toBeCloseTo(0, 3)
  expect(rb.redPart).toBeCloseTo(cons, 3)
  // 红色部分按布料买入价计成本
  const { getPriceOf: gpo } = await import("@/common/apis/game")
  const fabricAsk = gpo("/items/cotton_fabric", 0).ask
  expect(r.nodeInfo.get("rainbow-1")!.extraCost).toBeCloseTo(cons * fabricAsk, 0)
}, 600000)

it("彩虹判定：已存在共享祖先/后代的蓝节点时，新的绿红合并变为彩虹（task09）", async () => {
  await boot()
  localStorage.clear()
  const { useMultistepGraph } = await import("@/pages/multistep/composables/useMultistepGraph")
  const graph = useMultistepGraph()

  // 驱动行：炼金精华
  const { row } = graph.addRow()
  graph.setRowItem(row.uid, "/items/alchemy_essence")

  // A1 = 无催化剂转化炼金精华 → 各色精华绿节点（B 类）
  const funcA1 = graph.addFuncNode()
  funcA1.funcClass = "B"
  funcA1.mainItemHrid = "/items/alchemy_essence"
  funcA1.actionHrid = "/actions/alchemy/transmute"
  funcA1.catalystRank = 0
  graph.onFuncConfigChange(funcA1)

  // Z = 三造制造 catalyst_of_coinification（A 类，消耗挤奶/采摘/伐木精华）
  const funcZ = graph.addFuncNode()
  graph.onFuncClassChange(funcZ, "A")
  graph.onProcessItemChange(funcZ, "/items/catalyst_of_coinification")

  // 先连第一对（挤奶精华）：无既有蓝/彩虹节点 → 正常合并为蓝
  const green1 = graph.nodes.value.find(n => n.kind === "var" && n.varKind === "green" && n.hrid === "/items/milking_essence" && n.createdBy === funcA1.id)!
  const red1 = graph.nodes.value.find(n => n.kind === "var" && n.varKind === "red" && n.hrid === "/items/milking_essence" && n.createdBy === funcZ.id)!
  expect(graph.tryConnect(`${green1.id}:out:main`, `${red1.id}:in:main`)).toBeNull()
  expect(graph.nodes.value.some(n => n.kind === "var" && n.varKind === "blue" && n.hrid === "/items/milking_essence")).toBe(true)

  // 再连第二对（采摘精华）：已存在共享祖先 A1 与后代 Z 的蓝节点 → 应为彩虹节点（即使数量恰好能配平）
  const green2 = graph.nodes.value.find(n => n.kind === "var" && n.varKind === "green" && n.hrid === "/items/foraging_essence" && n.createdBy === funcA1.id)!
  const red2 = graph.nodes.value.find(n => n.kind === "var" && n.varKind === "red" && n.hrid === "/items/foraging_essence" && n.createdBy === funcZ.id)!
  expect(graph.tryConnect(`${green2.id}:out:main`, `${red2.id}:in:main`)).toBeNull()
  const rainbow = graph.nodes.value.find(n => n.kind === "var" && n.varKind === "rainbow" && n.hrid === "/items/foraging_essence")
  expect(rainbow).toBeTruthy()
  console.log("[彩虹判定] 挤奶精华=蓝节点，采摘精华=彩虹节点（共享祖先转化+后代制造）")
}, 600000)

const searchDefaults = {
  threshold: 1_000_000,
  maxII: 0,
  maxPurpleNodes: 7,
  profitRateMin: 0,
  excludeEquipment: true,
  excludeCharms: true,
  minDaily: 0,
  maxPaths: 20,
  excludeItems: []
}

it("搜索配方编号覆盖当前可用的加工和炼金动作，所有档位的输入输出均按原顺序还原", async () => {
  await boot()
  const { collectSingleSteps } = await import("@/pages/multistep/utils/recommend")
  const { PlanWriter, PlanReader } = await import("@/pages/multistep/utils/planBytes")
  const { recipeCodes, readRecipe } = await import("@/pages/multistep/utils/routeRecipes")
  const steps = await collectSingleSteps({ ...searchDefaults, excludeEquipment: false, excludeCharms: false })
  const route = steps.map(step => ({ step, consumer: -1, input: -1, output: -1 }))
  const codes = recipeCodes({ route, extra: [] })!
  expect(steps.length).toBeGreaterThan(1000)
  expect(codes).toHaveLength(steps.length)
  const writer = new PlanWriter()
  for (const code of codes) writer.uint(code)
  const reader = new PlanReader(writer.finish())
  const pin = ({ hrid }: { hrid: string }) => ({ hrid })
  const expected = steps.map(({ mainItemHrid, funcClass, actionHrid, catalystRank, inputs, outputs }) => ({
    mainItemHrid,
    funcClass,
    actionHrid,
    catalystRank,
    inputs: inputs.filter(i => !i.auto).map(pin),
    outputs: outputs.map(pin)
  }))
  expect(codes.map(() => readRecipe(reader))).toEqual(expected)
  reader.end()
}, 60000)

async function checkRouteCode(row: Match, mode: TaxMode) {
  const { buildPlan } = await import("@/pages/multistep/utils/recommend")
  const { _compactifyPlan, encodeRouteCode, encodePlanCode, decodePlanCode } = await import("@/pages/multistep/utils/planCode")
  const { balanceAndMutate } = await import("@/pages/multistep/utils/balance")
  const code = await encodeRouteCode(row, mode)
  expect(code).toMatch(/^03[A-Z0-9]+#$/i)
  const decoded = await decodePlanCode(`${code} 公会分享`)
  expect(_compactifyPlan(decoded)).toEqual(_compactifyPlan(buildPlan(row, mode)))
  const result = balanceAndMutate(decoded.nodes, decoded.wires, decoded.rows)
  expect(result.dailyProfit).toBeCloseTo(row.profitPD, 2)
  // 与蓝图的自动配平按钮一致，将红节点数量同步回原料行，再从蓝图转发。
  for (const node of decoded.nodes) {
    if (node.rowUid != null && node.count != null) decoded.rows[node.rowUid - 1].count = node.count
  }
  const shared = await encodePlanCode(decoded)
  expect(shared).toMatch(/^04/)
  const copy = await decodePlanCode(shared)
  expect(_compactifyPlan(copy)).toEqual(_compactifyPlan(decoded))
  expect(balanceAndMutate(copy.nodes, copy.wires, copy.rows).dailyProfit).toBeCloseTo(row.profitPD, 2)
  return code.length
}

async function searchPlans(options: Partial<import("@/pages/multistep/utils/routeSearch").SearchOptions> = {}) {
  const { searchChains, evaluateMatch } = await import("@/pages/multistep/utils/recommend")
  const { pre } = await searchChains({ ...searchDefaults, ...options })
  return pre.map((row) => {
    const { plan, result } = evaluateMatch(row, "pre")
    expect(result.dailyProfit).toBeCloseTo(row.profitPD, 2)
    expect(result.profitRate).toBeCloseTo(row.profitRate, 7)
    return { ...row, plan, steps: result.steps }
  })
}

it("税前多步配方推荐引擎：搜索+评估多步链（task11）", async () => {
  await boot()
  const start = Date.now()
  const results = await searchPlans({ maxPaths: 20 })
  console.log(`[推荐] 搜索到 ${results.length} 条多步配方，耗时 ${((Date.now() - start) / 1000).toFixed(1)}s`)
  expect(results.length).toBeGreaterThan(0)
  for (const r of results.slice(0, 5)) {
    expect(Number.isFinite(r.profitPD)).toBe(true)
    expect(Number.isFinite(r.profitRate)).toBe(true)
    expect(Number.isFinite(r.profitPerUnit)).toBe(true)
    expect(r.plan.nodes.length).toBeGreaterThan(0)
    expect(r.steps.length).toBeGreaterThanOrEqual(2)
    console.log(`  ${r.startItem.split("/").pop()} -> ${r.finalItem.split("/").pop()} 日利润=${r.profitPD.toFixed(0)} 利润率=${(r.profitRate * 100).toFixed(1)}%`)
  }
  // 结果按日利润降序
  for (let i = 1; i < results.length; i++) {
    expect(results[i - 1].profitPD).toBeGreaterThanOrEqual(results[i].profitPD)
  }
}, 600000)

it("税后结果从 store 读取后与蓝图配平一致，不依赖税前结果顺序", async () => {
  const { balanceAndMutate } = await boot()
  const { searchChains, evaluateMatch } = await import("@/pages/multistep/utils/recommend")
  const { useMultistepRecommendStore } = await import("@/pinia/stores/multistep")
  const store = useMultistepRecommendStore()
  const result = await searchChains({ ...searchDefaults, maxII: 2, maxPaths: 2000 })
  store.run = { key: "test", elapsed: 0, result }
  expect(store.run.result.post.length).toBeGreaterThan(0)
  for (const row of store.run.result.post.slice(0, 20)) {
    const { plan } = evaluateMatch(row, "post")
    const clone = structuredClone(plan)
    const balanced = balanceAndMutate(clone.nodes, clone.wires, clone.rows)
    expect(balanced.driver).toBeTruthy()
    expect(balanced.dailyProfit).toBeCloseTo(row.profitPD, 2)
    expect(balanced.profitRate).toBeCloseTo(row.profitRate, 7)
    expect(balanced.tax * 86400e9 / balanced.totalTime).toBeCloseTo(row.taxPD, 2)
    expect(evaluateMatch(row, "pre").result.dailyProfit).toBeCloseTo(row.profitPD + row.taxPD, 2)
  }
}, 600000)

it("搜索能找到贤者之石链的组成步骤，且盈利链可被命中（task12-5）", async () => {
  await boot()
  const { collectSingleSteps } = await import("@/pages/multistep/utils/recommend")
  const steps = await collectSingleSteps(searchDefaults)
  // 用户例子「太阳石普通催化剂转化→贤者之石→贤者之石普通催化剂转化」的组成步骤都在单步库中：
  // 测试环境市场快照下该链为负利润。
  // 用户线上数据下两步均为 I 类即可被搜索到。
  const philTrans = steps.find(s => s.funcClass === "B" && s.mainItemHrid === "/items/philosophers_stone" && s.actionHrid.endsWith("/transmute") && s.catalystRank === 1)
  const sunTrans = steps.find(s => s.funcClass === "B" && s.mainItemHrid === "/items/sunstone" && s.actionHrid.endsWith("/transmute") && s.catalystRank === 1)
  expect(philTrans).toBeTruthy()
  expect(sunTrans).toBeTruthy()
  expect(philTrans!.outputs.filter(o => o.main).map(o => o.hrid)).toContain("/items/star_fragment")
  expect(sunTrans!.outputs.filter(o => o.main).map(o => o.hrid)).toContain("/items/philosophers_stone")

  // 用测试环境中真实盈利的链验证搜索结果完整可命中
  const start = Date.now()
  const results = await searchPlans({ maxPaths: 100, target: "/items/philosophers_mirror" })
  expect(results.every(r => r.finalItem === "/items/philosophers_mirror")).toBe(true)
  console.log(`[贤者链] 搜索到 ${results.length} 条，耗时 ${((Date.now() - start) / 1000).toFixed(1)}s`)
  // 测试环境市场快照下的真实盈利多步链（最优优先枚举的第一条链）
  const hit = results.find(r => r.startItem === "/items/philosophers_stone" && r.finalItem === "/items/philosophers_mirror")
  expect(hit).toBeTruthy()
  if (hit) {
    console.log(`[贤者链] 盈利链命中：philosophers_stone -> philosophers_mirror 日利润=${hit.profitPD.toFixed(0)} 步骤数=${hit.steps.length}`)
    expect(hit.steps.length).toBeGreaterThanOrEqual(2)
  }
}, 600000)

it("推荐配方图连通：每个函数节点全部 pin 都有连线，加载蓝图不被回退（task12-8）", async () => {
  await boot()
  const { getFuncOutputPins, resolveRecipeA, resolveRecipeB } = await import("@/pages/multistep/utils/recipes")
  const results = await searchPlans({ maxPaths: 20 })
  expect(results.length).toBeGreaterThan(0)
  for (const r of results.slice(0, 5)) {
    for (const n of r.plan.nodes) {
      if (n.kind !== "func") continue
      const func = n as any
      // 输出 pin（含平凡产物）全部有线
      const outs = getFuncOutputPins(func, 0)
      outs.forEach((_o, i) => {
        const pinId = `${n.id}:out:${i === 0 ? "main" : i}`
        expect(r.plan.wires.some(w => w.fromPinId === pinId)).toBe(true)
      })
      // 输入 pin 全部有线
      const ins = func.funcClass === "A"
        ? resolveRecipeA(func.actionHrid).inputs
        : resolveRecipeB(func.mainItemHrid, func.actionHrid.split("/").pop(), func.catalystRank ?? 0).inputs
      ins.forEach((inp: { hrid: string, auto: boolean }, i: number) => {
        if (inp.auto) return
        const pinId = `${n.id}:in:${i === 0 ? "main" : i}`
        expect(r.plan.wires.some(w => w.toPinId === pinId)).toBe(true)
      })
    }
  }
  console.log(`[连通性] ${results.length} 条结果的图全部 pin 有连线（含平凡产物绿节点）`)
}, 600000)

it("单条路径最大加工（紫节点）次数限制（task12-12）", async () => {
  await boot()
  const maxPurpleNodes = 2
  const results = await searchPlans({ maxII: 5, maxPurpleNodes, maxPaths: 30 })
  expect(results.length).toBeGreaterThan(0)
  for (const r of results.slice(0, 10)) {
    // 计算函数节点 DAG 的最长路径（根到叶最多经过几个紫节点）
    const funcDepth = (fId: string, seen: Set<string>): number => {
      if (seen.has(fId)) return 0
      seen.add(fId)
      let max = 0
      for (const w of r.plan.wires) {
        if (!w.fromPinId.startsWith(`${fId}:out`)) continue
        const midId = w.toPinId.split(":")[0]
        for (const w2 of r.plan.wires) {
          if (!w2.fromPinId.startsWith(`${midId}:out`)) continue
          const targetId = w2.toPinId.split(":")[0]
          const target = r.plan.nodes.find(n => n.id === targetId)
          if (target?.kind === "func") max = Math.max(max, funcDepth(target.id, seen))
        }
      }
      return 1 + max
    }
    const maxDepth = Math.max(...r.plan.nodes.filter(n => n.kind === "func").map(n => funcDepth(n.id, new Set())))
    expect(maxDepth).toBeLessThanOrEqual(maxPurpleNodes)
  }
  console.log(`[加工上限] maxPurpleNodes=${maxPurpleNodes} 时 ${results.length} 条结果每条根到叶路径 ≤${maxPurpleNodes} 个紫节点`)
}, 600000)

it("税前与税后配方码分别导入蓝图，保留连线和两种利润口径", async () => {
  const { balanceAndMutate } = await boot()
  const { evaluateMatch } = await import("@/pages/multistep/utils/recommend")
  const { encodePlanCode, decodePlanCode } = await import("@/pages/multistep/utils/planCode")
  const rows = await searchPlans({ maxPaths: 5 })
  expect(rows.length).toBeGreaterThan(0)
  for (const row of rows.slice(0, 3)) {
    const pre = await encodePlanCode(row.plan)
    const post = await encodePlanCode(evaluateMatch(row, "post").plan)
    expect(pre).not.toBe(post)
    for (const code of [pre, post]) {
      const { nodes, wires, rows } = await decodePlanCode(code)
      expect(nodes.some(n => n.varKind === "green" && n.sellMode === (code === pre ? "keep" : "sell"))).toBe(true)
      expect(wires).toHaveLength(row.plan.wires.length)
      const result = balanceAndMutate(nodes, wires, rows)
      expect(result.dailyProfit).toBeCloseTo(row.profitPD - (code === pre ? 0 : row.taxPD), 2)
    }
  }
}, 600000)

it("轮流扩展与去重搜索：结果确定且多步链可命中（task13）", async () => {
  await boot()
  const opts = { threshold: 1_000_000, maxII: 5, maxPurpleNodes: 3, profitRateMin: 0, excludeEquipment: true, excludeCharms: true }
  const start = Date.now()
  const r1 = await searchPlans({ ...opts, maxPaths: 300 })
  const r2 = await searchPlans({ ...opts, maxPaths: 300 })
  console.log(`[轮流搜索] 300 搜索量耗时 ${((Date.now() - start) / 1000).toFixed(1)}s，结果 ${r1.length} 条`)
  expect(r1.length).toBeGreaterThan(0)
  // 同一选项两次搜索结果完全一致（最优优先 + 全局去重 → 确定性）
  const keyOf = (r: typeof r1[0]) => `${r.startItem}>${r.finalItem}:${r.profitPD.toFixed(0)}:${r.plan.nodes.filter(n => n.kind === "func").length}`
  expect(r1.map(keyOf)).toEqual(r2.map(keyOf))
  expect(r1.every(r => r.route.length >= 2)).toBe(true)
  const multi = r1.find(r => r.plan.nodes.filter(n => n.kind === "func").length >= 2)
  expect(multi).toBeTruthy()
  if (multi) {
    const funcs = multi.plan.nodes.filter(n => n.kind === "func").length
    console.log(`[轮流搜索] 命中多步链 ${multi.startItem.split("/").pop()} -> ${multi.finalItem.split("/").pop()}，紫节点=${funcs}，日利润=${multi.profitPD.toFixed(0)}`)
  }
}, 600000)

it("排除物品：被排除的物品不作为原料进入多步路线（task13-4）", async () => {
  await boot()
  const { resolveRecipeA, resolveRecipeB } = await import("@/pages/multistep/utils/recipes")
  const excluded = "/items/sunstone"
  const results = await searchPlans({ maxII: 2, maxPurpleNodes: 3, excludeItems: [excluded], maxPaths: 200 })
  expect(results.length).toBeGreaterThan(0)
  for (const r of results) {
    for (const n of r.plan.nodes) {
      if (n.kind !== "func") continue
      const func = n as any
      const ins = func.funcClass === "A"
        ? resolveRecipeA(func.actionHrid).inputs
        : resolveRecipeB(func.mainItemHrid, func.actionHrid.split("/").pop(), func.catalystRank ?? 0).inputs
      for (const inp of ins as { hrid: string }[]) {
        expect(inp.hrid).not.toBe(excluded)
      }
    }
  }
  console.log(`[排除物品] 排除太阳石后 ${results.length} 条结果均不以太阳石为原料`)
}, 600000)

it("4% 税：紫催太阳石→制造贤者之石碎片→紫催转化，按 10 万预算仍能命中亏损中间步", async () => {
  const { balanceAndMutate } = await boot()
  const { searchChains, evaluateMatch } = await import("@/pages/multistep/utils/recommend")
  const { dailyOutputs } = await import("@/pages/multistep/utils/outputs")
  const { longestBranch } = await import("@/pages/multistep/utils/routeSearch")
  const results = await searchChains({ ...searchDefaults, threshold: 70e6, maxII: 2, maxPaths: 100000, sharedOutputs: true })
  for (const mode of ["pre", "post"] as const) {
    const long = results[mode].find(m => longestBranch(m.route, m.extra) >= 4)!
    expect(long).toBeTruthy()
    expect(evaluateMatch(long, mode).result.dailyProfit).toBeCloseTo(long.profitPD, 2)
  }
  const { post } = results
  const row = post.find(({ route }) => route.length === 3
    && route[0].step.mainItemHrid === "/items/crushed_philosophers_stone"
    && route[0].step.actionHrid.endsWith("/transmute") && route[0].step.catalystRank === 1
    && route[1].step.actionHrid === "/actions/crafting/crushed_philosophers_stone"
    && route[2].step.mainItemHrid === "/items/sunstone"
    && route[2].step.actionHrid.endsWith("/transmute") && route[2].step.catalystRank === 1)!
  expect(row).toBeTruthy()
  expect(row.savedTaxPD).toBeGreaterThan(0)
  const { plan, result } = evaluateMatch(row, "post")
  expect(row.profitPD).toBeCloseTo(result.dailyProfit!, 2)
  expect(result.steps.find(s => s.funcId === "f1")!.standaloneDailyProfit).toBeLessThan(0)
  const { attributePlan } = await import("@/pages/multistep/checkup/planAttribution")
  const { rows, total } = attributePlan(plan, result)
  const middle = rows.find(r => r.funcId === "f1")!.attribution!
  expect(middle.base).toBeLessThan(0)
  expect(middle.input?.hrid).toBe("/items/philosophers_stone")
  expect(middle.output?.hrid).toBe("/items/crushed_philosophers_stone")
  expect(middle.inputGain).toBeGreaterThan(0)
  expect(middle.outputGain).toBeGreaterThan(0)
  expect(total!.adjusted + total!.otherLinks).toBeCloseTo(row.profitPD, 2)
  expect(result.steps.reduce((sum, s) => sum + s.chainContributionDaily!, 0)).toBeCloseTo(row.profitPD, 2)
  const beforeTax = evaluateMatch(row, "pre")
  const retained = attributePlan(beforeTax.plan, beforeTax.result).total!
  expect(retained.retainedTax).toBeCloseTo(result.tax * 86400e9 / result.totalTime, 2)
  expect(retained.adjusted).toBeCloseTo(total!.adjusted, 2)
  expect(retained.difference).toBe(0)
  const outputs = dailyOutputs(plan, result)
  expect(outputs.slice(0, 2).map(r => r.hrid)).toEqual(["/items/mirror_of_protection", "/items/star_fragment"])
  expect(outputs.filter(r => r.hrid === "/items/star_fragment")).toHaveLength(1)
  expect(outputs.reduce((sum, r) => sum + r.revenueDay, 0)).toBeCloseTo(row.costPD + row.profitPD, 2)
  const { prepareRisk } = await import("@/pages/multistep/utils/riskPlan")
  const { simulateRisk } = await import("@/pages/multistep/utils/riskStats")
  const risk = prepareRisk(plan, result, { quantities: {} })
  // 快照与回归预设下成功率 60%。同物返还会重试，去掉返还后每颗净消耗才对应一次独立抽取。
  const small = await simulateRisk(random => risk.sample(1000, random))
  const noStone = (1 - 0.6 * 0.001 / (1 - 0.6 * 0.449)) ** 1000
  const idle = (id: string) => small.idle[result.steps.findIndex(s => s.funcId === id)]
  expect(idle("f2")).toBe(0)
  expect(idle("f1")).toBe(idle("f0"))
  expect(Math.abs(idle("f1") - noStone)).toBeLessThan(5 * Math.sqrt(noStone * (1 - noStone) / small.validation.length))
  const quantity = 10000
  const stats = await simulateRisk(random => risk.sample(quantity, random))
  expect(Math.abs(stats.mean - quantity * result.profit)).toBeLessThan(5 * stats.sigma / Math.sqrt(stats.estimate.length))
  expect(stats.meanHours).toBeCloseTo(quantity * result.totalTime / 3600e9, 0)
  expect(stats.meanCash / (result.totalCost * quantity)).toBeCloseTo(1, 2)
  expect(stats.contribution.reduce((sum, c) => sum + c, 0) / stats.variance).toBeCloseTo(1, 8)
  plan.rows[0].count *= 137
  const larger = balanceAndMutate(plan.nodes, plan.wires, plan.rows)
  expect(larger.dailyProfit).toBeCloseTo(result.dailyProfit!, 2)
  const scaled = attributePlan(plan, larger)
  expect(scaled.total!.adjusted).toBeCloseTo(total!.adjusted, 2)
  expect(scaled.total!.inputGain).toBeCloseTo(total!.inputGain, 2)
  expect(scaled.total!.outputGain).toBeCloseTo(total!.outputGain, 2)
  for (const s of result.steps) {
    expect(larger.steps.find(n => n.funcId === s.funcId)!.standaloneDailyProfit).toBeCloseTo(s.standaloneDailyProfit!, 2)
  }
}, 600000)

it("副产物分支和彩虹共用从搜索到配方码再到蓝图配平的利润一致", async () => {
  const { priceStore, balanceAndMutate } = await boot()
  const { searchChains, evaluateMatch } = await import("@/pages/multistep/utils/recommend")
  const { encodePlanCode, decodePlanCode } = await import("@/pages/multistep/utils/planCode")
  const { nextTick } = await import("vue")
  const target = "/items/catalyst_of_coinification"
  priceStore.setPrice({ hrid: target, bid: { manual: true, manualPrice: 5000000 } })
  try {
    await nextTick()
    const { post } = await searchChains({
      ...searchDefaults,
      target,
      start: "/items/alchemy_essence",
      maxPaths: 1000,
      maxII: 3,
      maxPurpleNodes: 2,
      sharedOutputs: true
    })
    const variants = [
      post.find(r => r.extra.length && r.extra.every(e => e.rainbow)),
      post.find(r => r.extra.length && r.extra.every(e => !e.rainbow)),
      post.find(r => r.extra.some(e => !e.rainbow) && r.extra.some(e => e.rainbow))
    ]
    for (const candidate of variants) {
      expect(candidate).toBeTruthy()
      const row = candidate!
      const { compareProcessing } = await import("@/pages/multistep/utils/routeSearch")
      await checkRouteCode(row, "post")
      const economics = compareProcessing(row, "post")
      expect(economics.separate! + economics.spread! + economics.savedTax).toBeCloseTo(row.profitPD, 2)
      const { plan } = evaluateMatch(row, "post")
      expect(plan.rows[0].hrid).toBe(row.startItem)
      const decoded = await decodePlanCode(await encodePlanCode(plan))
      const result = balanceAndMutate(decoded.nodes, decoded.wires, decoded.rows)
      const { prepareRisk } = await import("@/pages/multistep/utils/riskPlan")
      const { randomSource } = await import("@/pages/multistep/utils/riskSampling")
      const random = randomSource(89)
      const risk = prepareRisk(decoded, result, { quantities: {} })
      const draw = risk.sample(risk.unit * 1000, random)
      expect(draw.hours).toBeGreaterThan(0)
      expect(draw.byStep).toHaveLength(row.route.length)
      expect(draw.byStep.reduce((a, b) => a + b, 0)).toBe(draw.profit)
      expect(result.steps).toHaveLength(row.route.length)
      expect([...result.purchases.values()].reduce((sum, item) => sum + item.cost, 0)).toBeCloseTo(result.totalCost, 5)
      expect(result.dailyProfit).toBeCloseTo(row.profitPD, 2)
      expect(result.steps.reduce((sum, s) => sum + s.chainContributionDaily!, 0)).toBeCloseTo(row.profitPD, 2)
      const { attributePlan } = await import("@/pages/multistep/checkup/planAttribution")
      const { total } = attributePlan(decoded, result)
      expect(total!.base).toBeCloseTo(economics.separate!, 2)
      expect(total!.inputGain + total!.outputGain + total!.otherLinks).toBeCloseTo(economics.spread! + economics.savedTax, 2)
      expect(total!.difference).toBe(0)
    }
  } finally {
    priceStore.deletePrice({ hrid: target })
  }
}, 600000)

it("主修炼金允许少量制作工时，纯炼金和 100% 主修可排除制作中间步", async () => {
  await boot()
  const { searchChains } = await import("@/pages/multistep/utils/recommend")
  const opts = { ...searchDefaults, start: "/items/sunstone", target: "/items/star_fragment", primary: "alchemy" as const, secondary: "crafting" as const, maxII: 2, maxPaths: 500, maxPurpleNodes: 3 }
  const { post } = await searchChains({ ...opts, minPrimaryShare: 0.95 })
  const row = post.find(m => m.route.length === 3 && m.route[1].step.actionHrid === "/actions/crafting/crushed_philosophers_stone")!
  expect(await checkRouteCode(row, "post")).toBeLessThan(32)
  expect(row.primaryShare).toBeGreaterThan(0.95)
  expect(row.primaryShare).toBeLessThan(1)
  for (const config of [{ secondary: undefined }, { minPrimaryShare: 1 }]) {
    const pure = await searchChains({ ...opts, ...config })
    expect(pure.post.every(m => m.route.every(n => n.step.actionHrid.startsWith("/actions/alchemy/")))).toBe(true)
  }
}, 60000)

it("单修炼金可找到两种催化剂分解海盗精炼碎片，再点金海盗精华，且点金收入免税", async () => {
  const { game } = await boot()
  const { searchChains, evaluateMatch } = await import("@/pages/multistep/utils/recommend")
  const { dailyOutputs } = await import("@/pages/multistep/utils/outputs")
  const { post } = await searchChains({ ...searchDefaults, start: "/items/pirate_refinement_shard", target: "/items/coin", primary: "alchemy", maxII: 2, maxPaths: 500, maxPurpleNodes: 2 })
  for (const rank of [1, 2]) {
    const row = post.find(m => m.route.length === 2 && m.route[0].step.mainItemHrid === "/items/pirate_essence"
      && m.route[0].step.catalystRank === 0 && m.route[1].step.actionHrid.endsWith("/decompose") && m.route[1].step.catalystRank === rank)!
    expect(row).toBeTruthy()
    expect(row.primaryShare).toBeCloseTo(1)
    expect(await checkRouteCode(row, "post")).toBeLessThan(25)
    const { result, plan } = evaluateMatch(row, "post")
    expect(result.dailyProfit).toBeCloseTo(row.profitPD, 2)
    const { planSupplies, purchaseKey } = await import("@/pages/multistep/utils/supplies")
    const key = purchaseKey(row.startItem)
    const supply = planSupplies(result.purchases, 86400e9 / result.totalTime, { capitalM: row.costPD / 2e6, quantities: { [key]: row.startPD / 3 } })
    expect(supply.costPD).toBeCloseTo(row.costPD, 2)
    expect(supply.fraction).toBeCloseTo(1 / 3, 8)
    expect(supply.items.some(i => i.hrid === "/items/pirate_essence")).toBe(false)
    expect(supply.items.some(i => i.hrid.endsWith("_tea"))).toBe(true)
    const { compareProcessing, searchRoutes } = await import("@/pages/multistep/utils/routeSearch")
    const compare = compareProcessing(row, "post")
    expect(compare.direct).toBeCloseTo(result.steps.find(step => step.funcId === "f0")!.standaloneDailyProfit!, 2)
    const { attributePlan } = await import("@/pages/multistep/checkup/planAttribution")
    const { rows, total } = attributePlan(plan, result)
    expect(rows.find(r => r.funcId === "f0")!.attribution?.output?.hrid).toBe("/items/coin")
    expect(total!.base).toBeCloseTo(compare.separate!, 2)
    expect(total!.outputGain).toBeCloseTo(compare.savedTax, 2)
    expect(total!.inputGain).toBeCloseTo(compare.spread!, 2)
    expect(total!.adjusted).toBeCloseTo(result.dailyProfit!, 2)
    // 改变整链外购和出售的报价设置，单做基准与内供价值仍按左买右卖计算。
    const { PriceStatus } = await import("@/pinia/stores/game")
    const previous = { buyStatus: game.buyStatus, sellStatus: game.sellStatus }
    try {
      game.$patch({ buyStatus: PriceStatus.BID, sellStatus: PriceStatus.ASK })
      await new Promise(resolve => setTimeout(resolve, 0))
      const flipped = attributePlan(plan, result).total!
      expect(flipped.base).toBeCloseTo(total!.base, 2)
      expect(flipped.inputGain).toBeCloseTo(total!.inputGain, 2)
      expect(flipped.outputGain).toBeCloseTo(total!.outputGain, 2)
    } finally {
      game.$patch(previous)
      await new Promise(resolve => setTimeout(resolve, 0))
    }
    expect(compare.difference).toBeCloseTo(row.profitPD - compare.direct!, 2)
    expect(compare.separate! + compare.spread! + compare.savedTax).toBeCloseTo(row.profitPD, 2)
    const limited = await searchRoutes(row.route.map(n => n.step), {
      ...searchDefaults,
      start: row.startItem,
      startLimit: row.startPD / 3,
      standbyPD: 12e6,
      target: row.finalItem,
      maxPurpleNodes: 2,
      maxII: 2
    })
    const capped = limited.post[0]
    expect(capped.hours).toBeCloseTo(8)
    expect(capped.direct?.hours).toBe(24)
    expect(capped.direct?.limitedProfitPD).toBeCloseTo(compare.direct!, 2)
    expect(capped.combinedProfitPD).toBeCloseTo(row.profitPD / 3 + 8e6, 2)
    expect(capped.advantagePD).toBeCloseTo(row.profitPD / 3 + 8e6 - compare.direct!, 2)
    const tea = supply.items.find(i => i.hrid.endsWith("_tea"))!
    const catalyst = supply.items.find(i => i.hrid.includes("catalyst") && !i.hrid.endsWith("_tea"))!
    const materialLimits = { [tea.hrid]: tea.perDay / 6, [catalyst.hrid]: catalyst.perDay / 4, "/items/pirate_essence": 0 }
    const multiple = await searchRoutes(row.route.map(n => n.step), {
      ...searchDefaults,
      maxII: 2,
      start: row.startItem,
      startLimit: row.startPD / 3,
      materialLimits,
      capital: row.costPD / 2
    })
    const checkup = planSupplies(result.purchases, 86400e9 / result.totalTime, {
      capitalM: row.costPD / 2e6,
      quantities: { [key]: row.startPD / 3, [tea.key]: materialLimits[tea.hrid], [catalyst.key]: materialLimits[catalyst.hrid] }
    })
    expect(checkup.limiting).toEqual([tea.key])
    for (const board of [multiple.pre, multiple.post]) {
      expect(board[0].hours).toBeCloseTo(4)
      expect(board[0].direct?.hours).toBe(0)
      expect(board[0].limitedProfitPD).toBeCloseTo(board[0].profitPD * checkup.fraction, 2)
    }
    const { prepareRisk } = await import("@/pages/multistep/utils/riskPlan")
    const { simulateRisk } = await import("@/pages/multistep/utils/riskStats")
    const risk = prepareRisk(plan, result, { quantities: { [key]: 25, [purchaseKey("/items/pirate_essence")]: 0 } })
    const trials = await simulateRisk(random => risk.sample(25, random), 5000)
    expect(trials.validation.every(o => o.stocked)).toBe(true)
    const { randomSource } = await import("@/pages/multistep/utils/riskSampling")
    expect(risk.sample(26, randomSource(17)).stocked).toBe(false)
    expect(Math.abs(trials.mean - 25 * result.profit)).toBeLessThan(5 * trials.sigma / Math.sqrt(5000))
    expect(trials.variance).toBeGreaterThan(0)
    const coins = dailyOutputs(plan, result).find(o => o.hrid === "/items/coin")!
    expect(coins.perDay).toBeCloseTo(coins.revenueDay)
    expect(row.taxPD).toBeCloseTo((row.profitPD + row.costPD - coins.revenueDay) * 0.04 / 0.96, 2)
  }
}, 60000)

it("三造加强化必须自制本体，保护材料与自动金币按蓝图计价，配方码保留强化等级", async () => {
  const { priceStore, balanceAndMutate } = await boot()
  const { searchChains, evaluateMatch } = await import("@/pages/multistep/utils/recommend")
  const { encodePlanCode, decodePlanCode } = await import("@/pages/multistep/utils/planCode")
  const { nextTick } = await import("vue")
  const target = "/items/earrings_of_rare_find"
  priceStore.setPrice({ hrid: target, level: 10, bid: { manual: true, manualPrice: 1e10 } })
  try {
    await nextTick()
    for (const protectLevel of [7, 10]) {
      const { post } = await searchChains({ ...searchDefaults, maxII: 2, maxPaths: 500, primary: "crafting", target, excludeEquipment: false, enhance: { enhanceLevel: 10, protectLevel } })
      const row = post.find(m => m.route.length === 2)!
      expect(row).toBeTruthy()
      expect(await checkRouteCode(row, "post")).toBeLessThan(35)
      expect(row.route[1]).toMatchObject({ consumer: 0, input: 0, step: { mainItemHrid: target, funcClass: "A" } })
      const { plan } = evaluateMatch(row, "post")
      expect(plan.rows.some(r => r.hrid === "/items/coin")).toBe(false)
      const decoded = await decodePlanCode(await encodePlanCode(plan))
      expect(decoded.nodes.find(n => n.funcClass === "C")).toMatchObject({ enhanceLevel: 10, protectLevel })
      expect(decoded.nodes.find(n => n.varKind === "green" && n.hrid === target)?.level).toBe(10)
      const result = balanceAndMutate(decoded.nodes, decoded.wires, decoded.rows)
      expect(result.dailyProfit).toBeCloseTo(row.profitPD, 2)
      const { prepareRisk } = await import("@/pages/multistep/utils/riskPlan")
      const { simulateRisk } = await import("@/pages/multistep/utils/riskStats")
      const risk = prepareRisk(decoded, result, { quantities: {} })
      const trials = await simulateRisk(random => risk.sample(risk.unit * 10, random), 2000)
      expect(trials.meanCash / (result.totalCost * risk.unit * 10)).toBeCloseTo(1, 1)
      expect(trials.meanHours / (result.totalTime * risk.unit * 10 / 3600e9)).toBeCloseTo(1, 1)
      expect(result.totalCost * 86400e9 / result.totalTime).toBeCloseTo(row.costPD, 2)
    }
  } finally {
    priceStore.deletePrice({ hrid: target, level: 10 })
  }
}, 60000)

it("三造加强化在便宜保护材料限购时保留替代品，两榜按可做工时排序并带入配方码", async () => {
  const { priceStore, balanceAndMutate } = await boot()
  const { searchChains, evaluateMatch } = await import("@/pages/multistep/utils/recommend")
  const { encodePlanCode, decodePlanCode } = await import("@/pages/multistep/utils/planCode")
  const { planSupplies, purchaseKey } = await import("@/pages/multistep/utils/supplies")
  const { nextTick } = await import("vue")
  const target = "/items/earrings_of_rare_find"
  const mirror = "/items/mirror_of_protection"
  const options = { ...searchDefaults, maxII: 2, maxPurpleNodes: 2, maxPaths: 500, primary: "crafting" as const, target, excludeEquipment: false, enhance: { enhanceLevel: 10, protectLevel: 7 } }
  priceStore.setPrice({ hrid: target, level: 10, bid: { manual: true, manualPrice: 1e10 } })
  priceStore.setPrice({ hrid: target, ask: { manual: true, manualPrice: 8e6 } })
  priceStore.setPrice({ hrid: mirror, ask: { manual: true, manualPrice: 10e6 } })
  try {
    await nextTick()
    const normal = await searchChains(options)
    const limited = await searchChains({ ...options, materialLimits: { [target]: 1 } })
    const unavailable = await searchChains({ ...options, materialLimits: { [target]: 0 } })
    const both = await searchChains({ ...options, materialLimits: { [target]: 0, [mirror]: 0 } })
    const excluded = await searchChains({ ...options, materialLimits: { [target]: 0 }, excludeItems: [mirror] })
    const disabled = await searchChains({ ...options, materialLimits: { [target]: 0, [mirror]: 0 }, enhance: { enhanceLevel: 10, protectLevel: 10 } })
    for (const mode of ["pre", "post"] as const) {
      const twoSteps = (result: typeof normal) => result[mode].filter(m => m.route.length === 2)
      expect(twoSteps(normal).map(m => m.route[0].step.enhance?.protectionHrid)).toEqual([target])
      expect(twoSteps(unavailable).map(m => m.route[0].step.enhance?.protectionHrid)).toEqual([mirror])
      expect(twoSteps(both)).toHaveLength(0)
      expect(twoSteps(excluded)).toHaveLength(0)
      expect(twoSteps(disabled)).toHaveLength(1)
      expect(twoSteps(limited).map(m => m.route[0].step.enhance?.protectionHrid)).toEqual([mirror, target])
      const [replacement, cheap] = twoSteps(limited)
      expect(cheap.profitPD).toBeGreaterThan(replacement.profitPD)
      expect(cheap.limitedProfitPD).toBeLessThan(replacement.limitedProfitPD)
      expect(replacement.hours).toBe(24)
      expect(cheap.hours).toBeLessThan(24)
      for (const row of twoSteps(limited)) {
        await checkRouteCode(row, mode)
        const { plan } = evaluateMatch(row, mode)
        const decoded = await decodePlanCode(await encodePlanCode(plan))
        expect(decoded.nodes.find(n => n.funcClass === "C")?.protectionHrid).toBe(row.route[0].step.enhance?.protectionHrid)
        const result = balanceAndMutate(decoded.nodes, decoded.wires, decoded.rows)
        const supply = planSupplies(result.purchases, 86400e9 / result.totalTime, { quantities: { [purchaseKey(target)]: 1 } })
        expect(supply.fraction * 24).toBeCloseTo(row.hours, 8)
        expect(supply.fraction * result.dailyProfit!).toBeCloseTo(row.limitedProfitPD, 2)
      }
    }
  } finally {
    priceStore.deletePrice({ hrid: target, level: 10 })
    priceStore.deletePrice({ hrid: target })
    priceStore.deletePrice({ hrid: mirror })
  }
}, 60000)

it("太阳石主线转化星光碎片，另一路月亮石点金，分支限定后两榜都能配平并带入限购", async () => {
  const { balanceAndMutate } = await boot()
  const { collectSingleSteps, evaluateMatch } = await import("@/pages/multistep/utils/recommend")
  const { searchRoutes } = await import("@/pages/multistep/utils/routeSearch")
  const { decodePlanCode, encodePlanCode } = await import("@/pages/multistep/utils/planCode")
  const opts = {
    ...searchDefaults,
    start: "/items/sunstone",
    target: "/items/star_fragment",
    branchTarget: "/items/coin",
    primary: "alchemy" as const,
    secondary: "crafting" as const,
    sharedOutputs: true,
    threshold: 70e6,
    maxPaths: 1000,
    maxII: 2,
    maxPurpleNodes: 3,
    materialLimits: { "/items/moonstone": 0 },
    startLimit: 100,
    capital: 500e6
  }
  const steps = await collectSingleSteps(opts)
  const results = await searchRoutes(steps, opts)
  for (const mode of ["pre", "post"] as const) {
    expect(results[mode].every(m => m.route.slice(1).some(n => n.consumer < 0 && n.step.actionHrid.endsWith("/coinify")))).toBe(true)
    const row = results[mode].find(m => m.route.length === 4
      && m.route[0].step.mainItemHrid === "/items/crushed_philosophers_stone" && m.route[0].step.catalystRank === 1
      && m.route[1].step.actionHrid === "/actions/crafting/crushed_philosophers_stone"
      && m.route[2].step.mainItemHrid === opts.start && m.route[2].step.catalystRank === 1
      && m.route[3].step.mainItemHrid === "/items/moonstone")!
    expect(row).toBeTruthy()
    await checkRouteCode(row, mode)
    expect(row.hours).toBeCloseTo(24 * 100 / row.startPD)
    expect(row.finalItem).toBe(opts.target)
    const { plan } = evaluateMatch(row, mode)
    const decoded = await decodePlanCode(await encodePlanCode(plan))
    const result = balanceAndMutate(decoded.nodes, decoded.wires, decoded.rows)
    expect(result.steps).toHaveLength(4)
    expect(result.dailyProfit).toBeCloseTo(row.profitPD, 2)
    expect([...result.purchases.values()].some(p => p.hrid === "/items/moonstone")).toBe(false)
  }
}, 60000)

it("鸡蛋转化供给纸杯蛋糕的小麦和牛奶，等量共用时不因小数误差要求补货或产生余货", async () => {
  const { balanceAndMutate, priceStore } = await boot()
  const { collectSingleSteps, evaluateMatch } = await import("@/pages/multistep/utils/recommend")
  const { searchRoutes } = await import("@/pages/multistep/utils/routeSearch")
  const { nextTick } = await import("vue")
  const target = "/items/cupcake"
  const start = "/items/egg"
  const milk = "/items/milk"
  const wheat = "/items/wheat"
  priceStore.setPrice({ hrid: target, bid: { manual: true, manualPrice: 100000 } })
  try {
    await nextTick()
    const opts = { ...searchDefaults, target, start, maxII: 2, maxPurpleNodes: 2, sharedOutputs: true }
    const steps = (await collectSingleSteps(opts)).filter(s => s.actionHrid === "/actions/cooking/cupcake"
      || (s.mainItemHrid === start && s.actionHrid === "/actions/alchemy/transmute" && s.catalystRank === 1))
    const { post } = await searchRoutes(steps, opts)
    const row = post.find(r => r.extra.some(e => e.rainbow && r.route[e.producer].step.outputs[e.output].hrid === milk))!
    expect(row).toBeTruthy()
    const { plan } = evaluateMatch(row, "post")
    const shared = plan.nodes.find(n => n.varKind === "rainbow" && n.hrid === milk)!
    for (const count of [1, 7, 25]) {
      plan.rows[0].count = count
      const result = balanceAndMutate(plan.nodes, plan.wires, plan.rows)
      expect(result.outputQuantities.get(shared.id)).toBe(0)
      expect([...result.purchases.values()].some(p => p.hrid === milk || p.hrid === wheat)).toBe(false)
      expect(result.dailyProfit).toBeCloseTo(row.profitPD, 2)
    }
    const limited = await searchRoutes(steps, { ...opts, materialLimits: { [milk]: 0, [wheat]: 0 } })
    for (const mode of ["pre", "post"] as const) {
      expect(limited[mode].some(r => r.hours === 24 && r.extra.some(e => e.rainbow && r.route[e.producer].step.outputs[e.output].hrid === milk))).toBe(true)
    }
  } finally {
    priceStore.deletePrice({ hrid: target })
  }
}, 60000)

it("转化催化剂限购为零时，两榜可改接足量副产物，短码导回蓝图仍无需外购", async () => {
  const { priceStore } = await boot()
  const { collectSingleSteps, evaluateMatch } = await import("@/pages/multistep/utils/recommend")
  const { searchRoutes } = await import("@/pages/multistep/utils/routeSearch")
  const { nextTick } = await import("vue")
  const target = "/items/mirror_of_protection"
  const catalyst = "/items/catalyst_of_transmutation"
  priceStore.setPrice({ hrid: target, bid: { manual: true, manualPrice: 1e10 } })
  try {
    await nextTick()
    const opts = {
      ...searchDefaults,
      primary: "alchemy" as const,
      start: "/items/eye_of_the_watcher",
      target,
      // 允许四层，使供料不足的第一种接法也满足限深，检验搜索能否继续找第二种。
      maxPurpleNodes: 4,
      maxII: 4,
      sharedOutputs: true,
      materialLimits: { [catalyst]: 0 },
      maxPaths: 500
    }
    const ranks = new Map([
      ["/items/crushed_philosophers_stone", 2],
      [opts.start, 1],
      ["/items/catalyst_of_decomposition", 0],
      ["/items/catalyst_of_coinification", 0]
    ])
    const steps = (await collectSingleSteps(opts)).filter(s => s.actionHrid.endsWith("/transmute") && ranks.get(s.mainItemHrid) === s.catalystRank)
    expect(steps).toHaveLength(4)
    const result = await searchRoutes(steps, opts)
    for (const mode of ["pre", "post"] as const) {
      const row = result[mode].find(r => r.route.length === 4
        && r.route[1].step.mainItemHrid === opts.start
        && r.route[2].step.mainItemHrid === "/items/catalyst_of_decomposition" && r.route[2].consumer === 0
        && r.route[3].step.mainItemHrid === "/items/catalyst_of_coinification"
        && r.route[3].consumer === 2 && r.extra.some(e => e.producer === 3 && e.consumer === 1 && e.rainbow))!
      expect(row).toBeTruthy()
      const need = row.route[1].step.inputs.find(p => p.hrid === catalyst)!.count * row.route[1].actions
      const supply = (n: number) => row.route[n].step.outputs.find(p => p.hrid === catalyst)!.count * row.route[n].actions
      expect(supply(2)).toBeLessThan(need)
      expect(supply(3)).toBeGreaterThan(need)
      expect(row.hours).toBe(24)
      await checkRouteCode(row, mode)
      const { result: balanced } = evaluateMatch(row, mode)
      expect([...balanced.purchases.values()].some(p => p.hrid === catalyst)).toBe(false)
      expect(balanced.totalCost * 86400e9 / balanced.totalTime).toBeCloseTo(row.costPD, 2)
    }
  } finally {
    priceStore.deletePrice({ hrid: target })
  }
}, 60000)

it("至高催化剂优先供给需求更大的星光碎片分支，两榜限购、成本及短码与蓝图一致", async () => {
  await boot()
  const { collectSingleSteps, evaluateMatch } = await import("@/pages/multistep/utils/recommend")
  const { searchRoutes } = await import("@/pages/multistep/utils/routeSearch")
  const { planSupplies, purchaseKey } = await import("@/pages/multistep/utils/supplies")
  const catalyst = "/items/prime_catalyst"
  const opts = {
    ...searchDefaults,
    primary: "alchemy" as const,
    start: "/items/eye_of_the_watcher",
    target: "/items/magnifying_glass",
    branchTarget: "/items/star_fragment",
    maxPurpleNodes: 3,
    maxII: 5,
    sharedOutputs: true,
    materialLimits: { [catalyst]: 100 },
    maxPaths: 500
  }
  const actions = new Map([
    [opts.start, [1, 2]],
    ["/items/goggles", [1]],
    ["/items/catalyst_of_coinification", [0]],
    ["/items/crushed_philosophers_stone", [2]]
  ])
  const steps = (await collectSingleSteps(opts)).filter(s => s.actionHrid.endsWith("/transmute") && actions.get(s.mainItemHrid)?.includes(s.catalystRank))
  expect(steps).toHaveLength(5)
  const result = await searchRoutes(steps, opts)
  for (const mode of ["pre", "post"] as const) {
    const row = result[mode].find(r => r.route.length === 5 && r.route[0].step.catalystRank === 2
      && r.route[3].step.mainItemHrid === "/items/catalyst_of_coinification" && r.route[3].consumer === 1
      && r.extra.some(e => e.producer === 3 && e.consumer === 4 && e.rainbow))!
    expect(row).toBeTruthy()
    const need = (n: number) => row.route[n].actions * row.route[n].step.inputs.find(p => p.hrid === catalyst)!.count
    const produced = row.route[3].actions * row.route[3].step.outputs.find(p => p.hrid === catalyst)!.count
    expect(produced).toBeGreaterThan(need(0))
    expect(produced).toBeLessThan(need(4))
    await checkRouteCode(row, mode)
    const { result: balanced } = evaluateMatch(row, mode)
    const perDay = 86400e9 / balanced.totalTime
    const key = purchaseKey(catalyst)
    const supply = planSupplies(balanced.purchases, perDay, { quantities: { [key]: 100 } })
    expect(supply.limiting).toEqual([key])
    expect(supply.costPD).toBeCloseTo(row.costPD, 2)
    expect(24 * supply.fraction).toBeCloseTo(row.hours, 8)
    const batches = 86400e9 / row.route.reduce((sum, n) => sum + n.actions * n.step.time, 0)
    expect(row.hours).toBeCloseTo(24 * 100 / ((need(0) + need(4) - produced) * batches), 8)
  }
}, 60000)

it("观察者之眼的放大镜与星光碎片双末端交换转化催化剂，限购工时和蓝图配平一致", async () => {
  await boot()
  const { collectSingleSteps, evaluateMatch } = await import("@/pages/multistep/utils/recommend")
  const { searchRoutes } = await import("@/pages/multistep/utils/routeSearch")
  const { planSupplies, purchaseKey } = await import("@/pages/multistep/utils/supplies")
  const catalyst = "/items/catalyst_of_transmutation"
  const opts = {
    ...searchDefaults,
    primary: "alchemy" as const,
    secondary: "crafting" as const,
    start: "/items/eye_of_the_watcher",
    target: "/items/magnifying_glass",
    branchTarget: "/items/star_fragment",
    threshold: 70e6,
    maxPurpleNodes: 5,
    maxII: 5,
    sharedOutputs: true,
    materialLimits: { [catalyst]: 1000 },
    maxPaths: 1000
  }
  const all = await collectSingleSteps(opts)
  const steps = [
    ["eye_of_the_watcher", "transmute", 2],
    ["goggles", "transmute", 1],
    ["catalyst_of_coinification", "transmute", 0],
    ["eye_of_the_watcher", "transmute", 1],
    ["catalyst_of_transmutation", "catalyst_of_transmutation", 0],
    ["catalyst_of_decomposition", "transmute", 0],
    ["catalyst_of_transmutation", "decompose", 0],
    ["crushed_philosophers_stone", "transmute", 1]
  ].map(([item, action, rank]) => all.find(s => s.mainItemHrid === `/items/${item}` && s.actionHrid.endsWith(`/${action}`) && s.catalystRank === rank)!)
  const result = await searchRoutes(steps, opts)
  for (const mode of ["pre", "post"] as const) {
    const row = result[mode].find(r => r.route.length === steps.length && r.route.every((n, i) => n.step === steps[i])
      && r.route[5].consumer === 2 && r.route[6].consumer === 4 && r.extra[0]?.producer === 3
      && r.extra.some(e => e.rainbow && e.producer === 5 && e.consumer === 3))!
    expect(row).toBeTruthy()
    expect(row.extra.some(e => e.rainbow && e.producer === 2 && e.consumer === 7)).toBe(true)
    const need = (i: number) => row.route[i].actions * steps[i].inputs.find(p => p.hrid === catalyst)!.count
    const supply = (i: number) => row.route[i].actions * steps[i].outputs.find(p => p.hrid === catalyst)!.count
    expect(supply(5)).toBeLessThan(need(3))
    expect(supply(5)).toBeGreaterThan(need(7))
    expect(supply(2)).toBeLessThan(need(7))
    await checkRouteCode(row, mode)
    const { result: balanced } = evaluateMatch(row, mode)
    const key = purchaseKey(catalyst)
    const perDay = 86400e9 / balanced.totalTime
    const purchases = planSupplies(balanced.purchases, perDay, { quantities: { [key]: 1000 } })
    // 分解转化催化剂的原料也要恢复外购，不能再抵扣一次。
    const batches = 86400e9 / row.route.reduce((sum, n) => sum + n.actions * n.step.time, 0)
    const daily = (need(3) + need(6) + need(7) - supply(2) - supply(5)) * batches
    expect(purchases.items.find(i => i.key === key)!.perDay).toBeCloseTo(daily, 6)
    expect(purchases.costPD).toBeCloseTo(row.costPD, 2)
    expect(row.hours).toBeCloseTo(24 * 1000 / daily, 8)
    expect(row.hours).toBeCloseTo(24 * purchases.fraction, 8)
  }
}, 60000)

it("转化产物变更时提示重新生成分享码，本地存档仍按物品恢复连线并保留卖法", async () => {
  await boot()
  const { resolveRecipeB } = await import("@/pages/multistep/utils/recipes")
  const { encodePlanCode, encodeRouteCode, decodePlanCode } = await import("@/pages/multistep/utils/planCode")
  const { prepareTransmuteOutputs } = await import("@/pages/multistep/utils/transmuteUpgrade")
  const updated = {
    holy_milk: "eternal_milk",
    holy_cheese: "eternal_cheese",
    arcane_log: "ancient_log",
    arcane_lumber: "ancient_lumber",
    radiant_fiber: "ethereal_fiber",
    radiant_fabric: "ethereal_fabric",
    umbral_hide: "dragon_hide",
    umbral_leather: "dragon_leather"
  }
  for (const [material, added] of Object.entries(updated)) {
    const mainItemHrid = `/items/${material}`
    const recipe = resolveRecipeB(mainItemHrid, "transmute", 1)
    const before = recipe.outputs.filter(h => h !== `/items/${added}`)
    expect(before.length).toBe(recipe.outputs.length - 1)
    const step = {
      funcClass: "B" as const,
      mainItemHrid,
      actionHrid: "/actions/alchemy/transmute",
      catalystRank: 1 as const,
      inputs: recipe.inputs,
      outputs: before.map(hrid => ({ hrid }))
    }
    for (const mode of ["pre", "post"] as const) {
      const code = await encodeRouteCode({ route: [{ step, consumer: -1, input: -1, output: -1 }], extra: [] }, mode)
      expect(code.startsWith("03")).toBe(true)
      const plan = await decodePlanCode(code)
      const id = plan.nodes.find(n => n.kind === "func")!.id
      expect(() => prepareTransmuteOutputs(plan, "code")).toThrow("请重新生成配方码")
      prepareTransmuteOutputs(plan, "local")
      prepareTransmuteOutputs(plan, "local")
      const reissued = await decodePlanCode(await encodePlanCode(plan))
      expect(() => prepareTransmuteOutputs(reissued, "code")).not.toThrow()
      expect(plan.nodes.filter(n => n.varKind === "green")).toHaveLength(recipe.outputs.length)
      recipe.outputs.forEach((hrid, i) => {
        const wire = plan.wires.find(w => w.fromPinId === `${id}:out:${i || "main"}`)!
        const target = plan.nodes.find(n => wire.toPinId === `${n.id}:in:main`)
        expect(target).toMatchObject({ hrid, sellMode: mode === "pre" ? "keep" : "sell" })
      })
    }
  }
}, 60000)

it("生活符石的招财金币计入太阳石两榜，搜索码与蓝图重算一致", async () => {
  await boot()
  const { nextTick } = await import("vue")
  const { usePlayerStore, defaultActionConfig } = await import("@/pinia/stores/player")
  const { searchChains } = await import("@/pages/multistep/utils/recommend")
  const player = usePlayerStore()
  const previous = player.config
  const config: import("@/pinia/stores/player").ActionConfig = defaultActionConfig("符石测试", "#409eff")
  config.specialEquimentMap.set("belt", { type: "belt", hrid: "/items/talisman_belt", enhanceLevel: 0 })
  config.talismans = [{ type: "skilling", modifiers: [{ hrid: "/talisman_modifiers/prosperity", grade: 3 }] }]
  try {
    player.config = config
    await nextTick()
    const results = await searchChains({
      ...searchDefaults,
      start: "/items/sunstone",
      target: "/items/star_fragment",
      primary: "alchemy",
      secondary: "crafting",
      maxII: 2,
      maxPaths: 500,
      maxPurpleNodes: 3
    })
    for (const mode of ["pre", "post"] as const) {
      const row = results[mode].find(m => m.route.length === 3 && m.route[1].step.actionHrid === "/actions/crafting/crushed_philosophers_stone")!
      expect(row.route[1].step.prosperityCoin).toBeGreaterThan(0)
      await checkRouteCode(row, mode)
    }
  } finally {
    player.config = previous
    await nextTick()
  }
}, 60000)

it("同一小时旧游戏缓存升级后，转化表、增益与自制成本全部使用新数据", async () => {
  const { game } = await boot()
  const { nextTick, toRaw } = await import("vue")
  const api = await import("@/common/apis/game")
  const { getCraftCostOf, getMaterialCostOf } = await import("@/common/apis/game/craft")
  const { resolveRecipeB } = await import("@/pages/multistep/utils/recipes")
  const milk = "/items/holy_milk"
  const cheese = "/items/holy_cheese"
  const action = "/actions/cheesesmithing/holy_cheese"
  const original = game.gameData!
  const prices = game.marketData!
  const enhancement = { enhanceLevel: 2, protectLevel: 2, itemLevel: 100, originLevel: 0, escapeLevel: 0 }
  const community = "/community_buff_types/enhancing_speed"
  const personal = "/personal_buff_types/action_speed"
  const tier = "/achievement_tiers/adept"
  try {
    const old = structuredClone(toRaw(original))
    old.gameVersion = "previous"
    const detail = old.itemDetailMap[milk].alchemyDetail
    detail.transmuteDropTable = detail.transmuteDropTable.filter(row => row.itemHrid !== "/items/eternal_milk")
    old.actionDetailMap[action].inputItems[0].count = 4
    game.gameData = old
    game.marketData = { timestamp: prices.timestamp, marketData: { [milk]: { 0: { ask: 100, bid: 50 } } } }
    await nextTick()
    expect(api.getItemDetailOf(milk).alchemyDetail.transmuteDropTable.some(d => d.itemHrid === "/items/eternal_milk")).toBe(false)
    const buffs = [api.getCommunityBuffDetailOf(community), api.getPersonalBuffDetailOf(personal), api.getAchievementTierDetailOf(tier)]
    const previousCost = getMaterialCostOf(cheese)
    expect(getCraftCostOf(cheese)).toBe(400)
    api.setEnhancelateCache(enhancement, {} as Parameters<typeof api.setEnhancelateCache>[1])
    game.gameData = original
    await nextTick()
    const outputs = api.getItemDetailOf(milk).alchemyDetail.transmuteDropTable.map(row => row.itemHrid)
    expect.soft(outputs).toContain("/items/eternal_milk")
    expect.soft(resolveRecipeB(milk, "transmute", 1).outputs.slice(0, outputs.length)).toEqual(outputs)
    expect.soft(api.getCommunityBuffDetailOf(community)).not.toBe(buffs[0])
    expect.soft(api.getPersonalBuffDetailOf(personal)).not.toBe(buffs[1])
    expect.soft(api.getAchievementTierDetailOf(tier)).not.toBe(buffs[2])
    expect.soft(api.getEnhancelateCache(enhancement)).toBeUndefined()
    expect.soft(getCraftCostOf(cheese)).toBe(200)
    const updated = getMaterialCostOf(cheese)
    expect.soft(updated).toBeLessThan(previousCost)
    const { runWithPlayerContext } = await import("@/common/apis/player")
    const { defaultActionConfig } = await import("@/pinia/stores/player")
    const alternate = defaultActionConfig("空茶", "#409eff")
    alternate.actionConfigMap.get("cheesesmithing")!.tea = []
    expect(runWithPlayerContext(alternate, () => getMaterialCostOf(cheese))).toBe(200)
    expect(getMaterialCostOf(cheese)).toBe(updated)
    game.marketData = { timestamp: prices.timestamp, marketData: { [milk]: { 0: { ask: 200, bid: 80 } } } }
    await nextTick()
    expect(getCraftCostOf(cheese)).toBe(400)
  } finally {
    game.gameData = original
    game.marketData = prices
    await nextTick()
  }
}, 60000)
