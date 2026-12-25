# Google AI Studio Build Prompt — **AI 智榜 · PrismRank**

> Paste this entire prompt into Google AI Studio Build (`https://aistudio.google.com/apps`) to generate the complete static frontend for **AI 智榜 · PrismRank** in 1–2 turns.

Build a production-grade, purely static single-page web app for **AI 智榜 · PrismRank** (`多维可溯源 AI 大模型榜单`) — a transparent, anti-gaming, custom-weight AI LLM leaderboard hub.

## 1. Brand, Typography & Aesthetic Spec

- **Brand & Language**: **AI 智榜 · PrismRank**. All UI chrome, labels, tooltips, and explanations in Simplified Chinese (`zh-CN`); keep original English model/provider/metric names (`GPT-6.3 Astra (Max)`, `Terminal-Bench 4.1`, `Epoch ECI`, `TTFT`, `tok/s`).
- **Aesthetic**: Modern **Linear / Vercel / Artificial Analysis** high-density developer aesthetic.
  - **Dark-first default** (`#09090B` bg, `#111114` surface, `#18181B` elevated, `#27272A` 1px hairline borders, `#FAFAFA` / `#A1A1AA` text) + **1-click Light / Dark toggle** (`#FAFAFA` bg, `#FFFFFF` surface, `#E4E4E7` borders, `#09090B` text) persisted in `localStorage` (`prismrank-theme`).
  - **Semantic accents only**: Emerald `#10B981` (Pareto / positive delta / free tier / `ok`), Sky `#0EA5E9` (active controls / primary series), Amber `#F59E0B` (`stale` / preview / caution), Rose `#F43F5E` (shrinkage delta / `error`).
  - **Strictly NO purple-gradient AI slop, NO neon glow cards, NO bloated marketing hero** — users see the header, health strip, weight console, and leaderboard immediately above the fold.
- **Typography**: Load Google Fonts `Inter`, `Noto Sans SC`, and `JetBrains Mono` in `index.html`; apply `font-mono tabular-nums` to ALL numbers, ranks, scores, percentages, prices, and speeds.

## 2. Architecture, Security & Data-Loading Constraints (STRICT)

1. **Stack**: Pure static **React 19 + TypeScript + Vite + Tailwind CSS + Recharts + Lucide React (`lucide-react`)**.
2. **ZERO Backend / ZERO Gemini API / ZERO Secrets**:
   - **NEVER** install/import `@google/genai` (remove it from `package.json` if pre-populated).
   - **NEVER** call any AI API, backend, or database; **NEVER** inject `GEMINI_API_KEY` or `process.env` in `vite.config.ts`.
3. **Static Subpath Hosting**: Set `base: './'` in `vite.config.ts` for GitHub Pages deployment.
4. **Live JSON + Seamless Fallback**:
   - On mount, `fetch('./data/latest.json', { cache: 'no-cache' })`. If valid (`models.length > 0 && scoring?.bucket_order`), use it and show badge `实时数据`. If fetch fails (e.g. inside AI Studio Build sandbox preview), seamlessly fall back to `FALLBACK_PAYLOAD` (`src/data/fallbackData.ts`) and show subtle badge `演示快照`.
   - On-demand `fetch('./data/archive.json')` when entering `资料库 (Library)` or searching archived models (if `archive_available`), deduplicating by `eval_variant_id`. Gracefully handle 404 in sandbox.
   - On-demand `fetch('./data/history/index.json')` when opening `历史 (History)`.
5. **Algorithm Iron Laws**:
   - Copy `src/types/rankings.ts` (§4) and `src/lib/scoring.ts` (§5) **100% VERBATIM — DO NOT alter any formula, threshold, percentile, or tie-breaker in `recomputeAll()`**.
   - Never merge different `effort` tiers or `checkpoint_id` snapshots; fold visually by `family_id` only. Never impute `0` for missing scores; never use dynamic Min-Max.
   - Drive ALL views from `useMemo(() => recomputeAll(models, weights, payload.scoring), ...)` so slider drags recompute `<1ms` globally.

## 3. Complete Feature Checklist (PRD MVP v1.0)

### 3.1 Header & Slim Source Health Strip
- **Header**: Logo + `AI 智榜 · PrismRank`, desktop tabs (**总榜**, **性价比图**, **对比**, **历史**; move to fixed bottom tab bar on mobile `<640px`), right actions: **复制分享链接** (Toast), **方法论** modal (5-bucket architecture, 40/85 dual-anchor, conservative `P35` shrinkage, `U_m`), and **暗/亮主题切换**.
- **Slim Source Health Strip**: Shows `snapshot_date`, `实时数据`/`演示快照` pill, live counts (`主榜 N · 预览 M · 归档 K`), and **10 source status dots** (`ok`/emerald, `stale`/amber, `degraded`/orange, `error`/red, `disabled`/zinc). If any `core` source is `stale`/`degraded`/`error`, auto-show a slim non-blocking warning line listing affected core sources. Clicking opens the **数据源健康与归因弹窗** showing all 10 sources (`name`, `tier`, `status`, `record_count`, `last_fetched_at`, `source_updated_at`, `stale_after_hours`, `license`, `attribution`, clickable `homepage_url`, `last_error`).

### 3.2 Collapsible Weight Console & URL Recipe Sync
- Desktop: compact collapsible bar; mobile: pill button (`权重配方 · 均衡旗舰 ▾`) toggling controls.
- **5 Presets** (`balanced`, `coding_agent`, `reasoning_math`, `chinese_daily`, `value_pick` from `payload.presets`): clicking updates sliders, applies `preset.default_sort` (`value_pick` → `value_utility`), syncs URL.
- **5 Bucket Sliders** (`0`–`100`) in `scoring.bucket_order`: show live normalized `%`, `"自动归一化至 100%"` badge when sum ≠ 100, preview-shifted model count, **single/dual-bucket protection notice** when `activeBuckets.length < 3` (`"聚焦模式：主榜门槛放宽至需覆盖 N 个激活桶"`), and **恢复默认** button.
- **URL Recipe Sync** (parse on mount + `200ms` debounced `history.replaceState` inside `try/catch`): `?p=`, `?w=`, `?tab=`, `?sort=`, `?dir=`, `?open=1`, `?cn=1`, `?reason=1|0`, `?pareto=1`, `?expand=1`, `?maxp=`, `?minctx=`, `?q=`, `?compare=id1,id2`, `?detail=<eval_variant_id>`.

### 3.3 View 1: 总榜 (Leaderboard)
- **Sub-tabs**: `主榜 (Main)` / `预览区 (Preview)` (rank always `—`, shows missing buckets & `shrinkage_delta`) / `资料库 (Library)` (auto-fetches `./data/archive.json` when available).
- **Filter Bar**: Search (`display_name`, `family_name`, `provider_label`, `eval_variant_id`), quick pills (`开源权重`, `国产模型`, `推理模型`, `帕累托前沿`), provider multi-select, max price (`不限/≤$0.5/≤$2/≤$5/≤$15`), min context (`不限/≥128K/≥200K/≥1M`), global **`展开全部档位`** toggle.
- **Family Folding (`family_id`)**: Default 1 row per `family_id` (`is_family_best === true`) with clickable `+N 档` pill when sibling variants exist across loaded models (e.g., `Claude Opus 5.6 (Max)` reveals `Claude Opus 5.6 (Medium)` as an indented sibling row with its `预览` badge, never merged). Global toggle unfolds all variants flat.
- **Desktop Columns** (all sortable, `null` always at bottom, click row → Detail Drawer):
  1. `#` (`rank` + `rank_delta_7d` `▲`/`▼`, or `—` in Preview/Library)
  2. **模型** (`display_name`, effort badge, provider/`开源`/`国产` micro-tags, `+N 档` pill)
  3. **综合分** (`composite_score` + mini progress bar + coverage `%`)
  4. **5 能力桶分** (subtle score-band heatmap shading; `—` if null)
  5. **`Epoch ECI`** (standalone raw column + tooltip)
  6. **价格** (`blended_3to1` `$X.XX/M` + sub-line `入$X/出$Y`, or emerald `免费` pill)
  7. **速度** (`tok_s` `XX tok/s` + sub-line `TTFT X.XXs`)
  8. **性价比 `U_m`** (`value_utility` + emerald diamond badge if `is_pareto`)
  9. **`[+对比]`** checkbox (max 4)
