/**
 * AI 智榜 · PrismRank (ai-rank-hub)
 * TypeScript Data Contract Definitions
 *
 * Strictly 1:1 aligned with docs/SCHEMA.md (schema_version: "1.0.0")
 * and docs/ALGORITHM.md (scoring_version: "2026-Q4-v3").
 *
 * Zero runtime dependencies. Safe to drop directly into Vite / Next / AIS Build.
 */

// ============================================================================
// 1. Canonical Literals & Enums
// Pure ambient declaration file (.d.ts): no runtime values or initializers.
// Runtime code reads bucket order directly from `payload.scoring.bucket_order`.
// ============================================================================

/**
 * Fixed 5-bucket order tuple type (matches URL recipe ?w=20,25,25,15,15).
 * Pure declaration file (.d.ts): read the runtime array from payload.scoring.bucket_order.
 */
export type BucketOrder = readonly [
  "human_pref",
  "reasoning_math",
  "coding_agent",
  "chinese",
  "composite_scale",
];

export type BucketId = BucketOrder[number];

/** Reasoning / thinking effort tier. Variants with different tiers are NEVER merged. */
export type EffortTier =
  | "non-thinking"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max"
  | "default";

export type CostMode = "task_cost" | "unit_price" | "task_tokens";

/** All 10 configured data source IDs (7 core benchmark + 1 optional benchmark + 2 metadata). */
export type SourceId =
  | "lmarena"
  | "artificial_analysis"
  | "livebench"
  | "terminal_bench"
  | "epoch_ai"
  | "arc_prize"
  | "opencompass"
  | "design_arena"
  | "models_dev"
  | "openrouter";

export type PricingSourceId =
  | "models_dev"
  | "openrouter"
  | "artificial_analysis";

export type PerfSourceId = "artificial_analysis" | "opencompass";

export type SourceKind = "benchmark" | "metadata";
export type SourceTier = "core" | "optional" | "metadata";
export type SourceStatus = "ok" | "stale" | "degraded" | "error" | "disabled";

/** Three-tier leaderboard admission rule (Iron Law 3). */
export type AdmissionTier = "main" | "preview" | "library";

/** Composite score estimation provenance (v3). */
export type EstimationMethod = "direct" | "eb_blend" | "sibling_anchor";

/** Canonical 21 active atomic / capped-composite metrics (17 core + 4 optional). */
export type MetricId =
  // human_pref (2 core + 2 optional)
  | "lmarena_overall"
  | "livebench_design"
  | "lmarena_webdev"
  | "design_arena_elo"
  // reasoning_math (5 core + 1 optional)
  | "livebench_reasoning"
  | "livebench_research"
  | "frontiermath"
  | "arc_agi_2"
  | "lmarena_math"
  | "arc_agi_3"
  // coding_agent (5 core + 1 optional)
  | "terminal_bench_4"
  | "livebench_coding"
  | "livebench_agentic_coding"
  | "livebench_data_analysis"
  | "lmarena_coding"
  | "lmarena_agent"
  // chinese (3 core)
  | "opencompass_cn_overall"
  | "opencompass_cn_reasoning"
  | "lmarena_chinese"
  // composite_scale (2 core)
  | "aa_intelligence_index"
  | "epoch_eci";

export type MetricRole = "core" | "optional";
export type MetricUnit = "elo" | "pct" | "index" | "eci";
export type ScalingMode = "dual_anchor" | "robust_z_fallback";
export type TransformType = "identity" | "unit_to_pct" | "logit_pct" | "log1p_inv";

export type PresetId =
  | "balanced"
  | "coding_agent"
  | "reasoning_math"
  | "chinese_daily"
  | "value_pick";

export type SortField =
  | "composite_score"
  | "value_utility"
  | "task_cost_usd"
  | "out_tokens_k"
  | "blended_3to1_per_1m_usd"
  | "output_tok_per_s"
  | "ttft_s"
  | "epoch_eci"
  | "release_date";

