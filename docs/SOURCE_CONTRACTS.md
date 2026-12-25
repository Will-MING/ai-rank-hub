# AI Rank Hub — 采集源精确契约文档（Live Schema & Naming Audit）

> **实测基准日期**：2026-12-26（UTC 2026-12-25 17:14–17:27 抓包）  
> **实测代理**：`http://127.0.0.1:7897`（`curl.exe` 必加 `--ssl-no-revoke`；OpenCompass 同时实测直连 vs 代理）  
> **交付目的**：为正式 Python 爬虫、增量更新检测、与跨站模型对齐/规范化脚本提供 **100% 实测零盲猜** 的返回契约。  
> **本机解析依赖提醒**：当前系统 Python 含 `pandas 3.1.1`，但**未装** `pyarrow` / `polars` / `duckdb` / `fastparquet`，项目环境需显式安装 `pyarrow`（用于直读 LMArena Parquet）。

---

## 总览速查表（拉取策略与反爬/鉴权状态）

| # | 数据源 | 推荐主拉取入口 | 鉴权 | 响应格式 / 体积 | 实测耗时 | 增量更新标记 | 最大坑点摘要 |
|---|--------|----------------|------|----------------|----------|--------------|--------------|
| 1 | **LMArena** | HF Parquet `resolve/main/{config}/latest-00000-of-00001.parquet` | 无 | Parquet；`text` 654,784 B / `webdev` 34,860 B / `agent` 12,350 B | `4.86 s`（单文件直下） | `hf_meta.sha` / `lastModified` / `X-Repo-Commit` / 行内 `leaderboard_publish_date` | API 分页拉全量 `text` 需 116 页 ≈ 111s+ 且易限流；`text` 有同名重复行（如 `Qwen3.8-27B` 出现 2 次不同分）；`agent` 用 `score` 而非 `rating` |
| 2 | **Artificial Analysis** | 解析 `https://artificialanalysis.ai/leaderboards/models` RSC payload（`"initialModels":`）**或**用 OpenRouter `/api/v1/models` 内嵌 `benchmarks.artificial_analysis` 作轻量兜底 | 页面无 Key；OR `/benchmarks` **需 Key（401）** | HTML 1,376,493 B（含 315 条模型 JSON） | 缓存命中快 | `ETag` / `scores` + 标题版本（当前 `Intelligence Index v5.1.1`） | 无 `__NEXT_DATA__`，数据在 `self.__next_f.push(...)` 拼合后的 RSC 流里；`name` 含 `(Max, Default Fallback)` 等后缀；5 个性能/成本键非全量存在；旧 `coding_index`/`agentic_index` 已退役为 `null` |
| 3 | **LiveBench 2.0** | 先拉首页找 `main.*.js` → 提取 `Yt` 日期数组 → 拉 `/data/{release}/{table,cost,llm_time}.csv` + `categories.json` | 无 | CSV/JSON；gzip 后总计 `<15 KB` | `0.42–2.22 s`/文件 | `Last-Modified` / `ETag` / `Yt` 数组末项（当前 `20261216`） | **已彻底切到 2.0**：无下划线日期目录 `/data/20261216/table.csv`；根目录旧 `/table_2026_06_25.csv` 返回 **404**；v1 移至 `/v1/table_2026_06_25.csv`；缺测用空串 `""` 表示 |
| 4 | **Terminal-Bench 4.1** | **`https://www.tbench.ai/` RSC JSON**（主）+ **`git clone --depth 1 --filter=blob:none --sparse` 仅拉 `leaderboard/`**（补全 `source_filter.model_name`） | 无 | `tbench.ai` HTML 222,646 B（76 行）；sparse `leaderboard/` 125 文件 / 1.79 MB | `tbench.ai` `4.85 s`；sparse clone 几秒 | `leaderboard.updated_at`（`2026-12-22T16:34:04Z`） | **GitHub REST API 已被 403 限流**（出口 IP `35.206.201.46` 60/60 耗尽）；**全量 tarball 超过 417 MB** 不可用；`tbench.ai` 含 `is_router=true` 聚合模型及 `mini-SWE-agent`/`mini-swe-agent` 大小写重复 |
| 5 | **Epoch AI & ARC Prize** | `eci_scores.csv` + `benchmark_data.zip`；ARC `v2.json` / `v3.json`（+ `v1.json`） | 无 | Epoch ZIP 2.53 MB（95 文件 / 解压 7.11 MB）；ARC `v2` 350 条 / `v3` 190 条 | 秒级 | `generatedAt`（ARC）；ZIP `date_time` / `Last-Modified` / `benchmark_metadata.csv` | **ARC v3 有 84 条 `Provider Adapter` 作弊级 100% 满分行**，必须过滤！`v3` 总成本在 `cost` 字段而非 `costPerTask`（`None`）；Epoch 新旧版 FrontierMath 并存，需看 `superseded_by` |
| 6 | **OpenCompass (司南)** | `cdn.opencompass.org.cn/assets/lm/data-lm-ability_benchmark.json`（+ `official_full.json`） | 无 | gzip 后 8.3–9.5 KB，解压 58.7–87.2 KB | 代理 `83–148 ms`；直连 `328–569 ms` | `Last-Modified` / `globalData.tableDesc`（`2026-12-25`） | **即使不带 `Accept-Encoding: gzip` 服务端也强制返回 gzip 字节**，必须自动解压；`apiPrice` 为**人民币元 / 1M 输出 token**（实测按 `6.77` 汇率折算） |
| 7 | **DesignArena** | `https://www.designarena.ai/api/leaderboard?arenaType=models&category={cat}` | 无 | JSON；`website` 41,226 B（228 条） | `0.58–1.56 s`/类别 | `metadata.lastUpdateTime`（`2026-12-25T16:08:10Z`） | `music` 类别返回 0 条；`agents` arena 暂为空对象 `{}`；榜单含大量匿名测试代号（`ohio`, `arbela`, `idaho`, `california`） |
| 8 | **元数据底座** | `models.dev/api.json` + `openrouter.ai/api/v1/models` | 无 | `models.dev` 7.48 MB（330 provider / 10,822 模型）；OR 985 KB（490 模型） | 秒级 | `ETag`（models.dev）；OR `max-age=120` | **单位截然不同**：`models.dev` 为 **USD / 1M tokens 数字**；OpenRouter 为 **USD / token 字符串**（需 `float(x) * 1e6`）；OR **直接内嵌 `benchmarks`（228 条含 AA，195 条含 DA）**，可免 Key 获取 AA/DA！另需过滤 `~` 别名及 `:batch`/`:free`/`:tee` |

---

## 1. LMArena（Hugging Face Dataset: `lmarena-ai/leaderboard-dataset`）

### 1.1 数据集元信息与增量更新检测
- **元数据接口**：`https://huggingface.co/api/datasets/lmarena-ai/leaderboard-dataset`
  - HTTP `200 OK`, `application/json; charset=utf-8`, `25,909 B`, `ETag: W/"6535-L6ytC7csA4OYSBXeDcBmnWySLR4"`
  - 关键版本标记字段：
    - `sha`: `"05c3ac2c66f3a2cfba56b99dcec7895f549cbca7"`
    - `lastModified`: `"2026-12-25T04:03:00.000Z"`
    - `gated: false`, `private: false`, `disabled: false`
- **文件树接口**：`https://huggingface.co/api/datasets/lmarena-ai/leaderboard-dataset/tree/main`（共 80 顶层条目：26 个 config 目录 + `.gitattributes` + `README.md` + 各 parquet）
- **Splits 接口**：`https://datasets-server.huggingface.co/splits?dataset=lmarena-ai/leaderboard-dataset`
  - HTTP `200 OK`, `4,633 B`, `cache-control: max-age=120`
  - **全部 26 个 config（每个均含 `['latest', 'full']` 两个 split，共 52 条）**：
    - 文本/通用：`text`, `text_factuality`, `text_style_control`
    - 代码/网页：`webdev`
    - Agent 系列（10 个）：`agent`, `agent_bash_recovery_steps`, `agent_bash_reliability`, `agent_capability`, `agent_praise_complaint`, `agent_steerability`, `agent_task_outcome`, `agent_task_outcome_explicit`, `agent_tool_efficiency`, `agent_tool_hallucination`
    - 多模态/搜索/文档：`vision`, `vision_style_control`, `document`, `document_style_control`, `search`, `search_factuality`, `search_style_control`, `text_to_image`, `image_edit`, `text_to_video`, `image_to_video`, `video_edit`

### 1.2 Parquet 直下 vs HF Datasets-Server 分页对比（实测）

