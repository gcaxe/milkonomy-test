import type { GraphNode, GraphWire, NodeCalcResult, UpupItemRow } from "../types"
import type { Purchase } from "./supplies"
import { getActionDetailOf, getPriceOf } from "@/common/apis/game"
import { getManualPriceItemRaw } from "@/common/apis/price"
import { SELL_TAX_FACTOR } from "@/common/constants/market"
import { getTrans } from "@/locales"
import { COIN_HRID, PriceStatus, useGameStore } from "@/pinia/stores/game"
import { type AlchemyActionKey, buildMultistepCalculator, getFuncOutputPins, getNpcPriceOf, isFuncResolved, prosperityOf, resolveEnhanceRecipe, resolveRecipeA, resolveRecipeB, validateGatherOutputs } from "./recipes"
import { purchaseKey, quantityDifference } from "./supplies"

/** 蓝图和路线搜索共用同一份手动价，未设置时才取行情或计算器特例价。 */
export function multistepPrice(hrid: string, level: number, type: "ask" | "bid", fallback?: number): number {
  const side = getManualPriceItemRaw(hrid, level)?.[type]
  if (side?.manual && side.manualPrice != null && side.manualPrice >= 0) return side.manualPrice
  return fallback ?? getPriceOf(hrid, level)[type] ?? -1
}

/** 单批配平结果 */
export interface BalanceResult {
  /** 第一行红节点，或无原料行时的首个采集地点 */
  driver: GraphNode | null
  /** 每函数：单批批次数 / 每批耗时(ns，已按效率折算) / 隐藏输入（金币/茶）总成本 */
  funcInfo: Map<string, { actions: number, timeCostPerBatch: number, hiddenCost: number }>
  /** 每节点计算结果（展示在节点上） */
  nodeInfo: Map<string, NodeCalcResult>
  /** 对外产量，保留配平原始精度，彩虹节点只记盈余。 */
  outputQuantities: Map<string, number>
  purchases: Map<string, Purchase>
  /** 单批处理耗时（ns） */
  totalTime: number
  /** 单批成本 */
  totalCost: number
  /** 起始物品成本（驱动节点） */
  startItemCost: number
  /** 额外材料成本 */
  extraCost: number
  /** 单批税后收入 */
  income: number
  /** 市场税（非金币叶子按税前 4% 逐个累计，金币叶子不计税；保留于背包不计税） */
  tax: number
  profit: number
  profitRate: number
  hourlyProfit: number | null
  dailyProfit: number | null
  processNodeCount: number
  sellLeafCount: number
  /** 用时占比明细 */
  steps: BalanceStep[]
  /** 配方中是否有物品目前无挂单（价格为 -1） */
  noListing: boolean
}

/** 用时占比明细行 */
export interface BalanceStep {
  funcId: string
  /** 主要处理物品 hrid */
  mainHrid: string
  /** 动作名（三造二厨=动作名；炼金=点金/分解/转化·催化剂；强化=强化·保护+N） */
  actionLabel: string
  /** 该批处理的主要物品数量（输入或输出） */
  processCount: number
  /** 单批批次数 */
  actions: number
  /** 单批耗时 ns */
  batchTime: number
  /** 占总处理耗时比例 0-1 */
  share: number
  /** 动作次数/h */
  actionsPerHour: number
  /** 独立盈亏：按市场价买原料、卖产物（含税）时的单批收入；强化节点为 null */
  standaloneRevenue: number | null
  /** 独立盈亏：按市场价买原料（含金币/茶）时的单批成本；强化节点为 null */
  standaloneCost: number | null
  /** 独立盈亏：单批利润；强化节点为 null */
  standaloneProfit: number | null
  /** 满负荷日利润：假设这一步 24h 都在跑；强化节点为 null */
  standaloneDailyProfit: number | null
  /** 按时间占比折算后的日贡献：standaloneDailyProfit × share */
  contributionDaily: number | null
  /** 链内口径：该步收入（叶子税后收入 + 中间品按 bid 的内部转移收入） */
  chainRevenue: number
  /** 链内口径：该步投入（外部红节点按 ask + 中间品按 bid 的内部转移成本） */
  chainInputCost: number
  /** 链内口径：该步的隐藏成本（金币/茶/催化剂） */
  chainHiddenCost: number
  /** 链内口径：该步对整条链日利润的贡献 */
  chainContributionDaily: number | null
}

function emptyNodeCalc(): NodeCalcResult {
  return { actions: null, timeCost: null, extraCost: null, preTaxIncome: null, tax: null, afterTaxIncome: null }
}

