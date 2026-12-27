import type { ActionDetail } from "~/game"
import * as fs from "node:fs"
import * as path from "node:path"
import { expect, it } from "vitest"
/**
 * 100 级的「稀有伴生」采集动作（游戏 2026-12-24 更新）：永恒神圣牛 / 空灵光辉纤维 / 远古神秘树
 * 每次必得 1 个基础资源，再按 10% 掉一种新资源；新资源的物品名推不出动作名，靠对照表指过去。
 * 运行：npx vitest run tests/gather-rare-drops.test.ts
 */

async function boot() {
  const fakeReq = (result: unknown) => {
    const r: any = { result, error: null }
    setTimeout(() => r.onsuccess && r.onsuccess({ target: r }), 0)
    return r
  }
  const fakeStore = { get: () => fakeReq(undefined), put: () => fakeReq(undefined), delete: () => fakeReq(undefined) }
  const fakeTx: any = { objectStore: () => fakeStore, onerror: null, oncomplete: null, onabort: null }
  const fakeDb = { transaction: () => fakeTx, close: () => {} }
  ;(globalThis as any).indexedDB = { open: () => fakeReq(fakeDb) }

  const { pinia } = await import("@/pinia")
  const { setActivePinia } = await import("pinia")
  const { useGameStore, updateMarketData } = await import("@/pinia/stores/game")
  const { defaultActionConfig } = await import("@/pinia/stores/player")

  const root = process.cwd()
  const dataJson = JSON.parse(fs.readFileSync(path.join(root, "public/data/data.json"), "utf8"))
  const marketJson = JSON.parse(fs.readFileSync(path.join(root, "public/data/market.json"), "utf8"))

  setActivePinia(pinia)
  const game = useGameStore(pinia)
  game.gameData = dataJson
  await new Promise(resolve => setTimeout(resolve, 50))
  game.marketData = await updateMarketData(null, marketJson, dataJson)
  game.clearAllCaches()

  const { GatherCalculator } = await import("@/calculator/gather")
  const { runWithPlayerContext } = await import("@/common/apis/player")
  const { getPriceOf } = await import("@/common/apis/game")
  return { GatherCalculator, runWithPlayerContext, getPriceOf, dataJson, config: defaultActionConfig("稀有伴生", "#409eff") as any }
}

// 启动一次要几秒：所有用例共用同一个环境
const ctx = boot()
const TIMEOUT = 180000

const CASES = [
  { action: "milking", project: "挤奶", item: "/items/eternal_milk", actionHrid: "/actions/milking/eternal_holy_cow", base: "/items/holy_milk", baseAction: "/actions/milking/holy_cow" },
  { action: "foraging", project: "采摘", item: "/items/ethereal_fiber", actionHrid: "/actions/foraging/ethereal_radiant_fiber", base: "/items/radiant_fiber", baseAction: "/actions/foraging/radiant_fiber" },
  { action: "woodcutting", project: "伐木", item: "/items/ancient_log", actionHrid: "/actions/woodcutting/ancient_arcane_tree", base: "/items/arcane_log", baseAction: "/actions/woodcutting/arcane_tree" }
] as const

it("三种新资源各自指到对应的 100 级动作，产物是整张掉落表", async () => {
  const { GatherCalculator, runWithPlayerContext, dataJson, config } = await ctx
  // 不带茶：加工茶会把一部分原料换成加工产物，这里直接看掉落表
  const clean = structuredClone(config)
  for (const actionConfig of clean.actionConfigMap.values()) actionConfig.tea = []
  for (const entry of CASES) {
    const result = runWithPlayerContext(clean, () => {
      const calc = new GatherCalculator({ hrid: entry.item, project: entry.project, action: entry.action as never, includeRare: false })
      return { available: calc.available, actionHrid: calc.actionItem?.hrid, products: calc.productList.map(product => ({ hrid: product.hrid, count: product.count })) }
    })
    expect(result.available).toBe(true)
    expect(result.actionHrid).toBe(entry.actionHrid)
    const dropTable = (dataJson.actionDetailMap as Record<string, any>)[entry.actionHrid].dropTable
    expect(dropTable).toHaveLength(2)
    expect(result.products.map(product => product.hrid).sort()).toEqual(dropTable.map((drop: any) => drop.itemHrid).sort())
    // 基础资源每次 1 个，新资源 10% 掉 1 个
    for (const product of result.products) {
      const drop = dropTable.find((d: any) => d.itemHrid === product.hrid)
      expect(product.count).toBeCloseTo((drop.minCount + drop.maxCount) / 2 * drop.dropRate, 12)
    }
  }
}, TIMEOUT)

