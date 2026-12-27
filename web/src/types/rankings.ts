/**
 * AI 智榜 · PrismRank (ai-rank-hub) — Canonical TypeScript Data Contract
 * 1:1 aligned with docs/rankings.d.ts (schema_version: "1.0.0", scoring_version: "2026-Q4-v3").
 */
export type BucketOrder = readonly [
  "human_pref",
  "reasoning_math",
  "coding_agent",
  "chinese",
  "composite_scale",
];
export type BucketId = BucketOrder[number];
export type EffortTier = "non-thinking" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "default";
export type CostMode = "task_cost" | "unit_price" | "task_tokens";
export type SourceId =
  | "lmarena" | "artificial_analysis" | "livebench" | "terminal_bench" | "epoch_ai"
  | "arc_prize" | "opencompass" | "design_arena" | "models_dev" | "openrouter";
export type PricingSourceId = "models_dev" | "openrouter" | "artificial_analysis";
export type PerfSourceId = "artificial_analysis" | "opencompass";
export type SourceKind = "benchmark" | "metadata";
export type SourceTier = "core" | "optional" | "metadata";
export type SourceStatus = "ok" | "stale" | "degraded" | "error" | "disabled";
export type AdmissionTier = "main" | "preview" | "library";
export type EstimationMethod = "direct" | "eb_blend" | "sibling_anchor";
export type MetricId =
  | "lmarena_overall" | "livebench_design" | "lmarena_webdev" | "design_arena_elo"
  | "livebench_reasoning" | "livebench_research" | "frontiermath" | "arc_agi_2" | "lmarena_math" | "arc_agi_3"
  | "terminal_bench_4" | "livebench_coding" | "livebench_agentic_coding" | "livebench_data_analysis" | "lmarena_coding" | "lmarena_agent"
  | "opencompass_cn_overall" | "opencompass_cn_reasoning" | "lmarena_chinese"
  | "aa_intelligence_index" | "epoch_eci";
export type MetricRole = "core" | "optional";
export type MetricUnit = "elo" | "pct" | "index" | "eci";
export type ScalingMode = "dual_anchor" | "robust_z_fallback";
export type TransformType = "identity" | "unit_to_pct" | "logit_pct" | "log1p_inv";
export type PresetId = "balanced" | "coding_agent" | "reasoning_math" | "chinese_daily" | "value_pick";
export type SortField =
  | "composite_score" | "value_utility" | "task_cost_usd" | "out_tokens_k" | "blended_3to1_per_1m_usd"
  | "output_tok_per_s" | "ttft_s" | "epoch_eci" | "release_date";
