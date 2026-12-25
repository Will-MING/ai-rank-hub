# AI 智榜 · PrismRank (`ai-rank-hub`)

[![Update PrismRank Rankings](https://github.com/Will-MING/ai-rank-hub/actions/workflows/update-rankings.yml/badge.svg)](https://github.com/Will-MING/ai-rank-hub/actions/workflows/update-rankings.yml)
[![Deploy PrismRank Pages](https://github.com/Will-MING/ai-rank-hub/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/Will-MING/ai-rank-hub/actions/workflows/deploy-pages.yml)

**多权威基准聚合、防重复计票、可实时重算权重的 AI 大模型综合榜单与性价比雷达** — 零后端、零 API Key、全链路 `$0` 静态托管。

*An open-source, multi-benchmark, anti-double-counting AI LLM leaderboard and price-performance radar with real-time client-side re-weighting — zero backend, zero API keys, `$0` static hosting.*

- **在线访问 / Live Site**: <https://will-ming.github.io/ai-rank-hub/>
- **技术规范 / Specs**: [PRD](./docs/PRD.md) · [Algorithm](./docs/ALGORITHM.md) · [Schema](./docs/SCHEMA.md) · [Source Contracts](./docs/SOURCE_CONTRACTS.md)

---

## ✨ 核心特性 / Core Features

- **5 套场景预设 + 毫秒级滑块重算 / Presets & Real-Time Re-Weighting**
  内置「均衡全能」「编程与 Agent」「推理与数学」「中文日常」「极致性价比」5 套预设；拖动任意 5 桶权重滑块，浏览器纯前端在毫秒内按同构算法实时重算全榜分数、三层准入、排名与帕累托前沿。
- **全维价格、速度与帕累托前沿 / Pricing, Speed & Value Pareto Frontier**
  整合输入价 / 输出价 / 3:1 混合均价（USD / 1M tokens）、实测输出吞吐（`tok/s`）与首字延迟（`TTFT`）、上下文长度、开源与国产标签，并计算对数性价比效用分 $U_m$ 与商业 API 帕累托前沿散点图。
- **可解释的分数瀑布拆解 / Explainable Score Breakdown**
  点击任意模型即可展开 5 桶贡献瀑布图、缺失收缩惩罚审计、21 项活跃细分指标（17 核心 + 4 可选）原始分与缩放分明细，并附带直达上游权威榜单的溯源链接。
- **每日全自动构建 + 离线 PWA / Daily Automation & Installable PWA**
  GitHub Actions 每日定时直拉 10 个免反爬公开源，通过严格单测与前后端同构零漂移门禁后自动提交并触发 GitHub Pages 部署；支持桌面与手机端「添加到主屏幕」以 PWA 独立运行。

---

## 🧭 四条算法与架构铁律 / The 4 Iron Laws

PrismRank 的核心引擎围绕以下四条不可违背的统计与工程铁律设计（完整数学推导见 [`docs/ALGORITHM.md`](./docs/ALGORITHM.md)）：

| 铁律 / Iron Law | 核心机制 / Mechanism | 解决的问题 / Problem Solved |
| :--- | :--- | :--- |
| **1. 五桶防嵌套重复计票**<br>*5-Bucket Anti-Double-Counting* | 划分 `Human Preference (20%)`、`Reasoning & Math (25%)`、`Coding & Agent (25%)`、`Chinese Ecosystem (15%)`、`Composite & Scale (15%)` 5 大能力桶；复合指数（AA Intelligence Index、Epoch ECI）严格隔离在 15% 桶内（AA 与 Terminal-Bench 间接重叠上界 ≤ `0.975%`）；同相关组指标按 Spearman 相关性实施 Kish 软折扣并受迭代注水 `group_cap` 约束。 | 避免复合榜内嵌子榜导致同一能力被重复计票 2–3 次。 |
| **2. 版本冻结 40/85 双锚点**<br>*Frozen 40/85 Dual-Anchor Scaling* | 每项指标将冻结参考锚点 $(a_j^{(40)}, a_j^{(85)})$ 线性映射至 `40` 与 `85` 分，**顶部不封顶**（前沿突破模型可自然超过 `85`/`100`）、底部硬截断 $\ge 0$；冷启动新指标采用与 40/85 几何同尺度的 Robust Z-score（`62.5 ± 15·z`）。每日 CI **绝不**运行 `--calibrate`。 | 彻底消灭动态 Min-Max 缩放导致的「新模型发布改写历史旧分」污染。 |
| **3. 三层准入与双向保守收缩**<br>*Three-Tier Admission & Conservative Shrinkage* | 模型分层为 `main`（有效覆盖率 ≥ `60%` 且 ≥ `3` 桶达标）、`preview`（≥ `25%`）与 `library`（自动归档至 `archive.json`，保障 `latest.json < 300 KB`）；缺失覆盖向 $\mu_0(m) = \min(P_{35}, \bar{S}_m^{\text{obs}})$ 收缩，自适应系数 $\alpha(C_m) = \text{clip}(1 - C_m, 0.15, 0.75)$。 | 杜绝「只测 1–2 个高分榜就空降榜首」的刷榜行为，同时防止弱模型借先验免费抬分。 |
| **4. 三层 ID 与前后端零漂移**<br>*3-Tier ID & Zero-Drift Isomorphism* | 严格区分 `family_id` / `checkpoint_id` / `eval_variant_id`，隔离不同思考档位（`::max`、`::xhigh`、`::high`、`::medium`、`::low`、`::non-thinking`）及跨站同名冲突；Python 构建引擎与前端 TS `recomputeAll()` 执行 IEEE-754 float64 同构公式，CI 强校验误差 `< 0.01`（实测序列化量化漂移 `0.005`，纯公式误差 `< 0.001`）。 | 避免高低思考档位混算，保证页面默认权重与离线构建结果精确一致。 |

---

## 📡 10 个免 API Key 公开数据源 / 10 Zero-API-Key Data Sources

所有 10 个数据源（7 个核心基准 + 1 个可选前端审美基准 + 2 个元数据底座）均通过公开直链采集，**无需任何 API Key 或登录态**，且内置 `.cache/raw` 快照降级与骤降保护（单源条目骤降 > 20% 时自动沿用健康快照并标记 `degraded`/`stale`）：

| # | 数据源 / Source | 分类 / Tier | 采集指标与用途 / Metrics & Coverage | 协议 / License | 官网 / Homepage |
| :-: | :--- | :---: | :--- | :--- | :--- |
| 1 | **LMArena (Arena.ai)** (`lmarena`) | `core` | Overall / Coding / Math / Chinese / WebDev / Agent Elo（HF Parquet） | Public Dataset | [lmarena.ai](https://lmarena.ai/leaderboard) |
| 2 | **Artificial Analysis** (`artificial_analysis`) | `core` | AA Intelligence Index v5.1.1、实测吞吐 `tok/s` 与 `TTFT` | CC BY 4.0 | [artificialanalysis.ai](https://artificialanalysis.ai) |
| 3 | **LiveBench 2.0** (`livebench`) | `core` | Reasoning / Coding / Agentic Coding / Data Analysis / Design / Research | Public Benchmark | [livebench.ai](https://livebench.ai) |
| 4 | **Terminal-Bench 4.1** (`terminal_bench`) | `core` | 真实终端与 Agentic 工程任务（`tbench.ai` + GitHub sparse 同步） | Public Repository | [tbench.ai](https://www.tbench.ai/) |
| 5 | **Epoch AI** (`epoch_ai`) | `core` | FrontierMath 高难数学与 Epoch Capabilities Index (ECI) | CC BY 4.0 | [epoch.ai](https://epoch.ai/benchmarks) |
| 6 | **ARC Prize** (`arc_prize`) | `core` | ARC-AGI v2 & v3 抽象泛化（严格过滤 Provider Adapter） | Public Leaderboard | [arcprize.org](https://arcprize.org/leaderboard) |
| 7 | **OpenCompass 司南** (`opencompass`) | `core` | 中文综合与中文推理测评 | Public Leaderboard | [rank.opencompass.org.cn](https://rank.opencompass.org.cn) |
| 8 | **DesignArena** (`design_arena`) | `optional` | 前端与网页审美盲测 Elo（可选指标，零覆盖率惩罚） | Public Leaderboard | [designarena.ai](https://www.designarena.ai) |
| 9 | **models.dev** (`models_dev`) | `metadata` | 权威模型规格、API 价格、上下文窗口与思考档位注册表 | Public Registry | [models.dev](https://models.dev) |
| 10 | **OpenRouter** (`openrouter`) | `metadata` | `/api/v1/models` 公开定价、上下文与容灾元数据底座 | Public API | [openrouter.ai](https://openrouter.ai/models) |

---

## 🗂️ 仓库结构 / Repository Structure

```text
ai-rank-hub/
├── .github/workflows/
│   ├── update-rankings.yml   # 每日 03:17 UTC 抓取、评分、单测与 Node 同构验证
│   └── deploy-pages.yml      # 监听推送与 update-rankings 完成事件，构建并部署 Pages
├── config/
│   ├── sources.yaml          # 10 源端点、5 桶、5 预设与 21 项指标权重/相关性组配置
│   ├── aliases.yaml          # 三层实体别名映射与源级冲突隔离规则
│   └── anchors.json          # 版本冻结的 40/85 双锚点参数
├── pipeline/
│   ├── build.py              # 端到端数据管道 CLI
│   ├── resolver.py           # 三层实体解析器（Tier 0/1/2）
│   ├── scoring.py            # 缩放、桶聚合与 Python/TS 同构评分引擎
│   ├── calibrate.py          # 锚点标定工具（仅大版本人工调优使用）
│   ├── sources/              # 10 个免 Key 公开数据源适配器
│   └── tests/test_algorithm.py  # T01–T12 单元测试与 Node 同构校验
├── data/                     # 自动产出的 latest.json (<300KB)、archive.json、history/
├── reports/                  # 相关性审计与别名匹配报告
├── web/                      # Vite + React + TypeScript + PWA 静态前端应用
└── docs/                     # PRD、算法规范、Schema 与数据源契约文档
```

---

## 🛠️ 本地开发与测试 / Local Development & Testing

### 1. Python 数据管道 / Data Pipeline (Python 3.13+)

```bash
# 创建虚拟环境并安装依赖 / Create venv & install dependencies
python -m venv .venv
# Linux / macOS: source .venv/bin/activate
# Windows PowerShell: .\.venv\Scripts\Activate.ps1
pip install -r pipeline/requirements.txt

# 全量直连抓取并生成 data/latest.json / Full live fetch (no proxy)
python -m pipeline.build --proxy none

# 若本机需走代理 / Behind a local HTTP proxy
python -m pipeline.build --proxy http://127.0.0.1:7897

# 仅复用 .cache/raw 离线秒级复跑 / Fast offline rebuild from cache
python -m pipeline.build --skip-fetch

# 仅增量刷新指定数据源 / Refresh a subset of sources
python -m pipeline.build --proxy none --sources lmarena,livebench

# 运行全部算法单元测试与 Node 同构检验 / Run full test suite
pytest -v pipeline/tests/test_algorithm.py
```

### 2. 前端应用 / Frontend Web App (Node.js 22+)

```bash
# 同步最新数据到前端静态目录 / Sync rankings JSON into web/public/data
mkdir -p web/public/data/history
cp data/latest.json web/public/data/latest.json
cp data/archive.json web/public/data/archive.json
cp -r data/history/. web/public/data/history/

# 安装依赖并启动本地开发服务 / Install & run Vite dev server
cd web
npm ci
npm run dev

# 生产构建与本地预览 / Production build & preview
npm run build
npm run preview
```

### 3. CI/CD 自动联动说明 / GitHub Actions Architecture

- **`update-rankings.yml`（`Update PrismRank Rankings`）**：每日 `03:17 UTC`（北京时间 `11:17`）自动执行，也支持手动 `workflow_dispatch`（可选 `skip_fetch` 或指定 `sources` 子集）。通过滚动缓存 `.cache/raw` 实现上游故障平滑降级；运行 `pytest` 与真实数据 Node 同构校验后，仅在 `data/` 或 `reports/` 有实际变更时以 `github-actions[bot]` 提交回 `main`。
- **`deploy-pages.yml`（`Deploy PrismRank Pages`）**：同时监听 `main` 分支 `web/**` / `data/**` 推送以及 `workflow_run`（`Update PrismRank Rankings` 成功完成事件），无需配置任何 PAT 密钥即可绕过 GitHub Actions `GITHUB_TOKEN` 不触发连锁 `push` 的限制；构建前自动同步 `data/`，构建后执行产物与零密钥泄漏扫描，再通过官方 `actions/deploy-pages@v4` 发布上线。

---

## 📱 安装为独立应用 / PWA Installation Guide

访问 <https://will-ming.github.io/ai-rank-hub/> 后，可将 AI 智榜安装为近乎原生的桌面或手机应用（支持全屏无地址栏显示与离线缓存回看）：

- **iOS (Safari)**：在 Safari 中打开站点 → 点击底部 **分享** 按钮（`↑`）→ 选择 **添加到主屏幕 (Add to Home Screen)** → 点击 **添加**。
- **Android (Chrome / Edge)**：打开站点 → 点击右上角菜单（`⋮`）→ 选择 **安装应用 (Install app)** 或 **添加到主屏幕 (Add to Home screen)** → 确认安装。
- **桌面端 (Chrome / Edge)**：打开站点 → 点击浏览器地址栏右侧的 **安装应用** 图标（或菜单 → 应用 → 安装此站点）即可在独立窗口中运行。

---

## 📄 开源协议与数据声明 / License & Data Attributions

- **代码协议 / Code License**：本仓库源码（数据采集管道、评分算法引擎、前端应用与工作流配置）基于 **MIT License** 开源。
- **数据归属与署名 / Upstream Data Attribution**：所有基准评测成绩与模型元数据均归各自原始发布机构所有，并遵循其原始公开许可（包含 **Artificial Analysis** 与 **Epoch AI** 的 **CC BY 4.0** 署名要求，以及 **LMArena**、**LiveBench**、**Terminal-Bench**、**ARC Prize**、**OpenCompass**、**DesignArena**、**models.dev**、**OpenRouter** 各自的公开数据条款）。PrismRank 仅做公开汇总、标准化展示与来源溯源链接，不重新分发任何受限专有数据集。
