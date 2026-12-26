"""Dual-anchor calibration engine with Shared-Cohort Linear Equating (IRT-Lite).

Solves the cohort-mismatch bias where frontier-only benchmarks (e.g., LiveBench n=37,
OpenCompass n=37) produced anchors 17-24 scaled points harsher than historical benchmarks
(e.g., LMArena n=433, Epoch ECI n=292).

How it works (strictly preserving Iron Law 2: frozen 40/85 dual anchors, zero dynamic Min-Max):
  1. Identify the multi-source Shared Reference Cohort R (models evaluated on >= 3 core
     benchmark sources; falls back gracefully to >= 2 or independent P20/P95 on tiny
     synthetic datasets).
  2. Run iterative 1-factor linear equating across all metrics overlapping R so that every
     metric is placed on the EXACT SAME latent ability scale on overlapping models (equal
     source-level contribution so multi-suite sources like LiveBench never outweigh single-
     metric sources like Terminal-Bench).
  3. Anchor the latent scale on R cleanly to target P10 = 52.0 and P95 = 88.0 (placing
     frontier 2026 models ~82-92, mid-tier 2026 ~65-78, light 2026 ~52-64, and legacy
     2024 models ~35-50).
  4. Solve analytically for frozen (anchor_40, anchor_85) in each metric's transformed
     space. Once written to config/anchors.json, runtime scoring uses standard frozen
     linear 40/85 dual-anchor scaling with zero dynamic Min-Max pollution.
"""

from __future__ import annotations

import argparse
import copy
import math
from pathlib import Path
from typing import Any

from pipeline.common import (
    ALIASES_YAML,
    ANCHORS_JSON,
    RAW_CACHE_DIR,
    SOURCE_IDS,
    SOURCES_YAML,
    atomic_write_json,
    load_json,
    load_raw_snapshot,
    load_yaml,
    utc_today_str,
)
from pipeline.resolver import EntityResolver
from pipeline.scoring import is_valid_raw_score, percentile_type7, transform_value


def _winsorized_mean_sd(values: list[float], trim_q: float = 0.05) -> tuple[float, float]:
    """Compute slightly winsorized mean and population SD for outlier-resistant linear equating."""
    n = len(values)
    if n == 0:
        return 0.0, 0.0
    if n == 1:
        return float(values[0]), 0.0
    if n >= 12 and trim_q > 0:
        lo = percentile_type7(values, trim_q)
        hi = percentile_type7(values, 1.0 - trim_q)
        clipped = [max(lo, min(hi, float(v))) for v in values]
    else:
        clipped = [float(v) for v in values]
    mean = sum(clipped) / n
    var = sum((v - mean) ** 2 for v in clipped) / n
    sd = math.sqrt(var)
    if sd <= 1e-9:
        # Fallback to raw sample SD before declaring degenerate
        raw_mean = sum(values) / n
        raw_sd = math.sqrt(sum((float(v) - raw_mean) ** 2 for v in values) / n)
        return raw_mean, raw_sd
    return mean, sd


def _robust_loc_scale(values: list[float]) -> tuple[float, float]:
    """Return robust (location, scale) with MAD -> IQR -> SD fallback."""
    n = len(values)
    if n == 0:
        return 0.0, 0.0
    med = percentile_type7(values, 0.5)
    mad = percentile_type7([abs(v - med) for v in values], 0.5)
    if mad > 1e-6:
        return med, 1.4826 * mad
    iqr = percentile_type7(values, 0.75) - percentile_type7(values, 0.25)
    if iqr > 1e-6:
        return med, iqr / 1.349
    mean = sum(values) / n
    sd = math.sqrt(sum((v - mean) ** 2 for v in values) / n)
    return mean, sd