| 指标 | Parquet 直下 (`resolve/main/text/latest-00000-of-00001.parquet`) | API 分页 (`/rows?offset=0&length=100`) |
|------|------------------------------------------------------------------|----------------------------------------|
| 单次/全量体积 | **`654,784 B`（639 KB）** | 单页 `35,354 B`；全量 11,532 行共 116 页 ≈ **4.1 MB** |
| 实测耗时 | **`4.86 s`（1 次请求拉完全部 11,532 行）** | 单页 `0.957 s`；串行 116 页 ≈ **111 s+**，且易触发 429 |
| 响应头增量标记 | 302 跳转携带 `X-Repo-Commit`、`X-Linked-Size`、`X-Linked-ETag` | 仅 `cache-control: max-age=120` |
| 结论 | **强烈推荐主方案**（先 HEAD 比对 `X-Repo-Commit` / `X-Linked-ETag`，未变直接跳过） | 仅作无 `pyarrow` 环境的应急小榜抽样（如 `agent` 仅 81 行） |

其他核心 config `latest` Parquet 文件体积（`full` 历史全量可达数十 MB，日常仅需 `latest`）：
- `text_style_control`: `654,916 B`（11,532 行）
- `text_factuality`: `227,106 B`（4,358 行）
- `vision`: `68,846 B`（1,242 行） / `vision_style_control`: `68,820 B`
- `text_to_image`: `42,525 B`（779 行）
- `webdev`: `34,860 B`（766 行）
- `agent_task_outcome`: `19,274 B`（332 行） / `agent_capability`: `18,751 B`（318 行） / `agent`: `12,350 B`（81 行）
- `image_edit`: `14,187 B`（174 行） / `document`: `8,177 B`（54 行） / `search`: `7,569 B`（45 行）

### 1.3 精确 Schema 与 `category` 枚举

#### (A) Elo 类榜单（`text`, `text_style_control`, `text_factuality`, `webdev`, `vision`, `document`, `search` 等）
共 11 字段：
```
model_name: String
organization: String          # 小写，如 "openai", "google", "anthropic", "alibaba", "deepseek", "zai", "moonshot", "xai", "minimax", "meta"
license: String               # 如 "Proprietary"
rating: Float64
rating_lower: Float64
rating_upper: Float64
variance: Float64
vote_count: Float64 (text/text_style_control) 或 Int64 (webdev/vision/search/document/text_factuality)
rank: Float64 (text) 或 Int64 (其它)
category: String
leaderboard_publish_date: String   # "YYYY-MM-DD"
```
- **`text` & `text_style_control`（publish_date=`2026-12-24`，11,532 行）全部 29 个 `category` 确切取值**（括号为行数）：
  - 核心：`overall` (436), `coding` (430), `math` (415), `chinese` (407), `hard_prompts` (436), `hard_prompts_english` (433), `instruction_following` (435), `creative_writing` (433), `multi_turn` (433), `longer_query` (414), `expert` (384), `exclude_ties` (436), `english` (435), `non_english` (436)
  - 语言：`russian` (399), `german` (329), `spanish` (314), `french` (311), `korean` (296), `japanese` (295), `polish` (251)
  - 行业：`industry_software_and_it_services` (435), `industry_writing_and_literature_and_language` (434), `industry_entertainment_and_sports_and_media` (433), `industry_life_and_physical_and_social_science` (430), `industry_business_and_management_and_financial_operations` (428), `industry_mathematical` (411), `industry_legal_and_government` (403), `industry_medicine_and_healthcare` (400)
  - **注意**：`style_control` **不是** `category` 值，而是独立 config `text_style_control`！
- **`webdev`（publish_date=`2026-12-23`，766 行）全部 5 个 `category`**：`overall` (177), `webdev` (177), `webdev-html` (176), `webdev-react` (161), `image_to_webdev` (75)。
- **`vision`（publish_date 含 `['2026-01-09', '2026-12-23']` 两个日期！1,242 行）**：过滤最新 `leaderboard_publish_date` 后再取 `category`！类别含 `overall`, `english`, `chinese`, `ocr`, `diagram`, `homework`, `creative_writing_vision`, `humor`, `entity_recognition`, `captioning`, `creative_writing`。

#### (B) Agent 类榜单（**字段名不同！**）
- **`agent`（publish_date=`2026-12-23`，81 行，`category` 仅 `overall`）** — 13 字段：
  ```
  model_name: String, organization: String, license: String,
  score: Float64, score_ci_lower: Float64, score_ci_upper: Float64,   # 0~1 任务得分，不是 Elo！
  observation_count: Float64, session_count: Float64, rank: Int64,
  category: String, leaderboard_publish_date: String,
  cost_per_task_p50: Float64, output_tokens_per_task_p50: Float64     # 额外附带 p50 成本($)与输出 tokens！
  ```
- **`agent_capability`（318 行） / `agent_task_outcome`（332 行）** — 13 字段：
  - 使用 `index_score`, `index_score_ci_lower`, `index_score_ci_upper`（约 1300–1600 量级 Elo 指数），`raw_score*` 为 `Null`，`category` 为 `['overall', 'work', 'code', 'chat']`。

### 1.4 实测坑点
1. **同名重复行**：在 `text/latest` `overall` 前 100 名中，`Qwen3.8-27B` 出现 **两次**（#80 rating `1442.8`，#92 rating `1437.9`）！入库主键切忌仅用 `(config, category, model_name)`，应保留 `organization`/`vote_count` 或按高分/多票去重策略处理。
2. **跨表 `publish_date` 混杂**：`text_to_image`（3 个日期）和 `vision`（2 个日期）的 `latest` split 中仍混有历史日期行，需按 `category` 分组取 `max(leaderboard_publish_date)`。
3. **同一模型的多个 effort 分别上榜**：如 `GPT-6.3 Astra (Max)` 是 `text_overall` #1，而 `Claude Opus 5.6 (Medium)` 是 #40（但 `webdev`/`agent` 上是 `Claude Opus 5.6 (High)`）。

---

## 2. Artificial Analysis（AA）

### 2.1 免 Key HTML/RSC 抓取（✅ 实测完全可用且干净！）
- **URL**：`https://artificialanalysis.ai/leaderboards/models`
- **HTTP**：`200 OK`, `Server: Vercel`, `Content-Type: text/html; charset=utf-8`, `Content-Length: 1,376,493 B`, `ETag: "9594cb85f44dba60ebcd8cca3f42bbd2"`, `X-Matched-Path: /en/leaderboards/models`, `X-Nextjs-Prerender: 1`, `Access-Control-Allow-Origin: *`
- **robots.txt**：`Allow: /`（无拦截）。
- **页面结构**：**Next.js App Router（无 `__NEXT_DATA__`）**。所有模型数据内嵌在 `<script>self.__next_f.push([1,"..."])</script>` 推送拼接后的 RSC 流中，位于 `"initialModels":[...]` JSON 数组内（共 **315 条模型**，其中 **100 条** 有非空 `intelligenceIndex`）。
- **当前指数版本**：实测页面内明文标注：
  > `Intelligence Index v5.1.1: Terminal-Bench 4.1 and Terminal-Bench-Science 0.1 upgraded to mini-swe-agent 3.1.0, and FrontierPhysics grading updated`
- **推荐解析步骤**：
  1. 正则抓取 HTML 中所有 `self.__next_f.push([1, "<json_string>"])`，按 JS/JSON 字符串解码后拼接为 `rsc_text`。
  2. 定位 `"initialModels":` 后的 `[`，用 `json.JSONDecoder().raw_decode(rsc_text, idx)` 无损提取完整数组。
  3. 仅依赖 Python 标准库 `re` + `json`，无需浏览器。

### 2.2 `initialModels` 精确字段 Schema（共 26 字段：21 必选 + 5 可选）
必选键（315/315 对象均存在）：
```json
{
  "id": "0121d27b-5b8a-4901-8684-80589cc6d40d",
  "release": { "slug": "jt-35b-flash", "name": "JT-35B-Flash" },
  "name": "JT-35B-Flash",
  "shortName": "JT-35B-Flash",
  "suffix": null,
  "deprecated": false,
  "isReasoning": false,
  "isOpenWeights": false,
  "parameters": 35,
  "priceClass": null,
  "modelCreatorName": "China Mobile",
  "modelCreatorColor": "#00b8ea",
  "modelCreatorLogo": "/img/logos/china-mobile.png",
  "contextWindowTokens": 256000,
  "intelligenceIndex": null,          // float (0–100) 或 null；100/315 非空
  "omniscience": null,
  "scores": { ... },                  // dict[str, float]，0.0~1.0 小数（44 种细分基准键）
  "price1mInputTokens": null,         // USD / 1M input；192/315 非空
  "price1mOutputTokens": null,        // USD / 1M output；192/315 非空
  "cacheHitPrice": null,
  "cacheWritePrice": null
}
```
可选键（**部分模型直接缺失该 key，必须 `.get()`**）：
- `outputSpeed` (`float`, tok/s，189/315 存在)
- `timeToFirstToken` (`float`, 秒，189/315 存在)
- `timeToFirstAnswerToken` (`float`, 秒)
- `intelligenceIndexCostPerTask` (`float|int`, USD，98/315 存在)
- `intelligenceIndexTimePerTask` (`float`, 秒)

