import type {
  AdmissionTier,
  BucketId,
  BucketScore,
  CostMode,
  EstimationMethod,
  MetricId,
  MetricMeta,
  MetricObservation,
  ModelEntry,
  RecomputedBucketContribution,
  RecomputedModelResult,
  RecomputeOptions,
  ScoringConfig,
  SourceFilterResult,
  SourceId,
  ValueUtilityConfig,
  WeightVector,
} from "../types/rankings";

const EPS = 1e-9;

export const CORE_BENCHMARK_SOURCE_IDS: readonly SourceId[] = [
  "artificial_analysis",
  "livebench",
  "terminal_bench",
  "epoch_ai",
  "arc_prize",
  "opencompass",
  "lmarena",
];

export const BENCHMARK_SOURCE_IDS: readonly SourceId[] = [
  ...CORE_BENCHMARK_SOURCE_IDS,
  "design_arena",
];

export const SUBJECTIVE_BENCHMARK_SOURCE_IDS: readonly SourceId[] = [
  "lmarena",
  "design_arena",
];

const DEFAULT_EB_PRIOR = { mu0: 69.0, tau2: 165.0 };
const DEFAULT_SOURCE_SIGMA2: Record<string, number> = {
  artificial_analysis: 15.0,
  livebench: 20.0,
  opencompass: 26.0,
  epoch_ai: 40.0,
  terminal_bench: 44.0,
  arc_prize: 62.0,
  lmarena: 65.0,
  design_arena: 150.0,
};
const DEFAULT_HIGH_SIGNAL_SINGLE_SOURCES: readonly SourceId[] = [
  "artificial_analysis",
  "livebench",
  "opencompass",
  "epoch_ai",
];

const DEFAULT_BUCKET_SIGMA: Record<BucketId, number> = {
  human_pref: 7.0,
  reasoning_math: 5.5,
  coding_agent: 5.5,
  chinese: 6.5,
  composite_scale: 5.5,
};
const DEFAULT_BUCKET_CORR_R = 0.4;
const DEFAULT_MAX_PRELIM_SE = 6.5;