it("新资源单独一行能进排行榜", async () => {
  const { GatherCalculator, getPriceOf } = await ctx
  for (const entry of CASES) {
    const calc = new GatherCalculator({ hrid: entry.item, project: entry.project, action: entry.action as never }).run()
    expect(calc.available).toBe(true)
    expect(calc.result.hrid).toBe(entry.item)
    // 仓库里的行情快照早于这次更新：新资源当时还没挂单；有挂单的话收益应为正
    if (getPriceOf(entry.item).bid > 0) expect(calc.result.incomePH).toBeGreaterThan(0)
  }
}, TIMEOUT)

it("基础资源那一行不受影响，还是原来的 80 级动作；对照表只在对应专业下生效", async () => {
  const { GatherCalculator, runWithPlayerContext, config } = await ctx
  const actionOf = (hrid: string, action: string) => runWithPlayerContext(config, () => new GatherCalculator({ hrid, project: "", action: action as never, includeRare: false }).actionItem?.hrid)
  for (const entry of CASES) {
    expect(actionOf(entry.base, entry.action)).toBe(entry.baseAction)
    expect(actionOf(entry.item, entry.action)).toBe(entry.actionHrid)
  }
  expect(actionOf("/items/eternal_milk", "foraging")).toBeUndefined()
  expect(actionOf("/items/ancient_log", "woodcutting")).toBe("/actions/woodcutting/ancient_arcane_tree")
}, TIMEOUT)

function gatherConfig(config: any, tea = false, scroll = false) {
  const preset = structuredClone(config)
  for (const skill of ["milking", "woodcutting", "foraging"]) {
    preset.actionConfigMap.get(skill).tea = tea ? ["/items/processing_tea"] : []
  }
  for (const [slot, item] of preset.specialEquimentMap) {
    preset.specialEquimentMap.set(slot, { ...item, hrid: undefined, enhanceLevel: undefined })
  }
  preset.seals = scroll ? ["/items/seal_of_processing"] : []
  return preset
}

it("100 级采集两种常规掉落均按 2:1 加工奇数，额外稀有掉落不变", async () => {
  const { config, GatherCalculator, runWithPlayerContext } = await ctx
  const { getBuffOf } = await import("@/common/apis/player")
  const { getProcessingProduct } = await import("@/common/apis/game")
  for (const entry of CASES) {
    for (const [tea, scroll, rate] of [[true, false, 0.12], [false, true, 0.16], [true, true, 0.28]] as const) {
      runWithPlayerContext(gatherConfig(config, tea, scroll), () => {
        const calc = new GatherCalculator({ hrid: entry.item, project: "", action: entry.action })
        const list = calc.productList
        expect(getBuffOf(entry.action, "Processing")).toBeCloseTo(rate)
        for (const [hrid, expected] of [[entry.base, 1], [entry.item, 0.1]] as const) {
          const processed = getProcessingProduct(hrid)!.hrid
          const raw = list.find(p => p.hrid === hrid && p.rate == null)!.count
          const made = list.find(p => p.hrid === processed)!.count
          expect(raw).toBeCloseTo(expected * (1 - rate), 10)
          expect(made).toBeCloseTo(expected * rate / 2, 10)
          expect(raw + 2 * made).toBeCloseTo(expected, 10)
        }
        expect(list.find(p => p.hrid === entry.item && p.rate != null)?.rate).toBeCloseTo(0.05 * (1 + calc.rareRatio), 10)
      })
    }
  }
}, TIMEOUT)

it("七个多采地点各自按掉落表配平，精华、稀有和经验不重复，100 级没有虚构多采", async () => {
  const { config, runWithPlayerContext, dataJson } = await ctx
  const { gatherAt, isGatherLocation } = await import("@/calculator/gather")
  const { getExpMultiplierOf } = await import("@/common/apis/player")
  const { getFuncOutputPins } = await import("@/pages/multistep/utils/recipes")
  const sites = Object.values(dataJson.actionDetailMap as Record<string, ActionDetail>).filter(isGatherLocation)
  const zones = sites.filter(a => a.dropTable!.length >= 3)
  expect(zones.map(a => a.hrid.split("/")[3]).sort()).toEqual([
    "asteroid_belt",
    "burble_beach",
    "farmland",
    "misty_forest",
    "olympus_mons",
    "shimmering_lake",
    "silly_cow_valley"
  ])
  runWithPlayerContext(gatherConfig(config), () => {
    for (const site of zones) {
      const calc = gatherAt(site)
      const drops = site.dropTable!
      const rate = ["Misty Forest", "Olympus Mons"].includes(site.name) ? 0.4 : 0.3
      expect(calc.exp).toBeCloseTo(site.experienceGain.value * getExpMultiplierOf("foraging"))
      expect(calc.actionItem.hrid).toBe(site.hrid)
      expect(calc.productList.slice(0, drops.length).map(p => p.hrid)).toEqual(drops.map(d => d.itemHrid))
      for (const [i, drop] of drops.entries()) {
        expect(calc.productList[i].count).toBeCloseTo(rate * (drop.maxCount + drop.minCount) / 2)
      }
      const pins = getFuncOutputPins({ funcClass: "D", actionHrid: site.hrid })
      const extra = [...site.essenceDropTable!, ...site.rareDropTable!]
      expect(pins.filter(p => p.mundane).map(p => p.hrid)).toEqual(extra.map(d => d.itemHrid))
      const essence = calc.productList.find(p => p.hrid === "/items/foraging_essence")!
      expect(essence.rate).toBeCloseTo(site.essenceDropTable![0].dropRate * (1 + calc.essenceRatio))
    }
  })
}, TIMEOUT)