`scores` 字典高频细分键（共 44 个，括号为出现频次）：
- `humanitys-last-exam` (214), `critpt` (212), `artificial-analysis-long-context-reasoning` (207), `aa-briefcase` (187), `terminalbench-4-1` (183), `hle-diamond` (178), `gpqa-diamond` (174), `omniscience-accuracy` (158), `omniscience-non-hallucination` (158), `terminal-bench-science` (155), `frontiercode-2-0` (152), `critpt-v2-hard` (151), `gdpval-aa-normalized` (142), `ifbench` (138), `terminalbench-hard` (134), `tau2-bench` (134), `automationbench-aa` (133), `terminalbench-4-0` (133), `mmmu-pro` (110), `gdp-pdf` (104), `scicode` (101), `frontierphysics` (100), `mlcr-aa` (94), `terminalbench-2-1` (90), `livecodebench` (74), `aime-2025` (70), `tau3-banking` (68) 等。

**Top 5 实测样本（`intelligenceIndex` 降序）**：
- `#1` `Claude Opus 5.6 (Max, Default Fallback)` | `slug="claude-opus-5-6"` | `ii=65.23` | `$4/$20` | `125.8 tok/s` | `ttft=145.4s` | `ctx=1000000`
- `#2` `Claude Opus 5.6 (Xhigh, Default Fallback)` | `ii=62.06` | `ttft=24.0s`
- `#3` `Claude Fable 5.2 (Max, Default Fallback)` | `ii=61.89` | `$8/$40` | `107.7 tok/s` | `ttft=247.2s`
- `#4` `GPT-6.3 Astra (Max)` | `slug="gpt-6-3-astra"` | `ii=61.46` | `$8/$40` | `47.1 tok/s` | `ttft=177.2s`
- `#6` `GPT-6.3 Astra (Persistent)` | `ii=60.75`（注意 OpenAI 特有 `(Persistent)` 模式！）

### 2.3 OpenRouter `/api/v1/benchmarks?source=artificial-analysis` 实测
- **无 Key 调用**：`GET https://openrouter.ai/api/v1/benchmarks?source=artificial-analysis` → **`401 Unauthorized`**，响应体：
  ```json
  {"error":{"message":"No cookie auth credentials found","code":401}}
  ```
- **不带参数 / 无效 Bearer**：同样返回 **`401 Unauthorized`**（`Cache-Control: private, no-store`）。
- **官方文档契约**（`openrouter.ai/docs/api/api-reference/benchmarks/list-benchmarks` & `data-api`）：
  - 鉴权：`Authorization: Bearer <OPENROUTER_API_KEY>`（任意有效 Key），限流 `30 req/min`、`500 req/day`。
  - 支持参数：`source` (`artificial-analysis | design-arena | openrouter`)、`task_type` (`intelligence | finance-and-accounting | strategy-and-ops | legal | healthcare-and-medical | engineering | economics | cyber | multilingual | decision | search`，注：`coding` 与 `agentic` 在 AA 侧已**退役**不再返回项)、`arena`、`category`、`benchmark_type`、`max_results` (1–100, 默认 50)。
- **💡 重大捷径（见 §8.2）**：免 Key 的 `GET https://openrouter.ai/api/v1/models` **直接在 228/490 个模型对象里内嵌了 `benchmarks.artificial_analysis`（14 个指数键，整数分！）和 195/490 个 `benchmarks.design_arena`！** 因此即使不抓 AA HTML，也可以从 OpenRouter `/models` 无鉴权拿到 AA 核心指数（但无 `tok/s` / `TTFT` / 44 项 `scores`，主抓取仍推荐 AA HTML/RSC）。

### 2.4 实测坑点
- **命名怪癖**：Anthropic 全系 `name` 带 `, Default Fallback` 后缀（如 `Claude Opus 5.6 (Max, Default Fallback)`），`shortName` 才是 `Claude Opus 5.6 (max)`，`release.slug` 是 `claude-opus-5-6`（小数点变短横线！如 `gpt-6-3-astra`）。
- **多 effort 共存**：同一 `release.slug` 在 `initialModels` 中会有 Low/Medium/High/Xhigh/Max/Persistent 多条记录，合并时应区分 `(release.slug, effort)` 或明确取 Max。
- **量纲差异**：`intelligenceIndex` 是 **0–100**（且 OR 内嵌为四舍五入整数如 `65`），而 `scores` 内细分基准均为 **0.0–1.0** 小数。

---

## 3. LiveBench 2.0

### 3.1 动态发现链路（实测）
1. 请求 `https://livebench.ai/`（HTTP `200`, `889 B`, `GitHub.com` Pages, `ETag: W/"6b2ae33e-379"`, `Last-Modified: Tue, 22 Dec 2026 20:53:18 GMT`）。
2. HTML 引用 **CRA 打包脚本** `./static/js/main.0fbe8384.js`（`393,567 B`，并非 Vite `assets/index-*.js`）。
3. JS 内定义 release 日期数组（**无下划线 8 位数字！**）：
   ```js
   Yt=["20261014","20261025","20261106","20261216"]
   ```
   默认最新 release：`20261216`（JS 内常量 `Zt="16 December 2026"`，并带 cache-buster `?v=1797972770`）。
4. **真实有效 URL 模板（v2）**：
   - `https://livebench.ai/data/{release}/table.csv`（`1,948 B`，gzip `954 B`）
   - `https://livebench.ai/data/{release}/categories.json`（`320 B`，gzip `179 B`）
   - `https://livebench.ai/data/{release}/cost.csv`（`6,524 B`，gzip `3,242 B`）
   - `https://livebench.ai/data/{release}/llm_time.csv`（`3,840 B`，gzip `1,453 B`）
   - `https://livebench.ai/data/{release}/breakdown.json`（`52,656 B`，gzip `7,029 B`）
   - `https://livebench.ai/data/{release}/notes.json`（`2,526 B`，gzip `1,248 B`）
5. **路径迁移坑点**：
   - 旧根目录 `https://livebench.ai/table_2026_06_25.csv` → **404**！
   - v1 已归档到 `https://livebench.ai/v1/table_2026_06_25.csv`（71 模型 × 24 列）、`/v1/categories_2026_06_25.json`、`/v1/cost_2026_06_25.csv`（76 列）。
   - `model_judgement.json` / `model_judgment.csv` 在 v2 目录下均为 **404**。

### 3.2 v2 (`20261216`) 精确表头与样本（37 行模型）

#### (A) `table.csv`（8 列，无空值，0–100 分）
表头：`['model', 'long_agentic', 'reasoning', 'coding', 'browser', 'data_analysis', 'research', 'design']`
前 5 行：
```csv
claude-fable-5.2,82.9,88.8,79.2,86.9,81.5,94.5,86.5
claude-haiku-5.5,47.9,82.4,68.8,69.5,53.1,84.3,79.7
claude-opus-5.5,72.8,92.2,79.3,88.4,80.3,88.9,84.5
claude-opus-5.6,80.0,92.1,88.5,97.4,84.9,93.4,83.8
claude-sonnet-5.5,62.5,91.6,68.7,89.3,59.5,88.0,81.3
```

#### (B) `categories.json`（含总分加权公式！）
```json
{
  "Long Agentic": ["long_agentic"],
  "Reasoning": ["reasoning"],
  "Coding": ["coding"],
  "Browser": ["browser"],
  "Data Analysis": ["data_analysis"],
  "Research": ["research"],
  "Design": ["design"],
  "_overall_weights": { "Long Agentic": 2.0, "Coding": 1.5, "Design": 1.5 }
}
```
> **JS 总分算法确认**：未出现在 `_overall_weights` 中的类别默认权重为 `1.0`；`overall = sum(score[c] * w[c]) / sum(w[c])`（总权重 = `2.0 + 1.5 + 1.5 + 1 + 1 + 1 + 1 = 9.0`）。