/** Extended sortable key supporting dynamic bucket/metric sorting in the UI table. */
export type DynamicSortKey = SortField | BucketId | MetricId;
export type SortDirection = "asc" | "desc";

export type WeightVector = Record<BucketId, number>;

// ============================================================================
// 2. Scoring Parameters, Presets & Catalog Metadata
// ============================================================================

export interface ValueUtilityConfig {
  /** Elasticity penalty per 10x cost increase (default: 10.0 pts/decade). */
  beta: number;
  /** Default cost metric for value_utility and Pareto frontier (default: "task_cost"). */
  default_cost_mode?: CostMode;
  /** Reference blended price in USD / 1M tokens (default: 1.0). */
  price_ref_usd: number;
  /** Effective price floor in USD / 1M tokens to guard log10(0) (default: 0.05). */
  price_floor_usd: number;
  /** Reference standardized per-task USD cost (Main-cohort geometric anchor). */
  task_cost_ref_usd?: number;
  /** Floor for per-task USD cost in log10(cost / ref). */
  task_cost_floor_usd?: number;
  /** Reference standardized output tokens per task in K tokens. */
  task_tokens_ref_k?: number;
  /** Floor for output tokens per task in K tokens. */
  task_tokens_floor_k?: number;
  /** Per-benchmark Main-cohort median task USD costs used for geometric anchoring. */
  task_cost_medians?: Record<string, number>;
  /** Per-benchmark Main-cohort median output tokens (K) used for geometric anchoring. */
  task_tokens_medians_k?: Record<string, number>;
  /** When true, zero-price promotional/free tiers do not dominate commercial API Pareto curve. */
  exclude_zero_price_from_pareto: boolean;
}

export interface EbPriorConfig {
  /** Empirical Bayes cohort prior mean mu_0. */
  mu0: number;
  /** Empirical Bayes between-model prior variance tau^2. */
  tau2: number;
}

export interface PreliminaryConfig {
  /** Minimum distinct core benchmark sources for preliminary qualification (default: 2). */
  min_core_sources: number;
  /** Single high-reliability core sources permitted to qualify on n=1. */
  high_signal_single_sources: SourceId[];
  /** Maximum calibrated standard error SE permitted for preliminary badge (default: 6.5). */
  max_score_se: number;
}

export interface ScoringConfig {
  bucket_order: readonly BucketId[];
  default_weights: WeightVector;
  /** Backend-computed P35 prior over default-weight main cohort's obs_weighted_mean. */
  default_prior_p35: number;
  /** Quantile used for conservative shrinkage prior (default: 0.35). */
  prior_quantile: number;
  /** Lower bound of adaptive shrinkage alpha (default: 0.0). */
  alpha_min: number;
  /** Upper bound of adaptive shrinkage alpha (default: 0.75). */
  alpha_max: number;
  /** Adaptive shrinkage curve: "quadratic" (v2) or "linear" (v1). */
  shrinkage_curve?: "linear" | "quadratic";
  /** Denominator stabilization bias for quadratic shrinkage curve (default: 0.15). */
  shrinkage_denom_bias?: number;
  /** Minimum effective weight coverage for main leaderboard (default: 0.60). */
  main_min_coverage: number;
  /** Minimum effective weight coverage for preview zone (default: 0.25). */
  preview_min_coverage: number;
  /** Minimum covered core buckets for main leaderboard (default: 3, capped by active bucket count). */
  main_min_buckets: number;
  /** Minimum within-bucket coverage required for a bucket to count as covered (default: 0.20). */
  bucket_covered_min: number;
  /** Within-bucket correlation redundancy discount coefficient (default: 1.0). */
  corr_lambda: number;
  /** Compact positive within-bucket same-group Spearman correlations ("metricA|metricB" -> rho) for client-side source ablation. */
  within_bucket_rho?: Record<string, number>;
  /** Empirical Bayes global prior for v3 Clean Blend EB estimation. */
  eb_prior?: EbPriorConfig;
  /** Frozen source-level prediction error variances sigma_s^2 for precision-weighted EB. */
  source_sigma2?: Partial<Record<SourceId, number>>;
  /** Frozen bucket-level residual SDs sigma_b for calibrated +/-SE (Formula F2). */
  bucket_sigma?: Partial<Record<BucketId, number>>;
  /** Correlated missing-bucket variance coefficient r (default: 0.40). */
  bucket_corr_r?: number;
  /** Preliminary early-release qualification thresholds. */
  preliminary?: PreliminaryConfig;
  value_utility: ValueUtilityConfig;
  /** Maximum permitted |TS - Python| score drift on default weights (default: 0.01). */
  drift_tolerance: number;
}

