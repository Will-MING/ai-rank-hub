# AI 智榜 · PrismRank（`ai-rank-hub`）产品需求文档（PRD）

- **产品名称**：AI 智榜 · PrismRank（项目代号 `ai-rank-hub`）
- **文档版本**：`1.0.0`
- **对应契约**：[`SCHEMA.md`](./SCHEMA.md) | [`rankings.d.ts`](./rankings.d.ts) | [`ALGORITHM.md`](./ALGORITHM.md)
- **部署成本**：**$0 / 月**（GitHub Actions 定时采集构建 + GitHub Pages / Cloudflare Pages 静态托管，零后端、零数据库）

---

## 1. 产品定位与设计原则

### 1.1 定位与目标用户

面向个人高频选型与公开社区分享的 **「可溯源、防刷榜、可自定义权重的 AI 大模型多维榜单聚合 App」**。解决三大行业痛点：
1. **单榜失真与刷榜**：单看 LMArena 或某个刷分基准容易被偏科/高价/残缺评测误导。
2. **嵌套重复计票与版本混乱**：多数聚合站把总榜和子榜混加、把动态 Min-Max 随新模型漂移、把不同 reasoning effort 混为一谈。
3. **只看能力不看成本与速度**：选型必须同时回答“多强、多贵、多快、中文行不行、代码 Agent 行不行”。

### 1.2 核心设计原则

1. **视觉气质**：现代科技风（类似 Linear / Vercel / Artificial Analysis 的克制高密度信息美学），支持 **暗色（默认）/ 亮色双主题**一键切换与跟随系统；**中文主界面，模型名称与指标原名保留英文**（如 `Claude Opus 4.5 (High)`、`TTFT`、`Terminal-Bench 4.1`）。
2. **透明可证**：每一分都可下钻至“5 能力桶贡献 → 收缩修正量 → 原始原子分 → 溯源链接”，绝不制造黑盒神榜。
3. **合规公开**：仅接入实测免反爬公开数据源与 CC BY 4.0 镜像，页脚与抽屉完整标注归因；公开 GitHub 仓库可复现构建。
4. **极致轻快**：首屏仅加载 `data/latest.json`（硬预算 `< 300 KB`，gzip 后约 `45 KB`），滑块实时重算耗时 `< 1 ms`，手机端“添加到主屏幕”即可获得原生级 PWA 体验。

### 1.3 接入数据源全景（6 大核心板块 + 1 可选 + 2 元数据底座）

| 板块 | `source_id` | 角色 | 核心产出 |
| --- | --- | --- | --- |
| 1. LMArena (Arena.ai) | `lmarena` | `core` | `text` 赛道 `overall`/`coding`/`math`/`chinese`；可选 `webdev`/`agent` |
| 2. Artificial Analysis | `artificial_analysis` | `core` | Intelligence Index v5.1.1、实测 `tok_s`、`ttft_s`、价格回退（CC BY 4.0） |
| 3. LiveBench 2.0 | `livebench` | `core` | 7 套抗污染细分分（`reasoning`/`math`/`coding`/`agentic_coding`/`data_analysis`/`language`/`if`）+ 评测均价 |
| 4. Terminal-Bench 4.1 | `terminal_bench` | `core` | 真实终端/代码 Agent 解决率 + 运行成本 |
| 5a. Epoch AI | `epoch_ai` | `core` | FrontierMath + 跨代标尺 `epoch_eci`（独立健康监控） |
| 5b. ARC Prize | `arc_prize` | `core` | ARC-AGI v2 & 可选 v3 纯 JSON 抽象推理（独立健康监控） |
| 6. OpenCompass (司南) | `opencompass` | `core` | 中文与国产模型生态分、推理速度回退、国产/开源标识 |
| 7. DesignArena | `design_arena` | `optional` | 前端网页/设计盲测 Elo（缺测不扣覆盖率） |
| 元数据底座 A | `models_dev` | `metadata` | Canonical ID、单价、上下文、`reasoning_options`、开源与发布日期 |
| 元数据底座 B | `openrouter` | `metadata` | 价格交叉核验、上下文长度与厂商 slug |