#### (C) `cost.csv`（26 列）
表头：`['model', 'design', 'research', 'browser', 'coding', 'nq_design', 'nq_research', 'nq_browser', 'nq_coding', 'avg_input_tokens', 'avg_output_tokens', 'input_price_per_million', 'output_price_per_million', 'out_design', 'out_research', 'out_browser', 'out_coding', 'long_agentic', 'nq_long_agentic', 'out_long_agentic', 'data_analysis', 'nq_data_analysis', 'out_data_analysis', 'reasoning', 'nq_reasoning', 'out_reasoning']`
前 2 行：
- `claude-fable-5.2, 180.0986, 291.8870, 86.0849, 535.6247, 25, 22, 25, 22, 9196427, 100396, 8, 40, ...`
- `claude-haiku-5.5, 16.5782, 44.6320, 15.5069, 50.3242, 25, 22, 25, 22, 11391243, 170385, 0.1, 0.5, ...`

#### (D) `llm_time.csv`（22 列）
表头：`['model', 'design', 'n_design', 'nq_design', 'research', 'n_research', 'nq_research', 'browser', 'n_browser', 'nq_browser', 'coding', 'n_coding', 'nq_coding', 'long_agentic', 'n_long_agentic', 'nq_long_agentic', 'data_analysis', 'n_data_analysis', 'nq_data_analysis', 'reasoning', 'n_reasoning', 'nq_reasoning']`
前 3 行：
- `claude-fable-5.2`: `design=1084.9, browser=307.0, long_agentic=14933.9, data_analysis=4627.1 (3/3), reasoning=1647.5 (4/4)`
- `claude-opus-5.5`: `data_analysis='' (0/3), reasoning='' (0/4)`（注意**空串 `""` 表示无计时样本**，共 9 行 `data_analysis`/`reasoning` 为空 + 1 行 `ergo-1.0` `browser` 为空！）

### 3.3 命名与缺值规则
- **v2 模型名极为规整**：全部小写连字符，不带 effort 后缀（仅部分同系列快照带 4 位月日，如 `deepseek-v4.1-flash-1017` / `deepseek-v4.1-flash-1214`）；**对比 v1 则充满超长后缀**（如 `claude-opus-4-5-20251101-thinking-64k-high-effort`、`gpt-5.4-xhigh`）。
- **缺模态 / 失败策略**（引自 `notes.json`）：无法接受截图的模型在 `Browser` **直接记 0**；重跑一次仍无法评测的任务记 `0`。`cost.csv`（`out_browser` 1 个空串）与 `llm_time.csv`（19 个空串）中缺失值统一为 **`""`（空字符串）**，无 `NaN`/`N/A`/`-1`。

---

## 4. Terminal-Bench 4.1

### 4.1 三种拉取通道实测对比（关键踩坑！）

| 通道 | 实测结果 | 耗时 / 体积 | 推荐度 |
|------|----------|-------------|--------|
| **GitHub REST API** (`api.github.com/.../contents/leaderboard`) | **`403 Forbidden`！** `API rate limit exceeded for 35.206.201.46` (`X-RateLimit-Limit: 60`, `Remaining: 0`, `Used: 60`) | 不可用（台湾代理出口 IP 配额已打满） | ❌ **严禁依赖** |
| **GitHub 全量 Tarball** (`codeload.github.com/.../tar.gz/refs/heads/main`) | HTTP 200（无 `Content-Length`），但**下载到 417,184,980 B（417 MB）仍未完成**（含全部 Docker `tasks/`、`legacy/`） | >120 s / >417 MB | ❌ **严禁使用** |
| **`git clone --depth 1 --filter=blob:none --sparse`** + `sparse-checkout set leaderboard` | ✅ 成功！零 API 限流，仅拉下 `leaderboard/` 共 **125 个文件 / 1,786,495 B (1.7 MB)** | **几秒** | ✅ **补充元信息最佳方案** |
| **`https://www.tbench.ai/` 内嵌 RSC JSON** | ✅ 成功！HTTP `200`, `222,646 B`, `X-Matched-Path: /`, 完整 76 行官方 `Terminal-Bench 4.1`（`4-1-0`）排行榜 + 完整 JSON Schema | **`4.85 s`** | ✅ **首选主方案** |

### 4.2 `tbench.ai` RSC JSON 结构（主方案）
- 页面无独立 JSON API 链接，数据在 RSC 流中（`dehydratedAt` TanStack Query 缓存对象），解析后顶层含 `leaderboard`（15 字段元数据）与 `rows`（**76 条记录**）。
- **URL 路由**：`/leaderboard/terminal-bench/4.1` 会 302/rewrite 到 `/?version=4.1`（`222,700 B`）；`/leaderboard/terminal-bench/2.0` → `/?version=2.0`（`222,719 B`）。
- **`leaderboard` 关键元信息**：
  - `id`: `"947c0b13-1d0f-43e0-bd7b-7e5d8c16187a"`
  - `package`: `"terminal-bench/terminal-bench"`
  - `name`: `"4-1-0"`, `title`: `"Terminal-Bench 4.1"`
  - `rank_by`: `[{"accessor": "metrics.accuracy", "direction": "desc"}]`
  - `created_at`: `"2026-11-03T17:38:16.27766+00:00"`, `updated_at`: `"2026-12-22T16:34:04.132775+00:00"`
- **每条 `rows[i]` 精确字段**：
  ```json
  {
    "id": "9ab09ca7-525a-4724-8d34-ba3510f13591",
    "leaderboard_id": "947c0b13-1d0f-43e0-bd7b-7e5d8c16187a",
    "rank": 1,
    "status": "display",
    "n_trials": 330,
    "created_at": "...", "updated_at": "...",
    "metadata": {
      "date": "2026-11-17",
      "display_date": "Nov 17, 2026",
      "agent_display": { "url": "...", "label": "GitHub Copilot" },
      "agent_org":     { "url": "...", "label": "GitHub" },
      "model_display": { "url": "...", "label": "Copilot Fusion" },
      "model_org":     { "url": "...", "label": "GitHub" },
      "reasoning_effort": "max",          // 枚举: none, low, medium, high, xhigh, max
      "is_router": true                   // 可选 bool；仅路由/聚合模型为 true
    },
    "metrics": {
      "accuracy": 71.21,                  // 0–100 百分比
      "accuracy_ci95_half_width": 2.88,
      "display_accuracy": "**71.2%** ± 2.9%",
      "n_trials": 330, "successes": 235,
      "pass_at_2": 0.7833, "pass_at_3": 0.8076, "pass_at_4": 0.8212, "pass_at_5": 0.8333,
      "total_tokens": 3316652076, "output_tokens": 80239033,
      "cached_input_tokens": 3069549736, "uncached_input_tokens": 3236413043,
      "total_cost_usd": 1987.33, "avg_trial_duration_sec": 4233.6,
      "display_cost": "$$2.0k", "display_total_cost_usd": "$$1,987.33", "display_total_tokens": "3.3B"
    }
  }
  ```
  > 注：`display_cost` / `display_total_cost_usd` 存在双 `$` 转义（`"$$1,987.33"`）与 `display_accuracy` 字符问题，**请直接读取数值字段 `metrics.accuracy` / `metrics.total_cost_usd` / `metrics.total_tokens`！**

### 4.3 GitHub Sparse `leaderboard/` 目录核查
- 顶层含 `leaderboard.yaml`（**注意仍是 `4-0-0` 模板**）、`runs/`（7 个 JSON）、`submissions/`（**84 个 JSON**）、`src/leaderboard/`、`tests/`。
- **84 个 submission JSON 按 `leaderboard` 字段分布**：`'4-1-0': 41`, `'4-0-0': 4`, `None: 39`（`2026-08-26` 至 `2026-11-10` 早期迁移数据）。
- **核心价值**：每个 submission JSON 的顶层含 `['leaderboard', 'source_jobs', 'source_filter', 'metadata', 'metrics', 'disqualified_trials', 'trials']`，其中 **`source_filter.model_name` 是精准的供应商/模型 slug**（如 `"anthropic/claude-opus-5-6"`、`"openai/gpt-6.3-astra"`、`"openrouter/deepseek/deepseek-v4.1-flash-1214"`、`"gemini/gemini-helium"`、`"dashscope/qwen4-max"`），远比 `tbench.ai` 的 `model_display.label`（`"Opus 5.6"` 丢掉了 `"Claude"`！）可靠！