export interface WeightPreset {
  id: PresetId;
  label_zh: string;
  description_zh: string;
  weights: WeightVector;
  default_sort: SortField;
  suggested_max_price: number | null;
}

export interface BucketMeta {
  id: BucketId;
  label_zh: string;
  label_en: string;
  default_weight: number;
  description_zh: string;
}

export interface MetricMeta {
  id: MetricId;
  bucket_id: BucketId;
  source_id: SourceId;
  label_zh: string;
  label_en: string;
  role: MetricRole;
  /** true for core metrics (bucket sum = 1.0); false for optional bonus metrics. */
  counts_toward_coverage: boolean;
  unit: MetricUnit;
  base_weight: number;
  correlation_group: string;
  group_cap: number;
  scaling_mode: ScalingMode;
  transform: TransformType;
  higher_is_better: boolean;
  /** Frozen 40-point anchor in transformed space; null under robust_z_fallback. */
  anchor_40: number | null;
  /** Frozen 85-point anchor in transformed space; null under robust_z_fallback. */
  anchor_85: number | null;
  /** Flags nested/composite upstream benchmarks for Waterfall Drawer transparency. */
  is_composite_source: boolean;
  overlap_note?: string;
}

export interface CatalogMeta {
  buckets: BucketMeta[];
  metrics: Record<MetricId, MetricMeta>;
}

export interface SourceHealth {
  id: SourceId;
  name: string;
  kind: SourceKind;
  tier: SourceTier;
  status: SourceStatus;
  homepage_url: string;
  license: string;
  attribution: string;
  last_fetched_at: string | null;
  source_updated_at: string | null;
  record_count: number;
  stale_after_hours: number;
  last_error: string | null;
}

export interface DatasetStats {
  total_models: number;
  main_count: number;
  preview_count: number;
  library_count: number;
  preliminary_count?: number;
  sibling_effort_count?: number;
  archive_count: number;
  family_count: number;
  pareto_count: number;
  payload_bytes: number;
  drift_max_abs: number;
}

// ============================================================================
// 3. Model Entities & Observations
// ============================================================================

export interface TaskCostBreakdown {
  aa?: number;
  lb?: number;
  tb?: number;
  lma_agent?: number;
  arc2?: number;
  da?: number;
}

export interface TaskTokenBreakdown {
  lb?: number;
  tb?: number;
  lma_agent?: number;
  oc?: number;
  aa_est?: number;
}