---

## 2. 信息架构与核心页面规格

### 2.1 全局壳层（App Shell）

- **顶部导航栏**（桌面单行紧凑，移动端精简标题 + 主题/分享按钮）：
  - 品牌标识：`AI 智榜 · PrismRank`
  - 一级视图切换（移动端置于底部固定 Tab 栏）：**总榜**（`main` / `preview` / `library` 三子页签）、**性价比图**（`pareto`）、**对比**（最多 4 模型）、**历史**（预留入口/v1.1 完整曲线）。
  - 工具按钮：权重配方分享（复制 URL）、暗/亮主题切换、算法方法论说明弹窗。
- **数据源健康与新鲜度状态栏**（Slim Status Strip，置于导航栏下方或页首右上）：
  - 汇总显示：快照日期 `snapshot_date`、模型统计（如 `主榜 68 · 预览 52 · 资料库 38`）、以及 **10 个源的状态胶囊指示灯**（🟢 `ok` / 🟡 `stale` / 🟠 `degraded` / 🔴 `error` / ⚪ `disabled`）。
  - 全部正常时折叠为简洁单行（`10/10 数据源正常 · 更新于 2 小时前`）；**一旦有任一 `core` 源出现 `stale` / `degraded` / `error`，自动展开黄色/红色轻提示条**并指明具体源名，避免用户误判分数冻结。
  - 点击状态栏打开「数据源健康与归因面板」，展示每个源的 `last_fetched_at`、`source_updated_at`、`record_count`、`stale_after_hours`、`license`、`attribution`、`homepage_url` 与 `last_error`。

---

### 2.2 权重控制台（预设 + 5 桶滑块 + URL 配方分享）

可置顶折叠条（桌面默认展开为轻巧横条，移动端折叠为「权重配方 · 均衡旗舰 ▾」抽屉按钮，避免挤占首屏表格高度）：

1. **5 套内置场景预设卡片**（点击即刻切换滑块、重算全榜、并同步更新 `default_sort` 与 URL）：

| 预设 `id` | 名称 | `human_pref` | `reasoning_math` | `coding_agent` | `chinese` | `composite_scale` | 默认排序 |
| --- | --- | :---: | :---: | :---: | :---: | :---: | --- |
| `balanced` | 均衡旗舰（默认） | 20% | 25% | 25% | 15% | 15% | `composite_score` |
| `coding_agent` | 编程与 Agent | 10% | 20% | 55% | 5% | 10% | `composite_score` |
| `reasoning_math` | 深度推理与数学 | 5% | 55% | 15% | 5% | 20% | `composite_score` |
| `chinese_daily` | 中文写作与日常 | 30% | 10% | 10% | 40% | 10% | `composite_score` |
| `value_pick` | 高性价比实战 | 20% | 20% | 30% | 15% | 15% | `value_utility` |

2. **5 桶自由权重滑块**：
   - 范围 `0`–`100`，拖动时**前端纯函数 `recomputeAll()` 实时重算**全量模型的 `composite_score`、`obs_weighted_mean`、`coverage`、`tier`、`rank`、`is_family_best`、`value_utility`、`is_pareto` 与 `waterfall`。
   - **视觉反馈**：同步显示当前归一化后的百分比（如拖出 `10/20/55/5/10` 合计非 100 时，实时标注“自动归一化至 100%”），并高亮标出因覆盖率不足而在当前权重下掉入 `preview` 的模型数量。
   - **极限单桶保护**：当仅 1–2 个桶权重大于 0 时，主榜门槛自动放宽至 `required_buckets = min(3, active_buckets)`，提示文案同步更新（“单桶视角：仅需命中该桶核心指标”）。
   - 提供「一键恢复默认」按钮。