### 4.4 实测坑点
1. **单模型榜单过滤**：`tbench.ai` **#1 是 `Copilot Fusion`（`is_router: true` 多模型路由器）**，做单模型榜单时必须排除 `metadata.is_router is True`。
2. **Agent 大小写重复**：`metadata.agent_display.label` 中同时存在 `'mini-SWE-agent'` 与 `'mini-swe-agent'`，统计时需 `.lower()` 归一化。
3. **行数差**：GitHub `4-1-0` submission 仅 41 个，而 `tbench.ai` 4.1 榜单共 76 行（含迁移重评的 39 个无 `leaderboard` 字段旧记录），所以**以 `tbench.ai` 为全量权威，用 sparse clone 的 `submissions/` 反查 `source_filter.model_name` 辅助对齐！**

---

## 5. Epoch AI & ARC Prize

### 5.1 Epoch AI

#### (A) `https://epoch.ai/data/eci_scores.csv`
- **规模**：292 行 × 11 列。
- **完整表头**：`['Model', 'Display name', 'eci', 'eci_ci_low', 'eci_ci_high', 'date', 'Organization', 'Country (of organization)', 'Model accessibility', 'Accessibility group', 'model_versions']`
- **前 5 行样本（ECI 降序）**：
  1. `GPT-Ada` | `eci=177.25` `[172.55, 182.73]` | `2026-12-21` | `OpenAI` | `Limited access` / `Other`
  2. `Claude Opus 5.6` | `eci=174.7` | `2026-12-21` | `Anthropic` | `API access` / `Closed weights`
  3. `GPT-6.3 Astra` | `eci=174.66` | `2026-12-11` | `OpenAI` | `API access` / `Closed weights`
  4. `Claude Fable 5.2` | `eci=172.09` | `2026-11-09` | `Anthropic` | `API access` / `Closed weights`
  5. `GPT-6.2 Astra` | `eci=171.04` | `2026-11-17` | `OpenAI` | `API access` / `Closed weights`

#### (B) `https://epoch.ai/data/benchmark_data.zip`
- **体积**：压缩 `2,534,086 B`（2.42 MB），**95 个文件**，解压 `7,108,365 B`（6.78 MB），内部文件时间戳均为 `2026-12-25 17:09:58`。
- **关键元信息文件**：
  - `benchmark_metadata.csv`（99 行 × 9 列）：`['benchmark', 'in_eci', 'source_file', 'score_column', 'scale', 'random_baseline', 'score_ceiling', 'release_date', 'superseded_by']` —— **务必读取此文件自动判别新旧替代关系与缩放倍率（如 `scale=0.01` vs `1.0`）！**
  - `model_metadata.csv`（1,364 行 × 8 列）：`['model_version', 'model_group', 'date', 'display_name', 'organization', 'country', 'accessibility', 'training_compute_flop']`（注：前几行可能存在空字段）。
  - `epoch_capabilities_index/`：`eci_scores.csv` (36 KB)、`edi_scores.csv` (4 KB)、`processed_data_for_eci.csv` (418 KB)、`eci_bootstraps.json` (4.08 MB)。
- **FrontierMath 核心文件清单（旧版已被 `superseded_by` 标记替代！）**：
  - ✅ **`frontiermath_tiers_1_3_v2.csv`**（146 行，`55,392 B`，`release=2026-06-12`，替代 `frontiermath.csv`）
  - ✅ **`frontiermath_tier_4_v2.csv`**（102 行，`35,315 B`，`release=2026-06-12`，替代 `frontiermath_tier_4.csv`）
  - ⭐ **`frontiermath_erdos.csv`**（23 行，`4,889 B`，`in_eci=False`）
  - 📦 旧版（保留历史参考）：`frontiermath.csv`（101 行）、`frontiermath_tier_4.csv`（72 行）
- **其他高价值文件**：`gpqa_diamond.csv`（363 行）、`simpleqa_verified.csv`（127 行）、`swe_bench_verified.csv`（35 行，停留在 2026-06）、`hle_external.csv`（56 行）、`critpt_v2_external.csv`、`frontierswe_external.csv`、`frontiercode_external.csv`、`terminalbench_external.csv`（140 行，仅含 TB 2.0 历史数据！）、`arc_agi_2_external.csv`、`proofbench_external.csv`、`live_bench_external.csv`、`webdev_arena_external.csv`。
- **Epoch 自测 CSV 通用 13 列表头**（`frontiermath*`, `gpqa_diamond`, `simpleqa_verified`, `swe_bench_verified`）：
  `['Model version', 'mean_score', 'Best score (across scorers)', 'Release date', 'Organization', 'Country', 'Training compute (FLOP)', 'Training compute notes', 'stderr', 'Log viewer', 'Logs', 'Started at', 'id']`
- **注意**：`Model version` 命名一律带 `_max` / `_xhigh` / `_high` / `_medium` / `_low` 下划线后缀（如 `gpt-6.3-astra_max`、`claude-fable-5-2_max`、`gemini-4-neon_xhigh`、`kimi-k3.1-pro-together_max`）；且 `frontiermath_tier_4_v2.csv` 前 5 名已触顶 `1.0`（满分饱和），区分度应结合 `frontiermath_tiers_1_3_v2.csv` 与 `frontiermath_erdos.csv`（最高 `gpt-ada_max=0.368`）。

### 5.2 ARC Prize（`v1.json`, `v2.json`, `v3.json`；`v4.json` 实测 404）
- 端点：
  - `https://arcprize.org/media/data/leaderboard/v1.json`（`generatedAt=2026-12-21T20:57:53.113Z`，350 条，`v1_Semi_Private`）
  - `https://arcprize.org/media/data/leaderboard/v2.json`（`generatedAt=2026-12-21T20:57:53.115Z`，350 条，`v2_Semi_Private` 349 + `v2_Private_Eval` 1）
  - `https://arcprize.org/media/data/leaderboard/v3.json`（`generatedAt=2026-12-21T21:30:17.252Z`，190 条，`v3_Semi_Private` 189 + `v3_Private_Eval` 1）
- **顶层结构**：`{ "version": "v2|v3", "generatedAt": "<ISO>", "datasets": [{ "id", "displayName", "url" }], "evaluations": [ ... ] }`
- **关键字段差异（`v2` vs `v3`）**：
  - 共有：`modelId`, `modelDisplayName`, `modelGroup`, `modelType` (`CoT | CoT + Synthesis | Base LLM | Custom | Diffusion | Refinement | null`), `providerId`, `providerDisplayName`, `datasetId`, `datasetDisplayName`, `display` (bool), `score` (0.0–1.0), `costPerTask` (float|null), `modelReleaseDate`, `resultsUrl`, `tooltipTitle`, `tooltipNote`, `leaderboardReferenceFor`
  - **`v3` 新增**：`cost` (`float|int`, 总花费 USD！注意在 `v3_Semi_Private` 中 `costPerTask` 多为 `None`，**成本必须读 `cost`**！)、`pointShape`；且 `v3` 的 `modelGroup` 与 `modelReleaseDate` 全部有值（`v2` 多为 `null`）。
- **🎯 Standard vs Provider Adapter 精确过滤规则（必做！）**：
  - **`v2.json`**：取 `datasetId == "v2_Semi_Private"` AND `display == True` AND `providerId != "Human"` AND `modelType in ("CoT", "Base LLM", "Diffusion")`（排除 `2025_human_panel` 人类基线及 `Custom` 参赛系统；`v2_Private_Eval` 仅含 1 条竞赛冠军 `Yi-Chia Chen @ Fields Model`）。
  - **`v3.json`**：实测 `190` 条中 **`84` 条为 Provider Adapter**（`modelId.endswith("-provider-adapter")` 或 `"Provider Adapter" in modelDisplayName`，多达 5+ 条刷到 `score == 1.0` 满分！）。过滤标准前沿模型必须执行：
    ```python
    e["datasetId"] == "v3_Semi_Private"
    and e["display"] is True
    and e["modelType"] in ("CoT", "Diffusion")
    and "-provider-adapter" not in e["modelId"].lower()
    ```
    过滤后 `v3` Top 3 为：`Claude Opus 5.6 (XHigh)` (`0.8656`, `cost=$12,008`)、`GPT-6.3 Astra (Max)` (`0.8296`, `cost=$22,138`)、`Claude Opus 5.6 (Max)` (`0.8142`, `cost=$9,105`)。

---

## 6. OpenCompass（司南）