- **Mobile `<640px`**: Sleek 2-line cards (top: `#rank` + name + effort + score/coverage; bottom: price + `tok/s` + `U_m`/Pareto + mini 5-bucket bars + compare button).

### 3.4 View 2: 性价比图 (Pareto Scatter)
- Recharts `<ScatterChart>` updating live on slider drags:
  - Log10 X-axis (`scale="log"`, `type="number"`, `domain={[0.04, 'auto']}`) for `blended_3to1` USD/1M (`$0.05`..`$20+`), linear Y-axis for `composite_score`.
  - Emerald frontier polyline connecting `is_pareto` commercial API models sorted by `blended_3to1` asc.
  - Color toggle (`闭源海外/开源权重/国产模型` vs Provider) + optional toggle to overlay `preview` models.
  - Free-tier models (`blended_3to1 === 0` / `is_free_tier`) pinned on left `$0.05` dashed reference line as hollow star markers (footnote: excluded from commercial Pareto curve); caption count of unpriced models.
  - Rich hover tooltip; clicking any dot opens its Detail Drawer.

### 3.5 View 3: 对比 (Compare, 2–4 Models)
- Floating bottom compare bar across all views when `compareIds.length > 0` (`已选 N/4` + chips + `进入对比` + `清空`).
- Quick-add selector (supports comparing multiple efforts of the same family) + **5-Bucket Recharts `<RadarChart>`** + **Key Metrics Table** (emerald highlight best per row) + **21 Atomic Metrics Side-by-Side Diff** (grouped by 5 buckets, hiding all-missing rows).

### 3.6 View 4: 历史 (History)
- Fetches `./data/history/index.json` on tab mount. Renders Recharts multi-model score/rank `<LineChart>` (with version-change reference lines) when `snapshots.length >= 3`; otherwise displays a sleek status card noting `snapshot_date` and explaining daily snapshots unlock trend curves at ≥ 3 days.

### 3.7 Detail Waterfall Drawer (`?detail=<eval_variant_id>`)
- Right slide-over (`max-w-2xl`) on desktop, full-height bottom sheet on mobile (`Esc` / backdrop closes).
- **Header**: Name, tags, collapsible 3-tier IDs (`family_id` / `checkpoint_id` / `eval_variant_id`) with 1-click copy, release date / context / params, and **Same-Family Variant Switcher** pills.
- **4-Card KPI Grid**: Score/tier/rank; Coverage/buckets/`α`; Pricing breakdown + `lb_avg_cost`/`tb_avg_cost` run costs; Speed `tok_s` + `TTFT`.
- **Mathematically Closed Waterfall Chart**: Stacked 5-bucket `obs_contribution` summing to `obs_weighted_mean` → red downward `shrinkage_delta` (citing `prior_p35` & `α`, or `"低于 P35 · 保守收缩未沾光"` when `delta === 0`) → final **`composite_score`**.
- **21 Atomic Metrics Provenance Accordion** (grouped by 5 buckets): `label_zh`/`label_en`, `core`/`optional`/`复合源` badges (`overlap_note` tooltip), formatted `raw` (+ `± CI` when present), `scaled` (`40/85 双锚点` or `Robust Z` tooltip), bucket effective weight `w` (`%`), external link (`ref || source.homepage_url`), and muted missing rows (`未收录`; `optional` tagged `"不扣覆盖率"`).

---

## 4. Exact Type Definitions (`src/types/rankings.ts`)

```ts
/**
 * AI 智榜 · PrismRank (ai-rank-hub) — Canonical TypeScript Data Contract
 * 1:1 aligned with docs/rankings.d.ts (schema_version: "1.0.0", scoring_version: "2026-Q4-v1").
 */

export type BucketOrder = readonly [
  "human_pref",
  "reasoning_math",
  "coding_agent",
  "chinese",
  "composite_scale",
];
export type BucketId = BucketOrder[number];
export type EffortTier = "non-thinking" | "low" | "medium" | "high" | "xhigh" | "max" | "default";
export type SourceId =
  | "lmarena" | "artificial_analysis" | "livebench" | "terminal_bench" | "epoch_ai"
  | "arc_prize" | "opencompass" | "design_arena" | "models_dev" | "openrouter";
export type PricingSourceId = "models_dev" | "openrouter" | "artificial_analysis";
export type PerfSourceId = "artificial_analysis" | "opencompass";
export type SourceKind = "benchmark" | "metadata";
export type SourceTier = "core" | "optional" | "metadata";
export type SourceStatus = "ok" | "stale" | "degraded" | "error" | "disabled";
export type AdmissionTier = "main" | "preview" | "library";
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
  | "composite_score" | "value_utility" | "blended_3to1_per_1m_usd"
  | "output_tok_per_s" | "ttft_s" | "epoch_eci" | "release_date";
export type DynamicSortKey = SortField | BucketId | MetricId;
export type SortDirection = "asc" | "desc";
export type WeightVector = Record<BucketId, number>;

export interface ValueUtilityConfig {
  beta: number;
  price_ref_usd: number;
  price_floor_usd: number;
  exclude_zero_price_from_pareto: boolean;
}
export interface ScoringConfig {
  bucket_order: readonly BucketId[];
  default_weights: WeightVector;
  default_prior_p35: number;
  prior_quantile: number;
  alpha_min: number;
  alpha_max: number;
  main_min_coverage: number;
  preview_min_coverage: number;
  main_min_buckets: number;
  bucket_covered_min: number;
  corr_lambda: number;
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
  archive_count: number;
  family_count: number;
  pareto_count: number;
  payload_bytes: number;
  drift_max_abs: number;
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
  rank_delta_7d: number | null;
  rank_delta_30d: number | null;
  value_utility: number | null;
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
  value_utility: number | null;
  is_pareto: boolean;
  waterfall: RecomputedBucketContribution[];
}
```

---

## 5. Exact Isomorphic Scoring Engine (`src/lib/scoring.ts`)

Copy **VERBATIM** — do **NOT** modify any calculation, threshold, or tie-breaker:

```ts
import type {
  AdmissionTier,
  BucketId,
  ModelEntry,
  RecomputedBucketContribution,
  RecomputedModelResult,
  ScoringConfig,
  WeightVector,
} from "../types/rankings";

const EPS = 1e-9;

function clip(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

/** Exact Type-7 linear interpolation percentile (matches numpy.percentile default). */
export function percentileType7(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const h = q * (sorted.length - 1);
  const i = Math.floor(h);
  const frac = h - i;
  const next = Math.min(i + 1, sorted.length - 1);
  return sorted[i] + frac * (sorted[next] - sorted[i]);
}

export function normalizeWeights(
  raw: WeightVector,
  cfg: ScoringConfig
): WeightVector {
  const sum = cfg.bucket_order.reduce((acc, b) => acc + Math.max(0, raw[b] ?? 0), 0);
  if (sum <= EPS) {
    return { ...cfg.default_weights };
  }
  const out = {} as WeightVector;
  for (const b of cfg.bucket_order) {
    out[b] = Math.max(0, raw[b] ?? 0) / sum;
  }
  return out;
}

export function recomputeAll(
  models: ModelEntry[],
  rawWeights: WeightVector,
  cfg: ScoringConfig
): Map<string, RecomputedModelResult> {
  const W = normalizeWeights(rawWeights, cfg);
  const activeBuckets = cfg.bucket_order.filter((b) => W[b] > EPS);
  const requiredBuckets = Math.min(cfg.main_min_buckets, activeBuckets.length);

  // Pass 1: Coverage, observed weighted mean, and tier admission
  interface Draft {
    model: ModelEntry;
    coverage: number;
    coveredBuckets: number;
    obsMean: number | null;
    tier: AdmissionTier;
    effByBucket: Record<BucketId, number>;
  }

  const drafts: Draft[] = models.map((m) => {
    let coverage = 0;
    let coveredBuckets = 0;
    let weightedScoreSum = 0;
    const effByBucket = {} as Record<BucketId, number>;

    for (const b of cfg.bucket_order) {
      const bs = m.buckets[b];
      const wB = W[b];
      const valid = wB > EPS && bs.score !== null && bs.coverage > 0;
      if (!valid) {
        effByBucket[b] = 0;
        continue;
      }
      const eff = wB * bs.coverage;
      effByBucket[b] = eff;
      coverage += eff;
      weightedScoreSum += eff * bs.score!;
      if (bs.coverage + EPS >= cfg.bucket_covered_min) {
        coveredBuckets += 1;
      }
    }

    coverage = clip(coverage, 0, 1);
    const obsMean = coverage > 1e-12 ? weightedScoreSum / coverage : null;

    let tier: AdmissionTier = "library";
    if (obsMean !== null && coverage + EPS >= cfg.main_min_coverage && coveredBuckets >= requiredBuckets) {
      tier = "main";
    } else if (obsMean !== null && coverage + EPS >= cfg.preview_min_coverage) {
      tier = "preview";
    }

    return { model: m, coverage, coveredBuckets, obsMean, tier, effByBucket };
  });

  // Pass 2: Dynamic P35 prior over main cohort (fallback -> preview+main -> default_prior_p35)
  const mainObs = drafts.filter((d) => d.tier === "main" && d.obsMean !== null).map((d) => d.obsMean!);
  const previewPlusObs = drafts
    .filter((d) => d.obsMean !== null && d.coverage + EPS >= cfg.preview_min_coverage)
    .map((d) => d.obsMean!);

  const priorP35 =
    mainObs.length >= 5
      ? percentileType7(mainObs, cfg.prior_quantile)
      : previewPlusObs.length >= 5
        ? percentileType7(previewPlusObs, cfg.prior_quantile)
        : cfg.default_prior_p35;

  // Pass 3: Adaptive two-sided conservative shrinkage, waterfall & value utility
  const results = new Map<string, RecomputedModelResult>();
  const { beta, price_ref_usd, price_floor_usd, exclude_zero_price_from_pareto } = cfg.value_utility;

  for (const d of drafts) {
    const alpha = clip(1 - d.coverage, cfg.alpha_min, cfg.alpha_max);
    let composite: number | null = null;
    let shrinkageDelta = 0;

    if (d.obsMean !== null) {
      const mu0 = Math.min(priorP35, d.obsMean);
      composite = (1 - alpha) * d.obsMean + alpha * mu0;
      shrinkageDelta = composite - d.obsMean;
    }

    const waterfall: RecomputedBucketContribution[] = cfg.bucket_order.map((b) => {
      const bs = d.model.buckets[b];
      const eff = d.effByBucket[b];
      const effW = d.coverage > 1e-12 && eff > 0 ? eff / d.coverage : 0;
      const obsContrib = bs.score !== null && effW > 0 ? effW * bs.score : 0;
      return {
        bucket_id: b,
        bucket_score: bs.score,
        bucket_coverage: bs.coverage,
        nominal_weight: W[b],
        effective_weight: effW,
        obs_contribution: obsContrib,
        final_contribution: (1 - alpha) * obsContrib,
        is_covered: W[b] > EPS && bs.coverage + EPS >= cfg.bucket_covered_min,
      };
    });

    const p = d.model.pricing.blended_3to1;
    let valueUtility: number | null = null;
    if (composite !== null && p !== null) {
      const pEff = Math.max(p, price_floor_usd);
      valueUtility = composite - beta * Math.log10(pEff / price_ref_usd);
    }

    results.set(d.model.eval_variant_id, {
      eval_variant_id: d.model.eval_variant_id,
      tier: d.tier,
      rank: null,
      is_family_best: false,
      composite_score: composite,
      obs_weighted_mean: d.obsMean,
      coverage: d.coverage,
      covered_buckets: d.coveredBuckets,
      shrinkage_alpha: alpha,
      prior_p35: priorP35,
      shrinkage_delta: shrinkageDelta,
      value_utility: valueUtility,
      is_pareto: false,
      waterfall,
    });
  }

  // Pass 4: Main ranks (deterministic tie-break)
  const mainList = [...results.values()]
    .filter((r) => r.tier === "main" && r.composite_score !== null)
    .sort((a, b) => {
      const sa = Math.round(a.composite_score! * 1e6);
      const sb = Math.round(b.composite_score! * 1e6);
      if (sb !== sa) return sb - sa;
      if (Math.abs(b.coverage - a.coverage) > EPS) return b.coverage - a.coverage;
      const oa = a.obs_weighted_mean ?? -Infinity;
      const ob = b.obs_weighted_mean ?? -Infinity;
      if (Math.abs(ob - oa) > EPS) return ob - oa;
      return a.eval_variant_id.localeCompare(b.eval_variant_id);
    });
  mainList.forEach((r, idx) => {
    r.rank = idx + 1;
  });

  // Pass 5: Family-best folding marker (priority: main > preview > library, then score)
  const tierRank: Record<AdmissionTier, number> = { main: 3, preview: 2, library: 1 };
  const bestByFamily = new Map<string, RecomputedModelResult>();
  for (const m of models) {
    const cur = results.get(m.eval_variant_id)!;
    const prev = bestByFamily.get(m.family_id);
    if (!prev) {
      bestByFamily.set(m.family_id, cur);
      continue;
    }
    const better =
      tierRank[cur.tier] > tierRank[prev.tier] ||
      (tierRank[cur.tier] === tierRank[prev.tier] &&
        ((cur.composite_score ?? -Infinity) > (prev.composite_score ?? -Infinity) + EPS ||
          (Math.abs((cur.composite_score ?? -Infinity) - (prev.composite_score ?? -Infinity)) <= EPS &&
            cur.coverage > prev.coverage + EPS)));
    if (better) {
      bestByFamily.set(m.family_id, cur);
    }
  }
  bestByFamily.forEach((r) => {
    r.is_family_best = true;
  });

  // Pass 6: Commercial API Pareto frontier O(N log N)
  const modelById = new Map(models.map((m) => [m.eval_variant_id, m]));
  const paretoPool = mainList
    .map((r) => {
      const m = modelById.get(r.eval_variant_id)!;
      const p = m.pricing.blended_3to1;
      if (p === null) return null;
      if (exclude_zero_price_from_pareto && p <= 0) return null;
      return { r, pEff: Math.max(p, price_floor_usd), s: r.composite_score! };
    })
    .filter((x): x is { r: RecomputedModelResult; pEff: number; s: number } => x !== null)
    .sort((a, b) => (Math.abs(a.pEff - b.pEff) > EPS ? a.pEff - b.pEff : b.s - a.s));

  let bestScore = -Infinity;
  let lastFrontierPrice = -Infinity;
  let lastFrontierScore = -Infinity;
  for (const item of paretoPool) {
    const isTieOnFrontier =
      Math.abs(item.pEff - lastFrontierPrice) <= EPS &&
      Math.abs(item.s - lastFrontierScore) <= EPS;
    if (item.s > bestScore + EPS || isTieOnFrontier) {
      item.r.is_pareto = true;
      if (item.s > bestScore + EPS) {
        bestScore = item.s;
        lastFrontierPrice = item.pEff;
        lastFrontierScore = item.s;
      }
    }
  }

  return results;
}
```

---

## 6. Real Fallback Snapshot (`src/data/fallbackData.ts`)

Real snapshot extracted directly from our freshly calibrated `data/latest.json` (real `scoring`, `presets`, `catalog`, `sources`, `stats`, `pareto_frontier_ids`, Top 15 `main` + 3 `preview` models: `claude-fable-5-1::max`, `claude-opus-5-6::medium`, `deepseek-v4-1-flash@2026-12-14::max`). Copy verbatim without truncating any row:

```ts
import type {
  BucketId, BucketScore, LatestRankingsPayload, MetricId, MetricMeta, MetricObservation, ModelEntry, SourceHealth
} from "../types/rankings";

const B_ORDER: readonly BucketId[] = ["human_pref","reasoning_math","coding_agent","chinese","composite_scale"];
const CAT_RAW: any[][] = [["lmarena_overall",0,"lmarena","LMArena 综合 Elo","LMArena Overall Elo",1,"elo",0.75,"arena_text",0.85,1,1185.4916,1482.9206,0],["livebench_design",0,"livebench","LiveBench 设计与表达","LiveBench Design",1,"pct",0.25,"lb_design",0.35,1,72.96,84.82,0],["lmarena_webdev",0,"lmarena","LMArena WebDev Elo","LMArena WebDev Elo",0,"elo",0.15,"arena_web",0.25,1,1357.9444,1759.2263,0],["design_arena_elo",0,"design_arena","DesignArena 前端 Elo","DesignArena Website Elo",0,"elo",0.15,"arena_web",0.25,1,1129.0,1384.0,0],["livebench_reasoning",1,"livebench","LiveBench 推理","LiveBench Reasoning",1,"pct",0.25,"lb_reason",0.4,1,82.46,92.12,0],["livebench_research",1,"livebench","LiveBench 研究检索","LiveBench Research",1,"pct",0.15,"lb_research",0.3,1,76.86,93.62,0],["frontiermath",1,"epoch_ai","FrontierMath","Epoch FrontierMath",1,"pct",0.25,"hard_math",0.4,1,20.7719,91.2281,0],["arc_agi_2",1,"arc_prize","ARC-AGI-2","ARC-AGI v2",1,"pct",0.25,"arc",0.35,1,2.0833,93.3333,0],["lmarena_math",1,"lmarena","LMArena 数学 Elo","LMArena Math Elo",1,"elo",0.1,"arena_math",0.2,1,1179.8191,1498.3131,0],["arc_agi_3",1,"arc_prize","ARC-AGI-3","ARC-AGI v3",0,"pct",0.1,"arc",0.3,1,0.2589,79.3024,0],["terminal_bench_4",2,"terminal_bench","Terminal-Bench 4.1","Terminal-Bench 4.1",1,"pct",0.3,"tb_agent",0.45,1,15.878,65.76,0],["livebench_coding",2,"livebench","LiveBench 编程","LiveBench Coding",1,"pct",0.2,"lb_code",0.45,1,53.22,88.18,0],["livebench_agentic_coding",2,"livebench","LiveBench Agentic 编程","LiveBench Agentic Coding",1,"pct",0.2,"lb_code",0.45,1,26.32,80.52,0],["livebench_data_analysis",2,"livebench","LiveBench 数据分析","LiveBench Data Analysis",1,"pct",0.15,"lb_data",0.25,1,72.52,84.98,0],["lmarena_coding",2,"lmarena","LMArena 编程 Elo","LMArena Coding Elo",1,"elo",0.15,"arena_code",0.25,1,1183.5241,1505.4507,0],["lmarena_agent",2,"lmarena","LMArena Agent","LMArena Agent Score",0,"elo",0.1,"tb_agent",0.45,1,1025.1796,1340.9147,0],["opencompass_cn_overall",3,"opencompass","司南中文综合","OpenCompass Overall",1,"pct",0.45,"oc_cn",0.65,1,38.382,73.466,1,"司南综合均分，与司南推理分项同属 oc_cn 相关组并受 group_cap=0.65 约束"],["opencompass_cn_reasoning",3,"opencompass","司南中文推理","OpenCompass Reasoning",1,"pct",0.2,"oc_cn",0.65,1,71.818,85.0,0],["lmarena_chinese",3,"lmarena","LMArena 中文 Elo","LMArena Chinese Elo",1,"elo",0.35,"arena_zh",0.5,1,1198.606,1534.1411,0],["aa_intelligence_index",4,"artificial_analysis","AA 智能指数","AA Intelligence Index",1,"index",0.65,"composite_idx",1.0,1,24.3862,60.0691,1,"内含约 10% Terminal-Bench，在 15% 桶内折算最大名义重叠 <= 0.975%"],["epoch_eci",4,"epoch_ai","Epoch ECI 指数","Epoch Capabilities Index",1,"eci",0.35,"composite_idx",1.0,1,112.094,166.368,1,"跨代潜在能力指数，最大名义权重仅 5.25%，同时作为独立列 epoch_eci 展示"]];
const SRC_RAW: any[][] = [["lmarena","LMArena (Arena.ai)",1,"core","stale","https://lmarena.ai/leaderboard","Public Dataset","LMArena (Arena.ai) Leaderboard via Hugging Face Parquet","2026-12-25T17:42:19Z","2026-12-24",3002,72,"Fallback to cached snapshot: No fresh fetch available"],["artificial_analysis","Artificial Analysis",1,"core","stale","https://artificialanalysis.ai","CC BY 4.0 (Public Leaderboard / OpenRouter Mirror)","Intelligence Index & Speed by Artificial Analysis","2026-12-25T17:42:34Z","Intelligence Index v5.1.1",2878,72,"Fallback to cached snapshot: No fresh fetch available"],["livebench","LiveBench 2.0",1,"core","stale","https://livebench.ai","Public Benchmark","LiveBench 2.0 (table.csv / cost.csv / categories.json)","2026-12-25T17:42:37Z","2026-12-16",333,168,"Fallback to cached snapshot: No fresh fetch available"],["terminal_bench","Terminal-Bench 4.1",1,"core","stale","https://www.tbench.ai/","Public Repository","Terminal-Bench 4.1 (tbench.ai / harbor-framework/terminal-bench)","2026-12-25T17:42:40Z","2026-12-22T16:34:04.132775+00:00",150,96,"Fallback to cached snapshot: No fresh fetch available"],["epoch_ai","Epoch AI",1,"core","stale","https://epoch.ai/benchmarks","CC BY 4.0","Epoch AI (FrontierMath & Epoch Capabilities Index)","2026-12-25T17:42:52Z","2026-12-21",1345,336,"Fallback to cached snapshot: No fresh fetch available"],["arc_prize","ARC Prize",1,"core","stale","https://arcprize.org/leaderboard","Public Leaderboard","ARC Prize (ARC-AGI v2 / v3)","2026-12-25T17:42:58Z","2026-12-21T21:30:17.252Z",874,336,"Fallback to cached snapshot: No fresh fetch available"],["opencompass","OpenCompass (司南)",1,"core","stale","https://rank.opencompass.org.cn","Public Leaderboard","OpenCompass (司南大模型评测)","2026-12-25T17:43:00Z","2026-12-25",275,336,"Fallback to cached snapshot: No fresh fetch available"],["design_arena","DesignArena",1,"optional","stale","https://www.designarena.ai","Public Leaderboard","DesignArena Web/Design Blind Elo","2026-12-25T17:43:01Z","2026-12-25T16:09:27.648888+00:00",1261,336,"Fallback to cached snapshot: No fresh fetch available"],["models_dev","models.dev",0,"metadata","stale","https://models.dev","Public Registry","models.dev Canonical Metadata Registry","2026-12-25T17:43:03Z","2026-12-25",1611,72,"Fallback to cached snapshot: No fresh fetch available"],["openrouter","OpenRouter",0,"metadata","stale","https://openrouter.ai/models","Public API","OpenRouter Model Pricing & Context API","2026-12-25T17:43:05Z","2026-12-25",1793,72,"Fallback to cached snapshot: No fresh fetch available"]];
const MODELS_RAW: any[][] = [["gpt-6-3-astra","GPT-6.3 Astra (Max)","GPT-6.3 Astra","openai","OpenAI","max",4,"2026-12-11",1000,null,null,"main",1,1,84.46,86.99,0.97,5,0.15,-2.52,72.42,1,[8.0,40.0,0.4,16.0,0,"artificial_analysis",null,5.0092],[47.08,177.25,"artificial_analysis"],174.66,[[93.333,1.0,4],[81.611,1.0,6],[85.617,1.0,6],[88.502,0.8,2],[88.545,1.0,2]],[[0,1547.51,94.77,0.6478,[1537.6,1557.4]],[1,84.8,84.92,0.2159],[2,1938.4,105.09,0.0681,[1920.2,1956.6]],[3,1438.0,94.53,0.0681,[1424.2,1451.8]],[4,90.1,75.59,0.2661],[5,86.8,66.69,0.1597],[6,94.39,87.02,0.2661,[91.7,97.1]],[7,95.83,86.23,0.144,null,"/results/openai-gpt-6-3-astra"],[8,1578.41,96.32,0.1065,[1541.2,1615.6]],[9,82.96,87.08,0.0576,null,"/results/openai-gpt-6-3-astra"],[10,68.18,87.18,0.2141,[66.1,70.3]],[11,88.6,85.54,0.1511],[12,74.4,79.92,0.1511],[13,82.9,77.49,0.2062],[14,1569.1,93.9,0.2062,[1547.1,1591.1]],[15,1395.01,92.71,0.0714,[1369.2,1420.8]],[16,73.81,85.44,0.5625],[18,1589.6,92.44,0.4375,[1556.6,1622.6]],[19,61.46,86.75,0.65],[20,174.66,91.88,0.35,[170.5,179.2]]]],["gemini-4-neon","Gemini 4 Neon (xHigh)","Gemini 4 Neon","google","Google","xhigh",4,"2026-11-18",1048.6,null,null,"main",2,1,82.75,84.97,0.97,5,0.15,-2.22,74.97,1,[3.0,15.0,0.15,6.0,0,"models_dev",162.9985,5.825],[127.42,56.03,"artificial_analysis"],170.89,[[86.848,1.0,4],[82.999,1.0,5],[84.025,1.0,6],[86.931,0.8,2],[85.756,1.0,2]],[[0,1527.91,91.81,0.6478,[1521.6,1534.2]],[1,81.7,73.16,0.2159],[2,1761.69,85.28,0.0681,[1752.2,1771.2]],[3,1382.0,84.65,0.0681,[1369.8,1394.2]],[4,89.6,73.26,0.25],[5,94.5,87.36,0.15],[6,91.23,85.0,0.25,[87.9,94.5]],[7,93.75,85.21,0.25,null,"/results/google-gemini-4-neon"],[8,1535.69,90.28,0.1,[1512.2,1559.1]],[10,61.21,80.9,0.2141,[58.4,64.1]],[11,79.0,73.18,0.1511],[12,82.6,86.73,0.1511],[13,85.3,86.16,0.2062],[14,1548.46,91.01,0.2062,[1537.2,1559.7]],[15,1336.03,84.3,0.0714,[1319.5,1352.5]],[16,70.97,81.8,0.5625],[18,1597.74,93.53,0.4375,[1579.2,1616.3]],[19,59.39,84.14,0.65],[20,170.89,88.75,0.35,[167.6,174.6]]],["low","medium","high","xhigh"]],["gemini-4-carbon","Gemini 4 Carbon (High)","Gemini 4 Carbon","google","Google","high",4,"2026-10-28",1048.6,null,null,"main",3,1,82.43,84.59,0.97,5,0.15,-2.16,73.4,0,[4.0,20.0,0.2,8.0,0,"models_dev",234.7053,4.1159],[78.48,68.35,"artificial_analysis"],169.61,[[87.199,1.0,4],[83.024,1.0,5],[84.861,1.0,6],[86.129,0.8,2],[82.044,1.0,2]],[[0,1539.15,93.51,0.6478,[1532.8,1545.5]],[1,80.8,69.75,0.2159],[2,1758.41,84.91,0.0681,[1748.8,1768.0]],[3,1383.0,84.82,0.0681,[1370.0,1396.0]],[4,90.6,77.92,0.25],[5,92.5,81.99,0.15],[6,90.53,84.55,0.25,[87.1,93.9]],[7,92.08,84.38,0.25,null,"/results/google-gemini-4-carbon"],[8,1534.55,90.12,0.1,[1509.4,1559.7]],[10,64.55,83.91,0.2141,[61.3,67.8]],[11,83.3,78.72,0.1511],[12,71.8,77.76,0.1511],[13,86.5,90.49,0.2062],[14,1549.76,91.19,0.2062,[1537.8,1561.8]],[15,1314.24,81.2,0.0714,[1306.2,1322.2]],[16,69.05,79.34,0.5625],[18,1607.68,94.86,0.4375,[1588.9,1626.5]],[19,55.32,79.01,0.65],[20,169.61,87.69,0.35,[166.6,173.1]]],["low","medium","high"]],["claude-fable-5-2","Claude Fable 5.2 (Max)","Claude Fable 5.2","anthropic","Anthropic","max",4,"2026-11-09",1000,null,null,"main",4,1,81.86,83.92,0.97,5,0.15,-2.06,69.81,0,[8.0,40.0,0.2,16.0,0,"models_dev",585.4688,49.9781],[107.7,247.2,"artificial_analysis"],172.09,[[86.687,1.0,3],[81.353,1.0,6],[81.596,1.0,6],[84.192,0.8,2],[88.15,1.0,2]],[[0,1479.68,84.51,0.6522,[1472.8,1486.6]],[1,86.5,91.37,0.2174],[3,1411.0,89.76,0.1304,[1399.1,1422.9]],[4,88.8,69.53,0.2661],[5,94.5,87.36,0.1597],[6,95.09,87.47,0.2661,[92.6,97.6]],[7,92.5,84.59,0.144,null,"/results/anthropic-claude-fable-5-2"],[8,1494.43,84.45,0.1065,[1470.2,1518.7]],[9,65.66,77.24,0.0576,null,"/results/anthropic-claude-fable-5-2"],[10,65.76,85.0,0.2141,[62.9,68.6]],[11,79.2,73.44,0.1511],[12,82.9,86.98,0.1511],[13,81.5,72.43,0.2062],[14,1489.33,82.75,0.2062,[1474.6,1504.0]],[15,1449.03,100.41,0.0714,[1424.9,1473.1]],[16,73.38,84.89,0.5625],[18,1521.42,83.29,0.4375,[1500.2,1542.7]],[19,61.89,87.29,0.65],[20,172.09,89.74,0.35,[168.6,175.9]]],["low","medium","high","xhigh","max"]],["claude-opus-5-6","Claude Opus 5.6 (Max)","Claude Opus 5.6","anthropic","Anthropic","max",4,"2026-12-21",1000,null,null,"main",5,1,81.23,87.38,0.6425,5,0.3575,-6.15,72.2,0,[4.0,20.0,0.2,8.0,0,"models_dev",333.1703,11.2708],[125.82,145.42,"artificial_analysis"],174.7,[[81.13,0.25,1],[85.156,0.65,4],[86.766,0.85,4],[89.853,0.45,1],[91.648,1.0,2]],[[1,83.8,81.13,1.0],[4,92.1,84.91,0.4242],[5,93.4,84.41,0.2545],[7,95.42,86.03,0.2295,null,"/results/anthropic-claude-opus-5-6"],[9,81.42,86.2,0.0918,null,"/results/anthropic-claude-opus-5-6"],[10,70.3,89.1,0.4479,[68.0,72.6]],[11,88.5,85.41,0.1641],[12,80.0,84.57,0.1641],[13,84.9,84.71,0.2239],[16,77.25,89.85,1.0],[19,65.23,91.51,0.65],[20,174.7,91.91,0.35,[170.0,180.2]]],["low","medium","high","xhigh","max"]],["gemini-4-argon","Gemini 4 Argon (High)","Gemini 4 Argon","google","Google","high",4,"2026-09-30",1048.6,null,null,"main",6,1,78.95,84.45,0.615,5,0.385,-5.5,69.92,0,[4.0,20.0,0.2,8.0,0,"models_dev",null,3.3605],[86.96,68.48,"artificial_analysis"],166.5,[[90.09,0.75,3],[84.159,0.6,3],[80.896,0.45,3],[81.554,1.0,3],[85.109,0.35,1]],[[0,1531.46,92.34,0.8262],[2,1684.13,76.58,0.0869],[3,1368.0,82.18,0.0869],[6,85.96,81.64,0.4167],[7,91.25,83.97,0.4167,null,"/results/google-gemini-4-argon"],[8,1540.27,90.93,0.1667],[10,55.45,75.7,0.4355],[14,1544.82,90.5,0.4194],[15,1226.72,68.72,0.1452],[16,57.51,64.53,0.3591],[17,83.33,79.3,0.1596],[18,1608.72,95.0,0.4813],[20,166.5,85.11,1.0]],["low","medium","high"]],["gemini-helium","Gemini Helium (xHigh)","Gemini Helium","google","Google","xhigh",4,"2026-12-18",1048.6,null,null,"main",7,1,78.71,80.34,0.84,5,0.16,-1.63,73.94,1,[1.5,7.5,0.075,3.0,0,"models_dev",58.6643,2.2485],[230.26,28.14,"artificial_analysis"],166.72,[[79.554,1.0,4],[80.549,0.75,4],[78.166,1.0,6],[90.472,0.35,1],[81.202,1.0,2]],[[0,1503.92,88.18,0.6478],[1,76.0,51.53,0.2159],[2,1755.93,84.63,0.0681],[3,1363.0,81.29,0.0681],[4,90.2,76.06,0.3333],[5,91.4,79.04,0.2],[6,88.77,83.43,0.3333],[8,1511.34,86.84,0.1333],[10,60.61,80.35,0.2141],[11,73.8,66.49,0.1511],[12,72.0,77.93,0.1511],[13,81.9,73.88,0.2062],[14,1536.92,89.4,0.2062],[15,1283.12,76.76,0.0714],[18,1574.94,90.47,1.0],[19,55.31,79.0,0.65],[20,166.72,85.29,0.35]],["minimal","low","medium","high","xhigh"]],["gemini-4-hydrogen","Gemini 4 Hydrogen (xHigh)","Gemini 4 Hydrogen","google","Google","xhigh",4,"2026-11-12",1048.6,null,null,"main",8,1,77.35,78.85,0.8275,5,0.1725,-1.5,72.58,0,[1.5,7.5,0.075,3.0,0,"models_dev",112.8115,null],[206.31,38.07,"artificial_analysis"],165.63,[[80.676,1.0,4],[78.018,1.0,5],[74.744,0.7,5],[94.104,0.35,1],[77.259,1.0,2]],[[0,1506.29,88.53,0.6478],[1,77.8,58.36,0.2159],[2,1696.67,77.98,0.0681],[3,1352.0,79.35,0.0681],[4,88.6,68.6,0.25],[5,86.8,66.69,0.15],[6,88.07,82.98,0.25],[7,92.5,84.59,0.25,null,"/results/google-gemini-4-hydrogen"],[8,1531.63,89.71,0.1],[11,68.6,59.8,0.1773],[12,61.8,69.46,0.1773],[13,83.2,78.57,0.242],[14,1513.61,86.14,0.242],[15,1264.76,74.15,0.1613],[18,1602.03,94.1,1.0],[19,50.89,73.42,0.65],[20,165.63,84.39,0.35]],["low","medium","high","xhigh"]],["claude-opus-5-5","Claude Opus 5.5 (Max)","Claude Opus 5.5","anthropic","Anthropic","max",4,"2026-09-22",1000,null,null,"main",9,1,77.25,81.27,0.6375,5,0.3625,-4.02,68.22,0,[4.0,20.0,0.2,8.0,0,"models_dev",381.7468,14.2989],[124.5,null,"opencompass"],168.29,[[85.666,0.25,3],[82.763,0.9,4],[77.941,0.85,5],[79.963,0.65,2],[86.594,0.35,1]],[[1,84.5,83.79,0.613],[2,1819.51,91.76,0.1935],[3,1387.0,85.53,0.1935],[4,92.2,85.37,0.2778],[5,88.9,72.33,0.1667],[6,91.23,85.0,0.2778],[7,91.67,84.18,0.2778,null,"/results/anthropic-claude-opus-5-5"],[10,65.76,85.0,0.2733],[11,79.3,73.57,0.1928],[12,72.8,78.59,0.1928],[13,80.3,68.1,0.25],[15,1387.64,91.66,0.0911],[16,66.09,75.54,0.6923],[17,86.44,89.92,0.3077],[20,168.29,86.59,1.0]],["low","medium","high","xhigh","max"]],["gpt-6-astra","GPT-6 Astra (Max)","GPT-6 Astra","openai","OpenAI","max",4,"2026-09-04",1050,null,null,"main",10,1,76.74,80.86,0.615,5,0.385,-4.12,63.73,0,[10.0,50.0,1.0,20.0,0,"models_dev",null,9.9005],[53.2,null,"opencompass"],169.43,[[80.227,0.75,3],[84.031,0.6,4],[80.58,0.45,3],[76.195,1.0,3],[87.539,0.35,1]],[[0,1443.36,79.01,0.8262],[2,1765.93,85.75,0.0869],[3,1391.0,86.24,0.0869],[6,93.68,86.57,0.4635],[7,95.0,85.82,0.2508,null,"/results/openai-gpt-6-astra"],[8,1461.8,79.84,0.1854],[9,62.75,75.58,0.1003,null,"/results/openai-gpt-6-astra"],[10,60.3,80.07,0.4355],[14,1496.28,83.72,0.4194],[15,1256.92,73.03,0.1452],[16,65.38,74.63,0.3591],[17,80.0,67.93,0.1596],[18,1497.64,80.11,0.4813],[20,169.43,87.54,1.0]],["low","medium","high","xhigh","max"]],["gpt-6-2-sol","GPT-6.2 Sol (Max)","GPT-6.2 Sol","openai","OpenAI","max",4,"2026-11-17",1050,null,null,"main",11,1,76.46,77.57,0.97,5,0.15,-1.11,70.44,0,[2.0,10.0,0.1,4.0,0,"models_dev",30.2193,1.0581],[64.86,93.07,"artificial_analysis"],169.33,[[77.296,1.0,4],[79.797,1.0,6],[74.341,1.0,6],[76.182,0.8,2],[80.728,1.0,2]],[[0,1413.12,74.44,0.6478],[1,83.8,81.13,0.2159],[2,1755.63,84.6,0.0681],[3,1384.0,85.0,0.0681],[4,90.6,77.92,0.2661],[5,90.1,75.55,0.1597],[6,92.63,85.9,0.2661],[7,85.83,81.3,0.144,null,"/results/openai-gpt-6-2-sol"],[8,1450.71,78.27,0.1065],[9,54.93,71.12,0.0576,null,"/results/openai-gpt-6-2-sol"],[10,61.52,81.17,0.2141],[11,77.8,71.64,0.1511],[12,63.6,70.95,0.1511],[13,81.1,70.99,0.2062],[14,1449.9,77.24,0.2062],[15,1222.05,68.06,0.0714],[16,68.16,78.19,0.5625],[18,1449.09,73.59,0.4375],[19,53.81,77.11,0.65],[20,169.33,87.46,0.35]],["low","medium","high","xhigh","max"]],["gpt-6-1-sol","GPT-6.1 Sol (Max)","GPT-6.1 Sol","openai","OpenAI","max",4,"2026-09-29",1050,null,null,"main",12,1,75.94,79.56,0.615,5,0.385,-3.62,69.92,0,[2.0,10.0,0.1,4.0,0,"models_dev",null,1.9219],[49.4,null,"opencompass"],168.0,[[79.956,0.75,3],[83.78,0.6,4],[80.133,0.45,3],[72.136,1.0,3],[86.353,0.35,1]],[[0,1446.23,79.45,0.8262],[2,1750.07,83.97,0.0869],[3,1360.0,80.76,0.0869],[6,93.68,86.57,0.4635],[7,94.17,85.41,0.2508,null,"/results/openai-gpt-6-1-sol"],[8,1478.0,82.13,0.1854],[9,52.73,69.87,0.1003,null,"/results/openai-gpt-6-1-sol"],[10,60.91,80.62,0.4355],[14,1492.55,83.2,0.4194],[15,1234.29,69.8,0.1452],[16,62.38,70.78,0.3591],[17,75.0,50.86,0.1596],[18,1498.36,80.2,0.4813],[20,168.0,86.35,1.0]],["low","medium","high","xhigh","max"]],["gpt-6-2-astra","GPT-6.2 Astra (Max)","GPT-6.2 Astra","openai","OpenAI","max",4,"2026-11-17",1050,null,null,"main",13,1,75.89,79.48,0.615,5,0.385,-3.58,63.85,0,[8.0,40.0,0.4,16.0,0,"models_dev",null,4.2701],[48.2,null,"opencompass"],171.04,[[75.22,0.75,3],[83.532,0.6,4],[78.326,0.45,3],[77.252,1.0,3],[88.874,0.35,1]],[[0,1403.6,73.0,0.8262],[2,1779.37,87.26,0.0869],[3,1380.0,84.29,0.0869],[6,92.63,85.9,0.4635],[7,95.83,86.23,0.2508,null,"/results/openai-gpt-6-2-astra"],[8,1434.21,75.94,0.1854],[9,70.31,79.88,0.1003,null,"/results/openai-gpt-6-2-astra"],[10,62.12,81.72,0.4355],[14,1449.18,77.13,0.4194],[15,1246.91,71.6,0.1452],[16,73.35,84.85,0.3591],[17,83.33,79.3,0.1596],[18,1429.03,70.9,0.4813],[20,171.04,88.87,1.0]],["low","medium","high","xhigh","max"]],["claude-sonnet-5-6","Claude Sonnet 5.6 (Max)","Claude Sonnet 5.6","anthropic","Anthropic","max",4,"2026-12-21",1000,null,null,"main",14,1,75.77,78.89,0.6425,5,0.3575,-3.12,69.75,0,[2.0,10.0,0.1,4.0,0,"models_dev",173.8713,5.0636],[169.36,126.87,"artificial_analysis"],168.94,[[85.304,0.25,1],[73.178,0.65,4],[76.692,0.85,5],[80.978,0.45,1],[85.123,1.0,2]],[[1,84.9,85.3,1.0],[4,89.2,71.4,0.4242],[5,86.3,65.35,0.2545],[7,91.25,83.97,0.2295,null,"/results/anthropic-claude-sonnet-5-6"],[9,63.73,76.13,0.0918,null,"/results/anthropic-claude-sonnet-5-6"],[10,69.39,88.27,0.2733],[11,88.1,84.9,0.1928],[12,75.5,80.83,0.1928],[13,75.7,51.48,0.25],[15,1340.91,85.0,0.0911],[16,70.33,80.98,1.0],[19,59.31,84.04,0.65],[20,168.94,87.13,0.35]],["low","medium","high","xhigh","max"]],["gpt-6-1-terra","GPT-6.1 Terra (Max)","GPT-6.1 Terra","openai","OpenAI","max",4,"2026-10-26",1050,null,null,"main",15,1,73.02,73.57,0.84,5,0.16,-0.54,70.01,1,[1.0,5.0,0.05,2.0,0,"models_dev",36.125,2.6498],[64.2,166.5,"artificial_analysis"],167.52,[[75.089,1.0,4],[70.672,0.75,4],[73.483,1.0,6],[75.375,0.35,1],[74.668,1.0,2]],[[0,1424.59,76.17,0.6478],[1,81.0,70.51,0.2159],[2,1693.89,77.67,0.0681],[3,1337.0,76.71,0.0681],[4,88.7,69.07,0.3333],[5,79.1,46.01,0.2],[6,90.88,84.78,0.3333],[8,1437.52,76.41,0.1333],[10,53.33,73.79,0.2141],[11,77.7,71.51,0.1511],[12,55.3,64.06,0.1511],[13,82.3,75.32,0.2062],[14,1476.06,80.89,0.2062],[15,1235.52,69.98,0.0714],[18,1462.37,75.37,1.0],[19,47.06,68.59,0.65],[20,167.52,85.96,0.35]],["none","low","medium","high","xhigh","max"]],["claude-fable-5-1","Claude Fable 5.1 (Max)","Claude Fable 5.1","anthropic","Anthropic","max",4,"2026-09-01",1000,null,null,"preview",null,1,78.18,85.65,0.5175,5,0.4825,-7.47,65.17,0,[10.0,50.0,0.25,20.0,0,"models_dev",null,18.9197],[null,null,null],166.26,[[87.926,0.75,3],[84.788,0.6,3],[81.175,0.45,3],[91.968,0.35,1],[84.91,0.35,1]],[[0,1511.09,89.26,0.8262,[1506.1,1516.0]],[2,1742.27,83.1,0.0869,[1735.3,1749.3]],[3,1356.0,80.06,0.0869,[1346.7,1365.3]],[6,90.18,84.33,0.4167,[86.7,93.6]],[7,90.0,83.36,0.4167,null,"/results/anthropic-claude-fable-5-1"],[8,1530.29,89.52,0.1667,[1513.9,1546.7]],[10,57.27,77.34,0.4355,[53.4,61.1]],[14,1528.17,88.18,0.4194,[1519.1,1537.2]],[15,1252.84,72.45,0.1452,[1224.1,1281.5]],[18,1586.1,91.97,1.0,[1571.9,1600.3]],[20,166.26,84.91,1.0,[163.5,169.2]]],["low","medium","high","xhigh","max"]],["claude-opus-5-6","Claude Opus 5.6 (Medium)","Claude Opus 5.6","anthropic","Anthropic","medium",4,"2026-12-21",1000,null,null,"preview",null,0,75.36,83.14,0.4,4,0.6,-7.78,66.32,0,[4.0,20.0,0.2,8.0,0,"models_dev",333.1703,null],[121.83,9.87,"artificial_analysis"],null,[[82.722,0.75,1],[84.708,0.25,2],[82.08,0.15,1],[82.443,0.35,1],[83.541,0.65,1]],[[0,1467.87,82.72,1.0,[1456.3,1479.5]],[7,92.5,84.59,0.7143,null,"/results/anthropic-claude-opus-5-6"],[9,79.31,85.01,0.2857,null,"/results/anthropic-claude-opus-5-6"],[14,1484.56,82.08,1.0,[1457.7,1511.4]],[18,1515.08,82.44,1.0,[1474.8,1555.3]],[19,58.91,83.54,1.0]],["low","medium","high","xhigh","max"]],["deepseek-v4-1-flash@2026-12-14","DeepSeek V4.1 Flash 1214 (Max)","DeepSeek V4.1 Flash","deepseek","DeepSeek","max",7,"2026-12-14",1048.6,null,null,"preview",null,0,64.07,64.07,0.59,5,0.41,0.0,69.76,0,[0.19,0.51,0.028,0.27,0,"models_dev",7.517,0.2082],[212.69,0.83,"artificial_analysis"],null,[[65.388,0.25,3],[69.822,0.65,4],[64.625,0.85,5],[54.632,0.45,1],[59.142,0.65,1]],[[1,77.3,56.47,0.613],[2,1700.85,78.45,0.1935,[1690.5,1711.2]],[3,1359.0,80.59,0.1935,[1340.1,1377.9]],[4,91.1,80.25,0.4242],[5,82.4,54.87,0.2545],[7,80.83,78.84,0.2295,null,"/results/deepseek-v4-1-flash-1214"],[9,1.23,40.55,0.0918,null,"/results/deepseek-v4-1-flash-1214"],[10,56.97,77.07,0.2733,[53.4,60.6]],[11,67.3,58.12,0.1928],[12,45.8,56.17,0.1928],[13,79.4,64.85,0.25],[15,1153.82,58.33,0.0911,[1138.7,1168.9]],[16,49.79,54.63,1.0],[19,39.56,59.14,1.0]],["toggle","low","high","max","none"]]];

const METRICS_META = Object.fromEntries(
  CAT_RAW.map((r) => [
    r[0],
    {
      id: r[0], bucket_id: B_ORDER[r[1]], source_id: r[2], label_zh: r[3], label_en: r[4],
      role: r[5] ? "core" : "optional", counts_toward_coverage: Boolean(r[5]), unit: r[6],
      base_weight: r[7], correlation_group: r[8], group_cap: r[9],
      scaling_mode: r[10] ? "dual_anchor" : "robust_z_fallback", transform: "identity",
      higher_is_better: true, anchor_40: r[11], anchor_85: r[12], is_composite_source: Boolean(r[13]),
      ...(r[14] ? { overlap_note: r[14] } : {}),
    },
  ])
) as Record<MetricId, MetricMeta>;

const FALLBACK_SOURCES: SourceHealth[] = SRC_RAW.map((s) => ({
  id: s[0], name: s[1], kind: s[2] ? "benchmark" : "metadata", tier: s[3], status: s[4],
  homepage_url: s[5], license: s[6], attribution: s[7], last_fetched_at: s[8],
  source_updated_at: s[9], record_count: s[10], stale_after_hours: s[11], last_error: s[12],
}));

const FALLBACK_MODELS: ModelEntry[] = MODELS_RAW.map((r) => {
  const cp: string = r[0];
  const buckets = Object.fromEntries(
    B_ORDER.map((b, i) => [b, { score: r[25][i][0], coverage: r[25][i][1], n: r[25][i][2] } as BucketScore])
  ) as Record<BucketId, BucketScore>;
  const metrics = Object.fromEntries(
    (r[26] as any[][]).map((m) => {
      const o: MetricObservation = { raw: m[1], scaled: m[2], w: m[3] };
      if (m[4]) o.ci = m[4];
      if (m[5]) o.ref = m[5];
      return [CAT_RAW[m[0]][0], o];
    })
  ) as Partial<Record<MetricId, MetricObservation>>;
  const p = r[22], pf = r[23];
  return {
    eval_variant_id: `${cp}::${r[5]}`, checkpoint_id: cp, family_id: cp.split("@")[0],
    display_name: r[1], family_name: r[2], provider: r[3], provider_label: r[4], effort: r[5],
    is_reasoning: Boolean(r[6] & 4), is_open_weights: Boolean(r[6] & 2), is_domestic: Boolean(r[6] & 1),
    release_date: r[7], context_k: r[8], params_b: r[9], active_params_b: r[10],
    tier: r[11], rank: r[12], is_family_best: Boolean(r[13]),
    composite_score: r[14], obs_weighted_mean: r[15], coverage: r[16], covered_buckets: r[17],
    shrinkage_alpha: r[18], shrinkage_delta: r[19], rank_delta_7d: null, rank_delta_30d: null,
    value_utility: r[20], is_pareto: Boolean(r[21]),
    pricing: { input: p[0], output: p[1], cached: p[2], blended_3to1: p[3], is_free_tier: Boolean(p[4]), source: p[5], lb_avg_cost: p[6], tb_avg_cost: p[7] },
    perf: { tok_s: pf[0], ttft_s: pf[1], source: pf[2] },
    epoch_eci: r[24], buckets, metrics, ...(r[27] ? { reasoning_options: r[27] } : {}),
  };
});

export const FALLBACK_PAYLOAD: LatestRankingsPayload = {
  schema_version: "1.0.0",
  scoring_version: "2026-Q4-v1",
  anchors_version: "2026-12-v1",
  generated_at: "2026-12-25T18:00:06Z",
  snapshot_date: "2026-12-25",
  scoring: {"bucket_order":["human_pref","reasoning_math","coding_agent","chinese","composite_scale"],"default_weights":{"human_pref":0.2,"reasoning_math":0.25,"coding_agent":0.25,"chinese":0.15,"composite_scale":0.15},"default_prior_p35":70.1692,"prior_quantile":0.35,"alpha_min":0.15,"alpha_max":0.75,"main_min_coverage":0.6,"preview_min_coverage":0.25,"main_min_buckets":3,"bucket_covered_min":0.2,"corr_lambda":1.0,"value_utility":{"beta":10.0,"price_ref_usd":1.0,"price_floor_usd":0.05,"exclude_zero_price_from_pareto":true},"drift_tolerance":0.01},
  presets: [{"id":"balanced","label_zh":"均衡全能","description_zh":"默认 5 桶平衡配方，兼顾推理、编程、中文偏好与跨代标尺","weights":{"human_pref":0.2,"reasoning_math":0.25,"coding_agent":0.25,"chinese":0.15,"composite_scale":0.15},"default_sort":"composite_score","suggested_max_price":null},{"id":"coding_agent","label_zh":"编程与 Agent","description_zh":"重点衡量终端任务、代码编写与长程 Agent 工程能力","weights":{"human_pref":0.1,"reasoning_math":0.2,"coding_agent":0.5,"chinese":0.05,"composite_scale":0.15},"default_sort":"composite_score","suggested_max_price":null},{"id":"reasoning_math","label_zh":"推理与数学","description_zh":"突出高难数学、ARC 抽象推理与抗污染深度思考表现","weights":{"human_pref":0.05,"reasoning_math":0.5,"coding_agent":0.2,"chinese":0.05,"composite_scale":0.2},"default_sort":"composite_score","suggested_max_price":null},{"id":"chinese_daily","label_zh":"中文日常","description_zh":"偏向中文综合理解、指令遵循、中文盲测与实用写作","weights":{"human_pref":0.2,"reasoning_math":0.15,"coding_agent":0.15,"chinese":0.4,"composite_scale":0.1},"default_sort":"composite_score","suggested_max_price":null},{"id":"value_pick","label_zh":"极致性价比","description_zh":"维持均衡能力口径，默认按对数性价比效用分 U_m 排序","weights":{"human_pref":0.2,"reasoning_math":0.25,"coding_agent":0.25,"chinese":0.15,"composite_scale":0.15},"default_sort":"value_utility","suggested_max_price":5.0}],
  catalog: { buckets: [{"id":"human_pref","label_zh":"人类偏好","label_en":"Human Preference","default_weight":0.2,"description_zh":"综合盲测 Elo、语言质量、指令遵循及可选前端审美偏好"},{"id":"reasoning_math","label_zh":"推理与数学","label_en":"Reasoning & Math","default_weight":0.25,"description_zh":"抗污染逻辑推理、高难竞赛数学与抽象泛化基准"},{"id":"coding_agent","label_zh":"编程与 Agent","label_en":"Coding & Agent","default_weight":0.25,"description_zh":"真实终端任务、代码生成、Agentic 工程与数据分析"},{"id":"chinese","label_zh":"中文生态","label_en":"Chinese Ecosystem","default_weight":0.15,"description_zh":"司南综合/推理测评与 LMArena 中文盲测偏好"},{"id":"composite_scale","label_zh":"综合与跨代标尺","label_en":"Composite & Scale","default_weight":0.15,"description_zh":"AA Intelligence Index 与 Epoch ECI 跨代潜变量标尺（严格限权防重计）"}], metrics: METRICS_META },
  sources: FALLBACK_SOURCES,
  stats: {"total_models":111,"main_count":31,"preview_count":80,"library_count":0,"archive_count":985,"family_count":99,"pareto_count":7,"payload_bytes":245621,"drift_max_abs":0.005},
  models: FALLBACK_MODELS,
  pareto_frontier_ids: ["mistral-5-nano::max","mistral-5-flash::max","minimax-m4::default","gpt-6-1-terra::max","gemini-helium::xhigh","gemini-4-neon::xhigh","gpt-6-3-astra::max"],
  archive_available: true,
};
```