export interface PricingInfo {
  /** Input token price in USD / 1M tokens. */
  input: number | null;
  /** Output token price in USD / 1M tokens. */
  output: number | null;
  /** Cached input token price in USD / 1M tokens. */
  cached: number | null;
  /** Blended 3:1 (input:output) token price = (3*input + output) / 4. */
  blended_3to1: number | null;
  /** True only when blended_3to1 === 0 represents an explicitly free official API tier. */
  is_free_tier: boolean;
  source: PricingSourceId | null;
  /** LiveBench official per-question average cost (USD / question). */
  lb_avg_cost: number | null;
  /** Terminal-Bench average per-trial cost (USD / trial). */
  tb_avg_cost: number | null;
  /** Cross-benchmark standardized real per-task USD cost (anchored to Main geometric median). */
  task_cost_usd?: number | null;
  /** Relative per-task cost multiplier vs Main median (1.0 = median). */
  task_cost_rel?: number | null;
  /** Number of independent benchmarks contributing to task_cost_usd. */
  task_cost_n?: number;
  /** Whether task_cost_usd used primary multi-domain sources or secondary fallback. */
  task_cost_basis?: "primary" | "secondary" | null;
  /** Cross-benchmark standardized output tokens per task (in K tokens). */
  out_tokens_k?: number | null;
  /** Relative output verbosity multiplier vs Main median (1.0 = median). */
  verbosity_rel?: number | null;
  /** Number of independent benchmarks contributing to out_tokens_k. */
  out_tokens_n?: number;
  /** Per-benchmark measured USD costs per task. */
  task_costs?: TaskCostBreakdown;
  /** Per-benchmark measured output tokens per task (in K tokens). */
  task_tokens_k?: TaskTokenBreakdown;
}

export interface PerfInfo {
  /** Output generation throughput (tokens / second). */
  tok_s: number | null;
  /** Time to first token (seconds). */
  ttft_s: number | null;
  source: PerfSourceId | null;
}

export interface BucketScore {
  /** Correlation-adjusted weighted scaled score within this bucket (>= 0, uncapped, stored to 3 decimals). null if n === 0. */
  score: number | null;
  /** Core-only nominal coverage within this bucket, in [0, 1] (stored to 4 decimals). */
  coverage: number;
  /** Count of observed metrics in this bucket (including optional metrics). */
  n: number;
}

export interface MetricObservation {
  /** Unit-normalized raw value (all "pct" metrics normalized to 0..100). */
  raw: number;
  /** Scaled score via frozen 40/85 dual-anchor (or cold-start Robust Z fallback), >= 0 uncapped. */
  scaled: number;
  /** Final normalized effective weight inside its bucket (sum of observed w in bucket = 1.0). */
  w: number;
  /** Optional 95% confidence interval in raw unit. */
  ci?: [number, number];
  /** Optional specific provenance URL (e.g. GitHub submission JSON). Falls back to source homepage_url. */
  ref?: string;
}

export interface ExternalIds {
  models_dev?: string;
  openrouter?: string;
}

export interface SiblingAnchorInfo {
  /** eval_variant_id of same-checkpoint Main parent model. */
  parent_id: string;
  /** Precision-weighted scaled score delta vs parent on overlapping sources. */
  delta: number;
  /** Base uncertainty multiplier: live score_se = (1 - coverage) * se_base. */
  se_base: number;
  /** Count of shared benchmark sources anchoring this delta. */
  n_sources: number;
}

export interface ModelEntry {
  // --- Three-tier identity keys (Iron Law 4) ---
  /** Globally unique primary key: "<checkpoint_id>::<effort>". */
  eval_variant_id: string;
  /** Release snapshot identifier; different snapshot dates are never merged. */
  checkpoint_id: string;
  /** Folding key for default UI leaderboard view. */
  family_id: string;

  // --- Display & descriptive metadata ---
  display_name: string;
  family_name: string;
  provider: string;
  provider_label: string;
  effort: EffortTier;
  is_reasoning: boolean;
  is_open_weights: boolean;
  is_domestic: boolean;
  /** ISO date "YYYY-MM-DD" or null. */
  release_date: string | null;
  /** Max context length in K tokens, or null. */
  context_k: number | null;
  /** Total parameter count in billions (B), or null for closed models. */
  params_b: number | null;
  /** Active MoE parameter count in billions (B), or null. */
  active_params_b: number | null;