function roundDec(x: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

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

export function normalizeDisabledSources(
  disabledSources: readonly SourceId[] | undefined | null,
  catalogMetrics?: Partial<Record<MetricId, MetricMeta>>
): SourceId[] {
  if (!disabledSources || disabledSources.length === 0) return [];
  const allowed = new Set<string>(BENCHMARK_SOURCE_IDS);
  const coreSources = new Set<string>();
  if (catalogMetrics) {
    for (const meta of Object.values(catalogMetrics)) {
      if (!meta) continue;
      allowed.add(meta.source_id);
      if (meta.counts_toward_coverage ?? meta.role === "core") {
        coreSources.add(meta.source_id);
      }
    }
  } else {
    for (const sid of CORE_BENCHMARK_SOURCE_IDS) coreSources.add(sid);
  }
  const cleaned = Array.from(
    new Set(disabledSources.filter((s) => allowed.has(s)))
  ).sort() as SourceId[];
  if (cleaned.length === 0) return [];
  const cleanedSet = new Set<string>(cleaned);
  let allCoreDisabled = coreSources.size > 0;
  for (const cs of coreSources) {
    if (!cleanedSet.has(cs)) {
      allCoreDisabled = false;
      break;
    }
  }
  // Guardrail: never allow disabling every core benchmark source
  if (allCoreDisabled) return [];
  return cleaned;
}

export function maskWeightsByActiveBuckets(
  rawWeights: WeightVector,
  activeBucketMask: Record<BucketId, boolean>,
  bucketOrder: readonly BucketId[]
): WeightVector {
  const out = {} as WeightVector;
  for (const b of bucketOrder) {
    out[b] = activeBucketMask[b] === false ? 0 : Math.max(0, rawWeights[b] ?? 0);
  }
  return out;
}

function buildRhoMapFromScoring(cfg: ScoringConfig): Map<string, number> {
  const map = new Map<string, number>();
  const raw = cfg.within_bucket_rho;
  if (!raw) return map;
  for (const [pairKey, val] of Object.entries(raw)) {
    if (!pairKey.includes("|") || !isFiniteNum(val)) continue;
    const [a, b] = pairKey.split("|", 2);
    map.set(`${a}|${b}`, val);
    map.set(`${b}|${a}`, val);
  }
  return map;
}

function applyGroupCaps(
  rawWeights: Record<string, number>,
  groups: Record<string, string>,
  groupCaps: Record<string, number>,
  optionalOnlyGroups: Set<string>
): Record<string, number> {
  const mids = Object.keys(rawWeights);
  if (mids.length === 0) return {};

  const gTotals: Record<string, number> = {};
  for (const mid of mids) {
    const g = groups[mid];
    gTotals[g] = (gTotals[g] ?? 0) + Math.max(0, rawWeights[mid]);
  }
  const activeGroups = Object.keys(gTotals);
  const totalRaw = activeGroups.reduce((acc, g) => acc + gTotals[g], 0);
  if (totalRaw <= 0) return {};

  const optGroups = activeGroups.filter((g) => optionalOnlyGroups.has(g)).sort();
  const coreGroups = activeGroups.filter((g) => !optionalOnlyGroups.has(g));
  const capSum = activeGroups.reduce((acc, g) => acc + groupCaps[g], 0);

  if (capSum <= 1.0 + 1e-12) {
    if (optGroups.length > 0 && coreGroups.length > 0) {
      const finalGroupW: Record<string, number> = {};
      let optMass = 0;
      for (const g of optGroups) {
        const share = Math.min(gTotals[g] / totalRaw, groupCaps[g]);
        finalGroupW[g] = share;
        optMass += share;
      }
      const coreRawSum = coreGroups.reduce((acc, g) => acc + gTotals[g], 0);
      const rem = Math.max(0, 1.0 - optMass);
      for (const g of coreGroups) {
        finalGroupW[g] = coreRawSum > 0 ? rem * (gTotals[g] / coreRawSum) : 0;
      }
      const outOpt: Record<string, number> = {};
      for (const mid of mids) {
        const g = groups[mid];
        outOpt[mid] = gTotals[g] > 0 ? finalGroupW[g] * (Math.max(0, rawWeights[mid]) / gTotals[g]) : 0;
      }
      return outOpt;
    }
    const outDirect: Record<string, number> = {};
    for (const mid of mids) {
      outDirect[mid] = Math.max(0, rawWeights[mid]) / totalRaw;
    }
    return outDirect;
  }

  const locked: Record<string, number> = {};
  const free = new Set<string>(activeGroups);
  let finalGroupW: Record<string, number> = {};

  while (free.size > 0) {
    const lockedMass = Object.values(locked).reduce((acc, v) => acc + v, 0);
    const remainingMass = 1.0 - lockedMass;
    let freeRawSum = 0;
    for (const g of free) freeRawSum += gTotals[g];
    if (freeRawSum <= 0) break;

    const newlyLocked: string[] = [];
    for (const g of Array.from(free).sort()) {
      const share = remainingMass * (gTotals[g] / freeRawSum);
      if (share > groupCaps[g] + 1e-12) {
        newlyLocked.push(g);
      }
    }
    if (newlyLocked.length === 0) {
      finalGroupW = { ...locked };
      for (const g of free) {
        finalGroupW[g] = remainingMass * (gTotals[g] / freeRawSum);
      }
      break;
    }
    for (const g of newlyLocked) {
      locked[g] = groupCaps[g];
      free.delete(g);
    }
    if (free.size === 0) {
      finalGroupW = { ...locked };
    }
  }

  const out: Record<string, number> = {};
  for (const mid of mids) {
    const g = groups[mid];
    out[mid] = gTotals[g] > 0 ? (finalGroupW[g] ?? 0) * (Math.max(0, rawWeights[mid]) / gTotals[g]) : 0;
  }
  return out;
}

interface ActiveMetricSpec {
  id: MetricId;
  bucket_id: BucketId;
  source_id: SourceId;
  counts_toward_coverage: boolean;
  base_weight: number;
  correlation_group: string;
  group_cap: number;
}

function reaggregateModelFromScaledMetrics(
  model: ModelEntry,
  activeMetrics: Map<MetricId, ActiveMetricSpec>,
  rhoMap: Map<string, number>,
  bucketOrder: readonly BucketId[],
  corrLambda: number
): { buckets: Record<BucketId, BucketScore>; metrics: Partial<Record<MetricId, MetricObservation>> } {
  const modelMetrics = model.metrics ?? {};
  const bucketsOut = {} as Record<BucketId, BucketScore>;
  const metricsOut: Partial<Record<MetricId, MetricObservation>> = {};
  for (const [mid, obs] of Object.entries(modelMetrics) as [MetricId, MetricObservation | undefined][]) {
    if (!obs) continue;
    metricsOut[mid] = { ...obs, w: 0 };
  }

  const byBucket = new Map<BucketId, MetricId[]>();
  for (const b of bucketOrder) byBucket.set(b, []);
  for (const spec of activeMetrics.values()) {
    const arr = byBucket.get(spec.bucket_id);
    if (arr) arr.push(spec.id);
  }

  for (const b of bucketOrder) {
    const bucketMids = byBucket.get(b) ?? [];
    const observed = bucketMids.filter((mid) => {
      const obs = modelMetrics[mid];
      return obs !== undefined && isFiniteNum(obs.scaled);
    });
    if (observed.length === 0) {
      bucketsOut[b] = { score: null, coverage: 0, n: 0 };
      continue;
    }

    let coreCov = 0;
    for (const mid of observed) {
      const spec = activeMetrics.get(mid)!;
      if (spec.counts_toward_coverage) coreCov += spec.base_weight;
    }
    coreCov = clip(coreCov, 0, 1);

    const rawWeights: Record<string, number> = {};
    const groups: Record<string, string> = {};
    const groupCaps: Record<string, number> = {};
    const byGroup = new Map<string, MetricId[]>();

    for (const mid of observed) {
      const spec = activeMetrics.get(mid)!;
      const g = spec.correlation_group;
      groups[mid] = g;
      groupCaps[g] = Math.max(groupCaps[g] ?? 0, spec.group_cap);
      const list = byGroup.get(g);
      if (list) list.push(mid);
      else byGroup.set(g, [mid]);
    }

    const optionalOnlyGroups = new Set<string>();
    for (const [g, gmids] of byGroup.entries()) {
      if (gmids.every((mid) => !activeMetrics.get(mid)!.counts_toward_coverage)) {
        optionalOnlyGroups.add(g);
      }
      const us: Record<string, number> = {};
      let uSum = 0;
      let uMax = 0;
      for (const mid of gmids) {
        const u = Math.max(0, activeMetrics.get(mid)!.base_weight);
        us[mid] = u;
        uSum += u;
        if (u > uMax) uMax = u;
      }
      if (gmids.length === 1 || uSum <= 0) {
        for (const mid of gmids) rawWeights[mid] = us[mid];
        continue;
      }
      let pairNum = 0;
      let pairDen = 0;
      for (let i = 0; i < gmids.length; i++) {
        for (let j = i + 1; j < gmids.length; j++) {
          const m1 = gmids[i];
          const m2 = gmids[j];
          const wPair = us[m1] * us[m2];
          if (wPair <= 0) continue;
          const rhoPos = Math.max(0, rhoMap.get(`${m1}|${m2}`) ?? 0);
          pairNum += rhoPos * wPair;
          pairDen += wPair;
        }
      }
      const rhoBar = pairDen > 0 ? pairNum / pairDen : 0;
      const denom = 1.0 + Math.max(0, corrLambda - 1.0) * rhoBar;
      let discount = denom > 0 ? (1.0 - rhoBar) / denom : 0;
      if (corrLambda < 1.0) {
        discount = 1.0 - corrLambda * rhoBar;
      }
      const gEff = uMax + clip(discount, 0, 1) * (uSum - uMax);
      for (const mid of gmids) {
        rawWeights[mid] = gEff * (us[mid] / uSum);
      }
    }

    const finalW = applyGroupCaps(rawWeights, groups, groupCaps, optionalOnlyGroups);
    if (Object.keys(finalW).length === 0) {
      bucketsOut[b] = { score: null, coverage: 0, n: 0 };
      continue;
    }

    let bucketScore = 0;
    for (const mid of observed) {
      bucketScore += (finalW[mid] ?? 0) * modelMetrics[mid]!.scaled;
      if (metricsOut[mid]) {
        metricsOut[mid]!.w = roundDec(finalW[mid] ?? 0, 4);
      }
    }
    bucketsOut[b] = {
      score: roundDec(bucketScore, 3),
      coverage: roundDec(coreCov, 4),
      n: observed.length,
    };
  }

  return { buckets: bucketsOut, metrics: metricsOut };
}

function computeEbStatsForModels(
  models: ModelEntry[],
  activeMetrics: Map<MetricId, ActiveMetricSpec>,
  scoringCfg: ScoringConfig
): void {
  const wDef = normalizeWeights(scoringCfg.default_weights, scoringCfg);
  const mu0 = scoringCfg.eb_prior?.mu0 ?? DEFAULT_EB_PRIOR.mu0;
  const tau2 = Math.max(1.0, scoringCfg.eb_prior?.tau2 ?? DEFAULT_EB_PRIOR.tau2);
  const srcSigma2: Record<string, number> = {
    ...DEFAULT_SOURCE_SIGMA2,
    ...(scoringCfg.source_sigma2 ?? {}),
  };
  const minCoreSources = scoringCfg.preliminary?.min_core_sources ?? 2;
  const highSignal = new Set<string>(
    scoringCfg.preliminary?.high_signal_single_sources ?? DEFAULT_HIGH_SIGNAL_SINGLE_SOURCES
  );

  for (const m of models) {
    const metrics = m.metrics ?? {};
    const bySrcCore = new Map<string, Array<[number, number]>>();
    const bySrcAll = new Map<string, number[]>();

    for (const [mid, obs] of Object.entries(metrics) as [MetricId, MetricObservation | undefined][]) {
      const spec = activeMetrics.get(mid);
      if (!spec || !obs || !isFiniteNum(obs.scaled)) continue;
      const sid = spec.source_id;
      const allArr = bySrcAll.get(sid);
      if (allArr) allArr.push(obs.scaled);
      else bySrcAll.set(sid, [obs.scaled]);

      if (spec.counts_toward_coverage) {
        const wM = (wDef[spec.bucket_id] ?? 0) * spec.base_weight;
        const coreArr = bySrcCore.get(sid);
        const pair: [number, number] = [Math.max(1e-6, wM), obs.scaled];
        if (coreArr) coreArr.push(pair);
        else bySrcCore.set(sid, [pair]);
      }
    }

    const coreSourceCount = bySrcCore.size;
    let hasHighSignalSingle = false;
    if (coreSourceCount === 1) {
      for (const sid of bySrcCore.keys()) {
        if (highSignal.has(sid)) hasHighSignalSingle = true;
      }
    }
    m.core_source_count = coreSourceCount;
    m.preliminary_eligible = coreSourceCount >= minCoreSources || hasHighSignalSingle;

    if (bySrcAll.size === 0) {
      m.eb_theta = null;
      m.eb_se_theta = null;
      continue;
    }

    const precPrior = 1.0 / tau2;
    let num = mu0 * precPrior;
    let den = precPrior;

    for (const sid of Array.from(bySrcAll.keys()).sort()) {
      let yS: number;
      const corePairs = bySrcCore.get(sid);
      if (corePairs && corePairs.length > 0) {
        const wTot = corePairs.reduce((acc, [w]) => acc + w, 0);
        yS = corePairs.reduce((acc, [w, v]) => acc + w * v, 0) / wTot;
      } else {
        const allVals = bySrcAll.get(sid)!;
        yS = allVals.reduce((acc, v) => acc + v, 0) / allVals.length;
      }
      const varS = Math.max(4.0, srcSigma2[sid] ?? 64.0);
      num += yS / varS;
      den += 1.0 / varS;
    }

    m.eb_theta = roundDec(num / den, 3);
    m.eb_se_theta = roundDec(Math.sqrt(1.0 / den), 3);
  }
}

function computeSiblingAnchorsForModels(
  models: ModelEntry[],
  mainIds: Set<string>,
  activeMetrics: Map<MetricId, ActiveMetricSpec>,
  scoringCfg: ScoringConfig
): void {
  const srcSigma2: Record<string, number> = {
    ...DEFAULT_SOURCE_SIGMA2,
    ...(scoringCfg.source_sigma2 ?? {}),
  };

  const mainByCp = new Map<string, ModelEntry>();
  for (const m of models) {
    if (!mainIds.has(m.eval_variant_id)) continue;
    const cp = m.checkpoint_id;
    const prev = mainByCp.get(cp);
    if (!prev) {
      mainByCp.set(cp, m);
      continue;
    }
    const curCov = m.coverage ?? 0;
    const prevCov = prev.coverage ?? 0;
    const curObs = m.obs_weighted_mean ?? -1;
    const prevObs = prev.obs_weighted_mean ?? -1;
    const better =
      curCov > prevCov ||
      (curCov === prevCov &&
        (curObs > prevObs ||
          (curObs === prevObs && m.eval_variant_id > prev.eval_variant_id)));
    if (better) mainByCp.set(cp, m);
  }

  for (const m of models) {
    delete m.sibling_anchor;
    if (mainIds.has(m.eval_variant_id)) continue;
    if (m.effort === "default") continue;
    if ((m.core_source_count ?? 0) < 1) continue;
    const parent = mainByCp.get(m.checkpoint_id);
    if (!parent) continue;

    const mMetrics = m.metrics ?? {};
    const pMetrics = parent.metrics ?? {};
    const shared = (Object.keys(mMetrics) as MetricId[])
      .filter((mid) => pMetrics[mid] !== undefined)
      .sort();
    if (shared.length === 0) continue;

    const bySrcDiffs = new Map<string, number[]>();
    for (const mid of shared) {
      const spec = activeMetrics.get(mid);
      if (!spec) continue;
      const sV = mMetrics[mid]?.scaled;
      const sP = pMetrics[mid]?.scaled;
      if (isFiniteNum(sV) && isFiniteNum(sP)) {
        const list = bySrcDiffs.get(spec.source_id);
        if (list) list.push(sV - sP);
        else bySrcDiffs.set(spec.source_id, [sV - sP]);
      }
    }
    if (bySrcDiffs.size === 0) continue;

    let dNum = 0;
    let dDen = 0;
    for (const sid of Array.from(bySrcDiffs.keys()).sort()) {
      const diffs = bySrcDiffs.get(sid)!;
      const varS = Math.max(4.0, srcSigma2[sid] ?? 49.0);
      const wS = 1.0 / varS;
      const meanDiff = diffs.reduce((acc, v) => acc + v, 0) / diffs.length;
      dNum += wS * meanDiff;
      dDen += wS;
    }
    if (dDen <= EPS) continue;

    const delta = dNum / dDen;
    const seBase = Math.sqrt(0.5 / dDen + 2.5 * 2.5);
    m.sibling_anchor = {
      parent_id: parent.eval_variant_id,
      delta: roundDec(delta, 3),
      se_base: roundDec(seBase, 3),
      n_sources: bySrcDiffs.size,
    };
  }
}

/**
 * Project models onto the currently enabled benchmark sources (100% isomorphic with
 * Python pipeline/scoring.py apply_source_filter).
 *
 * When disabledSources is empty, returns the original models reference with O(1) cost.
 */
export function applySourceFilter(
  models: ModelEntry[],
  disabledSources: readonly SourceId[] | undefined | null,
  catalogMetrics: Partial<Record<MetricId, MetricMeta>>,
  scoring: ScoringConfig
): SourceFilterResult {
  const bucketOrder = scoring.bucket_order;
  const cleanedDisabled = normalizeDisabledSources(disabledSources, catalogMetrics);
  const fullMask = {} as Record<BucketId, boolean>;
  for (const b of bucketOrder) fullMask[b] = true;

  if (cleanedDisabled.length === 0) {
    return {
      models,
      activeBucketMask: fullMask,
      effectiveScoring: scoring,
      disabledSources: [],
      isFiltered: false,
    };
  }

  const disabledSet = new Set<string>(cleanedDisabled);
  const coreSumByBucket = {} as Record<BucketId, number>;
  for (const b of bucketOrder) coreSumByBucket[b] = 0;

  for (const meta of Object.values(catalogMetrics)) {
    if (!meta || disabledSet.has(meta.source_id)) continue;
    if (meta.counts_toward_coverage ?? meta.role === "core") {
      coreSumByBucket[meta.bucket_id] =
        (coreSumByBucket[meta.bucket_id] ?? 0) + Math.max(0, meta.base_weight);
    }
  }

  const activeBucketMask = {} as Record<BucketId, boolean>;
  for (const b of bucketOrder) {
    activeBucketMask[b] = (coreSumByBucket[b] ?? 0) > EPS;
  }

  const activeMetrics = new Map<MetricId, ActiveMetricSpec>();
  for (const meta of Object.values(catalogMetrics)) {
    if (!meta || disabledSet.has(meta.source_id)) continue;
    const isCore = meta.counts_toward_coverage ?? meta.role === "core";
    const coreSum = coreSumByBucket[meta.bucket_id] ?? 0;
    const effBaseWeight = isCore && coreSum > EPS ? meta.base_weight / coreSum : meta.base_weight;
    activeMetrics.set(meta.id, {
      id: meta.id,
      bucket_id: meta.bucket_id,
      source_id: meta.source_id,
      counts_toward_coverage: isCore,
      base_weight: effBaseWeight,
      correlation_group: meta.correlation_group,
      group_cap: meta.group_cap,
    });
  }

  // Zero out buckets that have no enabled core metrics in effective default weights
  const rawDef = {} as WeightVector;
  let defSum = 0;
  for (const b of bucketOrder) {
    const w = activeBucketMask[b] ? scoring.default_weights[b] : 0;
    rawDef[b] = w;
    defSum += w;
  }
  const effDefaultWeights = {} as WeightVector;
  for (const b of bucketOrder) {
    effDefaultWeights[b] = defSum > EPS ? rawDef[b] / defSum : scoring.default_weights[b];
  }
  const effectiveScoring: ScoringConfig = {
    ...scoring,
    default_weights: effDefaultWeights,
  };

  const rhoMap = buildRhoMapFromScoring(scoring);
  const corrLambda = scoring.corr_lambda ?? 1.0;

  const projected: ModelEntry[] = models.map((m) => {
    const { buckets, metrics } = reaggregateModelFromScaledMetrics(
      m,
      activeMetrics,
      rhoMap,
      bucketOrder,
      corrLambda
    );
    const copy: ModelEntry = {
      ...m,
      buckets,
      metrics,
    };
    delete copy.sibling_anchor;
    return copy;
  });

  // Recompute EB stats strictly on enabled sources
  computeEbStatsForModels(projected, activeMetrics, effectiveScoring);

  // First pass without sibling anchors to determine active Main cohort for sibling anchoring
  const firstPass = recomputeAll(
    projected,
    effectiveScoring.default_weights,
    effectiveScoring,
    undefined,
    { includePreliminary: false, includeSiblingEfforts: false }
  );
  const mainIds = new Set<string>();
  for (const [eid, r] of firstPass.entries()) {
    if (r.tier === "main") mainIds.add(eid);
  }
  for (const mCopy of projected) {
    const r = firstPass.get(mCopy.eval_variant_id);
    if (r) {
      mCopy.coverage = r.coverage;
      mCopy.obs_weighted_mean = r.obs_weighted_mean;
    }
  }

  // Recompute within-checkpoint sibling anchors strictly on enabled shared sources
  computeSiblingAnchorsForModels(projected, mainIds, activeMetrics, effectiveScoring);

  return {
    models: projected,
    activeBucketMask,
    effectiveScoring,
    disabledSources: cleanedDisabled,
    isFiltered: true,
  };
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