async function blueprint() {
  await ctx
  const { useMultistepGraph } = await import("@/pages/multistep/composables/useMultistepGraph")
  const { balanceAndMutate } = await import("@/pages/multistep/utils/balance")
  localStorage.setItem("multistep-default-plan-created", "1")
  const graph = useMultistepGraph()
  const plan = () => ({ nodes: graph.nodes.value, wires: graph.wires.value, rows: graph.rows.value, name: "gather", savedAt: 0 })
  const balance = () => balanceAndMutate(graph.nodes.value, graph.wires.value, graph.rows.value)
  function connect(item: string) {
    const nodes = graph.nodes.value.filter(n => n.hrid === `/items/${item}`)
    const producer = nodes.find(n => n.varKind === "green")!
    const consumer = nodes.find(n => n.varKind === "red")!
    expect(graph.tryConnect(`${producer.id}:out:main`, `${consumer.id}:in:main`)).toBeNull()
  }
  function manufacture(item: string) {
    const func = graph.nodeById(graph.addFuncNode().id)!
    graph.onFuncClassChange(func, "A")
    graph.onProcessItemChange(func, `/items/${item}`)
    return func
  }
  return { graph, plan, balance, connect, manufacture }
}

it("三采无输入，未填原料也能配平和计茶费，收起、隐藏与配方码往返不影响利润", async () => {
  const { config, runWithPlayerContext } = await ctx
  const { graph, plan, balance } = await blueprint()
  const { decodePlanCode, encodePlanCode } = await import("@/pages/multistep/utils/planCode")
  const { attributePlan } = await import("@/pages/multistep/checkup/planAttribution")
  const { prepareRisk } = await import("@/pages/multistep/utils/riskPlan")
  const preset = gatherConfig(config, true)
  const before = runWithPlayerContext(preset, () => {
    const node = graph.addGatherNode()
    expect(graph.pins.value).toEqual([])
    node.count = 200
    graph.setGatherLocation(node, "/actions/foraging/ethereal_radiant_fiber")
    const pins = graph.pins.value.filter(p => p.nodeId === node.id)
    expect(pins.every(p => p.side === "out")).toBe(true)
    expect(pins.map(p => p.itemHrid)).toContain("/items/ethereal_fabric")
    expect(graph.rows.value).toHaveLength(0)
    graph.toggleCollapse(node)
    graph.hideMundane.value = true
    expect(graph.hiddenMundaneIds.value.size).toBe(4)
    const result = balance()
    expect(result.steps).toHaveLength(1)
    expect(result.steps[0].actions).toBe(200)
    expect(result.steps[0].share).toBe(1)
    expect(result.totalTime).toBeGreaterThan(0)
    expect(result.totalCost).toBeGreaterThan(0)
    expect([...result.purchases.values()].map(p => p.hrid)).toEqual(["/items/processing_tea"])
    expect(attributePlan(plan(), result).rows).toHaveLength(1)
    expect(() => prepareRisk(plan(), result, { quantities: {} })).toThrow("gather")
    const cloth = graph.nodes.value.find(n => n.hrid === "/items/ethereal_fabric")!
    expect(result.outputQuantities.get(cloth.id)).toBeCloseTo(1.2)
    return result.profit
  })
  const code = await encodePlanCode(plan())
  expect(code.startsWith("02")).toBe(true)
  const restored = await decodePlanCode(code)
  runWithPlayerContext(preset, () => {
    graph.loadRecipe(restored, "code")
    expect(graph.nodes.value.find(n => n.funcClass === "D")).toMatchObject({ actionHrid: "/actions/foraging/ethereal_radiant_fiber", count: 200 })
    expect(balance().profit).toBeCloseTo(before)
    const changed = graph.nodes.value.find(n => n.hrid === "/items/ethereal_fabric")!
    changed.hrid = "/items/egg"
    expect(balance).toThrow(/采集配方已变化/)
    changed.hrid = "/items/ethereal_fabric"
  })
  runWithPlayerContext(gatherConfig(config), () => {
    const result = balance()
    expect(result.totalCost).toBe(0)
    const cloth = graph.nodes.value.find(n => n.hrid === "/items/ethereal_fabric")!
    expect(result.outputQuantities.get(cloth.id)).toBe(0)
    expect(result.sellLeafCount).toBe(6)
  })
}, TIMEOUT)

