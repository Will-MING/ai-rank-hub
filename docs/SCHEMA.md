# AI 智榜 · PrismRank（`ai-rank-hub`）数据契约与 Schema 规范

- **文档版本**：`1.2.0`
- **对应 Schema 版本**：`schema_version: "1.0.0"`
- **对应评分规范版本**：`scoring_version: "2026-Q4-v3"`
- **对应类型定义**：[`rankings.d.ts`](./rankings.d.ts)（严格 1:1 映射，任何字段变更必须同步修改两份文件并触发校验）
- **对应算法规范**：[`ALGORITHM.md`](./ALGORITHM.md)
- **对应产品文档**：[`PRD.md`](./PRD.md)

---

## 1. 全局文件清单与目录布局

```text
ai-rank-hub/
├── config/
│   ├── sources.yaml              # 数据源采集地址、频率、健康/陈旧阈值、字段映射与开关
│   ├── aliases.yaml              # 三层实体 ID 注册表、人工权威别名映射、正则清洗与排除规则
│   └── anchors.json              # 版本冻结的 40/85 双锚点、预变换、相关组与冷启动兜底配置
├── data/
│   ├── latest.json               # 【核心热数据】前端首屏唯一必读文件，硬预算 < 300 KB
│   ├── archive.json              # 【冷数据按需加载】被精简出 latest.json 的长尾/停更资料库模型（同 ModelEntry 结构）
│   └── history/
│       ├── index.json            # 历史快照日期索引（供曲线图按需拉取，避免前端扫目录）
│       └── YYYY-MM-DD.json       # UTC 每日快照（精简时序字段，供排名趋势与历史回放）
├── docs/
│   ├── PRD.md
│   ├── SCHEMA.md
│   ├── ALGORITHM.md
│   └── rankings.d.ts
└── frontend/                     # 静态 PWA（直接引用 rankings.d.ts）
```

> **核心数据源统计口径**：产品定位为「6 大核心榜单板块 + 1 可选加分项 + 2 元数据底座」。在工程配置 `sources.yaml` 中，第 5 板块（Epoch AI & ARC Prize）拆分为 `epoch_ai` 与 `arc_prize` 两个独立采集器以便精细化健康监控与陈旧告警，因此共有 **7 个核心榜源 + 1 个可选榜源（`design_arena`）+ 2 个元数据底座（`models_dev`、`openrouter`）= 10 个 `source_id`**。

---

## 2. 统一枚举与主键规范

### 2.1 三层模型实体 ID（铁律 4）

| 层级 | 字段名 | 正则约束 | 语义与合并规则 | 示例 |
| --- | --- | --- | --- | --- |
| 1. 家族层 | `family_id` | `^[a-z0-9]+(?:-[a-z0-9.]+)*$` | 同代模型家族折叠键；前端默认按此折叠展示最强档 | `claude-opus-4-5`, `gpt-5-2`, `deepseek-v3-2` |
| 2. 检查点层 | `checkpoint_id` | `^[a-z0-9]+(?:-[a-z0-9.]+)*(?:@(?:[0-9]{4}-[0-9]{2}(?:-[0-9]{2})?|latest|preview))?$` | 具体权重/API 快照；不同发布日期绝不静默合并 | `claude-opus-4-5@2025-11`, `gpt-5-2@2025-12-11` |
| 3. 评测变体层（主键） | `eval_variant_id` | `<checkpoint_id>::<effort>` | `latest.json` 全局唯一主键；不同推理档位绝不合并 | `gpt-5-2@2025-12-11::xhigh` |

> `effort` 允许枚举值（`EffortTier`）：
> `"non-thinking" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "default"`
> - `non-thinking`：明确关闭思考/推理模式（如混合推理模型的非思考模式）。
> - `default`：上游未区分或未披露推理档位时的占位档；绝不得把已知 `low`/`high` 改写为 `default` 与之合并。

### 2.2 核心枚举

- **`BucketId`**（顺序固定，用于 URL 配方 `?w=20,25,25,15,15` 编码）：
  1. `"human_pref"`（人类偏好，默认 `0.20`）
  2. `"reasoning_math"`（抗污染推理与数学，默认 `0.25`）
  3. `"coding_agent"`（编程与 Agent，默认 `0.25`）
  4. `"chinese"`（中文生态，默认 `0.15`）
  5. `"composite_scale"`（综合与客观标尺，默认 `0.15`）

- **`SourceId`**：
  `"lmarena" | "artificial_analysis" | "livebench" | "terminal_bench" | "epoch_ai" | "arc_prize" | "opencompass" | "design_arena" | "models_dev" | "openrouter"`

- **`SourceKind`**：
  `"benchmark" | "metadata"`

- **`SourceTier`**：
  `"core" | "optional" | "metadata"`

- **`SourceStatus`**：
  `"ok" | "stale" | "degraded" | "error" | "disabled"`
  - `ok`：最近一次抓取成功且距今 ≤ `stale_after_hours`。
  - `stale`：最近一次抓取成功但已超 `stale_after_hours`（继续使用上次缓存快照，前端提示陈旧）。
  - `degraded`：部分子接口失败或条目数量较上次骤降 > 20%，保留可用子集。
  - `error`：抓取彻底失败且回退至历史缓存（附 `last_error`）。
  - `disabled`：配置中主动关闭。

- **`AdmissionTier`**：
  `"main" | "preview" | "library"`
  - `main`：有效权重覆盖率 `coverage >= 0.60` 且覆盖核心桶数 `>= required_buckets(W)`（默认 `3`）。
  - `preview`：`0.25 <= coverage < 0.60`，或 `coverage >= 0.60` 但覆盖桶数不足；不占主榜名次。
  - `library`：`coverage < 0.25`；仅在资料库/搜索对比中展示。

- **`MetricId`**（共 21 项活跃原子/受限复合指标：16 项 `core` + 5 项 `optional`）：
  - `human_pref`（2 core + 2 optional）：`lmarena_overall`、`livebench_design`、`lmarena_webdev`*(optional)*、`design_arena_elo`*(optional)*
  - `reasoning_math`（5 core + 1 optional）：`livebench_reasoning`、`livebench_research`、`frontiermath`、`arc_agi_2`、`lmarena_math`、`arc_agi_3`*(optional)*
  - `coding_agent`（5 core + 1 optional）：`terminal_bench_4`、`livebench_coding`、`livebench_agentic_coding`、`livebench_data_analysis`、`lmarena_coding`、`lmarena_agent`*(optional)*
  - `chinese`（2 core + 1 optional）：`opencompass_cn_overall`、`lmarena_chinese`、`opencompass_cn_reasoning`*(optional)*
  - `composite_scale`（2 core）：`aa_intelligence_index`、`epoch_eci`