  // --- Default-weight precomputed scores (recomputed identically in TS when weights change) ---
  tier: AdmissionTier;
  /** 1-based rank in main leaderboard; null for preview / library. */
  rank: number | null;
  /** Default-weight indicator of strongest variant within its family_id. */
  is_family_best: boolean;
  /** Final conservatively shrunk composite score (2 decimals). */
  composite_score: number | null;
  /** Pre-shrinkage observed weighted average across active covered buckets. */
  obs_weighted_mean: number | null;
  /** Overall effective weight coverage C_m in [0, 1]. */
  coverage: number;
  /** Count of active buckets meeting bucket_covered_min (default 0.20). */
  covered_buckets: number;
  /** Adaptive shrinkage / imputation blend weight alpha(C_m). */
  shrinkage_alpha: number;
  /** Score adjustment = composite_score - obs_weighted_mean. */
  shrinkage_delta: number;
  /** Source-precision Empirical Bayes latent ability theta_EB (stored to 3 decimals). */
  eb_theta?: number | null;
  /** Posterior SD of theta_EB (stored to 3 decimals). */
  eb_se_theta?: number | null;
  /** Distinct core benchmark sources observed on this variant. */
  core_source_count?: number;
  /** True if source breadth/reliability qualifies for Preliminary early-scoring. */
  preliminary_eligible?: boolean;
  /** Calibrated composite standard error +/-SE (Formula F2; 0.0 at full coverage). */
  score_se?: number | null;
  /** Provenance of composite_score: direct, eb_blend, or sibling_anchor. */
  estimation_method?: EstimationMethod;
  /** True for qualified non-Main early-release or sibling-anchored variants. */
  is_preliminary?: boolean;
  /** Optional same-checkpoint Main parent anchor for multi-effort variants (omitted when absent). */
  sibling_anchor?: SiblingAnchorInfo;
  /** Main-rank change vs 7 days ago (+N means climbed N spots). null if unavailable/non-main. */
  rank_delta_7d: number | null;
  /** Main-rank change vs 30 days ago (+N means climbed N spots). null if unavailable/non-main. */
  rank_delta_30d: number | null;
  /** Log-cost value utility U_m (default: per-task USD cost); null if score or cost missing. */
  value_utility: number | null;
  /** Log-unit-price value utility U_unit (USD / 1M tokens) for side-by-side reference. */
  value_utility_unit?: number | null;
  /** True if on Pareto frontier under default weights and default cost mode. */
  is_pareto: boolean;

  // --- Cost, speed & cross-generation ruler ---
  pricing: PricingInfo;
  perf: PerfInfo;
  /** Standalone Epoch Capabilities Index (raw value) for cross-generation comparison. */
  epoch_eci: number | null;

  // --- Bucket & atomic metric observations ---
  buckets: Record<BucketId, BucketScore>;
  metrics: Partial<Record<MetricId, MetricObservation>>;

  // --- Optional low-frequency metadata (omitted when absent to save bytes) ---
  external_ids?: ExternalIds;
  reasoning_options?: string[];
  notes?: string;
}

// ============================================================================
// 4. Root Payload Files (latest.json, archive.json, history/*)
// ============================================================================

export interface LatestRankingsPayload {
  schema_version: string;
  scoring_version: string;
  anchors_version: string;
  /** ISO-8601 UTC timestamp. */
  generated_at: string;
  /** UTC snapshot date "YYYY-MM-DD". */
  snapshot_date: string;
  scoring: ScoringConfig;
  presets: WeightPreset[];
  catalog: CatalogMeta;
  sources: SourceHealth[];
  stats: DatasetStats;
  models: ModelEntry[];
  /** eval_variant_ids on commercial API Pareto frontier, sorted by blended_3to1 ascending. */
  pareto_frontier_ids: string[];
  archive_available: boolean;
}

export interface ArchivePayload {
  schema_version: string;
  scoring_version: string;
  anchors_version: string;
  generated_at: string;
  models: ModelEntry[];
}

export interface HistoryIndexEntry {
  date: string;
  path: string;
  scoring_version: string;
  anchors_version: string;
  main_count: number;
  model_count: number;
}

export interface HistoryIndexPayload {
  schema_version: string;
  updated_at: string;
  snapshots: HistoryIndexEntry[];
}