### 6.1 直连 vs `7897` 代理对比 & 强制 Gzip 坑点
| URL | 模式 | HTTP | 解压后大小 | 传输大小 | 实测总耗时 (`WallMs`) |
|-----|------|------|-----------|---------|----------------------|
| `.../data-lm-ability_benchmark.json` | 直连 (`--compressed`) | 200 | `58,652 B` | `8,295 B` | `569 ms` (`time_total=0.543s`) |
| `.../data-lm-ability_benchmark.json` | **代理 `7897`** (`--compressed`) | 200 | `58,652 B` | `8,295 B` | **`148 ms`** (`time_total=0.127s`) |
| `.../data-lm-ability_benchmark.json` | 直连（**无 `--compressed`**） | 200 | **原始 `8,295 B` gzip 字节！** | `8,295 B` | `104 ms` |
| `.../data-lm-ability_official_full.json` | 直连 (`--compressed`) | 200 | `87,179 B` | `9,452 B` | `328 ms` |
| `.../data-lm-ability_official_full.json` | **代理 `7897`** (`--compressed`) | 200 | `87,179 B` | `9,452 B` | **`83 ms`** |
| `https://rank.opencompass.org.cn/` | 直连 / 代理 | 200 | `4,590 B` | `1,502 B` | `325 ms` / `174 ms` |

- **坑点**：CDN（`Server: Tengine`）**即使请求未带 `Accept-Encoding: gzip` 也强制返回 `Content-Encoding: gzip` 字节**！Python `urllib` 不会自动解压 gzip，必须用 `gzip.decompress` 或 `requests`/`httpx`（自动解压）或 `curl.exe --compressed`。
- 两个线上主文件仍是最新的（从前端 JS `oc_index_98ba9d7a.js` 核实引用清单：`data-lm-ability_official.json`、`data-lm-ability_official_full.json`、`data-lm-ability_benchmark.json`，以及历史 `history-lm-ability-benchmark.json` 和列定义 `oc_column_*.json`）。

### 6.2 `data-lm-ability_benchmark.json` 结构（主推，2026-12-25 更新，37 款模型）
- **顶层 keys**：`['modelBase', 'OverallTable', 'KnowledgeWorkTable', 'ProgrammingTable', 'ScienceTable', 'GeneralTable', 'globalData']`
- **更新标记**：`Last-Modified: Fri, 25 Dec 2026 09:12:19 GMT` & `globalData.tableDesc["zh-CN"] = "2026-12-25 更新 · 司南基准评测榜单V3.0"`
- **分数路径**（每表 37 条，通过 `row["key"]` 关联 `modelBase[key]`）：
  - `OverallTable`: `['key', 'release_date', 'KnowledgeWork', 'Programming', 'General', 'Science', 'Average', 'responseTokenCost']`
  - `KnowledgeWorkTable`: `['key', 'Average', 'OC-Turnkey', 'OC-WorkFlowBench', 'GDP.pdf']`
  - `ProgrammingTable`: `['key', 'Average', 'SWE-bench Pro Verified', 'Terminal-Bench 4.0']`
  - `ScienceTable`: `['key', 'Average', 'Terminal-Bench-Science 0.1', 'EESE']`
  - `GeneralTable`: `['key', 'Average', 'OC-KnowScope', 'HLE-Diamond']`
- **`modelBase` 全部 14 个字段（含缺失率）**：
  - `model` (`str`, 0/37 缺) — 展示名含 effort，如 `"Claude Opus 5.6 (max)"`, `"DeepSeek-V4.1-Flash-1214 (max)"`
  - `org` (`str`, 0/37 缺) — 如 `"Anthropic"`, `"OpenAI"`, `"Google DeepMind"`, `"DeepSeek"`, `"Alibaba"`
  - `inferenceSpeed` (`float|int`, 0/37 缺) — tok/s（如 `118`, `56.2`, `218.5`）
  - **`apiPrice`** (`float|int`, 0/37 缺) — **人民币元 / 1M 输出 token**（实测校验：`GPT-6.3 Astra=270.8` = `$40 × 6.77`；`Claude Opus 5.6=135.4` = `$20 × 6.77`；`Grok 4.7=40.62` = `$6 × 6.77`；`DeepSeek-V4.1-Flash=4`；`Qwen4-Max=30`）
  - `open_source` (`str|null`, 1/37 缺) — **`"YES"` (13) / `"NO"` (23) / `None` (1)**（注意是字符串不是布尔值！）
  - `is_cn` (`bool`, 0/37 缺) — `True` (22) / `False` (15)
  - `country` (`str`, 0/37 缺) — `"cn"` (22) / `"us"` (15)
  - `para_num` (`str|null`, 19/37 缺) — 如 `"3T"`
  - `date` (`str`, 0/37 缺) — 评测日期，**斜杠格式 `"YYYY/MM/DD"`**（如 `"2026/12/25"`），而 `update_date` 与 `OverallTable.release_date` 是横杠格式 `"YYYY-MM-DD"`！
  - `model_link` (`str`), `logoUrl` (`str|null`), `language_model` (`null`, 全空), `vision_model` (`null`, 全空)

### 6.3 `data-lm-ability_official_full.json` 结构（2026-11-20 更新，27 款模型）
- 顶层 keys：`['modelBase', 'OverallTable', 'KnowledgeTable', 'AbstractionTable', 'ReasoningTable', 'InteractionTable', 'SafetyTable', 'AgentTable', 'globalData']`
- `OverallTable` 维度：`Knowledge`, `Abstraction`, `Reasoning`, `Interaction`, `Safety`, `Agent`, `Average`, `thinkingTokenCost`, `responseTokenCost`, `model_type`, `rank_change`
- `modelBase` 少一个 `update_date` 字段（共 13 字段），其余一致；与 `data-lm-ability_official.json`（87,342 B）结构相同。
- 另有实时众测接口 `oc_realtime_elo.json`（`code: 0`, `data.EloTable`）。
- **开源榜 / 国产榜说明**：司南无单独开源/国产 JSON，均由前端按 `open_source == "YES"`、`is_cn == True` 实时筛选。

---

## 7. DesignArena（轻量加分源）

- **接口**：`https://www.designarena.ai/api/leaderboard?arenaType=models&category=website`
- **HTTP**：`200 OK`, `Server: Vercel`, `Content-Type: application/json`, `Cache-Control: public`, `41,226 B`, `0.58–1.56 s`
- **顶层结构**：
  ```json
  {
    "success": true,
    "arenaType": "models",
    "category": "website",
    "data": [ ...228 条... ],
    "metadata": { "lastUpdateTime": "2026-12-25T16:08:10.951043+00:00", "totalVotes": 1258127 },
    "timestamp": "2026-12-25T17:14:05.195Z"
  }
  ```
- **单条记录精确字段（10 字段）**：
  ```json
  {
    "modelId": "gpt-6.3-astra-max",
    "wins": 1631,
    "losses": 1060,
    "battles": 2691,
    "winRate": 60.6,
    "elo": 1438,
    "btStdErr": 7.0566,
    "avgGenerationTimeMs": 1247389,
    "avgCostUsd": 3.027061,        // 可为 null
    "costCount": 2691              // 可为 null
  }
  ```
- **实测有效 `arenaType` / `category` 与数量**：
  - `models`：`website` (228), `gamedev` (223), `3d` (209), `uicomponent` (204), `dataviz` (168), `svg` (155), `image` (106), `logo` (82), `video` (58), `slides` (14), `music` (**0**)
  - `builders`：`website` (15), `mobile` (5)
  - `agents`：API 暂返回空 `{}`（但注意 **OpenRouter 内嵌 `benchmarks.design_arena` 里已有 `agents` arena 数据**！）
- **坑点**：无 `organization` / `displayName` 字段；榜单含未公开匿名代号（`#2 ohio`, `#8 arbela`, `#10 idaho`, `#12 california`），且 `modelId` 混用 `-` 与 `.`（如 `deepseek-v4-1-flash-1214` 点变横杠，而 `gpt-6.3-astra-max` 与 `kimi-k3.1-pro` 保留点！）。

---

## 8. 元数据底座（`models.dev` + `OpenRouter /api/v1/models`）