- **`MetricRole`**：`"core" | "optional"`
- **`MetricUnit`**：`"elo" | "pct" | "index" | "eci"`
- **`ScalingMode`**：`"dual_anchor" | "robust_z_fallback"`
- **核心枚举补充**：
  - `TransformType`：`"identity" | "unit_to_pct" | "logit_pct" | "log1p_inv"`
  - `PricingSourceId`：`"models_dev" | "openrouter" | "artificial_analysis"`
  - `PerfSourceId`：`"artificial_analysis" | "opencompass"`
- **`PresetId`**：`"balanced" | "coding_agent" | "reasoning_math" | "chinese_daily" | "value_pick"`
- **`CostMode`**：`"task_cost" | "unit_price" | "task_tokens"`（默认 `"task_cost"`，按跨榜几何锚定的每任务实测美元计算 `value_utility` 与帕累托前沿）
- **`SortField`**：`"composite_score" | "value_utility" | "task_cost_usd" | "out_tokens_k" | "blended_3to1_per_1m_usd" | "output_tok_per_s" | "ttft_s" | "epoch_eci" | "release_date"`（前端亦允许按任意 `MetricId` 或 `BucketId` 动态排序）

---

## 3. `data/latest.json` 完整结构规范

### 3.1 顶层对象 `LatestRankingsPayload`

| 字段名 | 类型 | 必填 | 语义说明 |
| --- | --- | --- | --- |
| `schema_version` | `string` | 是 | Schema 契约版本，当前固定 `"1.0.0"` |
| `scoring_version` | `string` | 是 | 评分算法版本，当前 `"2026-Q4-v3"` |
| `anchors_version` | `string` | 是 | 冻结锚点版本，源自 `config/anchors.json` |
| `generated_at` | `string` | 是 | ISO-8601 UTC 构建时间，如 `"2026-12-26T02:00:15Z"` |
| `snapshot_date` | `string` | 是 | UTC 快照日期 `"YYYY-MM-DD"`，与 `history/YYYY-MM-DD.json` 对齐 |
| `scoring` | `ScoringConfig` | 是 | 供前端纯函数同构重算的全部超参数（默认权重、收缩阈值、效用参数） |
| `presets` | `WeightPreset[]` | 是 | 5 套内置场景权重配方 |
| `catalog` | `CatalogMeta` | 是 | 桶顺序、指标定义、相关组与来源归因元数据（单处存储避免每行重复） |
| `sources` | `SourceHealth[]` | 是 | 全部 10 个数据源的健康与新鲜度快照 |
| `stats` | `DatasetStats` | 是 | 统计摘要（各分层模型数、归档数、字节预算自报） |
| `models` | `ModelEntry[]` | 是 | 活跃/主流评测变体数组，默认按 `tier`（`main` → `preview` → `library`）、`composite_score` 降序排列 |
| `pareto_frontier_ids` | `string[]` | 是 | 默认权重下位于商业 API 性价比帕累托前沿的 `eval_variant_id` 列表，按 `blended_3to1_per_1m_usd` 升序 |
| `archive_available` | `boolean` | 是 | 是否存在可按需加载的 `data/archive.json` |

### 3.2 `scoring: ScoringConfig`

| 字段名 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `bucket_order` | `BucketId[]` | `["human_pref","reasoning_math","coding_agent","chinese","composite_scale"]` | 固定顺序，与 URL `?w=` 对齐 |
| `default_weights` | `Record<BucketId, number>` | `{0.20, 0.25, 0.25, 0.15, 0.15}` | 默认 5 桶权重，之和严格等于 `1.0` |
| `default_prior_p35` | `number` | 计算值（如 `54.82`） | 默认权重下 `main` 队列的 `obs_weighted_mean` 第 35 百分位（Type-7 线性插值） |
| `prior_quantile` | `number` | `0.35` | 保守收缩先验分位数 |
| `alpha_min` | `number` | `0.15` | 收缩强度下限 |
| `alpha_max` | `number` | `0.75` | 收缩强度上限 |
| `main_min_coverage` | `number` | `0.60` | 主榜最小有效权重覆盖率 |
| `preview_min_coverage` | `number` | `0.25` | 预览区最小有效权重覆盖率 |
| `main_min_buckets` | `number` | `3` | 主榜要求的最少已覆盖核心桶数（活跃桶数 < 3 时取 `min(3, active_buckets)`） |
| `bucket_covered_min` | `number` | `0.20` | 判定某桶为“已覆盖”所需的桶内最小 `coverage` |
| `corr_lambda` | `number` | `1.0` | 桶内相关性软折扣系数 |
| `within_bucket_rho` | `Record<string, number>` | `{"a\|b": 0.91, ...}` | 桶内同组正向 Spearman 秩相关系数（用于前端数据源删减零漂移重算 Stage 4） |
| `eb_prior` | `EbPriorConfig` | `{ mu0: 69.0, tau2: 165.0 }` | v3 经验贝叶斯全局先验 |
| `source_sigma2` | `Partial<Record<SourceId, number>>` | 冻结源误差方差表 | v3 源精度加权 EB 方差 $\sigma_s^2$ |
| `bucket_sigma` | `Partial<Record<BucketId, number>>` | `{7.0, 5.5, 5.5, 6.5, 5.5}` | v3 Formula F2 缺失桶残差标准差 $\sigma_b$ |
| `bucket_corr_r` | `number` | `0.40` | v3 缺失桶相关系数 $r$ |
| `preliminary` | `PreliminaryConfig` | `{ min_core_sources: 2, high_signal_single_sources: [...], max_score_se: 6.5 }` | v3 初步评估准入门槛 |
| `value_utility` | `ValueUtilityConfig` | `{ beta: 10.0, price_ref_usd: 1.0, price_floor_usd: 0.05, exclude_zero_price_from_pareto: true }` | 对数性价比效用 $U_m$ 与帕累托参数 |
| `drift_tolerance` | `number` | `0.01` | 前后端默认权重最大允许绝对误差 |

### 3.3 `presets: WeightPreset[]`

| 字段名 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `PresetId` | 预设 ID |
| `label_zh` | `string` | 中文名（如 `"编程与 Agent"`） |
| `description_zh` | `string` | 一句话场景说明 |
| `weights` | `Record<BucketId, number>` | 5 桶权重，之和严格等于 `1.0` |
| `default_sort` | `SortField` | 点击预设时的建议默认排序字段 |
| `suggested_max_price` | `number \| null` | 可选建议价格上限（仅作前端提示筛选，如 `value_pick` 可设 `null` 或 `5.0`） |

### 3.4 `catalog: CatalogMeta`

- `buckets: BucketMeta[]`：
  - `id: BucketId`
  - `label_zh: string`
  - `label_en: string`
  - `default_weight: number`
  - `description_zh: string`