3. **URL 配方分享协议（无后端状态同步）**：
   - 每次切换预设、滑块松手（防抖 `200ms`）、筛选或排序变更，使用 `history.replaceState` 同步 URL Query；点击「复制分享链接」拷贝完整 URL 并弹出 Toast。
   - 参数规范：
     - `?p=coding_agent`（匹配内置预设时使用短码；`balanced` 默认省略）
     - `?w=10,20,55,5,10`（自定义归一化权重，顺序严格对齐 `scoring.bucket_order` / `BucketOrder`）
     - `?tab=main|preview|library|pareto`
     - `?sort=composite_score|value_utility|blended_3to1_per_1m_usd|output_tok_per_s|ttft_s|epoch_eci|release_date|<bucket_id>|<metric_id>`
     - `?dir=desc|asc`
     - `?open=1`（仅开源权重）、`?cn=1`（仅国产模型）、`?reason=1|0`（仅推理/非推理）
     - `?expand=1`（展开全部 `effort` 档位）
     - `?maxp=5`（混合单价上限 USD/1M）
     - `?q=deepseek`（关键词检索）
     - `?compare=id1,id2`（最多 4 个 `eval_variant_id`）
     - `?detail=<eval_variant_id>`（直达某个模型的分数瀑布抽屉）

---

### 2.3 三层榜单视图（主榜 / 预览区 / 资料库）

严格遵守铁律 3 与铁律 4：

- **主榜（`main`）**：默认进入。仅展示满足 `coverage >= 0.60` 且 `covered_buckets >= required_buckets` 的模型，显示 1-based 名次与 `rank_delta_7d`（如 `▲2` / `▼1` / `NEW`）。
- **预览/待定区（`preview`）**：独立页签（灰显徽章，**名次列固定显示 `—` 不占主榜名次**）。展示 `0.25 <= coverage < 0.60` 或桶数不足的新发布/半测模型，并在行内明确展示缺少哪几个能力桶与收缩扣分 `shrinkage_delta`。
- **资料库（`library`）**：独立页签（`coverage < 0.25`）。默认展示 `latest.json` 内保留的近期资料库模型；当用户主动切入或搜索时，按需异步拉取 `data/archive.json` 合并检索（仅可搜索对比，不参与主榜排名）。

**三层 ID 折叠与展开交互（铁律 4）**：
- **默认折叠态**（`expand=0`）：每个 `family_id` 仅显示 **1 行**——即当前权重下 `is_family_best === true` 的最强档位（如 `Claude Opus 4.5 (High)`），模型名旁附带可点击小胶囊（如 `+2 档`）。
- **单家族展开**：点击 `+2 档` 胶囊，平滑展开该家族全部 `checkpoint_id` 与 `effort` 变体（缩进微底色子行，显示 `Non-Thinking` / `Low` / `Medium` / `High` / `XHigh` / `Max` 各自独立分数、价格与速度，绝不混并）。
- **全局一键展开**（`expand=1`）：顶部工具栏开关「展开全部档位」，一键铺开所有变体横向比拼（如直接比较 `GPT-5.2 (Low)` 与 `Claude Sonnet (High)` 的性价比差异）。

**筛选与搜索栏**：
- 模糊搜索（匹配 `display_name`、`family_name`、`provider_label`、`eval_variant_id`）
- 快捷标签胶囊：`全部`、`开源权重`、`国产模型`、`推理模型`、`帕累托前沿`
- 区间/高级筛选（桌面下拉Popover / 移动端半屏 Sheet）：厂商多选、混合单价上限（`≤ $0.5 / $2 / $5 / $15` 或自定义）、最小上下文（`≥ 128K / 200K / 1M`）、发布时间（近 30/90/180 天）。

**桌面主表格默认列（第一版全量纳入能力 + 单价 + 速度 + 标尺）**：
1. 固定首列：`#`（排名与 7 日变化）+ **模型**（英文原名 + 档位徽章 + 厂商/开源/国产微标 + 家族折叠胶囊）
2. **综合分 `composite_score`**（带横向迷你进度条 + 覆盖率微标如 `92%`）
3. **5 能力桶分**（`人类偏好` / `推理数学` / `编程 Agent` / `中文生态` / `综合标尺`；可热力色阶着淡底色，缺测显 `—`）
4. **跨代标尺 `epoch_eci`**（独立列，可排序，附带说明 Tooltip）
5. **价格 `blended_3to1`**（主显 `$10.00/M`，副行小字 `入$5 / 出$25`；免费档显 `免费` 徽章）
6. **速度 `tok/s` & `TTFT`**（主显 `88.4 tok/s`，副行小字 `TTFT 1.32s`）
7. **性价比 `U_m`**（`value_utility`；位于帕累托前沿的模型旁亮起钻石/星标徽章）
8. 操作：`[+对比]` 勾选框（最多 4 个）