it("采集接制造，从采集次数推算木板产量，切换地点后原料恢复外购", async () => {
  const { config, runWithPlayerContext } = await ctx
  const { graph, manufacture, connect, balance } = await blueprint()
  runWithPlayerContext(gatherConfig(config), () => {
    const node = graph.addGatherNode()
    graph.setGatherLocation(node, "/actions/woodcutting/ancient_arcane_tree")
    node.count = 80
    const mill = manufacture("ancient_lumber")
    connect("ancient_log")
    const result = balance()
    // 80 次采集期望 8 根远古原木。默认制造带工匠茶，每次消耗 2 × 90%。
    expect(result.funcInfo.get(mill.id)?.actions).toBeCloseTo(8 / 1.8)
    expect(result.steps).toHaveLength(2)
    expect(result.steps.reduce((sum, step) => sum + step.share, 0)).toBeCloseTo(1)
    expect([...result.purchases.values()].some(p => p.hrid === "/items/ancient_log")).toBe(false)
    graph.setGatherLocation(node, "/actions/woodcutting/tree")
    expect(graph.rows.value.map(row => row.hrid)).toEqual(["/items/ancient_log"])
    expect(graph.nodes.value.some(n => n.hrid === "/items/arcane_log")).toBe(false)
    graph.deleteNode(node.id)
    expect(graph.nodes.value.some(n => n.createdBy === node.id)).toBe(false)
  })
}, TIMEOUT)

it("翠野农场多个产物接同一蛋糕配方，按起始行反推采集次数、只买缺口", async () => {
  const { config, runWithPlayerContext } = await ctx
  const { graph, manufacture, connect, balance } = await blueprint()
  runWithPlayerContext(gatherConfig(config), () => {
    const farm = graph.addGatherNode()
    graph.setGatherLocation(farm, "/actions/foraging/farmland")
    manufacture("blackberry_cake")
    connect("egg")
    connect("wheat")
    connect("sugar")
    expect(graph.nodes.value.filter(n => n.varKind === "rainbow")).toHaveLength(2)
    expect(graph.rows.value[0].hrid).toBe("/items/azure_milk")
    graph.rows.value[0].count = 105
    const result = balance()
    expect(result.funcInfo.get(farm.id)?.actions).toBeCloseTo(100)
    expect(result.steps).toHaveLength(2)
    expect(result.steps.find(s => s.funcId === farm.id)?.actionLabel).toContain("翠野农场")
    const bought = [...result.purchases.values()].map(p => p.hrid)
    for (const item of ["egg", "wheat", "sugar"]) expect(bought).not.toContain(`/items/${item}`)
    const sugar = graph.nodes.value.find(n => n.hrid === "/items/sugar")!
    expect(result.outputQuantities.get(sugar.id)).toBeCloseTo(15)
    graph.deleteNode(farm.id)
    expect(graph.rows.value).toHaveLength(5)
  })
}, TIMEOUT)

it("三处 100 级采集按同一把钥匙的需求反推，换成无加工装配时不能凭空供应加工品", async () => {
  const { config, runWithPlayerContext } = await ctx
  const { graph, manufacture, connect, balance, plan } = await blueprint()
  const { encodePlanCode, decodePlanCode } = await import("@/pages/multistep/utils/planCode")
  const preset = gatherConfig(config, true)
  const before = runWithPlayerContext(preset, () => {
    const roots = CASES.map(({ actionHrid }) => {
      const node = graph.addGatherNode()
      graph.setGatherLocation(node, actionHrid)
      return node
    })
    const key = manufacture("constellation_entry_key")
    for (const item of ["eternal_cheese", "ancient_lumber", "ethereal_fabric"]) connect(item)
    expect(graph.rows.value.map(r => r.hrid)).toEqual(["/items/coin", "/items/dragon_leather"])
    graph.moveRow(1, 0)
    graph.rows.value[0].count = 72
    const result = balance()
    expect(result.funcInfo.get(key.id)?.actions).toBeCloseTo(10)
    expect(result.steps).toHaveLength(4)
    // 工匠茶下每种加工品需 72 个，每次采集期望 10% × 12% ÷ 2 个。
    for (const node of roots) expect(result.funcInfo.get(node.id)?.actions).toBeCloseTo(12000)
    return result.profit
  })
  const restored = await decodePlanCode(await encodePlanCode(plan()))
  runWithPlayerContext(gatherConfig(config), () => {
    graph.loadRecipe(restored, "code")
    expect(balance).toThrow(/加工增益/)
  })
  runWithPlayerContext(preset, () => expect(balance().profit).toBeCloseTo(before))
}, TIMEOUT)