export type DynamicSortKey = SortField | BucketId | MetricId;
export type SortDirection = "asc" | "desc";
export type WeightVector = Record<BucketId, number>;
export interface ValueUtilityConfig {
  beta: number;
  default_cost_mode?: CostMode;
  price_ref_usd: number;
  price_floor_usd: number;
  task_cost_ref_usd?: number;
  task_cost_floor_usd?: number;
  task_tokens_ref_k?: number;
  task_tokens_floor_k?: number;
  task_cost_medians?: Record<string, number>;
  task_tokens_medians_k?: Record<string, number>;
  exclude_zero_price_from_pareto: boolean;
}
export interface EbPriorConfig {
  mu0: number;
  tau2: number;
}
export interface PreliminaryConfig {
  min_core_sources: number;
  high_signal_single_sources: SourceId[];
  max_score_se: number;
}
export interface ScoringConfig {
  bucket_order: readonly BucketId[];
  default_weights: WeightVector;
  default_prior_p35: number;
  prior_quantile: number;
  alpha_min: number;
  alpha_max: number;
  shrinkage_curve?: "linear" | "quadratic";
  shrinkage_denom_bias?: number;
  main_min_coverage: number;
  preview_min_coverage: number;
  main_min_buckets: number;
  bucket_covered_min: number;
  corr_lambda: number;
  within_bucket_rho?: Record<string, number>;
  eb_prior?: EbPriorConfig;
  source_sigma2?: Partial<Record<SourceId, number>>;
  bucket_sigma?: Partial<Record<BucketId, number>>;
  bucket_corr_r?: number;
  preliminary?: PreliminaryConfig;
  value_utility: ValueUtilityConfig;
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
  counts_toward_coverage: boolean;
  unit: MetricUnit;
  base_weight: number;
  correlation_group: string;
  group_cap: number;
  scaling_mode: ScalingMode;
  transform: TransformType;
  higher_is_better: boolean;
  anchor_40: number | null;
  anchor_85: number | null;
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
  input: number | null;
  output: number | null;
  cached: number | null;
  blended_3to1: number | null;
  is_free_tier: boolean;
  source: PricingSourceId | null;
  lb_avg_cost: number | null;
  tb_avg_cost: number | null;
  task_cost_usd?: number | null;
  task_cost_rel?: number | null;
  task_cost_n?: number;
  task_cost_basis?: "primary" | "secondary" | null;
  out_tokens_k?: number | null;
  verbosity_rel?: number | null;
  out_tokens_n?: number;
  task_costs?: TaskCostBreakdown;
  task_tokens_k?: TaskTokenBreakdown;
}
export interface PerfInfo {
  tok_s: number | null;
  ttft_s: number | null;
  source: PerfSourceId | null;
}
export interface BucketScore {
  score: number | null;
  coverage: number;
  n: number;
}
export interface MetricObservation {
  raw: number;
  scaled: number;
  w: number;
  ci?: [number, number];
  ref?: string;
}
export interface ExternalIds {
  models_dev?: string;
  openrouter?: string;
}
export interface SiblingAnchorInfo {
  parent_id: string;
  delta: number;
  se_base: number;
  n_sources: number;
}
export interface ModelEntry {
  eval_variant_id: string;
  checkpoint_id: string;
  family_id: string;
  display_name: string;
  family_name: string;
  provider: string;
  provider_label: string;
  effort: EffortTier;
  is_reasoning: boolean;
  is_open_weights: boolean;
  is_domestic: boolean;
  release_date: string | null;
  context_k: number | null;
  params_b: number | null;
  active_params_b: number | null;
  tier: AdmissionTier;
  rank: number | null;
  is_family_best: boolean;
  composite_score: number | null;
  obs_weighted_mean: number | null;
  coverage: number;
  covered_buckets: number;
  shrinkage_alpha: number;
  shrinkage_delta: number;
  eb_theta?: number | null;
  eb_se_theta?: number | null;
  core_source_count?: number;
  preliminary_eligible?: boolean;
  score_se?: number | null;
  estimation_method?: EstimationMethod;
  is_preliminary?: boolean;
  sibling_anchor?: SiblingAnchorInfo;
  rank_delta_7d: number | null;
  rank_delta_30d: number | null;
  value_utility: number | null;
  value_utility_unit?: number | null;
  is_pareto: boolean;
  pricing: PricingInfo;
  perf: PerfInfo;
  epoch_eci: number | null;
  buckets: Record<BucketId, BucketScore>;
  metrics: Partial<Record<MetricId, MetricObservation>>;
  external_ids?: ExternalIds;
  reasoning_options?: string[];
  notes?: string;
}
export interface LatestRankingsPayload {
  schema_version: string;
  scoring_version: string;
  anchors_version: string;
  generated_at: string;
  snapshot_date: string;
  scoring: ScoringConfig;
  presets: WeightPreset[];
  catalog: CatalogMeta;
  sources: SourceHealth[];
  stats: DatasetStats;
  models: ModelEntry[];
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
export interface HistoryModelPoint {
  id: string;
  f: string;
  tier: AdmissionTier;
  rank: number | null;
  score: number | null;
  obs: number | null;
  cov: number;
  u: number | null;
  p: number | null;
  tok_s: number | null;
  ttft_s: number | null;
  eci: number | null;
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
export interface RecomputedBucketContribution {
  bucket_id: BucketId;
  bucket_score: number | null;
  bucket_coverage: number;
  nominal_weight: number;
  effective_weight: number;
  final_contribution: number;
  obs_contribution: number;
  is_covered: boolean;
}
export interface RecomputeOptions {
  includePreliminary?: boolean;
  includeSiblingEfforts?: boolean;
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
  rank: number | null;
  is_family_best: boolean;
  composite_score: number | null;
  obs_weighted_mean: number | null;
  coverage: number;
  covered_buckets: number;
  shrinkage_alpha: number;
  prior_p35: number;
  shrinkage_delta: number;
  score_se?: number | null;
  estimation_method?: EstimationMethod;
  is_preliminary?: boolean;
  value_utility: number | null;
  value_utility_unit?: number | null;
  cost_mode?: CostMode;
  is_pareto: boolean;
  waterfall: RecomputedBucketContribution[];
}