*支持列显隐切换与按任意列（含单指标如 `terminal_bench_4`、`frontiermath`）升/降序排序。*

---

### 2.4 性价比帕累托散点图（`tab=pareto`）

第一版必做！帮助用户一眼定位“每个价位段的最强选择”：
- **坐标系**：
  - X 轴：**混合单价 `blended_3to1`（对数刻度 `log10`，单位 USD / 1M tokens）**，左便宜、右贵。
  - Y 轴：**当前权重下的综合分 `composite_score`（线性刻度）**，越往上越强。
  - *(v1.1 扩展：支持一键切换 Y 轴为任意单桶分，如“编程性价比”，或切换气泡大小为 `tok/s` 速度 / 上下文长度。)*
- **视觉编码**：
  - 商业 API 帕累托前沿模型高亮描边，并用**折线/阶梯线连接成帕累托前沿曲线**（左上方为黄金选型区）。
  - 颜色区分厂商或「闭源 / 开源 / 国产」分类模式切换。
  - `pricing.blended_3to1 === 0`（官方免费档）固定钉在最左侧 `≤$0.05` 虚线参考位，使用**空心星标**独立渲染，不干扰商业 API 前沿曲线（附注说明）。
  - 无价格的仅权重开源模型不入散点，图下方给出数量提示。
- **交互**：
  - 悬停 Tooltip 显示：模型名、当前分、混合单价（含输入/输出）、`tok/s`、`TTFT`、`U_m`、是否前沿。
  - 点击散点直接打开该模型的**分数瀑布拆解与来源溯源抽屉**。
  - 拖动权重滑块时，散点位置与前沿连线**实时动态重绘**。

---

### 2.5 分数瀑布拆解与来源溯源抽屉（Detail Waterfall Drawer）

点击榜单任意行或散点，从右侧滑出（移动端为底部全高 Sheet），支持 `?detail=<eval_variant_id>` 深链分享：

1. **头部摘要卡**：模型名、厂商、三层 ID 折叠展示（`family_id` / `checkpoint_id` / `eval_variant_id`，带一键复制）、发布日期、上下文、参数量（含 MoE 激活参数）、`reasoning_options`、开源/国产标签、同家族档位快切按钮组。
2. **核心指标四宫格**：`综合分`（标注 `main`/`preview`/`library` 徽章与当前名次）、`有效覆盖率 C_m`（含已覆盖桶数 `4/5` 与收缩强度 `α`）、`混合单价`（展开输入/输出/缓存/LB 单次均价/TB 单次均价）、`实测速度`（`tok/s` + `TTFT` + 来源）。
3. **分数瀑布图（Waterfall Chart，数学严格收口）**：
   - 视觉流程清晰展现：`观测加权均分 obs_weighted_mean`（5 桶 `obs_contribution` 叠加柱）→ 红色下行修正柱 `shrinkage_delta`（注明当前队列 `P35` 先验与 `α` 系数，弱模型若 `obs ≤ P35` 则显示 `0.00` 并附“未沾光”友好提示）→ 最终落点 **`composite_score`**。
4. **22 项原子指标明细与溯源表**（按 5 桶分组手风琴展开）：
   - 每行显示：指标名（带 `core` / `optional` 与 `复合源` 防重计票微标）、原始值 `raw`（含 95% 置信区间 `ci` 若有）、缩放分 `scaled`（Tooltip 显示 `dual_anchor` 40/85 锚点或 `robust_z_fallback` 提示）、桶内最终有效权重 `w`（含相关性折扣结果）、来源外链按钮（优先 `metric.ref`，回退对应 `sources[].homepage_url`）。
   - 缺测指标灰显列示于桶末（`未收录`），标注是否为 `optional`（`optional` 明确提示“不影响覆盖率”）。
