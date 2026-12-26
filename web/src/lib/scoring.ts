import type {
  AdmissionTier,
  BucketId,
  CostMode,
  ModelEntry,
  RecomputedBucketContribution,
  RecomputedModelResult,
  ScoringConfig,
  ValueUtilityConfig,
  WeightVector,
} from "../types/rankings";

const EPS = 1e-9;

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

export function recomputeAll(
  models: ModelEntry[],
  rawWeights: WeightVector,
  cfg: ScoringConfig,
  costMode?: CostMode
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
  const vuCfg = cfg.value_utility;
  const beta = vuCfg.beta;
  const excludeZero = vuCfg.exclude_zero_price_from_pareto;

  let activeCostMode: CostMode = costMode ?? vuCfg.default_cost_mode ?? "unit_price";
  if (
    activeCostMode === "task_cost" &&
    !models.some((m) => isFiniteNum(m.pricing?.task_cost_usd))
  ) {
    activeCostMode = "unit_price";
  }

  for (const d of drafts) {
    const alpha = computeShrinkageAlpha(d.coverage, cfg);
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

    const { value: cVal, ref: cRef, floor: cFloor } = extractCostMetric(d.model, activeCostMode, vuCfg);
    let valueUtility: number | null = null;
    if (composite !== null && cVal !== null && cRef > 0) {
      if (!(excludeZero && cVal <= 0 && activeCostMode !== "unit_price")) {
        const cEff = Math.max(cVal, cFloor);
        valueUtility = composite - beta * Math.log10(cEff / cRef);
      }
    }

    const { value: pUnit, ref: pRef, floor: pFloor } = extractCostMetric(d.model, "unit_price", vuCfg);
    let valueUtilityUnit: number | null = null;
    if (composite !== null && pUnit !== null && pRef > 0) {
      valueUtilityUnit = composite - beta * Math.log10(Math.max(pUnit, pFloor) / pRef);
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
      value_utility_unit: valueUtilityUnit,
      cost_mode: activeCostMode,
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
    const curS = cur.composite_score ?? -Infinity;
    const prevS = prev.composite_score ?? -Infinity;
    const better =
      tierRank[cur.tier] > tierRank[prev.tier] ||
      (tierRank[cur.tier] === tierRank[prev.tier] &&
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
  const paretoPool = mainList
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