/** 一次配方解析：把紫节点计算器/强化配方统一为「每批输入/输出/耗时/成功率」描述 */
interface NodeRecipe {
  /** 首页计算器（强化节点为 null） */
  calc: ReturnType<typeof buildMultistepCalculator>
  /** 输入条目（与计算器 ingredientList 同源；强化节点为自身输入列表） */
  inputs: { hrid: string, count: number, level: number, auto: boolean }[]
  /** 输入 pin i → inputs 索引（无对应条目为 -1）；同名输入按顺序逐一匹配 */
  inputEntryIdx: number[]
  /** 输出条目（与计算器 productList 同源；强化节点为自身输出列表） */
  outputs: { hrid: string, count: number, rate: number, level: number }[]
  /** 输出 pin i → outputs 索引（无对应条目为 -1）；同名输出按顺序逐一匹配 */
  outputEntryIdx: number[]
  /** 每批耗时 ns（已按效率折算） */
  timeCostPerBatch: number
  successRate: number
}

/** pin id → 索引（`${nodeId}:out:main` → 0，`${nodeId}:in:2` → 2） */
export function pinIndexOf(pinId: string): number {
  const seg = pinId.split(":").pop() ?? "main"
  return seg === "main" ? 0 : Number(seg)
}

/** 按顺序把 pin 匹配到条目（同名条目各归其位：如分解的两种炼金精华分属不同 pin） */
function matchPinsInOrder(pins: { hrid: string, level?: number }[], entries: { hrid: string, level: number }[]): number[] {
  const used = new Set<number>()
  return pins.map((p) => {
    const idx = entries.findIndex((e, i) => !used.has(i) && e.hrid === p.hrid && (e.level ?? 0) === (p.level ?? 0))
    if (idx >= 0) used.add(idx)
    return idx
  })
}

export function buildNodeRecipe(n: GraphNode, mainLevel: number = 0): NodeRecipe | null {
  if (!isFuncResolved(n)) return null
  if (n.funcClass === "C") {
    const r = resolveEnhanceRecipe(n)
    const inputs = [...r.inputs, ...r.tea]
    const outputs = r.outputs.map(o => ({ hrid: o.hrid, count: o.count, rate: 1, level: o.level }))
    return {
      calc: null,
      inputs,
      inputEntryIdx: r.inputs.map((_, i) => i),
      outputs,
      outputEntryIdx: outputs.map((_, i) => i),
      timeCostPerBatch: r.timeCost,
      successRate: 1
    }
  }
  const calc = buildMultistepCalculator(n, mainLevel)
  if (!calc) return null
  if (n.funcClass === "D") {
    const outputs = calc.productList.map(p => ({ hrid: p.hrid, count: p.count, rate: p.rate ?? 1, level: 0 }))
    return {
      calc,
      inputs: calc.ingredientList.map(i => ({ hrid: i.hrid, count: i.count, level: 0, auto: true })),
      inputEntryIdx: [],
      outputs,
      outputEntryIdx: outputs.map((_, i) => i),
      timeCostPerBatch: calc.effectiveTimeCost / calc.efficiency,
      successRate: 1
    }
  }
  const inputPins: { hrid: string, auto: boolean, level?: number }[] = n.funcClass === "A"
    ? resolveRecipeA(n.actionHrid!).inputs
    : resolveRecipeB(n.mainItemHrid!, n.actionHrid!.split("/").pop() as AlchemyActionKey, n.catalystRank ?? 0).inputs
  // 主输入 pin（升级物 / 分解物）带连线物品的强化等级，才能与计算器条目（level=originLevel/enhanceLevel）匹配
  const key = n.actionHrid!.split("/").pop()
  const mainPinHasLevel = (n.funcClass === "A" && !!getActionDetailOf(n.actionHrid!).upgradeItemHrid) || key === "decompose"
  if (mainPinHasLevel && inputPins.length) {
    inputPins[0] = { ...inputPins[0], level: mainLevel }
  }
  const outputPins = getFuncOutputPins(n, mainLevel, calc)
  const ingEntries = calc.ingredientList.map(e => ({ hrid: e.hrid, level: e.level ?? 0 }))
  const outEntries = calc.productList.map(p => ({ hrid: p.hrid, level: p.level ?? 0 }))
  return {
    calc,
    // 输入取计算器 ingredientList（含金币/茶等自动供给项）；数量为每动作消耗
    inputs: calc.ingredientList.map(e => ({ hrid: e.hrid, count: e.count, level: e.level ?? 0, auto: false })),
    inputEntryIdx: matchPinsInOrder(inputPins, ingEntries),
    // 输出取计算器 productList；全部统一 ×successRate——平凡掉落条目 count 已 ÷successRate，
    // 相乘后正好得到「不考虑成功失败」的最终期望值（与首页配方数量/h 口径一致）
    outputs: calc.productList.map(p => ({
      hrid: p.hrid,
      count: p.count,
      rate: p.rate ?? 1,
      level: p.level ?? 0
    })),
    outputEntryIdx: matchPinsInOrder(outputPins, outEntries),
    timeCostPerBatch: calc.effectiveTimeCost / calc.efficiency,
    successRate: calc.successRate
  }
}