### 8.1 `https://models.dev/api.json`
- **HTTP & 规模**：`200 OK`, gzip, `ETag: W/"91ce10dc341074c99b1fe048d46785ef"`, `Cache-Control: public, max-age=0, must-revalidate`, 解压后 **`7,478,164 B`（7.13 MB）**，**330 个 provider**，**10,822 个模型**。
- **顶层结构**：`{ "<provider_key>": { id, name, api, doc, env: list, npm, models: { "<model_key>": { ... } } } }`
- **单个 model 对象全部 23 个可能字段**：
  - 标识：`id`, `name`, `canonical_model_id`（如 `"openai/gpt-6.3-astra"`）, `family`, `description`, `type`, `status`（如 `"deprecated"`！）
  - 日期：`release_date` (`"YYYY-MM-DD"`), `last_updated` (`"YYYY-MM-DD"`), `knowledge`（如 `"2026-05-18"` 或 `"2026-10"`）
  - 能力布尔：`attachment`, `reasoning`, `tool_call`, `structured_output`, `temperature`, `open_weights`, `interleaved`（bool 或 `{"field": "reasoning_content"}`）
  - **`reasoning_options`**：`list[dict]`（8,973/10,822 存在），例如：
    - `[{"type": "effort", "values": ["low", "medium", "high", "xhigh", "max"]}]`
    - `[{"type": "toggle"}, {"type": "effort", "values": ["low", "high", "max"]}]`
    - `[{"type": "effort", "values": ["none", "low", "high", "xhigh"]}, {"type": "budget_tokens", "min": 1, "max": 262144}]`
  - `modalities`: `{"input": ["text", "image", "pdf", "audio", "video"], "output": ["text"]}`
  - **`limit`**: `{"context": int, "input": int (可选), "output": int}`
  - **`cost`（单位：USD / 1M tokens，数值型！）**：
    - 键集：`input`, `output`, `cache_read`, `cache_write`, `reasoning`, `input_audio`, `output_audio`, `tiers`（`list[dict]`，如 272k/200k 阶梯价）, `context_over_200k`（`dict`）
  - `experimental`（如 `modes.fast.cost` priority tier）、`provider`
- **坑点**：同一模型会重复出现在数十个第三方 provider 下（如 `deepseek-v4.1-flash-1214` 挂在 `alibaba/` 下，而 `deepseek/` 官方下 `deepseek-v4-flash` 标记 `"status": "deprecated"` 但 `canonical_model_id` 都指向 `"deepseek/deepseek-v4.1-flash-1214"`！）。**必须优先读原厂 provider，并以 `canonical_model_id` 聚合去重！**

### 8.2 `https://openrouter.ai/api/v1/models`
- **HTTP & 规模**：`200 OK`, gzip, `Cache-Control: public, max-age=120, stale-while-revalidate=3600`, 解压 **`985,111 B`（962 KB）**，**`490` 个模型**。
- **顶层结构**：`{ "data": [...490...], "total_count": 490, "links": {...} }`
- **单个 model 对象全部 22 个字段**：
  - 标识：`id`, `canonical_slug`（**末尾带发布日期！** 如 `"openai/gpt-6.3-astra-20261211"`）, `alias_target`（仅 `~` 别名有，如 `{"slug": "google/gemini-helium", "name": "..."}`）, `hugging_face_id`, `is_open_weight`, `name`（带厂商前缀如 `"OpenAI: GPT-6.3 Astra"`）, `description`, `links`
  - 时间：`created`（Unix 秒整数，非 ISO 字符串！）、`knowledge_cutoff`, `expiration_date`
  - 上下文与模态：`context_length`, `top_provider` (`context_length`, `max_completion_tokens`, `is_moderated`), `architecture` (`modality`, `input_modalities`, `output_modalities`, `tokenizer`, `instruct_type`), `endpoints` (490/490)
  - **`pricing`（⚠️ 单位：USD / 1 token 的字符串！必须 `float(x) * 1_000_000`！）**：
    - 示例：`{"prompt": "0.000008", "completion": "0.00004", "web_search": "0.01", "input_cache_read": "0.0000004", "input_cache_write": "0.00001", "overrides": [{"min_prompt_tokens": 272000, ...}]}`
    - 全集键：`prompt`, `completion`, `input_cache_read`, `input_cache_write`, `input_cache_write_1h`, `internal_reasoning`, `image`, `image_token`, `image_output`, `audio`, `audio_output`, `input_audio_cache`, `request`, `web_search`, `overrides`
  - **思考能力**：`supported_parameters`、`default_parameters`、**`reasoning`**（384/490 非空！）：
    ```json
    {"mandatory": true, "default_enabled": true, "persistent": true, "supported_efforts": ["max", "xhigh", "high", "medium", "low"], "default_effort": "medium"}
    ```
  - **`benchmarks`（⭐ 282/490 非空，免 Key 白嫖宝藏！）**：
    - `artificial_analysis`（228/490）：含 14 键（`intelligence_index`, `coding_index`[已空], `agentic_index`[已空], `finance_and_accounting_index`, `strategy_and_ops_index`, `legal_index`, `healthcare_and_medical_index`, `engineering_index`, `economics_index`, `cyber_index`, `openness_index`, `multilingual_index`, `decision_index`, `coding_agent_index`）
    - `design_arena`（195/490）：数组，元素为 `{"arena": "models|agents", "category": "...", "elo": int, "win_rate": float, "rank": int}`（覆盖 `3d`, `codecategories`, `gamedev`, `website`, `uicomponent`, `dataviz`, `svg`, `fullstack`, `webapps`, `pdf`, `spreadsheet`, `mobileapps`, `androidnative`, `blender3d`, `codetovideo` 等）
  - `per_request_limits`（0/490 非空）、`supported_voices`
- **变体后缀与别名统计（入库主表前必过滤！）**：
  - `:batch`: **94** 条 | `:tee`: **21** 条 | `:free`: **14** 条 | `~` 前缀动态别名（如 `~google/gemini-helium-latest`）: **30** 条

---

## 9. 跨站旗舰模型真实字符串对照矩阵（2026 年 12 月 13 款主力）

> 以下全部为本轮实测原始字符串，未做任何人工美化。