- `metrics: Record<MetricId, MetricMeta>`：
  - `id: MetricId`
  - `bucket_id: BucketId`
  - `source_id: SourceId`
  - `label_zh: string`
  - `label_en: string`
  - `role: MetricRole`（`"core"` | `"optional"`）
  - `counts_toward_coverage: boolean`（`core` 为 `true`，`optional` 为 `false`）
  - `unit: MetricUnit`
  - `base_weight: number`（同一桶内 `core` 指标 `base_weight` 之和严格等于 `1.0`）
  - `correlation_group: string`（如 `"arena_web"`, `"lb_code"`, `"oc_cn"`, `"arc"`, `"composite_idx"`）
  - `group_cap: number`（单相关组在桶内的最大权重占比上限，区间 `(0, 1]`）
  - `scaling_mode: ScalingMode`（`"dual_anchor"` 或 `"robust_z_fallback"`）
  - `transform: TransformType`（`"identity" | "unit_to_pct" | "logit_pct" | "log1p_inv"`）
  - `higher_is_better: boolean`
  - `anchor_40: number | null`（变换空间 40 分锚点；冷启动兜底时为 `null`）
  - `anchor_85: number | null`（变换空间 85 分锚点；冷启动兜底时为 `null`）
  - `is_composite_source: boolean`（复合源标识，如 `aa_intelligence_index`、`epoch_eci`、`opencompass_cn_overall` 为 `true`，供瀑布抽屉提示防重复计票）
  - `overlap_note?: string`（可选重叠度说明）

### 3.5 `sources: SourceHealth[]` 与 `stats: DatasetStats`

`sources` 数组字段：

| 字段名 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | `SourceId` | 是 | 数据源唯一标识 |
| `name` | `string` | 是 | 展示名称，如 `"LMArena (Arena.ai)"` |
| `kind` | `SourceKind` | 是 | `"benchmark"` 或 `"metadata"` |
| `tier` | `SourceTier` | 是 | `"core"` / `"optional"` / `"metadata"` |
| `status` | `SourceStatus` | 是 | 健康状态 |
| `homepage_url` | `string` | 是 | 官方主页或归因链接 |
| `license` | `string` | 是 | 授权说明（如 `"CC BY 4.0"`, `"Public Dataset"`） |
| `attribution` | `string` | 是 | 前端页脚/抽屉必显归因文本 |
| `last_fetched_at` | `string \| null` | 是 | 最近一次成功抓取的 UTC ISO 时间 |
| `source_updated_at` | `string \| null` | 是 | 上游数据自身最后更新日期/时间戳（如能解析） |
| `record_count` | `number` | 是 | 本次清洗后命中的有效记录数 |
| `stale_after_hours` | `number` | 是 | 陈旧告警阈值（小时） |
| `last_error` | `string \| null` | 是 | 异常简短摘要（`ok` 时为 `null`） |

`stats: DatasetStats` 字段：

| 字段名 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `total_models` | `number` | 是 | `latest.json` 中 `models.length` |
| `main_count` | `number` | 是 | 默认权重下主榜变体数 |
| `preview_count` | `number` | 是 | 默认权重下预览区变体数 |
| `library_count` | `number` | 是 | 默认权重下保留在 `latest.json` 的资料库变体数 |
| `preliminary_count` | `number` | 否 | `latest.json` 中独立初步评估（非同检查点多档）变体数 |
| `sibling_effort_count` | `number` | 否 | `latest.json` 中同检查点多档思考锚定变体数 |
| `archive_count` | `number` | 是 | 已分流至 `data/archive.json` 的模型数 |
| `family_count` | `number` | 是 | `latest.json` 中去重后的 `family_id` 数量 |
| `pareto_count` | `number` | 是 | `pareto_frontier_ids.length` |
| `payload_bytes` | `number` | 是 | 序列化前估算 / 上次构建写入的 UTF-8 字节数 |
| `drift_max_abs` | `number` | 是 | CI 同构校验测得的前后端默认权重最大绝对分差（必须 `< 0.01`） |

### 3.6 `models[i]: ModelEntry`

> **体积优化原则**：`models` 中允许为 `null` 的固定核心数值字段保留显式 `null`（确保前端无 `undefined` 歧义）；纯附加追溯字段（`ref`、`external_ids`、`aliases_matched`）采用可选属性 `?:`，无值时直接省略键。

| 字段名 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `eval_variant_id` | `string` | 是 | 主键 `<checkpoint_id>::<effort>` |
| `checkpoint_id` | `string` | 是 | 检查点 ID |
| `family_id` | `string` | 是 | 家族折叠 ID |
| `display_name` | `string` | 是 | 英文原名 + 档位简标，如 `"Claude Opus 4.5 (High)"` |
| `family_name` | `string` | 是 | 家族展示名，如 `"Claude Opus 4.5"` |
| `provider` | `string` | 是 | 规范化厂商标识（小写 slug），如 `"anthropic"`, `"openai"`, `"google"`, `"deepseek"`, `"alibaba"` |
| `provider_label` | `string` | 是 | 厂商展示名，如 `"Anthropic"`, `"DeepSeek"` |
| `effort` | `EffortTier` | 是 | 推理档位 |
| `is_reasoning` | `boolean` | 是 | 是否为推理/思考型变体（`effort === "non-thinking"` 时为 `false`） |
| `is_open_weights` | `boolean` | 是 | 是否开源权重 |
| `is_domestic` | `boolean` | 是 | 是否中国大陆厂商/国产模型 |
| `release_date` | `string \| null` | 是 | 发布日期 `"YYYY-MM-DD"` 或 `null` |
| `context_k` | `number \| null` | 是 | 最大上下文长度（单位：K tokens，如 `200`, `1000`；按 1K = 1000 或上游标准口径记录） |
| `params_b` | `number \| null` | 是 | 总参数量（B），闭源为 `null` |
| `active_params_b` | `number \| null` | 是 | MoE 激活参数量（B），非 MoE/闭源为 `null` |
| `tier` | `AdmissionTier` | 是 | 默认权重下准入分层 |
| `rank` | `number \| null` | 是 | 主榜默认名次（1-based）；`preview`/`library` 固定为 `null`（不占主榜名次） |
| `is_family_best` | `boolean` | 是 | 默认权重下是否为该 `family_id` 的最强变体（注：前端切换权重时实时重算折叠代表） |
| `composite_score` | `number \| null` | 是 | 收缩后总分（保留 2 位小数存储）；无任何有效指标时为 `null` |
| `obs_weighted_mean` | `number \| null` | 是 | 收缩前的观测加权均分 $\bar{S}_m^{\text{obs}}$ |
| `coverage` | `number` | 是 | 默认权重下的有效权重覆盖率 $C_m \in [0, 1]$（保留 4 位小数） |
| `covered_buckets` | `number` | 是 | 已覆盖核心桶数（满足桶内 `coverage >= 0.20`） |
| `shrinkage_alpha` | `number` | 是 | 自适应收缩或经验贝叶斯插补权重 $\alpha(C_m)$ |
| `shrinkage_delta` | `number` | 是 | 修正量 `composite_score - obs_weighted_mean` |
| `eb_theta` | `number \| null` | 否 | v3 源精度经验贝叶斯潜在能力 $\theta_m^{\text{EB}}$（3 位小数） |
| `eb_se_theta` | `number \| null` | 否 | v3 $\theta_m^{\text{EB}}$ 后验标准误（3 位小数） |
| `core_source_count` | `number` | 否 | 命中核心指标的不同数据源数量 |
| `preliminary_eligible` | `boolean` | 否 | 是否满足初步评估源覆盖/高信号源准入条件 |
| `score_se` | `number \| null` | 否 | v3 校准综合分标准误 `±SE`（满覆盖为 `0.0`） |
| `estimation_method` | `EstimationMethod` | 否 | `"direct" \| "eb_blend" \| "sibling_anchor"` |
| `is_preliminary` | `boolean` | 否 | 是否为合规非主榜初步评估或多档锚定变体 |
| `sibling_anchor` | `SiblingAnchorInfo` | 否 | 同检查点主榜父模型锚定信息 `{ parent_id, delta, se_base, n_sources }`（无则省略） |
| `rank_delta_7d` | `number \| null` | 是 | 相对 7 日前快照的主榜名次变化（正数 = 上升，如 `+2`；无历史或非主榜为 `null`） |
| `rank_delta_30d` | `number \| null` | 是 | 相对 30 日前快照的主榜名次变化 |
| `value_utility` | `number \| null` | 是 | 性价比对数效用分 $U_m$；缺总分或缺有效价格时为 `null` |
| `is_pareto` | `boolean` | 是 | 默认权重下是否在商业 API 帕累托前沿上 |
| `pricing` | `PricingInfo` | 是 | 价格对象（见 3.7） |
| `perf` | `PerfInfo` | 是 | 速度与延迟对象（见 3.8） |
| `epoch_eci` | `number \| null` | 是 | Epoch ECI 原始跨代标尺分（独立列展示） |
| `buckets` | `Record<BucketId, BucketScore>` | 是 | 5 个能力桶的预计算分数与覆盖率（前端实时滑块重算直接读取！） |
| `metrics` | `Partial<Record<MetricId, MetricObservation>>` | 是 | 已观测到的指标明细（未观测指标省略键以节省体积） |
| `external_ids` | `ExternalIds` | 否 | 可选外部映射（`models_dev`, `openrouter`） |
| `reasoning_options` | `string[]` | 否 | 可选，来自 `models.dev` 的支持档位清单（如 `["low","medium","high","xhigh"]`） |
| `notes` | `string` | 否 | 可选极短注解（如 `"预览版仅限 API"`） |