/** Compact daily history row (short keys minimize git repo growth). */
export interface HistoryModelPoint {
  /** eval_variant_id */
  id: string;
  /** family_id */
  f: string;
  tier: AdmissionTier;
  rank: number | null;
  /** composite_score */
  score: number | null;
  /** obs_weighted_mean */
  obs: number | null;
  /** coverage */
  cov: number;
  /** value_utility */
  u: number | null;
  /** pricing.blended_3to1 */
  p: number | null;
  /** perf.tok_s */
  tok_s: number | null;
  /** perf.ttft_s */
  ttft_s: number | null;
  /** epoch_eci */
  eci: number | null;
  /** Per-bucket scores */
  b: Record<BucketId, number | null>;
}

export interface HistorySnapshotPayload {
  schema_version: string;
  snapshot_date: string;
  scoring_version: string;
  anchors_version: string;
  default_prior_p35: number;
  rows: HistoryModelPoint[];
}

// ============================================================================
// 5. Anchor Configuration File (config/anchors.json)
// ============================================================================

export interface AnchorMetricConfig {
  bucket_id: BucketId;
  source_id: SourceId;
  role: MetricRole;
  counts_toward_coverage: boolean;
  unit: MetricUnit;
  transform: TransformType;
  higher_is_better: boolean;
  base_weight: number;
  correlation_group: string;
  group_cap: number;
  is_composite_source: boolean;
  overlap_note?: string;
  mode: ScalingMode;
  anchor_40: number | null;
  anchor_85: number | null;
  anchor_ref_40?: string;
  anchor_ref_85?: string;
}

export interface AnchorsConfigFile {
  schema_version: string;
  anchors_version: string;
  frozen_at: string;
  notes?: string;
  default_buckets: WeightVector;
  metrics: Record<MetricId, AnchorMetricConfig>;
}

// ============================================================================
// 6. Frontend Pure-Function Recompute Output Types
// ============================================================================

export interface RecomputedBucketContribution {
  bucket_id: BucketId;
  bucket_score: number | null;
  bucket_coverage: number;
  /** Nominal normalized weight w_b across all 5 buckets. */
  nominal_weight: number;
  /** Effective weight renormalized over observed active buckets (0 if missing/inactive). */
  effective_weight: number;
  /** Contribution to final composite_score = (1 - alpha) * effective_weight * bucket_score. */
  final_contribution: number;
  /** Contribution to pre-shrinkage obs_weighted_mean = effective_weight * bucket_score. */
  obs_contribution: number;
  is_covered: boolean;
}

export interface RecomputeOptions {
  /** Include standalone Preliminary early-release models in dynamic ranks & Pareto. */
  includePreliminary?: boolean;
  /** Include Sibling-Anchored multi-effort variants in dynamic ranks & Pareto. */
  includeSiblingEfforts?: boolean;
  // Note: for dynamic source ablation, project models first via applySourceFilter() before calling recomputeAll().
}

export interface SourceFilterResult {
  models: ModelEntry[];
  activeBucketMask: Record<BucketId, boolean>;
  effectiveScoring: ScoringConfig;
  disabledSources: SourceId[];
  isFiltered: boolean;
}

export interface RecomputedModelResult {
  eval_variant_id: string;
  tier: AdmissionTier;
  /** 1-based dynamic rank inside active ranked pool; null otherwise. */
  rank: number | null;
  is_family_best: boolean;
  composite_score: number | null;
  obs_weighted_mean: number | null;
  coverage: number;
  covered_buckets: number;
  shrinkage_alpha: number;
  /** Prior P35 used for this weight vector. */
  prior_p35: number;
  /** Score adjustment = composite_score - obs_weighted_mean. */
  shrinkage_delta: number;
  /** Calibrated +/-SE uncertainty under current weights (0.0 at full coverage). */
  score_se?: number | null;
  estimation_method?: EstimationMethod;
  is_preliminary?: boolean;
  value_utility: number | null;
  value_utility_unit?: number | null;
  cost_mode?: CostMode;
  is_pareto: boolean;
  waterfall: RecomputedBucketContribution[];
}
