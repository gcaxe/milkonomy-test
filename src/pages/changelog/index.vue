<script setup lang="ts">
import PolokikiBadge from "@@/components/PolokikiBadge/index.vue"
import { useI18n } from "vue-i18n"

const { locale, t } = useI18n()
</script>

<template>
  <div class="changelog-page">
    <h2 class="changelog-header">
      {{ t("更新日志") }}<PolokikiBadge />
    </h2>
    <!-- ================== v2.9.1 ================== -->
    <details open>
      <summary style="cursor:pointer;font-weight:bold;font-size:18px;margin:16px 0 8px">
        v2.9.1 — 2026-12-26
      </summary>
      <div style="padding-left:16px">
        <template v-if="locale !== 'en'">
          <p><strong>一、多步配方搜索</strong></p>
          <ul>
            <li>税前、税后两榜的「最低日利润」更名为「多步最低日利润」。整条路线达到下限即可，中间步骤可以亏损。比如把贤者之石制成碎片再转化，若只有制造这一步低于「单步税前日利润分界线」，将「允许低于分界线的步数」设为 1 即可保留这种组合。</li>
            <li>税后页显示并使用当前装配预设，取消职业选择。从税前页切过来时，主辅修、主修工时占比和强化等级等条件不会限制新搜索。切回税前页仍能使用原来的职业设置。</li>
            <li>税后页默认勾选「排除技能书」和「排除成交量不足 1 小时的配方」，可分别关闭。前者检查外购、内部供料和产出。搜索多根路线时也会比较符合条件的其他分支。展开「未入榜原因」可分别查看两项筛掉的路线数。</li>
          </ul>
          <p><strong>二、成交量能否支撑加工</strong></p>
          <ul>
            <li>选起始物品、填写限购数量时可查看估算日成交量。展开路线后，按资金和货量能支撑的工时，查看实际需要外购和出售的数量各占全服日成交量的多少。历史成交量不代表当前挂单量，手填限购仍然有效。</li>
            <li>搜索和体检按物品、强化等级统计近 24 小时的成交量。同一小时只计一次，有完整行情但没成交记 0，缺报跳过。有至少 3 个小时的样本时用小时均值乘 24，样本不足时用最近 1 小时乘 24，没有数据时显示「—」。</li>
            <li>税后成交量筛选先抵扣内部供料，再把加工 1 小时的外购量和出售量分别与全服估算日成交量比较。任一项超过日成交量就排除该路线。有效样本不足 3 个小时的物品跳过这项检查。</li>
          </ul>
          <p><strong>三、多步路线体检</strong></p>
          <ul>
            <li>分步归因统一以各步单做时左买、右卖扣税为基准。每步按总价值分别选出占比最高的核心原料和核心产物。核心原料由上游供应时列出「右买价差」，核心产物交给下游时列出「右卖免税」。只调整实际自用量，非核心连线另列。</li>
            <li>「利润方差与资金区间」默认展开，未模拟时用「—」占位。点击「模拟整批收益」后才计算利润区间、亏损概率与目标达标率所需的备料资金。模拟按固定报价估算，未计行情波动和成交等待时间。</li>
          </ul>
          <p><strong>四、游戏数据、符石与装配</strong></p>
          <ul>
            <li>感谢 <a href="https://github.com/Polokikiki/Milkonomy/commit/229bbc6576e4addd4c3b682b69a94db9ba637072" target="_blank" rel="noopener noreferrer">Polokikiki / Milkonomy v3.1.0</a>。同步游戏数据至 v1.20261223.0，新增 62 种物品、35 个制作与冲泡配方、129 个炼金配方，另有 18 件可强化物品和 3 个采集动作。同步图标、翻译和采集时的稀有伴生资源。</li>
            <li>预设可配置腰带和符石。符石计算器支持选择目标词条和最低等级，比较不同做法的命中率、平均次数和成本。搜索与蓝图计入「招财」的免税金币，整批模拟计入「招财」和「节用」，强化也按「节用」折算保护材料消耗。</li>
            <li>首页增加「经验 / 次」，首页和打野工具共用 1 至 24 小时的成交量窗口。修复强化、分解页面恢复上次装备和切换预设后成本未刷新的问题。游戏数据更新后，即使行情时间未变，也会刷新转化掉落、增益和自制成本。</li>
          </ul>
          <p><strong>五、配方码</strong></p>
          <ul>
            <li>蓝图和体检支持当前生成的 02、03、04 配方码。无版本前缀的旧版压缩码已停用。若转化产物已变化，请从本地蓝图或搜索结果重新生成配方码。本地保存的蓝图仍可读取，并会按物品补齐新增的转化产物。</li>
          </ul>
        </template>
        <template v-else>
          <p><strong>1. Multi-step recipe search</strong></p>
          <ul>
            <li>The minimum daily profit filter now says “Min. multi-step daily profit” in both rankings. The whole route can meet the minimum exactly. If turning a Philosopher’s Stone into shards is the only step below the pre-tax cutoff, allow one such step to keep that combination eligible even when crafting the shards loses money.</li>
            <li>After-tax search shows and uses your selected loadout. A new search ignores profession, time share and enhancement settings from the pre-tax page. Your pre-tax settings are saved when you switch back.</li>
            <li>After-tax search excludes skill books and routes with too little trading volume for one hour by default. You can turn off either filter. The skill book filter checks purchases, internal transfers and outputs. Multi-root search considers alternative branches that pass both filters. See how many routes each filter excluded in the results.</li>
          </ul>
          <p><strong>2. Trading volume</strong></p>
          <ul>
            <li>See estimated daily volume when selecting a starting item or setting a purchase limit. Expand a route to see what share of market volume you would buy and sell over the hours your funds and materials allow. Historical volume cannot tell you how much is available now. Your purchase limits still apply.</li>
            <li>Search and checkup count each hour once per item and enhancement level over the last 24 hours. A complete snapshot with no trades counts as zero. Missing hours are skipped. With at least three samples, daily volume is the hourly average times 24. Otherwise it is the latest available hour times 24, or a dash if no data is available.</li>
            <li>After internal transfers, the after-tax volume filter compares one hour of purchases and sales separately against estimated daily market volume. If either exceeds that volume the route is excluded. Items with fewer than three hourly samples are skipped.</li>
          </ul>
          <p><strong>3. Route checkup</strong></p>
          <ul>
            <li>Each step starts with the cost of buying at the ask and selling at the bid after tax. Checkup selects the highest-value input and output separately. It shows bid savings for the main input supplied upstream and tax saved on the main output used downstream. Only quantities actually transferred count. Other transfers are listed separately.</li>
            <li>The profit variance and funding panel opens by default. Dashes remain until you run a batch simulation to estimate profit ranges, loss probability and the funds needed for your target probability. Estimates use fixed prices and exclude delays in filling orders.</li>
          </ul>
          <p><strong>4. Game data, talismans and loadouts</strong></p>
          <ul>
            <li>Thanks to <a href="https://github.com/Polokikiki/Milkonomy/commit/229bbc6576e4addd4c3b682b69a94db9ba637072" target="_blank" rel="noopener noreferrer">Polokikiki / Milkonomy v3.1.0</a> for the updates. Game data v1.20261223.0 adds 62 items, 35 crafting and brewing recipes, 129 alchemy recipes, 18 enhanceable items and three gathering actions. Icons, translations and rare gathering drops are updated.</li>
            <li>Equip belts and talismans in presets. Choose a modifier and minimum grade in the talisman calculator to compare success rates, average attempts and costs. Search and blueprints count tax-free coins from Prosperity. Batch simulations account for Prosperity and Conservation. Enhancement costs reflect protection materials saved by Conservation.</li>
            <li>The dashboard shows XP per action and shares a 1–24 hour volume window with the jungle tool. Enhancement and dismantling tools now restore equipment and update costs after preset changes. Game updates refresh transmutation drops, buffs and crafting costs even when the market timestamp stays the same.</li>
          </ul>
          <p><strong>5. Recipe codes</strong></p>
          <ul>
            <li>Blueprints and checkup accept current 02, 03 and 04 codes. Regenerate unversioned compressed codes and codes with outdated transmutation outputs from a saved blueprint or search result. Locally saved blueprints still load and gain any new transmutation outputs automatically.</li>
          </ul>
        </template>
      </div>
    </details>

    <hr>
    <!-- ================== v2.9.0 ================== -->
    <details>
      <summary style="cursor:pointer;font-weight:bold;font-size:18px;margin:16px 0 8px">
        v2.9.0 — 2026-12-23
      </summary>
      <div style="padding-left:16px">
        <template v-if="locale !== 'en'">
          <p><strong>一、多步配方搜索</strong></p>
          <ul>
            <li>一次搜索生成税前、税后两榜。分组时，两榜分别保留每组日利润最高的路线。切榜保留本轮结果和报价，还可展开「未入榜原因」查看哪些条件筛掉了路线。</li>
            <li>按当前装配选择「单项专精」「主修与辅修」或「三造加强化」。主辅修可设置主修最低工时占比，强化可指定目标等级和起保等级。</li>
            <li>单做亏损的中间步骤也可能让整条路线更赚钱。试试从「太阳石」搜到「星光碎片」，将「允许低于分界线的步数」设为 1 或更高，看看把贤者之石制成碎片再转化是否划算。</li>
            <li>勾选「搜索副产物分支与共用原料」，可指定第二个目标产物，按各末端产物分组。多条分支需要同一种原料时，搜索会尝试互换供料来源。链内自用部分不收市场税。</li>
          </ul>
          <p><strong>二、资金和货量有限时怎么选</strong></p>
          <ul>
            <li>填入可用资金和各原料可购数量，按能做的工时比较日利润。限购只算外购量。例如将海盗精华可购数量填 0，仍可分解海盗精炼碎片，再把产出的精华点金。</li>
            <li>「比单做末步 / 天」显示同样限制下整条路线与只做最后一步的日利润差。填入备用项目日利润后，剩余工时也会折算成收益。资金按一次备料、当天不回款估算。</li>
          </ul>
          <p><strong>三、配方分享和路线体检</strong></p>
          <ul>
            <li>搜索结果、强化路线和配平后的蓝图支持短码。旧码仍可读取，粘贴时可保留空格和换行，半角或全角井号后都能写注释。</li>
            <li>从榜单进入体检会带入资金和限购条件。点击「模拟整批收益」，查看亏损概率，以及利润落在期望值上下 1、2、3 个标准差内的概率。</li>
            <li>设定目标达标率，估算利润落在指定区间且货量够用所需的备料资金。还可要求 24 小时内完工。模拟只计算主项目，按固定报价估算，未计行情波动和成交等待时间。</li>
          </ul>
          <p><strong>四、性能与操作</strong></p>
          <ul>
            <li>减少两榜分组和筛选时的重复计算。手机上可点按查看分支产物，横向滚动时仍可操作配方码。</li>
            <li>「CPU 后台搜索」默认关闭。开启后使用一个后台线程，可随时取消。搜索上限不变，额外占用内存，小范围搜索可能更慢。</li>
          </ul>
        </template>
        <template v-else>
          <p><strong>1. Multi-step recipe search</strong></p>
          <ul>
            <li>One search builds both rankings. Each group shows the route with the highest daily profit for that tax setting. Switching rankings keeps your results and prices. Expand “Why routes were excluded” to see which filters ruled them out.</li>
            <li>Use your current gear with One skill, Primary + secondary, or Craft and enhance. Set a minimum share of time for your primary skill, or choose the target enhancement level and when to start using protection.</li>
            <li>A step that loses money on its own can still improve a route. Try searching from Sunstone to Star Fragment. Set “Max. steps below cutoff” to 1 or higher to include routes that craft and then transmute Crushed Philosopher’s Stone.</li>
            <li>Enable byproduct branches and shared materials to specify a second target and group routes by their final products. When branches need the same material, the search tries swapping suppliers. Materials used within the route incur no market tax.</li>
          </ul>
          <p><strong>2. Choosing a route on a budget</strong></p>
          <ul>
            <li>Enter your budget and purchase limits to rank routes by profit over the hours you can afford to run. Only purchases count toward a limit. For example, a limit of zero on Pirate Essence still lets you decompose Pirate Refinement Shards and coinify the resulting essence.</li>
            <li>“vs. solo / day” compares the full route with running just the last step under the same limits. Enter an alternative project's daily profit to account for spare hours. The estimate assumes you buy supplies up front and reinvest no proceeds that day.</li>
          </ul>
          <p><strong>3. Sharing and route checkups</strong></p>
          <ul>
            <li>Search results, enhancement routes and balanced blueprints support shorter codes. Older codes still work. You can paste codes with spaces and line breaks, and add a comment after # or ＃.</li>
            <li>Open a checkup from the rankings to carry over your budget and purchase limits. Simulate a batch to estimate the chance of a loss and how often profit falls within one, two or three standard deviations of the mean.</li>
            <li>Set a target probability to estimate the budget needed to have enough supplies and finish within the chosen profit range. You can also require completion within 24 hours. The simulation covers only the main project and assumes fixed prices and no trading delays.</li>
          </ul>
          <p><strong>4. Performance and controls</strong></p>
          <ul>
            <li>Grouping and filtering reuse calculations. On mobile, tap to see branch products and access recipe code controls even after scrolling sideways.</li>
            <li>Background CPU search is off by default. It uses one worker and can be cancelled. The search limit stays the same. It uses extra memory and may be slower for small searches.</li>
          </ul>
        </template>
      </div>
    </details>

    <hr>
    <!-- ================== v2.8.7 ================== -->
    <details open>
      <summary style="cursor:pointer;font-weight:bold;font-size:18px;margin:16px 0 8px">
        v2.8.7 — 2026-11-10
      </summary>
      <div style="padding-left:16px">
        <template v-if="locale !== 'en'">
          <p><strong>一、新功能</strong></p>
          <ol>
            <li>多步工具新增「多步路线体检」，与「多步利润蓝图」并列。</li>
            <li>支持选择已保存配方或粘贴配方码，拆解每一步的满负荷日利润、时间占比与折算日贡献，并可在「独立口径 / 链内口径」之间切换。</li>
            <li>展示最终叶子的日产出、近 24 小时成交量覆盖率与产能判断，帮助判断理论日利润能否被市场吸收。</li>
            <li>新增方差分析区域（施工中），具体指标后续补齐。</li>
          </ol>
          <p><strong>二、说明</strong></p>
          <ol>
            <li>体检页只做诊断，不重新推荐配方；实际日利润以链路合计为准。</li>
            <li>强化节点暂不拆分独立盈亏。</li>
          </ol>
        </template>
        <template v-else>
          <p><strong>1. New features</strong></p>
          <ol>
            <li>New "Multi-step Route Checkup" under Multi-step Tools, alongside the Multi-step Blueprint.</li>
            <li>Load a saved plan or paste a recipe code to break down each step's full-load daily profit, time share, and time-weighted contribution; switch between standalone and in-chain views.</li>
            <li>Show final leaf daily output, 24-hour volume coverage, and capacity warnings to check whether the theoretical daily profit can be absorbed by the market.</li>
            <li>Added a variance analysis section (work in progress); detailed metrics will follow.</li>
          </ol>
          <p><strong>2. Notes</strong></p>
          <ol>
            <li>The checkup page is diagnostic only; it does not recommend recipes. The chain total is the authoritative daily profit.</li>
            <li>Enhancement nodes are not split into standalone profit yet.</li>
          </ol>
        </template>
      </div>
    </details>

    <hr>
    <!-- ================== v2.8.6 ================== -->
    <details open>
      <summary style="cursor:pointer;font-weight:bold;font-size:18px;margin:16px 0 8px">
        v2.8.6 — 2026-10-16
      </summary>
      <div style="padding-left:16px">
        <template v-if="locale !== 'en'">
          <p><strong>一、新功能</strong></p>
          <ol>
            <li>多步配方推荐支持「排除物品」：被排除的物品不会作为原料进入多步路线（默认排除太阳石），支持拼音搜索、拖动排序。</li>
          </ol>
          <p><strong>二、调整</strong></p>
          <ol>
            <li>多步配方推荐搜索方式修正：改为双向增长的 DFS 搜索（带去重），搜索结果更确定、更完整，重复计算大幅减少。</li>
            <li>多步配方推荐新增搜索进度显示：计算时实时显示已完成的搜索量，计算过程中界面不再无响应。</li>
          </ol>
        </template>
        <template v-else>
          <p><strong>1. New features</strong></p>
          <ol>
            <li>Multi-step recipe recommendations now support "Excluded Items": excluded items never enter a route as ingredients (Sunstone excluded by default); supports pinyin search and drag-to-reorder.</li>
          </ol>
          <p><strong>2. Adjustments</strong></p>
          <ol>
            <li>Search method reworked: bidirectional-growth DFS with deduplication — results are more deterministic and complete, with far less repeated evaluation.</li>
            <li>New search progress display: live count of completed searches while computing, and the UI stays responsive during long searches.</li>
          </ol>
        </template>
      </div>
    </details>

    <hr>
    <!-- ================== v2.8.5 ================== -->
    <details open>
      <summary style="cursor:pointer;font-weight:bold;font-size:18px;margin:16px 0 8px">
        v2.8.5 — 2026-10-13
      </summary>
      <div style="padding-left:16px">
        <template v-if="locale !== 'en'">
          <p><strong>一、新功能</strong></p>
          <ol>
            <li>多步配方推荐：新增「税前多步配方推荐」与「税后多步配方推荐」两个页面。按首页单步配方日利润自动拼接多步配方（支持树/图拓扑、炼金与三造混拼），按利润排序；每条可展开查看处理步骤与工时占比、复制配方码；搜索量可自定（默认 10 万条），计算时显示计时器。</li>
            <li>多步工具：多步利润蓝图、税前/税后多步配方推荐已整合进「多步工具」导航菜单。</li>
          </ol>
          <p><strong>二、调整</strong></p>
          <ol>
            <li>配方码规则修改，旧配方码可能失效（重新生成即可）。</li>
          </ol>
          <p><strong>三、未来更新计划（顺序不代表更新顺序）</strong></p>
          <ol>
            <li>用 GPU 加速计算</li>
            <li>常规 UI 改进</li>
            <li>手机端 UI 适配</li>
            <li>炼金-转化重新设计</li>
            <li>修 bug</li>
          </ol>
        </template>
        <template v-else>
          <p><strong>1. New features</strong></p>
          <ol>
            <li>Multi-step recipe recommendations: new "Pre-tax Recommendation" and "Post-tax Recommendation" pages. Multi-step recipes are assembled automatically from the homepage's single-step daily profits (tree/graph topology, alchemy + crafting), sorted by profit; expand any row to see the step breakdown and copy the recipe code; configurable search volume (100k by default) with a live timer.</li>
            <li>Multi-step Tools: the blueprint and both recommendation pages are now grouped under the "Multi-step Tools" menu.</li>
          </ol>
          <p><strong>2. Adjustments</strong></p>
          <ol>
            <li>Recipe code format changed — old codes may no longer work (regenerate them).</li>
          </ol>
          <p><strong>3. Upcoming plans (order does not imply priority)</strong></p>
          <ol>
            <li>GPU-accelerated computation</li>
            <li>General UI improvements</li>
            <li>Mobile UI adaptation</li>
            <li>Alchemy-Transmute redesign</li>
            <li>Bug fixes</li>
          </ol>
        </template>
      </div>
    </details>

    <hr>
    <!-- ================== v2.8.4 ================== -->
    <details open>
      <summary style="cursor:pointer;font-weight:bold;font-size:18px;margin:16px 0 8px">
        v2.8.4 — 2026-10-08
      </summary>
      <div style="padding-left:16px">
        <template v-if="locale !== 'en'">
          <p><strong>一、配方分享</strong></p>
          <ol>
            <li>点「生成配方码」，把当前配方编码成一串配方码：只含 0-9、a-z、A-Z，以 # 结尾，复制即可分享给他人。</li>
            <li>收到配方码后粘贴到输入框，点「根据配方码加载配方」即可完整还原对方的整张配方图（节点、连线、数量与设置全部恢复）。</li>
            <li>配方码 # 之后的内容是注释——加载时自动忽略，可以随手备注「给新手的冲炼金方案」之类的说明；站内不会自动生成注释。</li>
            <li>配方码不依赖浏览器本地保存，换设备、换浏览器都能使用，清缓存也不丢失。</li>
          </ol>
          <p><strong>二、多步利润蓝图新功能</strong></p>
          <ol>
            <li>三造继承强化等级：给三造二厨节点喂强化过的装备，产物按 0.7 倍继承强化等级，小数按概率拆分显示（如 +4 奶酪剑锻造显示为 0.8 个 +3 与 0.2 个 +2 翠绿剑）。</li>
            <li>强化分解：炼金-分解强化等级非 0 的物品时，成功除原有产物外额外产出强化精华，数量与「强化工具-强化分解」页一致（如 +14 棉花手套成功产出 19,825 个）。</li>
            <li>红节点新增「NPC购买」：部分新手装备与 17 种实习护符可按 NPC 固定价购买。</li>
            <li>多步页底部新增网站访问统计：总访问量与访客数。</li>
          </ol>
          <p><strong>三、修复</strong></p>
          <p>修复了若干配方数量口径与翻译问题。</p>
        </template>
        <template v-else>
          <p><strong>1. Recipe sharing</strong></p>
          <ol>
            <li>Click "Generate Code" to encode the current recipe into a code string containing only 0-9a-zA-Z, ending with # — copy it to share.</li>
            <li>Paste a received code into the input box and click "Load from Code" to fully restore the sender's graph (nodes, wires, quantities and settings).</li>
            <li>Anything after # is a comment and is ignored when loading — handy for notes like "for beginners"; the site never generates comments automatically.</li>
            <li>Codes don't rely on local storage, so they survive across devices, browsers and cache clears.</li>
          </ol>
          <p><strong>2. Multi-step blueprint updates</strong></p>
          <ol>
            <li>Enhance-level inheritance in crafting: feeding an enhanced item into a craft node inherits 0.7× its level, with fractional levels split probabilistically (e.g. a +4 sword shows as 0.8× +3 and 0.2× +2).</li>
            <li>Enhanced decompose: decomposing items with an enhance level now yields enhancing essence on success, matching the Enhance-Decompose page (e.g. +14 cotton gloves give 19,825).</li>
            <li>Red nodes gain an "NPC buy" option at fixed prices for starter gear and the 17 trainee charms.</li>
            <li>Site visit counters (total views / visitors) at the bottom of the page.</li>
          </ol>
          <p><strong>3. Fixes</strong></p>
          <p>Fixed several recipe quantity-caliber and translation issues.</p>
        </template>
      </div>
    </details>

    <hr>
    <!-- ================== v2.8.3 ================== -->
    <details open>
      <summary style="cursor:pointer;font-weight:bold;font-size:18px;margin:16px 0 8px">
        v2.8.3 — 2026-10-07
      </summary>
      <div style="padding-left:16px">
        <template v-if="locale !== 'en'">
          <p><strong>一、新功能</strong></p>
          <ol>
            <li>多步利润蓝图页：红/绿/蓝变量节点 + 紫/橙函数节点的可拖动结点图。以第一行物品数量为基准，点「自动配平」按配方期望值计算整张图，得到单批成本/税后收入/利润与小时收益，并附处理步骤与工时占比明细。</li>
            <li>处理方式（紫）节点改版：展开态有 4 个下拉菜单——先选「三造二厨/炼金」，再用新插入的物品下拉确定配方（三造二厨选产物、炼金选原料+动作+催化剂），不再需要通过连线确定配方；配方确定后自动生成对应的输入输出节点。节点可折叠成紫色小长方形，折叠不影响 pin 与连线。</li>
            <li>新增强化（橙）节点：选择 +0 装备、强化到+几（+2~+20）、保护物品、从+几开始保护（+x 即不保护），配方即确定；材料与保护费用按强化计算页「材料费用」同口径（工时费 0）计算。</li>
            <li>红节点新增「来自背包」获取方式（按所选价格 ×(1-税率) 计价）；绿节点可选择「保留于背包」（不计税，金币只能保留于背包）。</li>
            <li>方案内物品支持自定义价格，与「首页」自定义价格共用同一价格库、自动同步。</li>
            <li>补全缺失的单步配方：冲泡可以生产各种究极茶（究极冲泡茶等 10 种）。</li>
          </ol>
          <p><strong>二、体验优化</strong></p>
          <ol>
            <li>点「自动配平」时，若配方中有物品目前无挂单（价格为 -1），会提示「配方中有物品目前无挂单」。</li>
            <li>移除循环计算的红绿相连规则：同名同等级绿红合并若会形成循环则直接禁止，不再自动转换为三角回流连接。</li>
          </ol>
          <p><strong>三、测试版</strong></p>
          <p>本项目基于 <a href="https://github.com/gcaxe/milkonomy" target="_blank" rel="noopener noreferrer">https://github.com/gcaxe/milkonomy</a> 与 <a href="https://github.com/polokikiki/Milkonomy" target="_blank" rel="noopener noreferrer">https://github.com/polokikiki/Milkonomy</a> 二次开发。作为测试版，将专注新功能的实现。</p>
        </template>
        <template v-else>
          <p><strong>1. New features</strong></p>
          <ol>
            <li>Multi-step profit blueprint page: a draggable node graph with red/green/blue variable nodes and purple/orange function nodes. Based on the first row's quantity, "Auto Balance" propagates the whole graph by recipe expected values, giving per-batch cost / after-tax income / profit / hourly profit plus a per-step time-share table.</li>
            <li>Reworked process (purple) node: 4 dropdowns when expanded — pick "Craft (三造二厨)/Alchemy" first, then the new item dropdown determines the recipe (craft picks the product; alchemy picks the ingredient + action + catalyst); wiring is no longer used to determine recipes. Nodes can collapse into a small purple bar without affecting pins or wires.</li>
            <li>New enhance (orange) node: pick a +0 equipment, target level (+2~+20), protection item and protection start level (+x = no protection) to determine the recipe; material/protection costs follow the enhancer page's "material cost" caliber (work-hour fee 0).</li>
            <li>Red nodes gain a "From backpack" source (priced at selected price × (1-tax)); green nodes can "Keep in backpack" (tax-free; coins can only be kept).</li>
            <li>Custom prices for items in the plan, shared and synced with the homepage custom-price list.</li>
            <li>Missing single-step recipes restored: brewing can now produce all Ultra teas (10 kinds).</li>
          </ol>
          <p><strong>2. Usability</strong></p>
          <ol>
            <li>Clicking "Auto Balance" now warns "some items in the recipe have no listing" when any item price is -1.</li>
            <li>The cyclic red-green connection rule was removed: same-item merges that would form a cycle are rejected instead of being converted into triangle reflux links.</li>
          </ol>
          <p><strong>3. Test version</strong></p>
          <p>This project is a secondary development based on <a href="https://github.com/gcaxe/milkonomy" target="_blank" rel="noopener noreferrer">https://github.com/gcaxe/milkonomy</a> and <a href="https://github.com/polokikiki/Milkonomy" target="_blank" rel="noopener noreferrer">https://github.com/polokikiki/Milkonomy</a>. As a test version, it focuses on implementing new features.</p>
        </template>
      </div>
    </details>

    <hr>
    <!-- ================== v2.8.2 ================== -->
    <details open>
      <summary style="cursor:pointer;font-weight:bold;font-size:18px;margin:16px 0 8px">
        v2.8.2 — 2026-09-27
      </summary>
      <div style="padding-left:16px">
        <template v-if="locale !== 'en'">
          <p><strong>一、市场税率 5% → 4%（随游戏更新，重要）</strong></p>
          <ol>
            <li>游戏已将市场税率从 5% 降至 4%，全站税后到手口径同步（×0.95 → ×0.96）：利润榜、强化、超炼、贤者、转化链等各页利润约上浮 1%。</li>
            <li>强化计算 / 强化模拟 / 贤者页「税率%」锁定值改为 4，旧存值自动迁移，无需手动改；强化页「溢价率%」默认跟至 4（仍可自行调高）。</li>
          </ol>
          <p><strong>二、易用性</strong></p>
          <ol>
            <li>强化计算页「目标」档位行内编辑：点齿轮进入编辑，可增删档位（2~5 个），改完点页面空白处即保存；旧版残缺档位数据自动修复。</li>
            <li>首页列设置弹窗独立滚动：小屏不再超出屏幕底部，列表可滚、不牵动背后页面。</li>
            <li>「最高利润步骤」勾选开放到全部动作页，且只在同一动作内比较多条步数路径——物品不再因其他动作利润更高而被误删。</li>
          </ol>
          <p><strong>三、修复</strong></p>
          <ol>
            <li>英文 / 繁中界面：多步火车单被动作筛选整行滤掉（选 Crafting 看不到「N steps」行）；利润榜缓存增加语言维度，切换语言不再串数据。</li>
            <li>预设「战斗房等级」刷新后丢失（保存成功但读取时被遗漏）。</li>
            <li>神龛每级加成修正：精神（精华发现）2%→3%、稀有（稀有发现）1%→1.5%（据游戏内实测对账，力量/节奏/学者原本正确）。</li>
          </ol>
        </template>
        <template v-else>
          <p><strong>1. Market tax 5% → 4% (following the game update, important)</strong></p>
          <ol>
            <li>The game lowered the market tax from 5% to 4%; all after-tax figures across the site now use ×0.96 — profits on the leaderboard, enhance, super-alchemy, philosopher and transmute-chain pages are up by roughly 1%.</li>
            <li>The locked "Tax Rate" on the enhance / super-enhance / philosopher pages is now 4; saved values migrate automatically. The enhance page's "Premium %" defaults to 4 (still adjustable).</li>
          </ol>
          <p><strong>2. Usability</strong></p>
          <ol>
            <li>Enhance page target levels: inline editing via the gear icon (2–5 slots), click anywhere outside to save; broken legacy slot data auto-repairs.</li>
            <li>Homepage column-settings popover scrolls independently — no longer clipped on short screens, and scrolling no longer drags the page behind.</li>
            <li>"Top-Profit Step" is now available on every action tab and only compares paths within the same action — items no longer vanish because another action is more profitable.</li>
          </ol>
          <p><strong>3. Fixes</strong></p>
          <ol>
            <li>EN / zh-TW UI: multi-step train rows were filtered out by the action select (no "N steps" rows under Crafting); the leaderboard cache is now locale-scoped.</li>
            <li>Preset "Combat house level" was lost on refresh (saved but skipped when loading).</li>
            <li>Shrine per-level bonuses corrected: Spirit (essence find) 2%→3%, Rare (rare find) 1%→1.5% (verified in-game; Power/Rhythm/Scholar were already correct).</li>
          </ol>
        </template>
      </div>
    </details>

    <hr>
    <!-- ================== v2.8.1 ================== -->
    <details open>
      <summary style="cursor:pointer;font-weight:bold;font-size:18px;margin:16px 0 8px">
        v2.8.1 — 2026-09-16
      </summary>
      <div style="padding-left:16px">
        <template v-if="locale !== 'en'">
          <p><strong>一、修复（重要）</strong></p>
          <ol>
            <li>强化分解 / 超级强化：修复更换配装后数据不更新（旧缓存锁死）与偶发页面崩溃；两页首轮计算均改为分片进行并显示进度条，不再卡死界面，同一会话内再次进入即时显示。</li>
            <li>首页对比：修复预设列大量显示「—」——对比数据此前只取预设榜单的分页切片+搜索过滤（预设里时薪/利润率不达标的物品被滤掉），现改为全量比对，任意行都能显示预设对比数值；点击列头排序时列表崩溃/空白同步修复。</li>
            <li>实时社区Buff：修复「实时数据未就绪」长时间不恢复的问题（空数据退避从 1 小时缩短为 3 分钟）；打开开关立即拉取一次。</li>
            <li>贤者之石：来源买价改为全部强化等级取最低卖单，修复「市场实际买得到却显示无单」；价差改为省钱口径：市场买价 − 单颗净成本，绿色 = 自己做一颗比直接买省多少。</li>
            <li>一键导入：剪贴板兜底读到无关内容时给出明确指引（原先误报「导入失败」）；「安装脚本」链接改为官方直链并高亮显示。</li>
            <li>装备优化：修复选择采集专业（挤奶/采摘/伐木）点击「开始优化」时的页面崩溃；修复炼金在个别市场数据下显示 NaN 的问题。</li>
            <li>一键导入：插件关闭后桥接缓存超过 2 小时自动失效，不再静默导入旧快照。</li>
            <li>社区Buff：下线游戏已移除的「强化速度」条目；实时等级超过 12 小时无人上报自动过期，回退预设手动值。</li>
            <li>全局错误提示附带源码位置，便于反馈问题。</li>
            <li>一键导入/神龛：修复导入快照神龛缺座时被静默按等级0处理——现在会提示「神龛数据不完整（X/5）」；「数据升级」合并导入缺座时保留原预设值不再清零；根因（插件采集丢失）由插件 3.1.2 修复：神龛等级持久记忆补缺 + 公会面板长驻监听。</li>
            <li>菜单：「打野工具」提升为独立入口，排在「贤者镜计算」上方。</li>
          </ol>
          <p><strong>二、装备优化新功能：预算上限</strong></p>
          <ol>
            <li>配置区新增「预算上限」（单位 M，百万金币）：单件支出超出预算的装备不再被推荐，全部超预算的部位显示「预算内无候选」。</li>
            <li>开「卖旧装抵扣」时按净支出（成本−现装卖价）与预算比较；开「显示全部候选」可看到超预算项（灰显+「超预算」标记）。</li>
          </ol>
          <p><strong>三、首页新功能：最高利润步骤</strong></p>
          <ol>
            <li>锻造/制造/裁缝筛选区新增「最高利润步骤」勾选：同一产物的多条步数路径（1步买料 / 2步…N步火车）只保留利润/h 最高的一条。</li>
            <li>品牌标识：首页版本号、公告与更新日志署名换用游戏同款小鸭图标 + 渐变绿名字。</li>
          </ol>
        </template>
        <template v-else>
          <p><strong>1. Fixes (important)</strong></p>
          <ol>
            <li>Enhance-decompose / Super enhance: results no longer locked to stale cache after switching presets; random render crashes fixed. Both pages now compute in chunks with a progress bar instead of freezing the page; instant on re-entry within the same session.</li>
            <li>Homepage compare: fixed compare columns mostly showing "—" — compare data used to come from the preset leaderboard's page slice plus search filters (items under the rate threshold got filtered out of that preset's column); it now joins against the full list so every row shows the preset's numbers. Column-sort crash/blank also fixed.</li>
            <li>Live community buffs: "data not ready" no longer sticks for an hour (empty-data backoff shortened to 3 minutes); toggling the switch triggers an immediate fetch.</li>
            <li>Philosopher's stone: source buy prices now take the lowest ask across all enhancement levels (items were wrongly shown as "no listing"); the spread is now savings-caliber: market ask − net cost per stone (green = how much you save by crafting it yourself).</li>
            <li>1-click import: clear guidance when the clipboard fallback picks up unrelated text (was misreported as "import failed"); install-script link switched to the official one and highlighted.</li>
            <li>Equipment optimizer: fixed a crash when running optimization for gathering skills (milking / foraging / woodcutting); fixed occasional NaN display for alchemy under bad market data.</li>
            <li>1-click import: the bridge cache expires after 2 hours once the userscript is off — no more silent imports of stale snapshots.</li>
            <li>Community buffs: removed the "Enhancing Speed" entry retired from the game; live levels auto-expire after 12 hours without a report and fall back to manual preset values.</li>
            <li>Global error toast now includes the source location for easier bug reports.</li>
            <li>1-click import / shrines: a snapshot with missing shrines is no longer silently treated as level 0 — you now get an "incomplete (X/5)" hint, and merging into a preset keeps the old values for missing shrines. Root cause (capture loss in the userscript) is fixed in plugin 3.1.2: persistent shrine-level memory plus an always-on guild-panel watcher.</li>
            <li>Menu: Jungle Tools promoted to a standalone entry, right above Sage Mirror Calc.</li>
          </ol>
          <p><strong>2. New: budget cap in the equipment optimizer</strong></p>
          <ol>
            <li>New "Budget cap" input (unit: M, millions): items whose per-piece spend exceeds the cap are no longer recommended; slots with every candidate over budget show "no candidate within budget".</li>
            <li>With "sell old gear" on, the net spend (cost − old gear sale) is compared against the cap; "show all candidates" lists over-budget rows grayed out with a tag.</li>
          </ol>
          <p><strong>3. New: top-profit step on the homepage</strong></p>
          <ol>
            <li>New "Top-Profit Step" checkbox in the smithing/crafting/tailoring filter area: when a product has multiple step paths (1-step buy-materials / 2-step…N-step trains), only the one with the highest profit/h is kept.</li>
            <li>Branding: homepage version tag, announcement and changelog signature now use the in-game duckling icon with the gradient-green name.</li>
          </ol>
        </template>
      </div>
    </details>

    <hr>
    <!-- ================== v2.8.0 ================== -->
    <details open>
      <summary style="cursor:pointer;font-weight:bold;font-size:18px;margin:16px 0 8px">
        v2.8.0 — 2026-09-12
      </summary>
      <div style="padding-left:16px">
        <template v-if="locale !== 'en'">
          <p><strong>一、装备优化页大更新（本次主推）</strong></p>
          <ol>
            <li>「选择基准」：每个专业可从候选清单自选基准项目，替代固定的「利润前 N」；默认基准项目数 3 → 5。</li>
            <li>基准候选扩充：锻造/制造/裁缝的候选加入全部基础材料（奶酪、木板、布料、皮革）；炼金按转化/分解/点金三种玩法分别提供候选，同一物品可按不同玩法分别勾选。</li>
            <li>逐项目对比：展开任意建议行，查看每个基准项目换装前（橙）/换装后（绿）的利润或经验变化。</li>
            <li>卖旧装抵扣（默认开）：回本按净支出 = 购买成本 − 现装卖价计算，成本列标注「卖旧装 −X」。</li>
          </ol>
          <p><strong>二、首页「对比」回归</strong></p>
          <ol>
            <li>恢复多预设对比（v2.7.0 曾移除）：选 2~5 个预设，利润排行的利润/天、利润/h、利润率、经验/h 按颜色并排显示。</li>
            <li>经验/h 列新增点击排序。</li>
          </ol>
          <p><strong>三、贤者之石「买材料自制」</strong></p>
          <ol>
            <li>新开关：勾选后来源一律按「买材料自己做」的材料成本计价并重排排行榜（无制造配方的仍按市场买价）；买价列划线显示市场价对照。</li>
          </ol>
          <p><strong>四、社区Buff实时化（配合插件 3.1.0）</strong></p>
          <ol>
            <li>预设社区Buff卡片新增「实时社区Buff」开关：等级取自全服玩家实时上报（约 1 分钟刷新），无数据自动回退游戏快照。</li>
          </ol>
          <p><strong>五、强化计算：目标等级快捷按钮</strong></p>
          <ol>
            <li>目标框旁新增 3 个方形快捷按钮（默认 10/12/14，点击直接切换目标等级）；齿轮可自定义数值（1-20，本地记忆）。</li>
          </ol>
          <p><strong>六、修复</strong></p>
          <ol>
            <li>稀有发现勾选失效五处（制造/炼金/火车/收藏/手动炼金）。</li>
            <li>一键导入装备档位：以实际穿戴为准；未穿且未拥有的特殊槽不再落入默认装备；主手/双手位生活工具正确导出（需插件 3.1.0）。</li>
            <li>打野页分类筛选选「强化」查无结果的问题。</li>
            <li>强化页：成品卖价显著偏离市场常见区间时给出提示。</li>
          </ol>
        </template>
        <template v-else>
          <p><strong>1. Gear Optimizer Overhaul (Highlight)</strong></p>
          <ol>
            <li>Baseline picker: choose your own baseline projects per skill (replaces fixed top-N); default N 3 → 5.</li>
            <li>More candidates: all base materials (cheese / planks / cloth / leather) for the three crafting skills; alchemy candidates per playstyle (transmute / decompose / coinify).</li>
            <li>Per-project compare: expand any suggestion to see before (orange) / after (green) profit or exp for every baseline project.</li>
            <li>Sell-off deduction (on by default): payback = cost − old gear sell price.</li>
          </ol>
          <p><strong>2. Homepage Compare Is Back</strong></p>
          <ol>
            <li>N-way preset compare restored; exp/h column now sortable.</li>
          </ol>
          <p><strong>3. Philosopher's Stone: Craft From Materials</strong></p>
          <ol>
            <li>New toggle prices every source at material cost and re-ranks the leaderboard; market ask shown struck-through.</li>
          </ol>
          <p><strong>4. Live Community Buffs (plugin 3.1.0)</strong></p>
          <ol>
            <li>Optional live community buff levels (~1 min refresh), falls back to snapshot when unavailable.</li>
          </ol>
          <p><strong>5. Enhancer: quick target buttons</strong></p>
          <ol>
            <li>Three square quick buttons next to the target input (default 10/12/14); gear to customize (1-20, remembered).</li>
          </ol>
          <p><strong>6. Fixes</strong></p>
          <ol>
            <li>Rare-find toggle ignored in five spots (manufacture/alchemy/train/collections/manual alchemy).</li>
            <li>Imported gear tiers now follow actually-worn items; empty special slots no longer leak default gear; main-hand/two-hand life tools exported (plugin 3.1.0).</li>
            <li>Jungle category filter "Enhance" returned empty.</li>
            <li>Enhancer warns when sell price strays far from the common market range.</li>
          </ol>
        </template>
      </div>
    </details>

    <hr>
    <!-- ================== v2.7.0 ================== -->
    <details open>
      <summary style="cursor:pointer;font-weight:bold;font-size:18px;margin:16px 0 8px">
        v2.7.0 — 2026-09-06
      </summary>
      <div style="padding-left:16px">
        <template v-if="locale !== 'en'">
          <p><strong>一、报价税率修复（重要）</strong></p>
          <ol>
            <li>「给定工时费算报价」补税公式错误：游戏税从到账扣除（到账=卖价×0.95），想净得成本应 ÷0.95，旧版 ×1.05，每单少收 0.25%（星空12 一单约 4~5M）。</li>
            <li>强化模拟页指导价曾双重计税（等效税率 10.53%），现修正为 5%。</li>
            <li>2% 税时代误差仅万分之四故长期未被发现，感谢社区玩家反馈。</li>
          </ol>
          <p><strong>二、新增「贤者路径计算」页（炼金工具）</strong></p>
          <ol>
            <li>全市场扫描：转化会掉贤者之石的装备 + 分解必出的贤者首饰，按当前价格排行「单颗最便宜的获取途径」。</li>
            <li>催化剂自动取最优档；无卖单来源自动按制造成本计入（带「自制」标记）；概率/副产物抵扣/价差等名词点开页面即有解释。</li>
          </ol>
          <p><strong>三、制造成本回退（新）</strong></p>
          <ol>
            <li>买价侧遇到无挂单物品时，自动按制造成本估算（按锻造/制造/裁缝配方递归折算原料），以前这类行会直接作废。</li>
            <li>卖价侧保持「无单」不变；自定义价优先级最高。</li>
          </ol>
          <p><strong>四、列设置扩展</strong></p>
          <ol>
            <li>列设置齿轮扩展到首页、手动炼金、打野、超级打野、物品炼金路径对比：自选显示列、拖拽排序（本地记忆）。</li>
          </ol>
          <p><strong>五、首页排序</strong></p>
          <ol>
            <li>利润排行新增「利润/天」「利润/h」「利润/次」点击排序。</li>
          </ol>
          <p><strong>六、其他与修复</strong></p>
          <ol>
            <li>「炼金路径」更名「物品炼金路径对比」。</li>
            <li>修复「制作装备」模式下装备成本残留旧手填值的问题（曾显示 1 且利润按 1 计算），现一律按配方成本计算（强化计算、贤者镜计算两页）。</li>
          </ol>
          <p><strong>七、新增「装备优化」页</strong></p>
          <ol>
            <li>选定预设后，按专业×部位（工具/衣服/裤子/披风/护符/特殊装备）扫描全市场装备及各强化等级，按性价比推荐最划算的升级——展示成本、平均提升、回本天数。</li>
            <li>基准为该专业利润最高的前 N 个项目均值（可调）；护符按经验口径比较；性价比公式悬浮可见。</li>
          </ol>
          <p><strong>八、首页调整</strong></p>
          <ol>
            <li>移除首页「对比」功能（分解、强化分解、继承等工具页的对比保留）。</li>
          </ol>
        </template>
        <template v-else>
          <p><strong>1. Quote Tax Fix (Important)</strong></p>
          <ol>
            <li>Market tax is deducted from proceeds (×0.95); wage-based quotes now divide by 0.95 instead of ×1.05 — old quotes were 0.25% too low.</li>
            <li>Sim-page guide price was double-taxed (effective 10.53%), now 5%.</li>
          </ol>
          <p><strong>2. New "Philosopher's Path Calculator" Page (Alchemy Tools)</strong></p>
          <ol>
            <li>Scans the whole market: equipment that transmutes into Philosopher's Stones plus jewelry that decomposes into one, ranked by cheapest net cost per stone.</li>
            <li>Auto-best catalyst tier; no-listing sources priced at craft cost (tagged); in-page column guide.</li>
          </ol>
          <p><strong>3. Craft-Cost Fallback (New)</strong></p>
          <ol><li>No-listing buy prices now fall back to craft cost (recipes resolved recursively); sell side still shows "No Orders"; manual prices take priority.</li></ol>
          <p><strong>4. Column Settings</strong></p>
          <ol><li>Extended to Dashboard / Manual Alchemy / Jungle / Super Jungle / Path Compare.</li></ol>
          <p><strong>5. Dashboard Sorting</strong></p>
          <ol><li>Profit per day / per hour / per action are now sortable.</li></ol>
          <p><strong>6. Others & Fixes</strong></p>
          <ol><li>Page renamed; fixed stale hand-entered gear price in "Craft Gear" mode (showed 1 and computed with 1) — now always uses recipe cost.</li></ol>
          <p><strong>7. New "Gear Optimizer" Page</strong></p>
          <ol>
            <li>Pick a preset and it scans the whole market across professions × slots (tools / gear / charms / special equipment) at every enhancement level, ranking upgrades by value — cost, average gain, payback days.</li>
            <li>Baselines average the top-N most profitable items per profession (adjustable); charms are compared by experience; hover the value column for the formula.</li>
          </ol>
          <p><strong>8. Dashboard</strong></p>
          <ol><li>Removed the dashboard "Compare" feature (kept in Decompose / Enhance-Decompose / Inherit tools).</li></ol>
        </template>
      </div>
    </details>

    <hr>
    <details open>
      <summary style="cursor:pointer;font-weight:bold;font-size:18px;margin:16px 0 8px">
        v2.6.0 — 2026-08-30
      </summary>
      <div style="padding-left:16px">
        <!-- ================== v2.6.0 ================== -->
        <template v-if="locale !== 'en'">
          <p><strong>一、新增「超级炼金」页</strong></p>
          <ol>
            <li>全物品整链排行：分解/转化/点金自由组合，只保留比直卖划算的链。智能/最长链双模式。</li>
            <li>「查看」三列详情：起始→中间产物→卖出（单价与每小时利润）。</li>
            <li>炼金经验修正：失败也给10%经验；点金收益修复。</li>
          </ol>
          <p><strong>二、预设优化</strong></p>
          <ol>
            <li>战斗房等级（7间合计）；一键导入写入当前预设。</li>
          </ol>
          <p><strong>三、显示行列自定义</strong></p>
          <ol>
            <li>列设置齿轮+拖拽排序；产出筛选；更多排序列。</li>
          </ol>
          <p><strong>四、其他更新</strong></p>
          <ol>
            <li>稀有发现开关（四页）；催化剂价格独立设置；白板无挂单装备回退自制成本。</li>
          </ol>
          <p><strong>五、修复</strong></p>
          <ol>
            <li>强化分解不卡死；切预设刷新；经验排序；手机滚动。</li>
          </ol>
          <p><strong>六、感谢</strong></p>
          <p>🎉 henxiayu（微信 ¥20）、包子（微信 ¥10）、Joey（智谱会员）</p>
        </template>
        <template v-else>
          <p><strong>1. New "Super Alchemy" Page</strong></p>
          <ol><li>Full-item chain ranking; Smart/Longest modes; 3-column detail view; exp & coinify fixes.</li></ol>
          <p><strong>2. Preset Improvements</strong></p>
          <ol><li>Combat house; import to current preset.</li></ol>
          <p><strong>3. Custom Display & Columns</strong></p>
          <ol><li>Column settings with drag; output filter; more sorting.</li></ol>
          <p><strong>4. Others</strong></p>
          <ol><li>Rare find toggle; catalyst price; craft cost fallback.</li></ol>
          <p><strong>5. Fixes</strong></p>
          <ol><li>No more freezing; preset refresh; exp sorting; mobile scroll.</li></ol>
          <p><strong>6. Donations</strong></p>
          <p>🎉 henxiayu / 包子 / Joey</p>
        </template>
      </div>
    </details>

    <hr>

    <details>
      <summary style="cursor:pointer;font-weight:bold;font-size:18px;margin:16px 0 8px">
        v2.5.0 — 2026-08-16
      </summary>
      <div style="padding-left:16px">
        <!-- ================== v2.5.0 ================== -->
        <template v-if="locale !== 'en'">
          <p><strong>一、配装对比重做</strong></p>
          <ol><li>修复数值不显示；新增利润百分比；全量并集行。</li></ol>
          <p><strong>二、新增「炼金路径」页</strong></p>
          <ol><li>物品多选+分类筛选+自定义组；催化剂图标；买卖价切换。</li></ol>
          <p><strong>三、预设弹窗改造</strong></p>
          <ol><li>特殊装备图标行+强化等级角标。</li></ol>
          <p><strong>四、移动端适配</strong></p>
          <ol><li>全站滚动条统一；手机侧栏修复。</li></ol>
        </template>
        <template v-else>
          <p><strong>1. Compare Rework</strong></p>
          <ol><li>Fixed missing numbers; profit percentage; full union rows.</li></ol>
          <p><strong>2. New "Alchemy Path" Page</strong></p>
          <ol><li>Multi-select grid; catalyst icons; buy/sell switch.</li></ol>
          <p><strong>3. Preset Dialog</strong></p>
          <ol><li>Icon rows with enhance badges.</li></ol>
          <p><strong>4. Mobile</strong></p>
          <ol><li>Scrollbar unify; sidebar fix.</li></ol>
        </template>
      </div>
    </details>

    <hr>

    <details>
      <summary style="cursor:pointer;font-weight:bold;font-size:18px;margin:16px 0 8px">
        v2.4.0 — 2026-08-13
      </summary>
      <div style="padding-left:16px">
        <!-- ================== v2.4.0 ================== -->
        <template v-if="locale !== 'en'">
          <p><strong>一、市场税率调整</strong></p>
          <ol><li>市场卖出税率由 2% 调整为 5%（税后因子 0.98 → 0.95）。</li></ol>
          <p><strong>二、强化页面 UI 调整</strong></p>
          <ol><li>税率锁定 5%；溢价率绑定修复；价格档位细化。</li></ol>
        </template>
        <template v-else>
          <p><strong>1. Market Tax Adjustment</strong></p>
          <ol><li>Tax rate changed from 2% to 5%.</li></ol>
          <p><strong>2. Enhancement UI</strong></p>
          <ol><li>Tax locked to 5%; premium rate fix; price tier refinement.</li></ol>
        </template>
      </div>
    </details>

    <hr>

    <details>
      <summary style="cursor:pointer;font-weight:bold;font-size:18px;margin:16px 0 8px">
        v2.3.0 — 2026-08-08
      </summary>
      <div style="padding-left:16px">
        <!-- ================== v2.3.0 ================== -->
        <template v-if="locale !== 'en'">
          <p><strong>一、哞卡社区 Buff</strong></p>
          <ol><li>预设配置新增「哞卡」社区 Buff。</li></ol>
          <p><strong>二、数据导出插件同步</strong></p>
          <ol><li>导出脚本已适配哞卡数据。</li></ol>
          <p><strong>三、脚本未安装通知</strong></p>
          <ol><li>未安装导出脚本时弹出下载指引。</li></ol>
        </template>
        <template v-else>
          <p><strong>1. Moo Card Community Buff</strong></p>
          <ol><li>New moo card buff in preset.</li></ol>
          <p><strong>2. Exporter Sync</strong></p>
          <ol><li>Script now includes moo card data.</li></ol>
          <p><strong>3. Not Installed Notification</strong></p>
          <ol><li>Download guide when script missing.</li></ol>
        </template>
      </div>
    </details>

    <hr>

    <details>
      <summary style="cursor:pointer;font-weight:bold;font-size:18px;margin:16px 0 8px">
        v2.2.3 — 2026-08-08
      </summary>
      <div style="padding-left:16px">
        <!-- ================== v2.2.3 ================== -->
        <template v-if="locale !== 'en'">
          <p><strong>一、哞卡社区 Buff</strong></p>
          <ol>
            <li>预设配置新增「哞卡（Moo Card）」社区 Buff，排在首位。</li>
          </ol>

          <p><strong>二、数据导出插件同步</strong></p>
          <ol>
            <li>导出脚本已适配哞卡数据，一键导入即可带哞卡等级。</li>
            <li>安装/更新脚本后刷新页面生效。</li>
          </ol>

          <p><strong>三、脚本未安装通知</strong></p>
          <ol>
            <li>未杀安装导出脚本时，点击「一键导入」弹出下载指引，含直接下载和 GreasyFork 链接。</li>
          </ol>

          <p><strong>四、经验排序</strong></p>
          <ol>
            <li>首页经验/h列新增排序（降序/升序）。</li>
            <li>打野工具经验/h列同步支持排序。</li>
          </ol>
        </template>
        <template v-else>
          <p><strong>1. Moo Card Community Buff</strong></p>
          <ol>
            <li>New "Moo Card" community buff added to preset configuration, listed first.</li>
          </ol>

          <p><strong>2. Data Exporter Plugin Sync</strong></p>
          <ol>
            <li>Exporter script now includes moo card data for one-click import.</li>
            <li>Install/update the script and refresh to take effect.</li>
          </ol>

          <p><strong>3. Script Not Installed Notification</strong></p>
          <ol>
            <li>When clicking "One-Click Import" without the exporter script, a download guide pops up.</li>
          </ol>

          <p><strong>4. Experience Sorting</strong></p>
          <ol>
            <li>Dashboard exp/h column now supports sorting (descending/ascending).</li>
            <li>Jungle tool exp/h column also supports sorting.</li>
          </ol>
        </template>
      </div>
    </details>

    <hr>

    <details>
      <summary style="cursor:pointer;font-weight:bold;font-size:18px;margin:16px 0 8px">
        v2.2.2 — 2026-07-16
      </summary>
      <div style="padding-left:16px">
        <!-- ==================== v2.2.2 ==================== -->
        <template v-if="locale !== 'en'">
          <p><strong>一、纯净火车修复</strong></p>
          <ol>
            <li>锻造补全制造链木材前缀：锤子、枪正常显示，不再被纯净火车误过滤。</li>
            <li>纯净火车自动排除非材质链装备：护符、探照灯、火把、斗篷/披风。</li>
            <li>制造基础材质修正："木板"→"原木"，匹配游戏实际原料名。</li>
          </ol>

          <p><strong>二、超级强化分解性能优化</strong></p>
          <ol>
            <li>计算结果持久化到本地存储，带市场数据时间戳校验。</li>
            <li>同一批市场数据下打开页面秒开，不再每次重算数百万次循环。</li>
          </ol>

          <p><strong>三、一键导入</strong></p>
          <ol>
            <li>仪表盘新增"一键导入"按钮，从 Tampermonkey 脚本或剪贴板直接导入数据。</li>
            <li>旧的"快速导入数据"按钮已移除，功能整合到顶部按钮栏。</li>
          </ol>
          <p><strong>四、使用教程</strong></p>
          <ol>
            <li>安装脚本（文末链接）→ 刷新利润网和 MilkyWay Idle → 点击"一键导入"即可。</li>
          </ol>
          <p>📥 <a href="https://home.greasyfork.org.cn/zh-hans/info#/zh-CN/scripts/587094/detail" target="_blank" style="color:#409eff">安装脚本</a></p>
        </template>
        <template v-else>
          <p><strong>1. Pure Train Fixes</strong></p>
          <ol>
            <li>Smithing now collects crafting wood prefixes: hammers and spears display correctly in Pure Train mode.</li>
            <li>Pure Train auto-excludes non-chain gear: charms, beacons, torches, capes/shrouds/cloaks.</li>
            <li>Crafting base material corrected: "Plank" → "Log" to match actual in-game ingredient names.</li>
          </ol>

          <p><strong>2. Super Enhance + Decompose Performance</strong></p>
          <ol>
            <li>Results cached to localStorage with market data timestamp validation.</li>
            <li>Instant page load when market data is unchanged; heavy computation only runs on data refresh.</li>
          </ol>

          <p><strong>3. One-Click Import</strong></p>
          <ol>
            <li>New "一键导入" button on dashboard: imports from Tampermonkey script or clipboard.</li>
            <li>Old "Quick Import" button removed; functionality integrated into top action bar.</li>
          </ol>
          <p><strong>4. How to Use</strong></p>
          <ol>
            <li>Install script (link below) → Refresh Milkonomy + MilkyWay Idle → Click "一键导入".</li>
          </ol>
          <p>📥 <a href="https://home.greasyfork.org.cn/zh-hans/info#/zh-CN/scripts/587094/detail" target="_blank" style="color:#409eff">Import Script</a></p>
        </template>

        <hr>
      </div>
    </details>

    <hr>

    <details>
      <summary style="cursor:pointer;font-weight:bold;font-size:18px;margin:16px 0 8px">
        v2.2.1 — 2026-07-16
      </summary>
      <div style="padding-left:16px">
        <!-- ==================== v2.2.1 ==================== -->
        <template v-if="locale !== 'en'">
          <p><strong>一、利润网修复</strong></p>
          <ol>
            <li>排行榜缓存修复：切换买/卖价后排行榜价格不再锁死。此前缓存未区分价格模式，切换后仍返回旧数据。</li>
            <li>丛林/打野缓存修复：同上，切换买/卖价后丛林和超级打野页面价格正确刷新。</li>
            <li>制造纯火车修复：开启纯净火车并选择起始材质后不再空白。修复了起始材质过滤只检查链路第一步的 bug。</li>
            <li>制造纯火车护符排除：纯净火车模式下自动排除护符，不再混入非材质链产物。</li>
            <li>「排除装备」功能完善：排除装备时保留多步制作链条，只隐藏单步制造装备项。</li>
          </ol>

          <p><strong>二、材质链改进</strong></p>
          <ol>
            <li>裁缝档位补全：皮革链新增 Lv90，布料链新增 Lv85。</li>
            <li>「全部」模式上限提升：75→95，现在可看到高端档位。</li>
            <li>纯净火车提示文字修正：「黄油、树枝、毛线」→「精通之油、洞察之枝、专精之线」。</li>
          </ol>

          <p><strong>三、商店价格</strong></p>
          <ol>
            <li>新增商店固定售价硬编码兜底（38 个物品），覆盖基础工具/武器（5,000 金币）和实习护符（250,000 金币）。</li>
          </ol>

          <p><strong>四、快速导入数据脚本教程</strong></p>
          <ol>
            <li>左侧栏新增图文教程页面，从脚本安装到数据导入细致教学。</li>
          </ol>

          <p><strong>五、导出脚本更新</strong></p>
          <ol>
            <li>茶叶自动导出：读取每个技能当前喝的茶，茶槽里有就导出，不跳过已过期茶叶。</li>
            <li>修复神龛：读取个人等级而非公会等级。</li>
            <li>房屋等级修正：当没修建房屋时会设置成0级，而非四级。</li>
          </ol>
        </template>
        <template v-else>
          <p><strong>1. Profit Board Fixes</strong></p>
          <ol>
            <li>Leaderboard cache fix: switching buy/sell price mode no longer locks prices. Previously the cache did not differentiate price modes.</li>
            <li>Jungle/Hunting cache fix: same as above, jungle and super hunting pages now refresh prices correctly.</li>
            <li>Crafting Pure Train fix: no longer shows blank after enabling Pure Train with a starting material. Fixed a bug where tier filtering only checked the first step of the chain.</li>
            <li>Crafting charm exclusion: charms are now auto-excluded in Pure Train mode.</li>
            <li>Exclude Gear improved: multi-step crafting chains are preserved when excluding gear; only single-step crafted items are hidden.</li>
          </ol>

          <p><strong>2. Material Chain Improvements</strong></p>
          <ol>
            <li>Tailoring tiers: Leather chain now has Lv90; Cloth chain now has Lv85.</li>
            <li>"All" mode cap raised: 75 → 95, high-end tiers are now visible.</li>
            <li>Pure Train hint text corrected: "Butter, Branch, Yarn" → "Oil of Mastery, Branch of Insight, Thread of Focus".</li>
          </ol>

          <p><strong>3. Shop Prices</strong></p>
          <ol>
            <li>Added hardcoded shop prices as fallback (38 items), covering basic tools/weapons (5,000 gold) and Apprentice Charm (250,000 gold).</li>
          </ol>

          <p><strong>4. Quick Import Tutorial</strong></p>
          <ol>
            <li>New tutorial page in sidebar with step-by-step guide from script installation to data import.</li>
          </ol>

          <p><strong>5. Export Script Updates</strong></p>
          <ol>
            <li>Tea auto-export: reads each skill's active tea; exports tea from slots without skipping expired teas.</li>
            <li>Shrine fix: reads personal shrine level instead of guild level.</li>
            <li>House level fix: sets to level 0 when no house is built, instead of level 4.</li>
          </ol>
        </template>

        <hr>
      </div>
    </details>

    <hr>

    <!-- ==================== v2.2.0 ==================== -->
    <details>
      <summary style="cursor:pointer;font-weight:bold;font-size:18px;margin:16px 0 8px">
        {{ locale === 'en' ? 'v2.2.0 — 2026-07-15' : 'v2.2.0 — 2026-07-15' }}
      </summary>
      <div style="padding-left:16px">
        <template v-if="locale !== 'en'">
          <p><strong>一、一键导入数据脚本</strong></p>
          <ol>
            <li>映射修复：护符、背部、身体、腿部及房屋的导入映射已修复，各部位装备均可正确录入。</li>
            <li>批量提取：仓库内高品质装备、身体、腿部、护符支持一次性全量导出，无需逐件操作。</li>
            <li>生活技能提取：适配一键提取生活等级脚本，无需手动逐项录入。</li>
          </ol>
          <p>一键导入脚本：<a href="https://home.greasyfork.org.cn/zh-hans/info#/zh-CN/scripts/587094/detail" target="_blank" style="color:#409eff">安装脚本</a></p>

          <p><strong>二、利润网</strong></p>
          <ol>
            <li>纯净火车：锻造、制造、裁缝新增开关，开启后仅保留基础材料制造链路，战斗掉落及精通之油、洞察之枝、专精之线不纳入计算。</li>
            <li>材质链区分：裁缝支持全部、布料、皮革三种模式独立切换，档位筛选仅在所选材质范围内生效。</li>
            <li>神龛导入：新增神龛数据导入与利润计算支持，补齐原版利润网的缺失模块。</li>
            <li>逐级制作：多步制作链路新增起始材质与终点档位设置按钮，支持自定义链条起止点。</li>
            <li>预设对比：支持同时加载两套预设方案，直观对比不同配置下的利润差异。</li>
            <li>加载优化：页面改为先渲染后加载数据，首次打开不再长时间白屏。</li>
            <li>档位修正：布料档位名称由 "辐光" 更正为 "光辉"。</li>
            <li>版本公告：每版本首次访问弹出更新说明，关闭后本版不再重复显示。</li>
          </ol>

          <p><strong>三、社区功能</strong></p>
          <ol>
            <li>建议反馈：新增反馈页面，支持提交 Bug 报告和功能建议，数据直达维护者。</li>
            <li>中英双语：打赏页面和反馈页面全面支持中英文切换，海外玩家也能用。</li>
            <li>新赞助者：感谢 Laulau01（¥28.88）和 Blue（¥30）的支持！</li>
          </ol>
          <p style="color:#e6a23c">
            ⚠ 请在打赏时留下您的游戏昵称，这很重要！！
          </p>
          <p style="color:#e6a23c">
            ⚠ 今天打赏的微信名"空"的朋友请来找我认领游戏名称，我暂且将您命名为 Blue。
          </p>
        </template>
        <template v-else>
          <p><strong>1. One-Click Import Script</strong></p>
          <ol>
            <li>Mapping fixes: charm, back, body, legs, and house import mappings fixed; all equipment slots now import correctly.</li>
            <li>Batch export: high-quality gear, body, legs, and charms in warehouse can be exported in one click.</li>
            <li>Life skill export: one-click life skill level extraction via script; no manual entry needed.</li>
          </ol>
          <p>Import Script: <a href="https://home.greasyfork.org.cn/zh-hans/info#/zh-CN/scripts/587094/detail" target="_blank" style="color:#409eff">Import Script</a></p>

          <p><strong>2. Profit Board</strong></p>
          <ol>
            <li>Pure Train: added toggle for Smithing, Crafting, and Tailoring. When enabled, only base material crafting chains are shown; combat drops and Oils/Branches/Threads are excluded from calculations.</li>
            <li>Material chain separation: Tailoring supports All, Cloth, and Leather modes with independent switching; tier filtering applies only within the selected material type.</li>
            <li>Shrine import: added shrine data import and profit calculation support, filling a gap from the original profit board.</li>
            <li>Step-by-step crafting: multi-step chains now have start material and end tier selection buttons for custom chain ranges.</li>
            <li>Preset comparison: load two preset configurations side by side to compare profit differences visually.</li>
            <li>Loading optimization: pages now render first then load data; no more long white screens on first open.</li>
            <li>Tier name fix: Cloth tier "辐光" corrected to "光辉".</li>
            <li>Version announcement: update notes pop up on first visit per version; dismissed after closing.</li>
          </ol>

          <p><strong>3. Community</strong></p>
          <ol>
            <li>Feedback: new feedback page for submitting bug reports and feature suggestions, delivered directly to the maintainer.</li>
            <li>Bilingual: donation and feedback pages now fully support Chinese/English switching for international players.</li>
            <li>New sponsors: thanks to Laulau01 (¥28.88) and Blue (¥30) for your support!</li>
          </ol>
          <p style="color:#e6a23c">
            ⚠ Please include your in-game nickname when donating — this is important!
          </p>
          <p style="color:#e6a23c">
            ⚠ The WeChat donor named "空" — please contact me to claim your in-game name. I've temporarily named you Blue.
          </p>
        </template>
      </div>
    </details>

    <hr>

    <!-- ==================== v2.1.0 ==================== -->
    <details>
      <summary style="cursor:pointer;font-weight:bold;font-size:18px;margin:16px 0 8px">
        v2.1.0 — 2026-07-15
      </summary>
      <div style="padding-left:16px">
        <template v-if="locale !== 'en'">
          <p><strong>1. 神龛数据</strong></p>
          <p>导入生活数据时自动识别公会神龛等级，支持五种神龛：力量、节奏、精神、稀有、学者。数据来源于游戏内公会建筑等级，导出脚本自动提取，导入时自动映射填入。</p>
          <p><strong>2. 导入升级</strong></p>
          <p>导入对话框从简单文本框改为完整交互界面。粘贴 JSON 数据后，勾选「数据升级」并通过下拉框选择目标预设，即可一键合并。界面新增提示图标，悬停显示功能说明。</p>
          <p><strong>3. 数据合并</strong></p>
          <p>勾选「数据升级」后导入数据与选中预设自动对比取优。合并规则：装备、技能、房子、神龛取两者最高等级，社区 Buff 使用最新导入数据，预设颜色与封印保持不变。不勾选则按原有逻辑创建新预设。</p>
          <p><strong>4. 修复</strong></p>
          <ul>
            <li>加号按钮在超过 5 个预设后不再消失。</li>
          </ul>
          <p><strong>5. 导出脚本 v1.2.0</strong></p>
          <p><a href="https://home.greasyfork.org.cn/zh-hans/info#/zh-CN/scripts/587094/detail" target="_blank">Milkonomy Data Exporter</a></p>
          <ul>
            <li>根据游戏域名自动适配中英文界面。</li>
            <li>新增神龛数据导出。</li>
          </ul>
        </template>
        <template v-else>
          <p><strong>1. Shrine Data</strong></p>
          <p>Shrine levels are now auto-detected when importing life data, supporting five shrines: Power, Rhythm, Spirit, Rarity, Scholar. Data comes from in-game guild building levels, auto-extracted by the export script and mapped on import.</p>
          <p><strong>2. Import Upgrade</strong></p>
          <p>Import dialog upgraded from a simple text box to a full interactive interface. Paste JSON data, check "Data Upgrade", select a target preset from the dropdown, and merge in one click. Tooltip icons added for feature explanations on hover.</p>
          <p><strong>3. Data Merge</strong></p>
          <p>When "Data Upgrade" is checked, imported data is auto-compared with the selected preset, keeping the best values. Merge rules: equipment, skills, house, and shrine take the highest level from either source; community buffs use the latest import data; preset color and seal remain unchanged. Unchecked creates a new preset as before.</p>
          <p><strong>4. Fixes</strong></p>
          <ul>
            <li>The "+" button no longer disappears when exceeding 5 presets.</li>
          </ul>
          <p><strong>5. Export Script v1.2.0</strong></p>
          <p><a href="https://home.greasyfork.org.cn/zh-hans/info#/zh-CN/scripts/587094/detail" target="_blank">Milkonomy Data Exporter</a></p>
          <ul>
            <li>Auto-adapts UI language (Chinese/English) based on game domain.</li>
            <li>Added shrine data export.</li>
          </ul>
        </template>
      </div>
    </details>

    <hr>

    <!-- ==================== v2.0.0 ==================== -->
    <details>
      <summary style="cursor:pointer;font-weight:bold;font-size:18px;margin:16px 0 8px">
        v2.0.0 — 2026-07-14
      </summary>
      <div style="padding-left:16px">
        <template v-if="locale !== 'en'">
          <ul>
            <li>生活数据一键导入（技能、装备、房子、社区 Buff、成就）</li>
            <li>独立油猴导出脚本</li>
            <li>9 个利润页面全部支持预设对比</li>
            <li>商店物品标注来源</li>
          </ul>
        </template>
        <template v-else>
          <ul>
            <li>One-click life data import (skills, equipment, house, community buffs, achievements)</li>
            <li>Standalone Tampermonkey export script</li>
            <li>All 9 profit pages support preset comparison</li>
            <li>Shop items labeled with source</li>
          </ul>
        </template>
      </div>
    </details>
  </div>
</template>

<style scoped>
.changelog-page {
  max-width: 720px;
  margin: 0 auto;
  padding: 24px;
  line-height: 1.8;
  color: var(--el-text-color-primary);
}
.changelog-page h2 {
  font-size: 20px;
  margin: 24px 0 12px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--el-border-color);
}
.changelog-page p {
  font-size: 14px;
  color: var(--el-text-color-regular);
}
.changelog-page li {
  font-size: 14px;
  color: var(--el-text-color-regular);
  margin: 4px 0;
}
.changelog-page a {
  color: var(--el-color-primary);
}
.changelog-page hr {
  margin: 24px 0;
  border: none;
  border-top: 1px solid var(--el-border-color);
}
</style>