### 3.7 `PricingInfo`、`PerfInfo`、`BucketScore`、`MetricObservation`

```json
{
  "pricing": {
    "input": 5.0,
    "output": 25.0,
    "cached": 0.5,
    "blended_3to1": 10.0,
    "is_free_tier": false,
    "source": "models_dev",
    "lb_avg_cost": 1.42,
    "tb_avg_cost": 2.18
  },
  "perf": {
    "tok_s": 88.4,
    "ttft_s": 1.32,
    "source": "artificial_analysis"
  },
  "buckets": {
    "human_pref":      { "score": 84.120, "coverage": 1.0000, "n": 4 },
    "reasoning_math":  { "score": 81.650, "coverage": 0.9000, "n": 4 },
    "coding_agent":    { "score": 86.400, "coverage": 0.8500, "n": 4 },
    "chinese":         { "score": 76.200, "coverage": 1.0000, "n": 3 },
    "composite_scale": { "score": 83.900, "coverage": 1.0000, "n": 2 }
  },
  "metrics": {
    "lmarena_overall": { "raw": 1456, "scaled": 86.10, "w": 0.54, "ref": "https://lmarena.ai" },
    "terminal_bench_4": { "raw": 62.4, "scaled": 88.20, "w": 0.34 }
  }
}
```

- `PricingInfo`：单位统一为 **USD / 1M tokens**（`lb_avg_cost`、`tb_avg_cost` 为单次基准运行均价 USD，无值时为 `null`）；`blended_3to1 = (3 * input + 1 * output) / 4`；`source` 为 `"models_dev" | "openrouter" | "artificial_analysis" | null`。
- `PerfInfo`：`tok_s`（输出吞吐 tokens/s）、`ttft_s`（首字延迟秒），`source` 为 `"artificial_analysis" | "opencompass" | null`。
- `BucketScore`：
  - `score: number | null`（桶内加权缩放均分，**存储保留 3 位小数**以保证前后端滑块重算漂移 `< 0.001`，界面展示按 1–2 位小数；`n === 0` 时为 `null`）
  - `coverage: number`（仅按 `counts_toward_coverage: true` 的核心指标计算，`[0, 1]`，保留 4 位小数）
  - `n: number`（该桶内已观测指标总数，含 `optional`）
- `MetricObservation`：
  - `raw: number`（统一单位后的原始值：`pct` 一律为 `0–100` 而非 `0–1`）
  - `scaled: number`（40/85 双锚点或冷启动兜底缩放后的分数，`>= 0`，顶部不封顶）
  - `w: number`（**桶内最终归一化有效权重**，含相关性折扣与 `group_cap`，同一桶内所有已观测指标的 `w` 之和等于 `1.0000`！）
  - `ci?: [number, number]`（可选 95% 置信区间，原始单位，仅 LMArena/Terminal-Bench 有值时附带）
  - `ref?: string`（可选具体提交/溯源链接，如 GitHub `submissions/*.json` URL；省略时前端按 `metric.source_id` 到顶层 `sources` 数组中查找对应 `homepage_url`）

### 3.8 体积预算与精简策略（硬目标 `< 300 KB`）

| 项目 | 估算单价 | 规模估算 | 预计体积 |
| --- | --- | --- | --- |
| 顶层 `meta` + `scoring` + `presets` + `catalog` + `sources` | — | 固定 | ~16 KB |
| 160 个活跃模型（minified JSON，省略可选空键） | ~1.25 KB / 模型 | 160 个（~70 主榜 + ~50 预览 + ~40 核心资料库） | ~200 KB |
| **合计（未压缩）** | — | — | **~216 KB**（gzip 后 ~45 KB） |

**CI 门禁规则**：
1. 生产构建输出一律 `json.dumps(..., separators=(",", ":"), ensure_ascii=False)`（无缩进空白）。
2. `stats.payload_bytes > 250_000`：CI 输出 Warning。
3. `stats.payload_bytes > 300_000`：触发自动分流——按 `tier`（优先裁减 `library`）、再按 `release_date`（最旧者）与 `coverage` 将尾部模型移入 `data/archive.json`；若剔除全部 `library` 后仍 `> 300_000`，CI 硬失败并报警。
4. 默认保留规则：`main` 全量保留、`preview` 全量保留（上限 80 个）、`library` 保留最近 180 天内发布或带知名旗舰标识的前 40–60 个。
5. `data/archive.json`（`ArchivePayload`）结构：`{ schema_version, scoring_version, anchors_version, generated_at, models: ModelEntry[] }`，仅在用户切入「资料库」搜索全部模型时按需拉取。