5. **同家族档位对比小条 & 历史曲线占位/入口**（v1.0 若 `history/index.json` 少于 3 天快照，展示轻量空态提示“持续累计快照中，已记录 N 天”；达到 ≥3 天自动渲染趋势折线）。

---

### 2.6 多模型对比视图（Compare View）

- 支持从任意视图勾选 **2–4 个 `eval_variant_id`**（允许同家族不同档位对比，如 `Claude Opus 4.5 (Non-Thinking)` vs `(High)`！）。
- 包含：
  1. 底部悬浮对比栏（`已选 2/4` → `开始对比` / `清空`）。
  2. **5 能力桶雷达图**（重叠多边形，直观对比偏科形状）。
  3. **核心属性与性价比差值表**（综合分、覆盖率、价格、速度、`TTFT`、`epoch_eci`、`U_m`，每行自动绿色高亮最优值）。
  4. 22 项原子指标逐行对照（隐藏全部缺测行）。

---

### 2.7 移动端与 PWA 规范

| 维度 | 规格要求 |
| --- | --- |
| 断点设计 | `sm < 640px`（手机单列卡片 + 底部导航）、`md 640–1023px`（平板紧凑宽表）、`lg ≥ 1024px`（桌面全量宽表 + 侧边抽屉） |
| 移动端榜单形态 | **双行精简卡片流**（顶行：名次 + 模型名 + 档位 + 总分；底行：3 个高频指标标签 `价格` / `tok/s` / `U_m` + 迷你 5 桶条形微图），避免手机端横向狂拖大表格 |
| PWA 清单 | `manifest.webmanifest`：`display: "standalone"`、`theme_color` 随暗/亮双态、`192x192` / `512x512` / `maskable` 图标、iOS `apple-touch-icon` 与 `apple-mobile-web-app-capable` |
| Service Worker 缓存策略 | 构建静态资源（JS/CSS/字体/图标）→ **Cache-First**；`data/latest.json` → **Stale-While-Revalidate**（秒开缓存，后台静默更新并轻提示“已同步最新榜单，点击刷新”）；`archive.json` 与 `history/*.json` → **Network-First with Cache Fallback** |
| 离线体验 | 断网时展示顶部细条提示“当前为离线缓存视图 · 数据日期 YYYY-MM-DD”，滑块重算、筛选、帕累托图与抽屉全部可完全离线运行 |
| 性能与体积指标 | `latest.json` 未压缩 `< 300 KB`（gzip `< 55 KB`）；首屏 JS 初始包 gzip 目标 `< 180 KB`；Lighthouse Mobile Performance ≥ 90、PWA 达标、Accessibility ≥ 90 |

---

## 3. 版本范围切分：MVP v1.0 vs v1.1 渐进增强

### 3.1 MVP v1.0 必做项（首期上线验收清单）

1. **后端数据流水线（Python + GitHub Actions）**
   - 接入全部 10 个源适配器（`lmarena`, `artificial_analysis`, `livebench`, `terminal_bench`, `epoch_ai`, `arc_prize`, `opencompass`, `design_arena`, `models_dev`, `openrouter`）。
   - 完成 Tier 0–2 三层实体 ID 清洗框架与初版 `config/aliases.yaml`、`config/sources.yaml`、`config/anchors.json`（首轮实测后锁定 `dual_anchor` 数值一次）。
   - 完整实现 `ALGORITHM.md` Stage 0–7：40/85 双锚点 + 冷启动 Robust Z 兜底、Kish 相关性折扣 + `group_cap`、双向保守收缩、三层准入、`U_m` 与帕累托前沿。
   - CI 自动跑通单测 T01–T12（含前后端零漂移金丝雀校验 `max(|ts - py|) < 0.01` 与 `< 300 KB` 体积门禁），每日自动原子更新 `data/latest.json`、`data/history/YYYY-MM-DD.json`、`data/history/index.json`（以及按需 `data/archive.json`）。
