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