---

## 4. `data/history/YYYY-MM-DD.json` 与 `data/history/index.json`

### 4.1 `history/index.json`

```json
{
  "schema_version": "1.0.0",
  "updated_at": "2026-12-26T02:00:15Z",
  "snapshots": [
    { "date": "2026-12-26", "path": "data/history/2026-12-26.json", "scoring_version": "2026-Q4-v1", "anchors_version": "2026-12-v1", "main_count": 68, "model_count": 158 }
  ]
}
```

### 4.2 `history/YYYY-MM-DD.json`（每日精简快照）

为避免仓库随天数膨胀，每日快照仅记录排名/分数/价格/速度时序所需最小字段（约 `25–40 KB / 天`，一年仅 `~12 MB`）：

| 字段名 | 类型 | 说明 |
| --- | --- | --- |
| `schema_version` | `string` | `"1.0.0"` |
| `snapshot_date` | `string` | `"YYYY-MM-DD"` |
| `scoring_version` | `string` | 评分规范版本（历史曲线遇到版本切换时前端必须绘制垂直分割虚线，禁跨口径伪连线） |
| `anchors_version` | `string` | 冻结锚点版本 |
| `default_prior_p35` | `number` | 当日先验值 |
| `rows` | `HistoryModelPoint[]` | 数组：`{ id, f, tier, rank, score, obs, cov, u, p, tok_s, ttft_s, eci, b }` |

其中短键映射（严格记录于 `rankings.d.ts` `HistoryModelPoint`）：
- `id`: `eval_variant_id`
- `f`: `family_id`
- `tier`: `AdmissionTier`
- `rank`: `number | null`
- `score`: `number | null`（`composite_score`）
- `obs`: `number | null`（`obs_weighted_mean`）
- `cov`: `number`（`coverage`）
- `u`: `number | null`（`value_utility`）
- `p`: `number | null`（`blended_3to1`）
- `tok_s`: `number | null`
- `ttft_s`: `number | null`
- `eci`: `number | null`
- `b`: `Record<BucketId, number | null>`（5 桶分数）

**幂等性原则**：同一 UTC 日期重复运行采集流水线时，原子覆盖当日 `YYYY-MM-DD.json`，不产生重复条目。

---

## 5. 配置文件规范

### 5.1 `config/sources.yaml`

定义全部 10 个数据源的抓取策略、超时重试、字段映射与健康阈值：

```yaml
schema_version: "1.0.0"
defaults:
  timeout_seconds: 25
  max_retries: 2
  backoff_seconds: 3
  user_agent: "ai-rank-hub/1.0 (+https://github.com/<owner>/ai-rank-hub)"
  max_record_drop_ratio: 0.20   # 较上次有效条目骤降超 20% 判 degraded 并阻断脏覆盖

sources:
  lmarena:
    name: "LMArena (Arena.ai)"
    kind: benchmark
    tier: core
    enabled: true
    cadence_hours: 24
    stale_after_hours: 72
    homepage_url: "https://lmarena.ai/leaderboard"
    license: "Public Dataset"
    attribution: "LMArena (Arena.ai) Leaderboard via Hugging Face Dataset API"
    adapter: "adapters.lmarena"
    endpoints:
      dataset_api: "https://datasets-server.huggingface.co/rows"
    params:
      tracks: ["overall", "coding", "math", "chinese", "webdev", "agent"]

  artificial_analysis:
    name: "Artificial Analysis"
    kind: benchmark
    tier: core
    enabled: true
    cadence_hours: 24
    stale_after_hours: 72
    homepage_url: "https://artificialanalysis.ai"
    license: "CC BY 4.0 (OpenRouter Mirror)"
    attribution: "Intelligence Index & Speed by Artificial Analysis (via OpenRouter CC BY 4.0 mirror)"
    adapter: "adapters.artificial_analysis"
    endpoints:
      primary: "openrouter_aa_mirror"
      fallback: "aa_api_or_ssr"
    params:
      index_version: "5.1.1"
      api_key_env: "AA_API_KEY"   # 可选；无 key 自动走 CC BY 4.0 镜像

  livebench:
    name: "LiveBench 2.0"
    kind: benchmark
    tier: core
    enabled: true
    cadence_hours: 48
    stale_after_hours: 168
    homepage_url: "https://livebench.ai"
    license: "Public Benchmark"
    attribution: "LiveBench 2.0 (table.csv / cost.csv / categories.json)"
    adapter: "adapters.livebench"
    endpoints:
      table_csv: "https://livebench.ai/table.csv"
      cost_csv: "https://livebench.ai/cost.csv"
      categories_json: "https://livebench.ai/categories.json"

  terminal_bench:
    name: "Terminal-Bench 4.1"
    kind: benchmark
    tier: core
    enabled: true
    cadence_hours: 24
    stale_after_hours: 96
    homepage_url: "https://github.com/harbor-framework/terminal-bench"
    license: "Public Repository"
    attribution: "Terminal-Bench 4.1 (harbor-framework/terminal-bench)"
    adapter: "adapters.terminal_bench"
    endpoints:
      github_repo: "harbor-framework/terminal-bench"
      submissions_path: "submissions"
    params:
      github_token_env: "GITHUB_TOKEN"  # GitHub Actions 默认注入，防 API 限流

  epoch_ai:
    name: "Epoch AI"
    kind: benchmark
    tier: core
    enabled: true
    cadence_hours: 72
    stale_after_hours: 336
    homepage_url: "https://epoch.ai/benchmarks"
    license: "CC BY 4.0"
    attribution: "Epoch AI (FrontierMath & Epoch Capabilities Index)"
    adapter: "adapters.epoch_ai"
    endpoints:
      frontiermath: "https://epoch.ai/data/frontiermath.csv"
      eci: "https://epoch.ai/data/eci.csv"

  arc_prize:
    name: "ARC Prize"
    kind: benchmark
    tier: core
    enabled: true
    cadence_hours: 72
    stale_after_hours: 336
    homepage_url: "https://arcprize.org/leaderboard"
    license: "Public Leaderboard"
    attribution: "ARC Prize (ARC-AGI v2 / v3)"
    adapter: "adapters.arc_prize"
    endpoints:
      leaderboard_json: "https://arcprize.org/media/data/leaderboard.json"

  opencompass:
    name: "OpenCompass (司南)"
    kind: benchmark
    tier: core
    enabled: true
    cadence_hours: 72
    stale_after_hours: 336
    homepage_url: "https://rank.opencompass.org.cn"
    license: "Public Leaderboard"
    attribution: "OpenCompass (司南大模型评测)"
    adapter: "adapters.opencompass"
    endpoints:
      cdn_json: "https://rank.opencompass.org.cn/data/leaderboard.json"

  design_arena:
    name: "DesignArena"
    kind: benchmark
    tier: optional
    enabled: true
    cadence_hours: 72
    stale_after_hours: 336
    homepage_url: "https://www.designarena.ai"
    license: "Public Leaderboard"
    attribution: "DesignArena Web/Design Blind Elo"
    adapter: "adapters.design_arena"
    endpoints:
      leaderboard_json: "https://www.designarena.ai/api/leaderboard"

  models_dev:
    name: "models.dev"
    kind: metadata
    tier: metadata
    enabled: true
    cadence_hours: 24
    stale_after_hours: 72
    homepage_url: "https://models.dev"
    license: "Public Registry"
    attribution: "models.dev Canonical Metadata Registry"
    adapter: "adapters.models_dev"
    endpoints:
      api_json: "https://models.dev/api.json"

  openrouter:
    name: "OpenRouter"
    kind: metadata
    tier: metadata
    enabled: true
    cadence_hours: 24
    stale_after_hours: 72
    homepage_url: "https://openrouter.ai/models"
    license: "Public API"
    attribution: "OpenRouter Model Pricing & Context API"
    adapter: "adapters.openrouter"
    endpoints:
      models_api: "https://openrouter.ai/api/v1/models"
```