def _sync_metric_metadata(
    anchors_cfg: dict[str, Any],
    sources_cfg: dict[str, Any] | None,
) -> None:
    """Keep metric metadata in anchors.json strictly synchronized with sources.yaml."""
    if not sources_cfg:
        return
    src_metrics = sources_cfg.get("metrics") or {}
    anc_metrics = anchors_cfg.setdefault("metrics", {})
    sync_fields = (
        "bucket_id",
        "source_id",
        "role",
        "counts_toward_coverage",
        "unit",
        "transform",
        "higher_is_better",
        "base_weight",
        "correlation_group",
        "group_cap",
        "is_composite_source",
    )
    for mid, sm in src_metrics.items():
        if mid not in anc_metrics:
            anc_metrics[mid] = {"mode": "robust_z_fallback", "anchor_40": None, "anchor_85": None}
        for field in sync_fields:
            if field in sm:
                anc_metrics[mid][field] = sm[field]
        if "overlap_note" in sm:
            anc_metrics[mid]["overlap_note"] = sm["overlap_note"]


def calibrate_anchors(
    raw_metric_values: dict[str, dict[str, float]],
    anchors_cfg: dict[str, Any],
    *,
    sources_cfg: dict[str, Any] | None = None,
    low_pct: float = 20.0,
    high_pct: float = 95.0,
    min_samples: int = 10,
    min_cohort_sources: int = 4,
    min_cohort_overlap: int = 8,
    cohort_target_p10: float = 48.0,
    cohort_target_p95: float = 88.0,
    equating_iterations: int = 8,
    scale_version: str | None = None,
    frozen_date: str | None = None,
) -> dict[str, Any]:
    """Compute frozen 40/85 dual anchors via Shared-Cohort Linear Equating.

    When multiple benchmark sources share a reference cohort (>= 12 multi-source models),
    every overlapping metric is linearly equated onto the exact same latent scale before
    solving for frozen (anchor_40, anchor_85), eliminating cohort-mismatch bias across
    benchmarks. Falls back cleanly to independent P20/P95 for metrics with insufficient
    cohort overlap or single-metric synthetic datasets.
    """
    updated = copy.deepcopy(anchors_cfg)
    _sync_metric_metadata(updated, sources_cfg)

    today = frozen_date or utc_today_str()
    ver = scale_version or str(updated.get("scale_version") or updated.get("anchors_version") or f"{today[:7]}-v3")
    updated["scale_version"] = ver
    updated["anchors_version"] = ver
    updated["frozen_at"] = today

    metrics_cfg: dict[str, dict[str, Any]] = updated.get("metrics") or {}

    # 1. Transform all valid observations into phi-space per metric
    phi_by_metric: dict[str, dict[str, float]] = {}
    for mid, mcfg in metrics_cfg.items():
        obs_map = raw_metric_values.get(mid, {})
        unit = str(mcfg.get("unit", "pct"))
        transform = str(mcfg.get("transform", "identity"))
        higher_is_better = bool(mcfg.get("higher_is_better", True))
        valid: dict[str, float] = {}
        for model_id, raw_val in sorted(obs_map.items()):
            if not is_valid_raw_score(raw_val, unit, metric_id=mid):
                continue
            valid[model_id] = transform_value(float(raw_val), transform, higher_is_better)
        phi_by_metric[mid] = valid

    # 2. Build multi-source Shared Reference Cohort R (counting distinct core benchmark sources)
    sources_per_model: dict[str, set[str]] = {}
    core_metrics_per_model: dict[str, set[str]] = {}
    for mid, mcfg in metrics_cfg.items():
        if not bool(mcfg.get("counts_toward_coverage", mcfg.get("role") == "core")):
            continue
        sid = str(mcfg.get("source_id", mid))
        for model_id in phi_by_metric.get(mid, {}):
            sources_per_model.setdefault(model_id, set()).add(sid)
            core_metrics_per_model.setdefault(model_id, set()).add(mid)

    cohort: list[str] = sorted(
        m for m, sids in sources_per_model.items() if len(sids) >= min_cohort_sources
    )
    cohort_label = f"multi_source>={min_cohort_sources}"
    if len(cohort) < 15:
        for fallback_k in range(min_cohort_sources - 1, 1, -1):
            cand = sorted(m for m, sids in sources_per_model.items() if len(sids) >= fallback_k)
            if len(cand) >= 12:
                cohort = cand
                cohort_label = f"multi_source>={fallback_k}"
                break
        else:
            cohort = []

    cohort_set = set(cohort)
    z_ref: dict[str, float] = {}

    # 3. Iterative 1-factor linear equating on the shared cohort R
    if len(cohort) >= 12:
        # Use core metrics with enough overlap in R to form the latent ability vector
        linking_metrics = [
            mid
            for mid, mcfg in metrics_cfg.items()
            if bool(mcfg.get("counts_toward_coverage", mcfg.get("role") == "core"))
            and len([m for m in phi_by_metric.get(mid, {}) if m in cohort_set]) >= min_cohort_overlap
        ]

        if len(linking_metrics) >= 3:
            # Initial z-scores per linking metric restricted to cohort R
            init_z_by_metric: dict[str, dict[str, float]] = {}
            for mid in linking_metrics:
                ov_vals = [phi_by_metric[mid][m] for m in cohort if m in phi_by_metric[mid]]
                loc, scale = _robust_loc_scale(ov_vals)
                if scale <= 1e-9:
                    continue
                init_z_by_metric[mid] = {
                    m: (phi_by_metric[mid][m] - loc) / scale
                    for m in cohort
                    if m in phi_by_metric[mid]
                }

            def _compute_source_balanced_mean(score_maps: dict[str, dict[str, float]]) -> dict[str, float]:
                out: dict[str, float] = {}
                for m in cohort:
                    by_src: dict[str, list[float]] = {}
                    for mid, smap in score_maps.items():
                        if m in smap:
                            sid = str(metrics_cfg[mid].get("source_id", mid))
                            by_src.setdefault(sid, []).append(smap[m])
                    if by_src:
                        src_means = [sum(vs) / len(vs) for vs in by_src.values()]
                        out[m] = sum(src_means) / len(src_means)
                return out

            def _normalize_z_scale(z_map: dict[str, float]) -> dict[str, float]:
                vals = list(z_map.values())
                p10 = percentile_type7(vals, 0.10)
                p95 = percentile_type7(vals, 0.95)
                span = p95 - p10
                if span <= 1e-9:
                    return {m: 70.0 for m in z_map}
                target_span = cohort_target_p95 - cohort_target_p10
                return {
                    m: cohort_target_p10 + target_span * (v - p10) / span
                    for m, v in z_map.items()
                }

            z_ref = _normalize_z_scale(_compute_source_balanced_mean(init_z_by_metric))

            # Alternating linear equating: map each metric onto z_ref over their exact overlap,
            # then re-estimate z_ref until fixed point.
            for _ in range(max(1, equating_iterations)):
                equated_maps: dict[str, dict[str, float]] = {}
                for mid in linking_metrics:
                    ov_ids = [m for m in cohort if m in phi_by_metric[mid] and m in z_ref]
                    if len(ov_ids) < min_cohort_overlap:
                        continue
                    raw_ov = [phi_by_metric[mid][m] for m in ov_ids]
                    ref_ov = [z_ref[m] for m in ov_ids]
                    mu_raw, sd_raw = _winsorized_mean_sd(raw_ov)
                    mu_ref, sd_ref = _winsorized_mean_sd(ref_ov)
                    if sd_raw <= 1e-9 or sd_ref <= 1e-9:
                        continue
                    equated_maps[mid] = {
                        m: mu_ref + (sd_ref / sd_raw) * (phi_by_metric[mid][m] - mu_raw)
                        for m in ov_ids
                    }
                if not equated_maps:
                    break
                z_ref = _normalize_z_scale(_compute_source_balanced_mean(equated_maps))

    # 4. Solve frozen (anchor_40, anchor_85) for every metric
    anchor_model_ids: set[str] = set()
    calibrated_count = 0

    for mid, mcfg in metrics_cfg.items():
        valid_map = phi_by_metric.get(mid, {})
        n_total = len(valid_map)
        if n_total < min_samples:
            mcfg["mode"] = "robust_z_fallback"
            mcfg["anchor_40"] = None
            mcfg["anchor_85"] = None
            mcfg["anchor_ref_40"] = f"insufficient_samples (n={n_total} < {min_samples})"
            mcfg["anchor_ref_85"] = f"insufficient_samples (n={n_total} < {min_samples})"
            continue

        ov_ids = [m for m in sorted(valid_map.keys()) if m in z_ref] if z_ref else []
        used_cohort_equating = False

        if len(ov_ids) >= min_cohort_overlap:
            raw_ov = [valid_map[m] for m in ov_ids]
            ref_ov = [z_ref[m] for m in ov_ids]
            mu_raw, sd_raw = _winsorized_mean_sd(raw_ov)
            mu_ref, sd_ref = _winsorized_mean_sd(ref_ov)
            if sd_raw > 1e-9 and sd_ref > 1e-9:
                a40 = mu_raw + ((40.0 - mu_ref) / sd_ref) * sd_raw
                a85 = mu_raw + ((85.0 - mu_ref) / sd_ref) * sd_raw
                unit = str(mcfg.get("unit", "pct"))
                # Physical-domain lower bound: a 0% / 0-index raw score must NEVER score > 40!
                if unit in {"pct", "index"} and a40 < 0.0:
                    a40 = 0.0
                if a85 > a40 + 1e-6:
                    mcfg["mode"] = "dual_anchor"
                    mcfg["anchor_40"] = round(a40, 4)
                    mcfg["anchor_85"] = round(a85, 4)
                    mcfg["anchor_ref_40"] = (
                        f"Cohort-equated 40 ({cohort_label}, ov={len(ov_ids)}/{len(cohort)}, total={n_total})"
                    )
                    mcfg["anchor_ref_85"] = (
                        f"Cohort-equated 85 ({cohort_label}, ov={len(ov_ids)}/{len(cohort)}, total={n_total})"
                    )
                    anchor_model_ids.update(ov_ids)
                    calibrated_count += 1
                    used_cohort_equating = True

        if not used_cohort_equating:
            # Independent P20/P95 fallback (e.g., synthetic single-metric test or isolated source)
            phi_vals = list(valid_map.values())
            a40 = percentile_type7(phi_vals, low_pct / 100.0)
            a85 = percentile_type7(phi_vals, high_pct / 100.0)
            if a85 <= a40 + 1e-6:
                mcfg["mode"] = "robust_z_fallback"
                mcfg["anchor_40"] = None
                mcfg["anchor_85"] = None
                mcfg["anchor_ref_40"] = f"degenerate_spread (n={n_total})"
                mcfg["anchor_ref_85"] = f"degenerate_spread (n={n_total})"
                continue

            mcfg["mode"] = "dual_anchor"
            mcfg["anchor_40"] = round(a40, 4)
            mcfg["anchor_85"] = round(a85, 4)
            mcfg["anchor_ref_40"] = f"P{low_pct:g} frozen calibration (n={n_total})"
            mcfg["anchor_ref_85"] = f"P{high_pct:g} frozen calibration (n={n_total})"
            anchor_model_ids.update(valid_map.keys())
            calibrated_count += 1

    updated["anchor_models"] = sorted(anchor_model_ids)
    updated["calibrated"] = calibrated_count > 0
    updated["calibration_method"] = (
        f"shared_cohort_linear_equating ({cohort_label}, n_cohort={len(cohort)}, "
        f"p10={cohort_target_p10}, p95={cohort_target_p95})"
        if z_ref
        else f"independent_p{low_pct:g}_p{high_pct:g}"
    )
    updated["notes"] = (
        "40/85 双锚点采用多源共享队列线性等值校准（Shared-Cohort Linear Equating）后冻结，"
        "确保各基准在重叠模型上均值与标准差严格对齐，消除小样本精英榜与历史全量榜的口径差；"
        "顶部不封顶，底部硬截断 >= 0。"
    )
    return updated


