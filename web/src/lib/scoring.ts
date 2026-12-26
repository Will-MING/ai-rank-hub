import type {
  AdmissionTier,
  BucketId,
  CostMode,
  EstimationMethod,
  ModelEntry,
  RecomputedBucketContribution,
  RecomputedModelResult,
  RecomputeOptions,
  ScoringConfig,
  ValueUtilityConfig,
  WeightVector,
} from "../types/rankings";

const EPS = 1e-9;

const DEFAULT_BUCKET_SIGMA: Record<BucketId, number> = {
  human_pref: 7.0,
  reasoning_math: 5.5,
  coding_agent: 5.5,
  chinese: 6.5,
  composite_scale: 5.5,
};
const DEFAULT_BUCKET_CORR_R = 0.4;
const DEFAULT_MAX_PRELIM_SE = 6.5;

function clip(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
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

function computeShrinkageAlpha(coverage: number, cfg: ScoringConfig): number {
  const alphaMin = cfg.alpha_min ?? 0.0;
  const alphaMax = cfg.alpha_max ?? 0.75;
  if (cfg.shrinkage_curve === "quadratic") {
    const denomBias = Math.max(1e-6, cfg.shrinkage_denom_bias ?? 0.15);
    const rawAlpha = ((1 - coverage) * (1 - coverage)) / (coverage + denomBias);
    return clip(rawAlpha, alphaMin, alphaMax);
  }
  return clip(1 - coverage, alphaMin, alphaMax);
}

function computeScoreSeEb(
  model: ModelEntry,
  coverage: number,
  W: WeightVector,
  cfg: ScoringConfig
): number | null {
  const ebSeTheta = model.eb_se_theta;
  if (!isFiniteNum(ebSeTheta)) return null;
  if (coverage >= 1 - 1e-6) return 0;
  const bucketSigma = cfg.bucket_sigma ?? DEFAULT_BUCKET_SIGMA;
  const rCorr = isFiniteNum(cfg.bucket_corr_r) ? cfg.bucket_corr_r : DEFAULT_BUCKET_CORR_R;
  let sumSq = 0;
  let sumLin = 0;
  for (const b of cfg.bucket_order) {
    const wB = W[b];
    if (wB <= EPS) continue;
    const bCov = model.buckets[b]?.coverage ?? 0;
    const sigB = bucketSigma[b] ?? 6.0;
    const term = wB * Math.max(0, 1 - bCov) * sigB;
    sumSq += term * term;
    sumLin += term;
  }
  const unobsVar = (1 - rCorr) * sumSq + rCorr * (sumLin * sumLin);
  return Math.sqrt((1 - coverage) * (1 - coverage) * (ebSeTheta * ebSeTheta) + unobsVar);
}

export function extractCostMetric(
  model: ModelEntry,
  costMode: CostMode,
  vuCfg: ValueUtilityConfig
): { value: number | null; ref: number; floor: number } {
  const p = model.pricing;
  if (costMode === "task_cost") {
    return {
      value: isFiniteNum(p?.task_cost_usd) ? p.task_cost_usd : null,
      ref: vuCfg.task_cost_ref_usd ?? 2.0,
      floor: vuCfg.task_cost_floor_usd ?? 0.05,
    };
  }
  if (costMode === "task_tokens") {
    return {
      value: isFiniteNum(p?.out_tokens_k) ? p.out_tokens_k : null,
      ref: vuCfg.task_tokens_ref_k ?? 80.0,
      floor: vuCfg.task_tokens_floor_k ?? 2.0,
    };
  }
  return {
    value: isFiniteNum(p?.blended_3to1) ? p.blended_3to1 : null,
    ref: vuCfg.price_ref_usd ?? 1.0,
    floor: vuCfg.price_floor_usd ?? 0.05,
  };
}

function computeValueUtilities(
  model: ModelEntry,
  composite: number | null,
  activeCostMode: CostMode,
  vuCfg: ValueUtilityConfig
): { valueUtility: number | null; valueUtilityUnit: number | null } {
  const beta = vuCfg.beta;
  const excludeZero = vuCfg.exclude_zero_price_from_pareto;

  const { value: cVal, ref: cRef, floor: cFloor } = extractCostMetric(model, activeCostMode, vuCfg);
  let valueUtility: number | null = null;
  if (composite !== null && cVal !== null && cRef > 0) {
    if (!(excludeZero && cVal <= 0 && activeCostMode !== "unit_price")) {
      const cEff = Math.max(cVal, cFloor);
      valueUtility = composite - beta * Math.log10(cEff / cRef);
    }
  }

  const { value: pUnit, ref: pRef, floor: pFloor } = extractCostMetric(model, "unit_price", vuCfg);
  let valueUtilityUnit: number | null = null;
  if (composite !== null && pUnit !== null && pRef > 0) {
    valueUtilityUnit = composite - beta * Math.log10(Math.max(pUnit, pFloor) / pRef);
  }
  return { valueUtility, valueUtilityUnit };
}

function familyPriorityRank(
  tier: AdmissionTier,
  isPreliminary: boolean,
  estimationMethod: EstimationMethod
): number {
  if (tier === "main") return 4;
  if (isPreliminary && estimationMethod !== "sibling_anchor") return 3;
  if (tier === "preview") return 2;
  if (estimationMethod === "sibling_anchor") return 1;
  return 0;
}

export function recomputeAll(
  models: ModelEntry[],
  rawWeights: WeightVector,
  cfg: ScoringConfig,
  costMode?: CostMode,
  options?: RecomputeOptions
): Map<string, RecomputedModelResult> {
  const W = normalizeWeights(rawWeights, cfg);
  const activeBuckets = cfg.bucket_order.filter((b) => W[b] > EPS);
  const requiredBuckets = Math.min(cfg.main_min_buckets, activeBuckets.length);
  const includePreliminary = Boolean(options?.includePreliminary);
  const includeSiblingEfforts = Boolean(options?.includeSiblingEfforts);

  // Pass 1: Coverage, observed weighted mean, tier admission, and calibrated F2 SE
  interface Draft {
    model: ModelEntry;
    coverage: number;
    coveredBuckets: number;
    obsMean: number | null;
    tier: AdmissionTier;
    effByBucket: Record<BucketId, number>;
    scoreSeEb: number | null;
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
    const scoreSeEb = computeScoreSeEb(m, coverage, W, cfg);
    return { model: m, coverage, coveredBuckets, obsMean, tier, effByBucket, scoreSeEb };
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

  // Pass 3a: Base scoring (B4 Clean Blend EB for Main & qualified Preliminary; conservative P35 otherwise)
  const results = new Map<string, RecomputedModelResult>();
  const vuCfg = cfg.value_utility;
  const excludeZero = vuCfg.exclude_zero_price_from_pareto;
  const maxPrelimSe = cfg.preliminary?.max_score_se ?? DEFAULT_MAX_PRELIM_SE;

  let activeCostMode: CostMode = costMode ?? vuCfg.default_cost_mode ?? "unit_price";
  if (
    activeCostMode === "task_cost" &&
    !models.some((m) => isFiniteNum(m.pricing?.task_cost_usd))
  ) {
    activeCostMode = "unit_price";
  }

  for (const d of drafts) {
    const m = d.model;
    const cov = d.coverage;
    const obsMean = d.obsMean;
    const ebTheta = m.eb_theta;
    const scoreSeEb = d.scoreSeEb;
    const hasEb = isFiniteNum(ebTheta) && scoreSeEb !== null;
    const prelimElig = Boolean(m.preliminary_eligible);
    const isPrelimEb =
      d.tier !== "main" &&
      prelimElig &&
      hasEb &&
      scoreSeEb! <= maxPrelimSe + EPS;

    let alpha = computeShrinkageAlpha(cov, cfg);
    let composite: number | null = null;
    let shrinkageDelta = 0;
    let scoreSe: number | null = scoreSeEb;
    let estimationMethod: EstimationMethod = "direct";
    let isPreliminary = false;

    if (obsMean !== null) {
      if (cov >= 1 - 1e-6) {
        alpha = 0;
        composite = obsMean;
        shrinkageDelta = 0;
        scoreSe = hasEb ? 0 : null;
        estimationMethod = "direct";
        isPreliminary = false;
      } else if (hasEb && (d.tier === "main" || isPrelimEb)) {
        alpha = 1 - cov;
        composite = Math.max(0, cov * obsMean + alpha * ebTheta!);
        shrinkageDelta = composite - obsMean;
        scoreSe = scoreSeEb;
        estimationMethod = "eb_blend";
        isPreliminary = d.tier !== "main";
      } else {
        alpha = computeShrinkageAlpha(cov, cfg);
        const mu0 = Math.min(priorP35, obsMean);
        composite = (1 - alpha) * obsMean + alpha * mu0;
        shrinkageDelta = composite - obsMean;
        scoreSe = scoreSeEb;
        estimationMethod = "direct";
        isPreliminary = false;
      }
    }

    const waterfall: RecomputedBucketContribution[] = cfg.bucket_order.map((b) => {
      const bs = m.buckets[b];
      const eff = d.effByBucket[b];
      const effW = cov > 1e-12 && eff > 0 ? eff / cov : 0;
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

    const { valueUtility, valueUtilityUnit } = computeValueUtilities(
      m,
      composite,
      activeCostMode,
      vuCfg
    );

    results.set(m.eval_variant_id, {
      eval_variant_id: m.eval_variant_id,
      tier: d.tier,
      rank: null,
      is_family_best: false,
      composite_score: composite,
      obs_weighted_mean: obsMean,
      coverage: cov,
      covered_buckets: d.coveredBuckets,
      shrinkage_alpha: alpha,
      prior_p35: priorP35,
      shrinkage_delta: shrinkageDelta,
      score_se: scoreSe,
      estimation_method: estimationMethod,
      is_preliminary: isPreliminary,
      value_utility: valueUtility,
      value_utility_unit: valueUtilityUnit,
      cost_mode: activeCostMode,
      is_pareto: false,
      waterfall,
    });
  }

  // Pass 3b: Within-checkpoint Sibling-Anchored multi-effort override
  for (const d of drafts) {
    const m = d.model;
    if (d.tier === "main") continue;
    const sib = m.sibling_anchor;
    if (!sib || !sib.parent_id || !isFiniteNum(sib.delta) || !isFiniteNum(sib.se_base)) continue;
    const parentR = results.get(sib.parent_id);
    if (!parentR || parentR.composite_score === null) continue;
    const compSib = Math.max(0, parentR.composite_score + sib.delta);
    const seSib = (1 - d.coverage) * sib.se_base;
    const r = results.get(m.eval_variant_id)!;
    r.composite_score = compSib;
    r.score_se = seSib;
    r.estimation_method = "sibling_anchor";
    r.is_preliminary = true;
    r.shrinkage_alpha = 1 - d.coverage;
    r.shrinkage_delta = d.obsMean !== null ? compSib - d.obsMean : 0;
    const { valueUtility, valueUtilityUnit } = computeValueUtilities(
      m,
      compSib,
      activeCostMode,
      vuCfg
    );
    r.value_utility = valueUtility;
    r.value_utility_unit = valueUtilityUnit;
  }

  // Pass 4: Dynamic ranks (deterministic tie-break; optional Preliminary & Sibling Effort inclusion)
  const inRankedPool = (r: RecomputedModelResult): boolean => {
    if (r.composite_score === null) return false;
    if (r.tier === "main") return true;
    if (includeSiblingEfforts && r.estimation_method === "sibling_anchor") return true;
    if (includePreliminary && Boolean(r.is_preliminary) && r.estimation_method !== "sibling_anchor") return true;
    return false;
  };

  const rankedList = [...results.values()]
    .filter(inRankedPool)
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
  rankedList.forEach((r, idx) => {
    r.rank = idx + 1;
  });

  // Pass 5: Family-best folding marker (main > standalone preliminary > preview > sibling_anchor > library)
  const bestByFamily = new Map<string, RecomputedModelResult>();
  for (const m of models) {
    const cur = results.get(m.eval_variant_id)!;
    const prev = bestByFamily.get(m.family_id);
    if (!prev) {
      bestByFamily.set(m.family_id, cur);
      continue;
    }
    const curTr = familyPriorityRank(cur.tier, Boolean(cur.is_preliminary), cur.estimation_method ?? "direct");
    const prevTr = familyPriorityRank(prev.tier, Boolean(prev.is_preliminary), prev.estimation_method ?? "direct");
    const curS = cur.composite_score ?? -Infinity;
    const prevS = prev.composite_score ?? -Infinity;
    const better =
      curTr > prevTr ||
      (curTr === prevTr &&
        (curS > prevS + EPS ||
          (Math.abs(curS - prevS) <= EPS && cur.coverage > prev.coverage + EPS) ||
          (Math.abs(curS - prevS) <= EPS &&
            Math.abs(cur.coverage - prev.coverage) <= EPS &&
            cur.eval_variant_id.localeCompare(prev.eval_variant_id) < 0)));
    if (better) {
      bestByFamily.set(m.family_id, cur);
    }
  }
  bestByFamily.forEach((r) => {
    r.is_family_best = true;
  });

  // Pass 6: Pareto frontier O(N log N) on active costMode
  const modelById = new Map(models.map((m) => [m.eval_variant_id, m]));
  const paretoPool = rankedList
    .map((r) => {
      const m = modelById.get(r.eval_variant_id)!;
      const { value: cVal, floor: cFloor } = extractCostMetric(m, activeCostMode, vuCfg);
      if (cVal === null) return null;
      if (excludeZero && cVal <= 0) return null;
      return { r, pEff: Math.max(cVal, cFloor), s: r.composite_score! };
    })
    .filter((x): x is { r: RecomputedModelResult; pEff: number; s: number } => x !== null)
    .sort((a, b) => {
      const da = Math.round(a.pEff * 1e12);
      const db = Math.round(b.pEff * 1e12);
      if (da !== db) return da - db;
      if (Math.abs(b.s - a.s) > EPS) return b.s - a.s;
      return a.r.eval_variant_id.localeCompare(b.r.eval_variant_id);
    });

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