> 注：以上 `endpoints` 具体路径在编码阶段接入实测 200 URL 并保持配置驱动（换域名或镜像无需改 Python 逻辑）。

### 5.2 `config/aliases.yaml`

定义三层实体权威字典、人工精确别名（Tier 0）、忽略/黑名单（如路由器、聚合池、未知匿名模型）以及正则清洗规则（Tier 1）：

```yaml
schema_version: "1.0.0"

# 明确排除的非单一模型条目（路由器、多模型投票池、匿名占位）
exclude_patterns:
  - "^openrouter/auto$"
  - "^not-diamond"
  - "^anonymous-"
  - "router$"
  - "-combo$"
  - "human-baseline"

# 厂商前缀与国产标识字典
providers:
  anthropic: { label: "Anthropic", is_domestic: false, prefixes: ["anthropic/", "claude-"] }
  openai:    { label: "OpenAI",    is_domestic: false, prefixes: ["openai/", "gpt-", "o1", "o3", "o4"] }
  google:    { label: "Google",    is_domestic: false, prefixes: ["google/", "gemini-"] }
  xai:       { label: "xAI",       is_domestic: false, prefixes: ["x-ai/", "xai/", "grok-"] }
  deepseek:  { label: "DeepSeek",  is_domestic: true,  prefixes: ["deepseek/", "deepseek-"] }
  alibaba:   { label: "Qwen (阿里)", is_domestic: true, prefixes: ["qwen/", "alibaba/", "qwen"] }
  zhipu:     { label: "Zhipu (智谱)", is_domestic: true, prefixes: ["zhipu/", "z-ai/", "glm-"] }
  moonshot:  { label: "Moonshot (月之暗面)", is_domestic: true, prefixes: ["moonshotai/", "kimi-"] }
  bytedance: { label: "ByteDance (字节)", is_domestic: true, prefixes: ["bytedance/", "doubao-"] }
  minimax:   { label: "MiniMax",   is_domestic: true,  prefixes: ["minimax/", "minimax-"] }
  meta:      { label: "Meta",      is_domestic: false, prefixes: ["meta-llama/", "llama-"] }
  mistral:   { label: "Mistral",   is_domestic: false, prefixes: ["mistralai/", "mistral-"] }

# Tier 1：正则提取推理档位（先抽取并从主体剥离，严禁把不同档位合并）
effort_extraction_rules:
  - effort: "non-thinking"
    patterns:
      - "(?:^|[\\s\\-_(:])(non[-\\s]?thinking|no[-\\s]?think|nothink|thinking[-\\s]?off)(?:$|[\\s\\-_):])"
  - effort: "xhigh"
    patterns:
      - "(?:^|[\\s\\-_(:])(x[-\\s]?high|extra[-\\s]?high)(?:$|[\\s\\-_):])"
  - effort: "max"
    patterns:
      - "(?:^|[\\s\\-_(:])(max(?:imum)?(?:[-\\s]?effort)?|adaptive[-\\s]?max)(?:$|[\\s\\-_):])"
  - effort: "high"
    patterns:
      - "(?:^|[\\s\\-_(:])(high(?:[-\\s]?effort)?|thinking[-\\s]?high|deep[-\\s]?think)(?:$|[\\s\\-_):])"
  - effort: "medium"
    patterns:
      - "(?:^|[\\s\\-_(:])(med(?:ium)?(?:[-\\s]?effort)?)(?:$|[\\s\\-_):])"
  - effort: "low"
    patterns:
      - "(?:^|[\\s\\-_(:])(low(?:[-\\s]?effort)?|minimal)(?:$|[\\s\\-_):])"

# Tier 1：仅允许剥离的无语义托管/路由后缀（不得剥离日期快照或参数量！）
strip_suffixes:
  - ":free"
  - ":beta"
  - ":extended"
  - "-instruct-fp8"
  - "-fp8"
  - "-bf16"
  - "-api"

# Tier 0：人工权威注册表（最高优先级，精确命中后跳过模糊匹配）
entities:
  claude-opus-4-5@2025-11:
    family_id: "claude-opus-4-5"
    family_name: "Claude Opus 4.5"
    provider: "anthropic"
    is_open_weights: false
    release_date: "2025-11-24"
    external_ids:
      models_dev: "anthropic/claude-opus-4-5"
      openrouter: "anthropic/claude-opus-4.5"
    variants:
      "non-thinking":
        display_name: "Claude Opus 4.5 (Non-Thinking)"
        exact_aliases:
          lmarena: ["claude-opus-4-5-20251101"]
          livebench: ["claude-opus-4-5-20251101"]
          artificial_analysis: ["claude-opus-4-5-non-reasoning"]
      "high":
        display_name: "Claude Opus 4.5 (High)"
        exact_aliases:
          lmarena: ["claude-opus-4-5-20251101-thinking-32k"]
          livebench: ["claude-opus-4-5-20251101-thinking-high"]
          terminal_bench: ["claude-opus-4.5@high"]
          artificial_analysis: ["claude-opus-4-5-reasoning-high"]
```

*(未命中 Tier 0 的变体与 Tier 2 自动聚类候选项一律写入构建产物 `reports/unmatched_aliases.json`，严禁静默强并；具体规则见 [`ALGORITHM.md`](./ALGORITHM.md) 第 8 节。)*

### 5.3 `config/anchors.json`

版本冻结的 40/85 双锚点与相关性组配置表。**铁律 2**：任何常规数据更新禁止自动重算 `anchor_40` / `anchor_85`；仅在显式升级 `anchors_version` 并提交评审时更新。