| 标准名 | LMArena (`text` / `webdev` / `agent`) | AA (`name` / `release.slug`) | LiveBench v2 | Terminal-Bench (`tbench.ai` / sparse `sf_model`) | Epoch (`ECI` / `FM v2`) | ARC (`v2` / `v3` 标准) | OpenCompass (`key` / `model`) | DesignArena (`website`) | `models.dev` (官方) | `OpenRouter` (`id`) |
|--------|--------------------------------------|------------------------------|--------------|--------------------------------------------------|------------------------|------------------------|-------------------------------|-------------------------|---------------------|---------------------|
| **GPT-6.3 Astra** | `GPT-6.3 Astra (Max)` | `GPT-6.3 Astra (Max)` / `gpt-6-3-astra` *(另有 `(Persistent)`)* | `gpt-6.3-astra` | `GPT-6.3 Astra` `[max]` / `openai/gpt-6.3-astra` | `GPT-6.3 Astra` / `gpt-6.3-astra_max` | `GPT-6.3 Astra (Max)` | `gpt-6.3-astra` / `GPT-6.3 Astra (max)` | `gpt-6.3-astra-max` | `openai/gpt-6.3-astra` | `openai/gpt-6.3-astra` |
| **GPT-6.2 Sol** | `GPT-6.2 Sol (Max)` *(webdev/agent)* | `GPT-6.2 Sol (Max)` / `gpt-6-2-sol` | `gpt-6.2-sol` | `GPT-6.2 Sol` `[max]` | `GPT-6.2 Sol` / `gpt-6.2-sol_max` | `GPT-6.2 Sol (Max)` | `gpt-6.2-sol` / `GPT-6.2 Sol (max)` | `gpt-6.2-sol` | `openai/gpt-6.2-sol` | `openai/gpt-6.2-sol` |
| **Claude Opus 5.6** | `Claude Opus 5.6 (Medium)` *(webdev/agent: `(High)`)* | `Claude Opus 5.6 (Max, Default Fallback)` / `claude-opus-5-6` | `claude-opus-5.6` | **`Opus 5.6`** `[max]` / `anthropic/claude-opus-5-6` | `Claude Opus 5.6` / — | `Claude Opus 5.6 (Max)` | `claude-opus-5-6` / `Claude Opus 5.6 (max)` | — | `anthropic/claude-opus-5-6` | `anthropic/claude-opus-5.6` |
| **Claude Fable 5.2** | `Claude Fable 5.2 (Max)` *(webdev: `(xHigh)`)* | `Claude Fable 5.2 (Max, Default Fallback)` / `claude-fable-5-2` | `claude-fable-5.2` | **`Fable 5.2`** `[max]` | `Claude Fable 5.2` / `claude-fable-5-2_max` | `Claude Fable 5.2 (Max)` | `claude-fable-5-2` / `Claude Fable 5.2 (max)` | `claude-fable-5-2` | `anthropic/claude-fable-5-2` | `anthropic/claude-fable-5.2` |
| **Gemini 4 Carbon** | `Gemini 4 Carbon (High)` | `Gemini 4 Carbon (High)` / `gemini-4-carbon` | `gemini-4-carbon` | `Gemini 4 Carbon` `[high]` | `Gemini 4 Carbon` / `gemini-4-carbon_high` | v2 `(High)` / v3 `(Medium)` + `Provider Adapter` | `gemini-4-carbon` / `Gemini 4 Carbon (high)` | `gemini-4-carbon` | `google/gemini-4-carbon` | `google/gemini-4-carbon` |
| **Gemini 4 Neon** | `Gemini 4 Neon (xHigh)` | `Gemini 4 Neon (Xhigh)` / `gemini-4-neon` | `gemini-4-neon` | `Gemini 4 Neon` `[xhigh]` / `gemini/gemini-4-neon` | `Gemini 4 Neon` / `gemini-4-neon_xhigh` | v2 `(XHigh)` / v3 **仅 Adapter** | `gemini-4-neon` / `Gemini 4 Neon (xhigh)` | `gemini-4-neon` | `google/gemini-4-neon` | `google/gemini-4-neon` |
| **Gemini Helium** | `Gemini Helium (xHigh)` | `Gemini Helium (High)` / `gemini-helium` | `gemini-helium` | `Gemini Helium` `[xhigh]` / `gemini/gemini-helium` | `Gemini Helium` / `gemini-helium_xhigh` | — | — | `gemini-helium` | `google/gemini-helium` | `google/gemini-helium` *(另有 `~google/gemini-helium-latest`)* |
| **DeepSeek V4.1 Flash** | `DeepSeek-V4.1-Flash-20261214 (Max)` *(webdev/agent)* | `DeepSeek V4.1 Flash 1214 (Max)` / `deepseek-v4-1-flash` | `deepseek-v4.1-flash-1214` / `-1017` | `DeepSeek V4.1 Flash 1214` `[max]` / `openrouter/deepseek/deepseek-v4.1-flash-1214` | `DeepSeek V4.1 Flash 1017` / `..._max` | v2: `0731` / v3: `DeepSeek V4.1 Flash (Max)` | `deepseek-v4.1-flash-1214` / `deepseek-flash` (=`1017`!) | **`deepseek-v4-1-flash-1214`** | `deepseek/deepseek-flash` (`canonical=1214`), `deepseek/deepseek-v4-flash` (deprecated) | `deepseek/deepseek-v4.1-flash-1214` |
| **Qwen4 Max** | `Qwen4-Max (xHigh)` *(webdev/agent)* | `Qwen4 Max` / `qwen4-max` | `qwen4-max` | `Qwen4 Max` `[xhigh]` / `dashscope/qwen4-max` | `Qwen4-Max` / `qwen4-max_xhigh` | — | `qwen4-max` / `Qwen4-Max (xhigh)` | — | `alibaba/qwen4-max` | `qwen/qwen4-max` |
| **Grok 4.7** | `Grok 4.7 (xHigh)` *(webdev)* | `Grok 4.7 (Xhigh)` / `grok-4-7` | `grok-4.7` | `Grok 4.7` `[xhigh]` | `Grok 4.7` / `grok-4.7_xhigh` | `Grok 4.7 (XHigh)` | `grok-4.7` / `Grok 4.7 (xhigh)` | `grok-4.7` | `xai/grok-4.7` | `x-ai/grok-4.7` |
| **Kimi K3.1 Pro** | `Kimi K3.1 Pro (Max)` *(text #53 / webdev / agent)* | `Kimi K3.1 Pro (Max)` / `kimi-k3-1-pro` | `kimi-k3.1-pro` | `Kimi K3.1 Pro` `[max]` | `Kimi K3.1 Pro` / **`kimi-k3.1-pro-together_max`** | — | `kimi-k3.1-pro` / `Kimi K3.1 Pro (max)` | `kimi-k3.1-pro` | `moonshotai/kimi-k3.1-pro` | `moonshotai/kimi-k3.1-pro` |
| **GLM-5.4** | `GLM-5.4 (Max)` *(webdev/agent)* | `GLM-5.4 (Max)` / `glm-5-4` | `glm-5.4` | **`GLM 5.4`** `[max]` / `openrouter/z-ai/glm-5.4` | `GLM-5.4` / `glm-5.4_max` | — | `glm-5.4` / `GLM-5.4 (max)` | `glm-5.4` | `zhipuai/glm-5.4` / `zai/glm-5.4` | `z-ai/glm-5.4` |
| **MiniMax-M4** | `MiniMax-M4` *(text #87 / webdev / agent)* | `MiniMax-M4 (Max)` / `minimax-m4` | `minimax-m4` | — | — | — | `minimax-m4` / `MiniMax M4 (max)` | `minimax-m4-highspeed` | `minimax/MiniMax-M4` | `minimax/minimax-m4` |

### 必须写进别名规范化（Canonicalizer）的 8 大规则
1. **剥离厂商前缀**：`openai/`, `anthropic/`, `google/`, `deepseek/`, `alibaba/`, `qwen/`, `x-ai/`, `xai/`, `z-ai/`, `zhipuai/`, `zai/`, `moonshotai/`, `minimax/`, `dashscope/`, `gemini/`, `openrouter/`, `~`；以及 OR `name` 中的 `"OpenAI: "`。
2. **剥离特殊运行时/路由后缀**：
   - AA 的 `, Default Fallback`、`(Persistent)`
   - Epoch 的 `-together`（`kimi-k3.1-pro-together_max`）、`-fallback`（`claude-fable-5-2-fallback_max`）、`-pre-release`、`-web-app`
   - ARC 的 `- Provider Adapter` / `-provider-adapter`（**直接整行过滤不参与标准榜合并！**）
   - OR 的 `:batch`、`:free`、`:tee`
3. **统一抽取并剥离 Effort 标签**（单独存为 `effort` 字段，切勿丢进基模型名！）：
   - 括号形式：`(Max)`, `(xHigh)`, `(Xhigh)`, `(XHigh)`, `(High)`, `(Medium)`, `(Low)`, `(Minimal)`, `(None)`, `(Thinking)`
   - 下划线形式（Epoch）：`_max`, `_xhigh`, `_high`, `_medium`, `_low`, `_unknown`, `_32K`, `_64K`
   - 横杠形式（DesignArena / LB v1）：`-max`, `-xhigh`, `-high`, `-xhigh-effort`, `-thinking-64k-high-effort`
4. **版本号小数点 ↔ 短横线 ↔ 空格归一化**：
   - `claude-opus-5-6`（AA slug / models.dev / OC key / DA）↔ `claude-opus-5.6`（OR / LiveBench）
   - `gpt-6-3-astra`（AA slug / ARC modelId）↔ `gpt-6.3-astra`（其它）
   - `deepseek-v4-1-flash-1214`（DA）↔ `deepseek-v4.1-flash-1214`（其它）
   - `kimi-k3-1-pro`（AA slug）↔ `kimi-k3.1-pro`（其它）
   - `GLM 5.4`（tbench.ai）↔ `GLM-5.4`（其它）
5. **日期快照归一化（注意 8 位 vs 4 位冲突！）**：
   - LMArena 用 `20261214`（8 位），而 AA / LB / OC / OR / models.dev 用 `1214`（4 位月日）！
   - **特例映射坑**：在 OpenCompass `modelBase` 中，`key="deepseek-flash"` 实际对应 `DeepSeek-V4.1-Flash-1017`；而在 `models.dev` 中，`deepseek/deepseek-flash` 的 `canonical_model_id` 是 `deepseek/deepseek-v4.1-flash-1214`！**绝不可把不同站点的裸 alias `deepseek-flash` 直接当成同一快照！**
6. **补全被简称丢掉的家族前缀**：`tbench.ai` 中 `"Opus 5.6"` / `"Sonnet 5.6"` / `"Fable 5.2"` 需依据 `model_org == "Anthropic"` 自动补 `"Claude "`（或直接用 sparse `submissions/` 中的 `source_filter.model_name`）。
7. **大小写与标点归一**：`MiniMax-M4` vs `MiniMax M4` vs `minimax-m4`、`Qwen4-Max` vs `Qwen4 Max`、`xHigh`/`XHigh`/`Xhigh` 全部 `.lower()` + 统一分隔符后比对。
8. **保留 `non-LLM` / `variant` 隔离**：`openai/gpt-6.3-astra-healthcare`、`*-highspeed`、`*-GGUF`、`*-nvfp4`、`*-prime`、`-customtools` 须视为独立变体，避免覆盖旗舰主行分数。