/** 单次传播的结果 */
interface PassResult {
  nodeQ: Map<string, number>
  funcActions: Map<string, { actions: number, recipe: NodeRecipe }>
  /** 彩虹节点：生产侧流量（蓝/绿部分来源） */
  rainbowProduced: Map<string, number>
  /** 彩虹节点：消耗侧流量（蓝/红部分来源） */
  rainbowConsumed: Map<string, number>
}

/**
 * 红色第一行优先。其余没有起始行的连通分量各取第一个采集动作，避免重复计算共用的来源。
 * 彩虹节点只结算差额，不传递配平数量。普通路线无需额外建图。
 */
export function balanceDrivers(nodes: GraphNode[], wires: GraphWire[], rows: UpupItemRow[]) {
  const first = rows[0]?.hrid && nodes.find(n => n.kind === "var" && n.rowUid === rows[0].uid && n.hrid)
  const drivers = first ? [first] : []
  const gathers = nodes.filter(n => n.funcClass === "D" && isFuncResolved(n))
  if (!gathers.length) return drivers
  const links = new Map(nodes.filter(n => n.varKind !== "rainbow").map(n => [n.id, [] as string[]]))
  for (const w of wires) {
    const from = w.fromPinId.split(":")[0]
    const to = w.toPinId.split(":")[0]
    if (!links.has(from) || !links.has(to)) continue
    links.get(from)!.push(to)
    links.get(to)!.push(from)
  }
  const visited = new Set<string>()
  for (const node of [...drivers, ...gathers]) {
    if (visited.has(node.id)) continue
    if (node.funcClass === "D") drivers.push(node)
    const queue = [node.id]
    visited.add(node.id)
    for (const id of queue) {
      for (const next of links.get(id) ?? []) {
        if (visited.has(next)) continue
        visited.add(next)
        queue.push(next)
      }
    }
  }
  return drivers
}

/**
 * 自动配平：以原料数量或三采动作次数为基准，其余数量按配方期望值传播。
 * 传播是双向的：变量 → 消费函数节点（正向），变量 → 生产函数节点（按产量反推）。
 */