```json
{
  "schema_version": "1.0.0",
  "anchors_version": "2026-12-v1",
  "frozen_at": "2026-12-26",
  "notes": "40 分锚点对应 2024 末~2025 初主流开源/商用基线，85 分锚点对应 2026 上半叶前沿标杆；顶部不封顶，底部硬截断 >= 0。下述占位锚点数值必须在首轮全量实测采集后由架构师锁定一次并冻结。",
  "default_buckets": {
    "human_pref": 0.20,
    "reasoning_math": 0.25,
    "coding_agent": 0.25,
    "chinese": 0.15,
    "composite_scale": 0.15
  },
  "metrics": {
    "lmarena_overall": {
      "bucket_id": "human_pref",
      "source_id": "lmarena",
      "role": "core",
      "counts_toward_coverage": true,
      "unit": "elo",
      "transform": "identity",
      "higher_is_better": true,
      "base_weight": 0.75,
      "correlation_group": "arena_text",
      "group_cap": 0.85,
      "is_composite_source": false,
      "mode": "dual_anchor",
      "anchor_40": 1280,
      "anchor_85": 1460,
      "anchor_ref_40": "2024-Q4 mid-tier baseline",
      "anchor_ref_85": "2026-H1 frontier anchor"
    },
    "livebench_design": {
      "bucket_id": "human_pref",
      "source_id": "livebench",
      "role": "core",
      "counts_toward_coverage": true,
      "unit": "pct",
      "transform": "identity",
      "higher_is_better": true,
      "base_weight": 0.25,
      "correlation_group": "lb_design",
      "group_cap": 0.35,
      "is_composite_source": false,
      "mode": "dual_anchor",
      "anchor_40": 73,
      "anchor_85": 85
    },
    "lmarena_webdev": {
      "bucket_id": "human_pref",
      "source_id": "lmarena",
      "role": "optional",
      "counts_toward_coverage": false,
      "unit": "elo",
      "transform": "identity",
      "higher_is_better": true,
      "base_weight": 0.15,
      "correlation_group": "arena_web",
      "group_cap": 0.25,
      "is_composite_source": false,
      "mode": "dual_anchor",
      "anchor_40": 1220,
      "anchor_85": 1460
    },
    "design_arena_elo": {
      "bucket_id": "human_pref",
      "source_id": "design_arena",
      "role": "optional",
      "counts_toward_coverage": false,
      "unit": "elo",
      "transform": "identity",
      "higher_is_better": true,
      "base_weight": 0.15,
      "correlation_group": "arena_web",
      "group_cap": 0.25,
      "is_composite_source": false,
      "mode": "robust_z_fallback",
      "anchor_40": null,
      "anchor_85": null
    },
    "livebench_reasoning": {
      "bucket_id": "reasoning_math",
      "source_id": "livebench",
      "role": "core",
      "counts_toward_coverage": true,
      "unit": "pct",
      "transform": "identity",
      "higher_is_better": true,
      "base_weight": 0.25,
      "correlation_group": "lb_reason",
      "group_cap": 0.40,
      "is_composite_source": false,
      "mode": "dual_anchor",
      "anchor_40": 35,
      "anchor_85": 88
    },
    "livebench_research": {
      "bucket_id": "reasoning_math",
      "source_id": "livebench",
      "role": "core",
      "counts_toward_coverage": true,
      "unit": "pct",
      "transform": "identity",
      "higher_is_better": true,
      "base_weight": 0.15,
      "correlation_group": "lb_research",
      "group_cap": 0.30,
      "is_composite_source": false,
      "mode": "dual_anchor",
      "anchor_40": 77,
      "anchor_85": 93
    },
    "frontiermath": {
      "bucket_id": "reasoning_math",
      "source_id": "epoch_ai",
      "role": "core",
      "counts_toward_coverage": true,
      "unit": "pct",
      "transform": "identity",
      "higher_is_better": true,
      "base_weight": 0.25,
      "correlation_group": "hard_math",
      "group_cap": 0.40,
      "is_composite_source": false,
      "mode": "dual_anchor",
      "anchor_40": 5,
      "anchor_85": 45
    },
    "arc_agi_2": {
      "bucket_id": "reasoning_math",
      "source_id": "arc_prize",
      "role": "core",
      "counts_toward_coverage": true,
      "unit": "pct",
      "transform": "identity",
      "higher_is_better": true,
      "base_weight": 0.25,
      "correlation_group": "arc",
      "group_cap": 0.35,
      "is_composite_source": false,
      "mode": "dual_anchor",
      "anchor_40": 5,
      "anchor_85": 55
    },
    "lmarena_math": {
      "bucket_id": "reasoning_math",
      "source_id": "lmarena",
      "role": "core",
      "counts_toward_coverage": true,
      "unit": "elo",
      "transform": "identity",
      "higher_is_better": true,
      "base_weight": 0.10,
      "correlation_group": "arena_math",
      "group_cap": 0.20,
      "is_composite_source": false,
      "mode": "dual_anchor",
      "anchor_40": 1270,
      "anchor_85": 1480
    },
    "arc_agi_3": {
      "bucket_id": "reasoning_math",
      "source_id": "arc_prize",
      "role": "optional",
      "counts_toward_coverage": false,
      "unit": "pct",
      "transform": "identity",
      "higher_is_better": true,
      "base_weight": 0.10,
      "correlation_group": "arc",
      "group_cap": 0.30,
      "is_composite_source": false,
      "mode": "robust_z_fallback",
      "anchor_40": null,
      "anchor_85": null
    },
    "terminal_bench_4": {
      "bucket_id": "coding_agent",
      "source_id": "terminal_bench",
      "role": "core",
      "counts_toward_coverage": true,
      "unit": "pct",
      "transform": "identity",
      "higher_is_better": true,
      "base_weight": 0.30,
      "correlation_group": "tb_agent",
      "group_cap": 0.45,
      "is_composite_source": false,
      "mode": "dual_anchor",
      "anchor_40": 15,
      "anchor_85": 65
    },
    "livebench_coding": {
      "bucket_id": "coding_agent",
      "source_id": "livebench",
      "role": "core",
      "counts_toward_coverage": true,
      "unit": "pct",
      "transform": "identity",
      "higher_is_better": true,
      "base_weight": 0.20,
      "correlation_group": "lb_code",
      "group_cap": 0.45,
      "is_composite_source": false,
      "mode": "dual_anchor",
      "anchor_40": 40,
      "anchor_85": 88
    },
    "livebench_agentic_coding": {
      "bucket_id": "coding_agent",
      "source_id": "livebench",
      "role": "core",
      "counts_toward_coverage": true,
      "unit": "pct",
      "transform": "identity",
      "higher_is_better": true,
      "base_weight": 0.20,
      "correlation_group": "lb_code",
      "group_cap": 0.45,
      "is_composite_source": false,
      "mode": "dual_anchor",
      "anchor_40": 25,
      "anchor_85": 82
    },
    "livebench_data_analysis": {
      "bucket_id": "coding_agent",
      "source_id": "livebench",
      "role": "core",
      "counts_toward_coverage": true,
      "unit": "pct",
      "transform": "identity",
      "higher_is_better": true,
      "base_weight": 0.15,
      "correlation_group": "lb_data",
      "group_cap": 0.25,
      "is_composite_source": false,
      "mode": "dual_anchor",
      "anchor_40": 45,
      "anchor_85": 88
    },
    "lmarena_coding": {
      "bucket_id": "coding_agent",
      "source_id": "lmarena",
      "role": "core",
      "counts_toward_coverage": true,
      "unit": "elo",
      "transform": "identity",
      "higher_is_better": true,
      "base_weight": 0.15,
      "correlation_group": "arena_code",
      "group_cap": 0.25,
      "is_composite_source": false,
      "mode": "dual_anchor",
      "anchor_40": 1280,
      "anchor_85": 1490
    },
    "lmarena_agent": {
      "bucket_id": "coding_agent",
      "source_id": "lmarena",
      "role": "optional",
      "counts_toward_coverage": false,
      "unit": "elo",
      "transform": "identity",
      "higher_is_better": true,
      "base_weight": 0.10,
      "correlation_group": "tb_agent",
      "group_cap": 0.45,
      "is_composite_source": false,
      "mode": "robust_z_fallback",
      "anchor_40": null,
      "anchor_85": null
    },
    "opencompass_cn_overall": {
      "bucket_id": "chinese",
      "source_id": "opencompass",
      "role": "core",
      "counts_toward_coverage": true,
      "unit": "pct",
      "transform": "identity",
      "higher_is_better": true,
      "base_weight": 0.45,
      "correlation_group": "oc_cn",
      "group_cap": 0.65,
      "is_composite_source": true,
      "mode": "dual_anchor",
      "anchor_40": 50,
      "anchor_85": 86
    },
    "opencompass_cn_reasoning": {
      "bucket_id": "chinese",
      "source_id": "opencompass",
      "role": "core",
      "counts_toward_coverage": true,
      "unit": "pct",
      "transform": "identity",
      "higher_is_better": true,
      "base_weight": 0.20,
      "correlation_group": "oc_cn",
      "group_cap": 0.65,
      "is_composite_source": false,
      "mode": "dual_anchor",
      "anchor_40": 40,
      "anchor_85": 84
    },
    "lmarena_chinese": {
      "bucket_id": "chinese",
      "source_id": "lmarena",
      "role": "core",
      "counts_toward_coverage": true,
      "unit": "elo",
      "transform": "identity",
      "higher_is_better": true,
      "base_weight": 0.35,
      "correlation_group": "arena_zh",
      "group_cap": 0.50,
      "is_composite_source": false,
      "mode": "dual_anchor",
      "anchor_40": 1270,
      "anchor_85": 1465
    },
    "aa_intelligence_index": {
      "bucket_id": "composite_scale",
      "source_id": "artificial_analysis",
      "role": "core",
      "counts_toward_coverage": true,
      "unit": "index",
      "transform": "identity",
      "higher_is_better": true,
      "base_weight": 0.65,
      "correlation_group": "composite_idx",
      "group_cap": 1.00,
      "is_composite_source": true,
      "overlap_note": "内含约 10% Terminal-Bench，在 15% 桶内折算最大名义重叠 <= 0.975%",
      "mode": "dual_anchor",
      "anchor_40": 25,
      "anchor_85": 70
    },
    "epoch_eci": {
      "bucket_id": "composite_scale",
      "source_id": "epoch_ai",
      "role": "core",
      "counts_toward_coverage": true,
      "unit": "eci",
      "transform": "identity",
      "higher_is_better": true,
      "base_weight": 0.35,
      "correlation_group": "composite_idx",
      "group_cap": 1.00,
      "is_composite_source": true,
      "overlap_note": "跨代潜在能力指数，最大名义权重仅 5.25%，同时作为独立列 epoch_eci 展示",
      "mode": "dual_anchor",
      "anchor_40": 125,
      "anchor_85": 155
    }
  }
}
```