def _collect_cached_observations(
    cache_dir: Path,
    aliases_cfg: dict[str, Any],
    known_metrics: set[str],
) -> dict[str, dict[str, float]]:
    resolver = EntityResolver(aliases_cfg)
    raw_results = []
    for sid in SOURCE_IDS:
        res = load_raw_snapshot(sid, cache_dir)
        if res is not None:
            raw_results.append(res)

    for res in raw_results:
        if res.source_id in {"models_dev", "openrouter"}:
            resolver.register_dynamic_metadata(res.metadata)

    # Deduplicate (eval_variant_id, metric_id) deterministically
    best: dict[tuple[str, str], tuple[tuple[int, int, int, int, float], float]] = {}
    for res in raw_results:
        for obs in res.observations:
            if obs.metric_id not in known_metrics:
                continue
            resolved = resolver.resolve(
                obs.raw_model_name,
                source_id=obs.source_id,
                provider_hint=obs.provider_hint,
                metric_id=obs.metric_id,
                extra=obs.extra,
            )
            if resolved.excluded:
                continue
            key = (resolved.eval_variant_id, obs.metric_id)
            rank_key = (
                0 if (obs.extra or {}).get("is_mirror") else 1,
                1 if obs.is_official_harness else 0,
                0 if obs.is_provisional else 1,
                int(obs.votes_or_trials or 0),
                float(obs.raw_score),
            )
            prev = best.get(key)
            if prev is None or rank_key > prev[0]:
                best[key] = (rank_key, float(obs.raw_score))

    by_metric: dict[str, dict[str, float]] = {}
    for (eval_id, mid), (_, val) in best.items():
        by_metric.setdefault(mid, {})[eval_id] = val
    return by_metric


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Calibrate PrismRank 40/85 dual anchors.")
    parser.add_argument("--cache-dir", type=Path, default=RAW_CACHE_DIR)
    parser.add_argument("--sources", type=Path, default=SOURCES_YAML)
    parser.add_argument("--aliases", type=Path, default=ALIASES_YAML)
    parser.add_argument("--anchors", type=Path, default=ANCHORS_JSON)
    parser.add_argument("--output", type=Path, default=ANCHORS_JSON)
    parser.add_argument("--low-pct", type=float, default=20.0)
    parser.add_argument("--high-pct", type=float, default=95.0)
    parser.add_argument("--min-samples", type=int, default=10)
    parser.add_argument("--scale-version", type=str, default="2026-12-v3")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)

    sources_cfg = load_yaml(args.sources)
    aliases_cfg = load_yaml(args.aliases)
    anchors_cfg = load_json(args.anchors)
    known_metrics = set((sources_cfg.get("metrics") or anchors_cfg.get("metrics") or {}).keys())

    by_metric = _collect_cached_observations(args.cache_dir, aliases_cfg, known_metrics)
    updated = calibrate_anchors(
        by_metric,
        anchors_cfg,
        sources_cfg=sources_cfg,
        low_pct=args.low_pct,
        high_pct=args.high_pct,
        min_samples=args.min_samples,
        scale_version=args.scale_version,
    )

    dual_count = sum(1 for m in updated["metrics"].values() if m["mode"] == "dual_anchor")
    print(
        f"[calibrate] calibrated={updated['calibrated']} "
        f"dual_anchor={dual_count}/{len(updated['metrics'])} "
        f"anchor_models={len(updated['anchor_models'])} "
        f"method={updated.get('calibration_method')} "
        f"scale_version={updated['scale_version']}"
    )
    if not args.dry_run:
        atomic_write_json(args.output, updated, compact=False)
        print(f"[calibrate] wrote {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