export function balanceAndMutate(nodes: GraphNode[], wires: GraphWire[], rows: UpupItemRow[]): BalanceResult {
  validateGatherOutputs(nodes, wires)
  const nodeMap = new Map(nodes.map(n => [n.id, n]))
  const nodeInfo = new Map<string, NodeCalcResult>()
  const outputQuantities = new Map<string, number>()
  const funcInfo = new Map<string, { actions: number, timeCostPerBatch: number, hiddenCost: number }>()
  // buffs 由 player API 的 watcher（gameData / playerStore.config 变化）自动重建，与首页同源
  let noListing = false
  const purchases = new Map<string, Purchase>()
  function buy(hrid: string, level: number, count: number, price: number, npc = false) {
    if (!(count > 0)) return
    const key = purchaseKey(hrid, level, npc)
    const item = purchases.get(key) ?? { hrid, level, count: 0, cost: 0, missing: false, npc }
    const cost = count * Math.max(0, price)
    // 炼金手续费以动作次数 × 每次金币计价，购物清单需要实际金币数。
    item.count += hrid === COIN_HRID ? cost : count
    item.cost += cost
    if (price < 0) {
      item.missing = true
      noListing = true
    }
    purchases.set(key, item)
  }
  /** 价格取值：手动价优先，否则市场价；-1（无挂单）时打标提醒 */
  function usedPrice(hrid: string, level: number, type: "ask" | "bid"): number {
    const price = multistepPrice(hrid, level, type)
    if (price === -1) noListing = true
    return price
  }

  const empty = (): BalanceResult => ({
    driver: null,
    funcInfo,
    nodeInfo,
    outputQuantities,
    purchases,
    totalTime: 0,
    totalCost: 0,
    startItemCost: 0,
    extraCost: 0,
    income: 0,
    tax: 0,
    profit: 0,
    profitRate: 0,
    hourlyProfit: null,
    dailyProfit: null,
    processNodeCount: nodes.filter(isFuncResolved).length,
    sellLeafCount: nodes.filter(n => n.kind === "var" && n.varKind === "green" && outputQuantities.get(n.id) !== 0).length,
    steps: [],
    noListing
  })

  const drivers = balanceDrivers(nodes, wires, rows)
  const driver = drivers[0]
  if (!driver) {
    for (const n of nodes) nodeInfo.set(n.id, emptyNodeCalc())
    return empty()
  }
  if (nodes.some(n => n.obtain === "gather")) throw new Error(getTrans("请在蓝图中将旧采集来源改为三采节点后再配平"))
  const firstRow = driver.kind === "var" ? driver : null

  /** 函数节点主输入 pin 上连线物品的强化等级（A 类继承 / B 类分解强化精华用） */
  function mainInputLevelOf(func: GraphNode): number {
    const mainWire = wires.find(w => w.toPinId === `${func.id}:in:main`)
    const src = mainWire ? nodeMap.get(mainWire.fromPinId.split(":")[0]) : undefined
    return src?.kind === "var" ? (src.level ?? 0) : 0
  }

  /** 纯传播一轮：返回节点数量、函数批次数，不写回也不结算 */
  function runPass(): PassResult {
    const nodeQ = new Map<string, number>()
    const funcActions = new Map<string, { actions: number, recipe: NodeRecipe }>()
    const processedFuncs = new Set<string>()
    const visited = new Set<string>()
    const queue: GraphNode[] = []
    const rainbowProduced = new Map<string, number>()
    const rainbowConsumed = new Map<string, number>()

    /** 处理一个函数节点：按配方向其他输入/输出传播数量（同名条目按 pin 顺序各归其位） */
    function processFunc(func: GraphNode, recipe: NodeRecipe, actions: number) {
      processedFuncs.add(func.id)
      funcActions.set(func.id, { actions, recipe })
      // 输入变量（每个输入 pin 一条线，按 pin 索引对应配方输入条目）
      for (const iw of wires.filter(x => x.toPinId.startsWith(`${func.id}:`))) {
        const src = nodeMap.get(iw.fromPinId.split(":")[0])
        if (!src || src.kind !== "var") continue
        if (nodeQ.has(src.id)) continue
        const idx = recipe.inputEntryIdx[pinIndexOf(iw.toPinId)]
        const entry = idx >= 0 ? recipe.inputs[idx] : undefined
        if (!entry) continue
        const qIn = actions * entry.count
        // 彩虹节点：只记录消耗侧流量，不参与数量传播（被动节点）
        if (src.varKind === "rainbow") {
          rainbowConsumed.set(src.id, (rainbowConsumed.get(src.id) ?? 0) + qIn)
          continue
        }
        nodeQ.set(src.id, qIn)
        queue.push(src)
      }
      // 输出变量（期望 = count × rate × 成功率；平凡掉落条目 count 已 ÷成功率，相乘即「不考虑成功失败」的最终值）
      for (const ow of wires.filter(x => x.fromPinId.startsWith(`${func.id}:`))) {
        const tgt = nodeMap.get(ow.toPinId.split(":")[0])
        if (!tgt || tgt.kind !== "var") continue
        const idx = recipe.outputEntryIdx[pinIndexOf(ow.fromPinId)]
        const entry = idx >= 0 ? recipe.outputs[idx] : undefined
        if (!entry) continue
        const qOut = actions * entry.count * entry.rate * recipe.successRate
        if (func.funcClass === "D" && tgt.varKind === "blue" && !(qOut > 0)) {
          throw new Error(getTrans("当前装配无法产出已连线的物品，请检查加工增益"))
        }
        // 彩虹节点：只记录生产侧流量，不参与数量传播（被动节点）
        if (tgt.varKind === "rainbow") {
          rainbowProduced.set(tgt.id, qOut)
          continue
        }
        nodeQ.set(tgt.id, qOut)
        queue.push(tgt)
      }
    }

    for (const start of drivers) {
      if (start.kind === "var") {
        nodeQ.set(start.id, rows[0].count)
        queue.push(start)
      } else {
        const count = start.count ?? 100
        if (!Number.isSafeInteger(count) || count < 1) throw new Error(getTrans("采集次数须为正整数"))
        processFunc(start, buildNodeRecipe(start)!, count)
      }
    }
    while (queue.length) {
      const v = queue.shift()!
      if (visited.has(v.id)) continue
      visited.add(v.id)
      const q = nodeQ.get(v.id) ?? 0

      // 1) 上游：该变量的生产函数节点（in-wire 来源）——按产量反推批次数（按 pin 索引取对应输出条目）；彩虹节点为被动节点跳过
      if (v.varKind === "rainbow") continue
      const producerWire = wires.find(w => w.toPinId === `${v.id}:in:main`)
      if (producerWire) {
        const func = nodeMap.get(producerWire.fromPinId.split(":")[0])
        if (func && func.kind === "func" && isFuncResolved(func) && !processedFuncs.has(func.id)) {
          const recipe = buildNodeRecipe(func, mainInputLevelOf(func)) /* 现场构造：speed/buff 取当前玩家配置 */
          if (recipe) {
            const idx = recipe.outputEntryIdx[pinIndexOf(producerWire.fromPinId)]
            const outEntry = idx >= 0 ? recipe.outputs[idx] : undefined
            if (outEntry) {
              // 反推同样折算成功率：每批期望产出 = count × rate × successRate
              const amount = outEntry.count * outEntry.rate * recipe.successRate
              if (!(amount > 0)) throw new Error(getTrans("当前装配无法产出已连线的物品，请检查加工增益"))
              processFunc(func, recipe, q / amount)
            }
          }
        }
      }
      // 2) 下游：消费该变量的函数节点（out-wire 目标）——按消耗量正向传播（按 pin 索引取对应输入条目）
      for (const w of wires.filter(x => x.fromPinId === `${v.id}:out:main`)) {
        const func = nodeMap.get(w.toPinId.split(":")[0])
        if (!func || func.kind !== "func" || !isFuncResolved(func)) continue
        if (processedFuncs.has(func.id)) continue
        const recipe = buildNodeRecipe(func, mainInputLevelOf(func)) /* 现场构造：speed/buff 取当前玩家配置 */
        if (!recipe) continue
        const idx = recipe.inputEntryIdx[pinIndexOf(w.toPinId)]
        const inEntry = idx >= 0 ? recipe.inputs[idx] : undefined
        if (inEntry) {
          processFunc(func, recipe, q / inEntry.count)
        }
      }
    }
    return { nodeQ, funcActions, rainbowProduced, rainbowConsumed }
  }

  // 单轮传播直接结算
  const pass = runPass()
  const nodeQ = pass.nodeQ
  const funcActions = pass.funcActions
  const rainbowProduced = pass.rainbowProduced
  const rainbowConsumed = pass.rainbowConsumed

  // —— 结算：按结果汇总成本/耗时/收入并回写节点数量 ——
  let totalTime = 0
  let totalCost = 0
  let startItemCost = 0
  let income = 0
  let taxTotal = 0
  // 链内归因：外部红节点单价、各步链内收入/投入
  const redUnitPrice = new Map<string, number>()
  const chainValues = new Map<string, { revenue: number, input: number }>()

  for (const v of nodes) {
    if (v.kind !== "var") continue
    const q = nodeQ.get(v.id)
    if (q == null) continue
    v.count = Math.round(q * 1000) / 1000
  }
  if (firstRow) rows[0].count = firstRow.count!

  const gameStore = useGameStore()
  for (const v of nodes) {
    if (v.kind !== "var") continue
    const q = nodeQ.get(v.id)
    if (q == null) continue
    const level = v.level ?? 0
    // 购买/来自背包/NPC 购买的红节点计入成本
    if (v.varKind === "red" && v.hrid) {
      let price = multistepPrice(v.hrid, level, "ask")
      if (v.obtain === "npc") {
        // NPC 固定价格购买（奶酪武器/木制武器/工具 5000；实习护符 250000），不受市场价与税率影响
        const npc = getNpcPriceOf(v.hrid)
        if (npc != null) price = npc
      } else if (v.obtain === "backpack" && gameStore.buyStatus !== PriceStatus.MARKET) {
        // 来自背包：按所选买入侧价格 ×（1-税率）计价（左价/左价-/右价/右价+；市场价格不做换算）
        price = price * SELL_TAX_FACTOR
      }
      if (v.obtain !== "backpack") buy(v.hrid, level, q, price, v.obtain === "npc")
      else if (price < 0 && q > 0) noListing = true
      const cost = q * Math.max(0, price)
      redUnitPrice.set(v.id, price)
      totalCost += cost
      if (v.id === firstRow?.id) startItemCost = cost
    }
    // 绿色叶子计入税后收入：单价取生产计算器条目的价格（按 pin 索引对应，点金金币 = 卖价×5×bulk 等特例靠它）
    if (v.varKind === "green" && v.hrid) {
      outputQuantities.set(v.id, q)
      const producerWire = wires.find(w => w.toPinId === `${v.id}:in:main`)
      const producer = producerWire ? nodeMap.get(producerWire.fromPinId.split(":")[0]) : undefined
      const fa = producer && funcActions.get(producer.id)
      const idx = producerWire && fa?.recipe.outputEntryIdx[pinIndexOf(producerWire.fromPinId)]
      const entry = idx != null && idx >= 0 ? fa?.recipe.calc?.productListWithPrice[idx] : undefined
      const price = multistepPrice(v.hrid, level, "bid", entry && entry.price >= 0 ? entry.price : undefined)
      if (price < 0 && q > 0) noListing = true
      // 无挂单（价格 -1）时不计收入（仅提示），避免负数污染利润
      const pre = price < 0 ? 0 : q * price
      // 金币（点金产物）是货币本身，不计市场税；保留于背包不计税；其余叶子按 4% 计税（与首页计算器口径一致）
      const after = (v.hrid === COIN_HRID || v.sellMode === "keep") ? pre : pre * SELL_TAX_FACTOR
      income += after
      taxTotal += pre - after
      nodeInfo.set(v.id, { actions: null, timeCost: null, extraCost: null, preTaxIncome: pre, tax: pre - after, afterTaxIncome: after })
    }
  }

  // 彩虹节点结算：蓝 = min(产量, 消耗)；绿 = 剩余产量（按出售/保留计收入）；红 = 缺额（按购买计成本）
  for (const v of nodes) {
    if (v.kind !== "var" || v.varKind !== "rainbow") continue
    const prod = rainbowProduced.get(v.id) ?? 0
    const cons = rainbowConsumed.get(v.id) ?? 0
    const blue = Math.min(prod, cons)
    const level = v.level ?? 0
    v.count = Math.round(blue * 1000) / 1000
    // 只对展示数量取整，稀有掉落乘以市场高价时，提前舍入会显著改变整链利润。
    const net = quantityDifference(prod, cons)
    const surplus = Math.max(0, net)
    const deficit = Math.max(0, -net)
    outputQuantities.set(v.id, surplus)
    v.greenPart = Math.round(surplus * 1000) / 1000
    v.redPart = Math.round(deficit * 1000) / 1000
    let pre = 0
    let after = 0
    let redCost = 0
    if (surplus > 0) {
      const price = usedPrice(v.hrid, level, "bid")
      pre = price < 0 ? 0 : surplus * price
      after = (v.hrid === COIN_HRID || v.sellMode === "keep") ? pre : pre * SELL_TAX_FACTOR
      income += after
      taxTotal += pre - after
    }
    if (deficit > 0) {
      const price = usedPrice(v.hrid, level, "ask")
      buy(v.hrid, level, deficit, price)
      redCost = deficit * Math.max(0, price)
      totalCost += redCost
    }
    nodeInfo.set(v.id, {
      actions: null,
      timeCost: null,
      extraCost: redCost,
      preTaxIncome: pre,
      tax: pre - after,
      afterTaxIncome: after
    })
  }

  // 只按内部实际交付量在两端记等额收入/投入，差额按节点已经结算的买卖价入账。
  function transferValue(node: GraphNode) {
    const qty = node.varKind === "rainbow"
      ? Math.min(rainbowProduced.get(node.id) ?? 0, rainbowConsumed.get(node.id) ?? 0)
      : nodeQ.get(node.id) ?? 0
    return qty * Math.max(0, multistepPrice(node.hrid, node.level ?? 0, "bid"))
  }

  for (const [funcId, fa] of funcActions) {
    const func = nodeMap.get(funcId)
    if (!func) continue
    const { actions, recipe } = fa
    // 链内口径：中间品按 bid 内部转移、不计税；叶子按 bid（出售扣 4% 税，保留/金币不扣）；外部红节点按 ask。
    // 这样每一步的「收入 - 投入」是它的价值加成，内部转移在相邻步骤间抵消，合计 = 链日利润。
    let chainRevenue = actions * prosperityOf(recipe.calc)
    income += chainRevenue
    let chainInputCost = 0
    for (const iw of wires.filter(x => x.toPinId.startsWith(`${func.id}:`))) {
      const src = nodeMap.get(iw.fromPinId.split(":")[0])
      if (!src || src.kind !== "var") continue
      const idx = recipe.inputEntryIdx[pinIndexOf(iw.toPinId)]
      const entry = idx >= 0 ? recipe.inputs[idx] : undefined
      if (!entry) continue
      const qty = actions * entry.count
      if (src.varKind === "red") {
        const unit = redUnitPrice.get(src.id)
        if (unit == null || unit < 0) continue
        chainInputCost += qty * unit
      } else {
        const totalDemand = src.varKind === "rainbow" ? rainbowConsumed.get(src.id) : nodeQ.get(src.id)
        if (totalDemand && totalDemand > 0) {
          chainInputCost += (transferValue(src) + (nodeInfo.get(src.id)?.extraCost ?? 0)) * qty / totalDemand
        }
      }
    }
    for (const ow of wires.filter(x => x.fromPinId.startsWith(`${func.id}:`))) {
      const tgt = nodeMap.get(ow.toPinId.split(":")[0])
      if (!tgt || tgt.kind !== "var" || !tgt.hrid) continue
      if (tgt.varKind === "blue" || tgt.varKind === "rainbow") chainRevenue += transferValue(tgt)
      chainRevenue += nodeInfo.get(tgt.id)?.afterTaxIncome ?? 0
    }
    chainValues.set(funcId, { revenue: chainRevenue, input: chainInputCost })
    // 隐藏输入（金币/茶/自动供给）= 配方输入中没有变量连线的条目（按 pin→条目索引判定）
    let hiddenCost = 0
    if (recipe.calc) {
      const wiredEntryIdx = new Set<number>()
      for (const iw of wires.filter(x => x.toPinId.startsWith(`${func.id}:`))) {
        const src = nodeMap.get(iw.fromPinId.split(":")[0])
        if (src?.kind !== "var") continue
        const idx = recipe.inputEntryIdx[pinIndexOf(iw.toPinId)]
        if (idx >= 0) wiredEntryIdx.add(idx)
      }
      // 紫节点：单价取计算器 WithPrice 条目（转化/分解的金币成本是特例价，不是 1）；手动买价优先
      for (const [i, e] of recipe.calc.ingredientListWithPrice.entries()) {
        if (wiredEntryIdx.has(i)) continue
        const price = multistepPrice(e.hrid, e.level ?? 0, "ask", e.price)
        buy(e.hrid, e.level ?? 0, actions * e.count, price)
        if (price < 0) continue
        hiddenCost += actions * e.count * price
      }
    } else {
      // 强化节点：自动供给（金币、茶）按市场价计，材料/保护/本体均由连线供应
      for (const i of recipe.inputs) {
        if (!i.auto) continue
        const price = usedPrice(i.hrid, i.level, "ask")
        buy(i.hrid, i.level, actions * i.count, price)
        if (price < 0) continue
        hiddenCost += actions * i.count * price
      }
    }
    funcInfo.set(func.id, { actions, timeCostPerBatch: recipe.timeCostPerBatch, hiddenCost })
    totalTime += actions * recipe.timeCostPerBatch
    totalCost += hiddenCost
    nodeInfo.set(func.id, {
      actions,
      timeCost: actions * recipe.timeCostPerBatch,
      extraCost: hiddenCost,
      preTaxIncome: null,
      tax: null,
      afterTaxIncome: null
    })
  }

  // 市场税按叶子逐个累计（金币叶子不计税，不能由总收入反推）
  const tax = taxTotal
  const profit = income - totalCost
  const profitRate = totalCost > 0 ? profit / totalCost : 0
  const hourlyProfit = totalTime > 0 ? profit * ((3600 * 1e9) / totalTime) : null

  // 用时占比明细：处理物品/动作/处理数量/动作次数/批次耗时/工时占比/动作次数/h
  const ALCHEMY_ACTION_LABEL: Record<string, string> = { coinify: "点金", decompose: "分解", transmute: "转化" }
  const CATALYST_LABEL: Record<number, string> = { 0: "", 1: "普通催化剂", 2: "至高催化剂" }
  const steps: BalanceStep[] = []
  for (const [funcId, fa] of funcActions) {
    const func = nodeMap.get(funcId)
    if (!func || fa.actions <= 0) continue
    let actionLabel: string
    if (func.funcClass === "C") {
      actionLabel = func.protectLevel != null && func.protectLevel < (func.enhanceLevel ?? 0)
        ? `${getTrans("强化")} · ${getTrans("保护")}+${func.protectLevel}`
        : getTrans("强化")
    } else if (func.funcClass === "D") {
      const location = getActionDetailOf(func.actionHrid!)
      actionLabel = `${getTrans(location.hrid.split("/")[2])} · ${getTrans(location.name)}`
    } else if (func.funcClass === "A") {
      actionLabel = getTrans(func.actionHrid!.split("/")[2] as any)
    } else {
      const catalyst = CATALYST_LABEL[func.catalystRank ?? 0]
      actionLabel = [getTrans(ALCHEMY_ACTION_LABEL[func.actionHrid!.split("/").pop()!]), catalyst && getTrans(catalyst)].filter(Boolean).join(" · ")
    }
    const batchTime = fa.actions * fa.recipe.timeCostPerBatch
    // 独立盈亏：假设这一步单独跑，按市场价买全部原料、卖全部产物（含税）。
    // 用来解释「为什么某一步满负荷亏损，但整条链仍然成立」；强化节点的期望产出表较复杂，先留空。
    let standaloneRevenue: number | null = null
    let standaloneCost: number | null = null
    let standaloneProfit: number | null = null
    let standaloneDailyProfit: number | null = null
    let contributionDaily: number | null = null
    const calc = fa.recipe.calc
    // 内部供料可以绕过缺货，模拟单做时仍须能为所有原料定价。
    if (calc && !calc.ingredientListWithPrice.some(i => i.count > 0 && multistepPrice(i.hrid, i.level ?? 0, "ask", i.price) < 0)) {
      const success = calc.successRate
      standaloneRevenue = fa.actions * success * calc.productListWithPrice.reduce((acc, p) => {
        const price = Math.max(0, multistepPrice(p.hrid, p.level ?? 0, "bid", p.price))
        const tax = p.hrid === COIN_HRID ? 1 : SELL_TAX_FACTOR
        return acc + p.count * (p.rate ?? 1) * price * tax
      }, 0)
      standaloneCost = fa.actions * calc.ingredientListWithPrice.reduce((acc, i) => {
        const price = Math.max(0, multistepPrice(i.hrid, i.level ?? 0, "ask", i.price))
        return acc + i.count * price
      }, 0)
      standaloneProfit = standaloneRevenue - standaloneCost
      standaloneDailyProfit = batchTime > 0
        ? standaloneProfit * (86400 * 1e9) / batchTime
        : null
      contributionDaily = standaloneDailyProfit == null ? null : standaloneDailyProfit * (totalTime > 0 ? batchTime / totalTime : 0)
    }
    // 链内口径：叶子收入 + 中间品内部转移收入 − 外部投入 − 中间品内部转移成本 − 隐藏成本
    const chainValue = chainValues.get(funcId)
    const chainRevenue = chainValue?.revenue ?? 0
    const chainInputCost = chainValue?.input ?? 0
    const chainHiddenCost = funcInfo.get(funcId)?.hiddenCost ?? 0
    const chainContribution = chainRevenue - chainInputCost - chainHiddenCost
    const chainContributionDaily = totalTime > 0
      ? chainContribution * (86400 * 1e9) / totalTime
      : null
    // 主要物品数量：输入线连着的变量数量取最大（强化节点即本体数量）
    let processCount = 0
    for (const iw of wires.filter(x => x.toPinId.startsWith(`${funcId}:`))) {
      const src = nodeMap.get(iw.fromPinId.split(":")[0])
      if (src?.kind === "var" && src.hrid) {
        const q = nodeQ.get(src.id)
        if (q != null && q > processCount) processCount = q
      }
    }
    if (func.funcClass === "D") {
      processCount = fa.recipe.outputs.reduce((sum, o) => o.hrid === func.mainItemHrid ? sum + o.count * o.rate * fa.actions : sum, 0)
    } else if (processCount <= 0 && func.mainItemHrid) {
      // 兜底：主原料批次数 × 每批消耗
      const entry = fa.recipe.inputs.find(i => i.hrid === func.mainItemHrid)
      processCount = entry ? fa.actions * entry.count : fa.actions
    }
    steps.push({
      funcId,
      mainHrid: func.mainItemHrid ?? "",
      actionLabel,
      processCount,
      actions: fa.actions,
      batchTime,
      share: totalTime > 0 ? batchTime / totalTime : 0,
      actionsPerHour: totalTime > 0 ? fa.actions * ((3600 * 1e9) / totalTime) : 0,
      standaloneRevenue,
      standaloneCost,
      standaloneProfit,
      standaloneDailyProfit,
      contributionDaily,
      chainRevenue,
      chainInputCost,
      chainHiddenCost,
      chainContributionDaily
    })
  }
  steps.sort((a, b) => b.batchTime - a.batchTime)

  return {
    driver,
    funcInfo,
    nodeInfo,
    outputQuantities,
    purchases,
    totalTime,
    totalCost,
    startItemCost,
    extraCost: totalCost - startItemCost,
    income,
    tax,
    profit,
    profitRate,
    hourlyProfit,
    dailyProfit: hourlyProfit != null ? hourlyProfit * 24 : null,
    processNodeCount: nodes.filter(isFuncResolved).length,
    sellLeafCount: nodes.filter(n => n.kind === "var" && n.varKind === "green" && outputQuantities.get(n.id) !== 0).length,
    steps,
    noListing
  }
}