> **核心权重自检**（每桶仅统计 `counts_toward_coverage: true` 的指标）：
> - `human_pref`：`0.75 + 0.25 = 1.00`
> - `reasoning_math`：`0.25 + 0.15 + 0.25 + 0.25 + 0.10 = 1.00`
> - `coding_agent`：`0.30 + 0.20 + 0.20 + 0.15 + 0.15 = 1.00`
> - `chinese`：`0.45 + 0.20 + 0.35 = 1.00`
> - `composite_scale`：`0.65 + 0.35 = 1.00`
> - 全部 **21** 项活跃指标（17 项 `core` + 4 项 `optional`：`lmarena_webdev`, `design_arena_elo`, `arc_agi_3`, `lmarena_agent`）。
> - `anchors.json` 中 `dual_anchor` 数值在首轮全量实测抓取后锁死一次（Calibration Freeze），此后严禁随每日数据波动漂移。

---

## 6. 空值处理与向后兼容原则

### 6.1 空值处理规范

1. **禁止用 `0` 代替缺失**：未评测指标在 `models[i].metrics` 中**直接省略键**；未测到的价格/速度/上下文/日期/排名一律写 `null`（绝不写 `0`, `-1`, `"N/A"`, `""`）。
2. **`0` 仅代表真实数值零**：例如 `pricing.blended_3to1: 0` 仅用于官方明确免费开放的 API 档位，且必须同时设 `pricing.is_free_tier: true`。
3. **比率单位归一化**：后端适配器入库前将 `[0, 1]` 区间百分比（如 `0.624`）统一乘 `100` 存为 `62.4`（`unit: "pct"`）；`NaN`、`Infinity`、负数百分比直接丢弃并记录采集告警。
4. **JSON 严格性**：输出禁止出现 `NaN` / `Infinity` / `-Infinity`（Python `json.dumps(..., allow_nan=False)` 强制校验）。

### 6.2 向后兼容与 SemVer 演进原则

| 变更类型 | 版本号策略 | 前端兼容性要求 |
| --- | --- | --- |
| 新增可选字段（`?:`）、新增 `SourceId`、新增 `optional` 指标 | `schema_version` Minor 升级（`1.x.0`） | 旧前端忽略未知字段即可正常运行 |
| 删除/重命名字段、变更主键规则、改变 `bucket_order` 或 JSON 层级 | `schema_version` Major 升级（`2.0.0`） | 前端启动校验 `major` 位；不匹配时展示刷新提示并清除过期 PWA 缓存 |
| 调整 40/85 冻结锚点数值或启用新 `logit_pct` 变换 | `anchors_version` 升级（如 `2027-03-v2`） | `history/` 图表自动在版本切换日期绘出垂直分割线 |
| 调整收缩公式、准入阈值或效用函数 $\beta$ | `scoring_version` 升级（如 `2027-Q1-v2`） | 历史快照保留当日版本号，禁止静默重算篡改旧快照 |