2. **前端 Web App + PWA（React + TypeScript + Tailwind + ECharts/Recharts）**
   - 直接引入 [`rankings.d.ts`](./rankings.d.ts) 与同构纯函数 `scoring.ts`。
   - 主总榜 / 预览区 / 资料库三页签 + 按 `family_id` 默认折叠与单行/全局展开档位。
   - 5 套场景预设 + 5 桶滑块实时重算 + 完整 URL 配方读写与复制分享。
   - 基础筛选与关键词检索（开源/国产/推理/价格上限/帕累托）+ 单价、速度、`epoch_eci`、`U_m` 全列展示与动态排序。
   - 性价比帕累托散点图（对数横轴、商业前沿折线、免费档星标隔离、悬停与点击联动）。
   - 右侧/底部「分数瀑布拆解与来源溯源抽屉」（含 22 项指标下钻与外链）。
   - 数据源健康/陈旧状态栏与归因弹窗。
   - 暗/亮双主题切换 + 桌面/移动端双优适配 + 基础 PWA（可安装 + `latest.json` 离线缓存）。
   - `history/` 数据契约就绪，UI 预留「历史趋势」Tab 与抽屉迷你趋势区占位。

### 3.2 v1.1 渐进增强项（上线稳定后迭代）

1. **完整历史排名与分数变化曲线**：
   - 基于累计 ≥ 14–30 天的 `data/history/*.json`，提供多模型排名走势折线图、桶分演化图、以及 `scoring_version` / `anchors_version` 变更处的垂直分割虚线标记。
2. **多模型深度对比页完善**：
   - 5 桶雷达图 + 逐指标差值表 + 支持分享对比链接 `?compare=` + 导出对比长图 PNG。
3. **帕累托散点图高级模式**：
   - 动态切换 Y 轴为任意单桶分（如“编程 Agent 性价比”）、气泡尺寸映射 `tok/s` 或上下文、以及用户可调弹性滑块 $\beta \in [4, 20]$。
4. **半自动别名治理与监控通知**：
   - GitHub Actions 定期汇总 `reports/unmatched_aliases.json` 生成 PR 草案供一键审核晋升 Tier 0；源连续 `error` 超 48h 时自动发 Issue 提醒。
5. **个人收藏与本地备注**：
   - 基于 `localStorage` 的星标关注列表与自定义权重配方保存（零后端，可导出 JSON 备份）。
6. **可选多语言切换（中/英）与键盘快捷指令面板（`⌘K` / `Ctrl+K`）**：
   - 极速跳转模型抽屉、切换预设、过滤开源/国产模型。
7. **数据切片懒加载**：
   - 若未来活跃模型与详尽来源注记突破 250 KB，支持按家族懒加载 `data/details/{family_id}.json` 进一步瘦身首屏。

---

## 4. 投喂 AI Studio Build（AIS Build）协作建议

为确保首轮生成的前端代码质量高且零契约漂移，建议按以下顺序投喂：
1. **必喂上下文**：[`rankings.d.ts`](./rankings.d.ts) + 本文 `PRD.md` 第 2 节 + [`ALGORITHM.md`](./ALGORITHM.md) 第 7 节 `recomputeAll()` 代码块。
2. **Mock 数据约束**：要求 AIS Build 生成的 Mock 数据严格符合 `LatestRankingsPayload` 类型（覆盖 `main`/`preview`/`library`、含同家族多 `effort` 变体、含免费档 `is_free_tier: true` 与 `null` 价格/速度用例、含 1 个 `stale` 源演示告警态）。
3. **禁止事项**：明确要求**严禁自行改动 `recomputeAll()` 公式**、**严禁把不同 `effort` 合并**、**严禁对缺失值补 `0` 参与平均**、**严禁用动态 Min-Max 缩放**。
4. **联调替换**：前端生成完毕后，仅需把数据源从 Mock 切换为 `fetch('./data/latest.json')` 并跑通 T11 零漂移校验即可上线！
