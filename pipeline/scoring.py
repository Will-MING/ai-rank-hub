"""PrismRank scoring engine (docs/ALGORITHM.md Stages 2-7).

Provides:
  - Semantic pre-transform phi_j(x) & physical-domain validation
  - Frozen 40/85 dual-anchor linear scaling (uncapped top, >= 0 floor)
  - Cold-start Robust Z-score fallback with full degeneracy protection
  - Spearman rank correlation, Kish redundancy discount, and iterative water-filling group_cap
  - Exact isomorphic recompute_all() mirroring the TypeScript pure function in ALGORITHM.md §7
  - Log-price value utility U_m & O(N log N) commercial API Pareto frontier
  - Round-trip zero-drift check & < 300 KB payload budget auto-archiving
"""

from __future__ import annotations

import copy
import json
import math
from datetime import date, timedelta
from pathlib import Path
from typing import Any

from pipeline.common import (
    BUCKET_ORDER,
    SCHEMA_VERSION,
    SCORING_VERSION,
    is_finite_number,
    load_json,
    sanitize_json_value,
    utc_now_iso,
)

EPS = 1e-9
TIER_RANK = {"main": 3, "preview": 2, "library": 1}


def clip(x: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, x))


# ============================================================================
# Exact Type-7 Percentile & Spearman Rank Correlation (no scipy dependency)
# ============================================================================

def percentile_type7(values: list[float], q: float) -> float:
    """Exact Type-7 linear interpolation percentile (matches numpy.percentile default)."""
    if not values:
        return 0.0
    sorted_vals = sorted(float(v) for v in values)
    h = q * (len(sorted_vals) - 1)
    i = math.floor(h)
    frac = h - i
    nxt = min(i + 1, len(sorted_vals) - 1)
    return sorted_vals[i] + frac * (sorted_vals[nxt] - sorted_vals[i])


def _average_ranks(values: list[float]) -> list[float]:
    n = len(values)
    order = sorted(range(n), key=lambda idx: values[idx])
    ranks = [0.0] * n
    i = 0
    while i < n:
        j = i
        while j + 1 < n and values[order[j + 1]] == values[order[i]]:
            j += 1
        avg_rank = (i + j) / 2.0 + 1.0
        for k in range(i, j + 1):
            ranks[order[k]] = avg_rank
        i = j + 1
    return ranks


def spearman_corr(xs: list[float], ys: list[float]) -> float | None:
    """Compute Spearman rank correlation with average tie ranks."""
    n = len(xs)
    if n < 2 or n != len(ys):
        return None
    rx = _average_ranks(xs)
    ry = _average_ranks(ys)
    mx = sum(rx) / n
    my = sum(ry) / n
    num = sum((a - mx) * (b - my) for a, b in zip(rx, ry))
    dx = sum((a - mx) ** 2 for a in rx)
    dy = sum((b - my) ** 2 for b in ry)
    denom = math.sqrt(dx * dy)
    if denom <= 1e-12:
        return None
    return clip(num / denom, -1.0, 1.0)


# ============================================================================
# Stage 2: Physical-domain check & semantic pre-transform phi_j(x)
# ============================================================================

def is_valid_raw_score(raw: Any, unit: str, metric_id: str = "") -> bool:
    """Validate raw observation against finite and physical domain bounds."""
    if not is_finite_number(raw):
        return False
    x = float(raw)
    if metric_id == "lmarena_agent":
        # LMArena agent config reports 0..1 / 0..100 task scores rather than Elo
        return (0.0 <= x <= 100.5) or (x >= 500.0)
    if unit == "pct":
        return 0.0 <= x <= 100.5
    if unit == "elo":
        return x >= 500.0
    if unit in {"index", "eci"}:
        return x >= 0.0
    return True


def transform_value(raw: float, transform: str = "identity", higher_is_better: bool = True) -> float:
    """Apply semantic pre-transform phi_j(x) defined in ALGORITHM.md §3.1."""
    x = float(raw)
    if transform == "identity":
        phi = x
    elif transform == "unit_to_pct":
        phi = 100.0 * x
    elif transform == "logit_pct":
        p = clip(x / 100.0, 0.005, 0.995)
        phi = math.log(p / (1.0 - p))
    elif transform == "log1p_inv":
        phi = -math.log(1.0 + max(0.0, x))
    else:
        raise ValueError(f"Unsupported transform type: {transform!r}")

    if not higher_is_better and transform != "log1p_inv":
        phi = -phi
    return phi


# ============================================================================
# Stage 3: Frozen 40/85 dual-anchor & cold-start Robust Z-score fallback
# ============================================================================

def scale_dual_anchor(phi_val: float, anchor_40: float, anchor_85: float) -> float:
    """Linear 40/85 dual-anchor scaling: uncapped top, hard floor at 0.0."""
    if not (is_finite_number(anchor_40) and is_finite_number(anchor_85)):
        raise ValueError("Invalid non-finite dual anchors")
    span = float(anchor_85) - float(anchor_40)
    if span <= 0.0:
        raise ValueError(f"anchor_85 ({anchor_85}) must exceed anchor_40 ({anchor_40})")
    return max(0.0, 40.0 + 45.0 * (float(phi_val) - float(anchor_40)) / span)


def scale_robust_z_batch(
    phi_by_model: dict[str, float],
    *,
    metric_id: str = "",
) -> tuple[dict[str, float], list[str]]:
    """Cold-start Robust Z-score scaling mapped to center 62.5, +/-1.5 sigma -> 40/85."""
    warnings: list[str] = []
    if not phi_by_model:
        return {}, warnings

    vals = list(phi_by_model.values())
    n = len(vals)
    if n < 2:
        warnings.append(f"degenerate_metric:{metric_id}:n={n}")
        return {mid: 62.5 for mid in phi_by_model}, warnings

    med = percentile_type7(vals, 0.5)
    abs_devs = [abs(v - med) for v in vals]
    mad = percentile_type7(abs_devs, 0.5)

    sigma: float | None = None
    if mad > 1e-6:
        sigma = 1.4826 * mad
    else:
        iqr = percentile_type7(vals, 0.75) - percentile_type7(vals, 0.25)
        if iqr > 1e-6:
            sigma = iqr / 1.349
        else:
            mean = sum(vals) / n
            sd = math.sqrt(sum((v - mean) ** 2 for v in vals) / n)
            if sd > 1e-6:
                sigma = sd

    if sigma is None or not math.isfinite(sigma) or sigma <= 1e-12:
        warnings.append(f"degenerate_metric:{metric_id}:zero_spread")
        return {mid: 62.5 for mid in phi_by_model}, warnings

    scaled = {
        mid: max(0.0, 62.5 + 15.0 * (val - med) / sigma)
        for mid, val in phi_by_model.items()
    }
    return scaled, warnings


def scale_metric_observations(
    raw_by_model: dict[str, float],
    metric_cfg: dict[str, Any],
    *,
    metric_id: str = "",
) -> tuple[dict[str, float], dict[str, float], list[str]]:
    """Transform and scale all valid observations for one metric.

    Returns (normalized_raw_by_model, scaled_by_model, warnings).
    """
    warnings: list[str] = []
    unit = str(metric_cfg.get("unit", "pct"))
    transform = str(metric_cfg.get("transform", "identity"))
    higher_is_better = bool(metric_cfg.get("higher_is_better", True))
    mode = str(metric_cfg.get("mode", "dual_anchor"))
    a40 = metric_cfg.get("anchor_40")
    a85 = metric_cfg.get("anchor_85")

    norm_raw: dict[str, float] = {}
    phi_by_model: dict[str, float] = {}
    for model_id, val in raw_by_model.items():
        if not is_valid_raw_score(val, unit, metric_id=metric_id):
            warnings.append(f"invalid_raw:{metric_id}:{model_id}:{val!r}")
            continue
        raw_f = float(val)
        if transform == "unit_to_pct":
            norm_raw[model_id] = 100.0 * raw_f
        else:
            norm_raw[model_id] = raw_f
        phi_by_model[model_id] = transform_value(raw_f, transform, higher_is_better)

    if not phi_by_model:
        return {}, {}, warnings

    if mode == "dual_anchor" and is_finite_number(a40) and is_finite_number(a85) and float(a85) > float(a40):
        scaled = {
            mid: scale_dual_anchor(phi, float(a40), float(a85))
            for mid, phi in phi_by_model.items()
        }
        return norm_raw, scaled, warnings

    if mode == "dual_anchor":
        warnings.append(f"missing_dual_anchor_fallback:{metric_id}")
    scaled, rz_warn = scale_robust_z_batch(phi_by_model, metric_id=metric_id)
    warnings.extend(rz_warn)
    return norm_raw, scaled, warnings


# ============================================================================
# Stage 4: Correlation discount (Kish) & water-filling group_cap normalization
# ============================================================================

def apply_group_caps(
    raw_weights: dict[str, float],
    groups: dict[str, str],
    group_caps: dict[str, float],
    *,
    optional_only_groups: set[str] | None = None,
) -> dict[str, float]:
    """Iterative water-filling group-cap normalization (ALGORITHM.md §4.3)."""
    if not raw_weights:
        return {}

    g_totals: dict[str, float] = {}
    for mid, v in raw_weights.items():
        g = groups[mid]
        g_totals[g] = g_totals.get(g, 0.0) + max(0.0, v)

    active_groups = set(g_totals.keys())
    total_raw = sum(g_totals.values())
    if total_raw <= 0.0:
        return {}

    opt_groups = (optional_only_groups or set()) & active_groups
    core_groups = active_groups - opt_groups

    # Boundary protection: if sum of caps of all observed groups <= 1.0, cap optional-only
    # groups strictly at their group_cap when core groups exist so optional bonus metrics
    # never breach their cap; distribute the remainder proportionally across core groups.
    if sum(group_caps[g] for g in active_groups) <= 1.0 + 1e-12:
        if opt_groups and core_groups:
            final_group_w: dict[str, float] = {}
            opt_mass = 0.0
            for g in sorted(opt_groups):
                share = min(g_totals[g] / total_raw, group_caps[g])
                final_group_w[g] = share
                opt_mass += share
            core_raw_sum = sum(g_totals[g] for g in core_groups)
            rem = max(0.0, 1.0 - opt_mass)
            for g in core_groups:
                final_group_w[g] = rem * (g_totals[g] / core_raw_sum) if core_raw_sum > 0.0 else 0.0
            out_opt: dict[str, float] = {}
            for mid, v in raw_weights.items():
                g = groups[mid]
                out_opt[mid] = final_group_w[g] * (max(0.0, v) / g_totals[g]) if g_totals[g] > 0.0 else 0.0
            return out_opt
        return {mid: max(0.0, v) / total_raw for mid, v in raw_weights.items()}

    locked: dict[str, float] = {}
    free = set(active_groups)
    final_group_w: dict[str, float] = {}
    while free:
        remaining_mass = 1.0 - sum(locked.values())
        free_raw_sum = sum(g_totals[g] for g in free)
        if free_raw_sum <= 0.0:
            break
        newly_locked = []
        for g in sorted(free):
            share = remaining_mass * (g_totals[g] / free_raw_sum)
            if share > group_caps[g] + 1e-12:
                newly_locked.append(g)
        if not newly_locked:
            final_group_w = {
                **locked,
                **{g: remaining_mass * (g_totals[g] / free_raw_sum) for g in free},
            }
            break
        for g in newly_locked:
            locked[g] = group_caps[g]
            free.remove(g)
    else:
        final_group_w = locked

    out: dict[str, float] = {}
    for mid, v in raw_weights.items():
        g = groups[mid]
        out[mid] = final_group_w[g] * (max(0.0, v) / g_totals[g]) if g_totals[g] > 0.0 else 0.0
    return out


def compute_bucket_correlations(
    scaled_by_metric: dict[str, dict[str, float]],
    metrics_cfg: dict[str, dict[str, Any]],
    *,
    min_pair_samples: int = 15,
) -> tuple[dict[tuple[str, str], float], dict[str, Any]]:
    """Compute within-bucket same-group Spearman correlation matrix."""
    rho_map: dict[tuple[str, str], float] = {}
    audit_pairs: list[dict[str, Any]] = []

    by_bucket_group: dict[tuple[str, str], list[str]] = {}
    for mid, mcfg in metrics_cfg.items():
        key = (str(mcfg["bucket_id"]), str(mcfg["correlation_group"]))
        by_bucket_group.setdefault(key, []).append(mid)

    for (bucket_id, group_id), mids in sorted(by_bucket_group.items()):
        if len(mids) < 2:
            continue
        mids_sorted = sorted(mids)
        for i in range(len(mids_sorted)):
            for j in range(i + 1, len(mids_sorted)):
                m1, m2 = mids_sorted[i], mids_sorted[j]
                s1 = scaled_by_metric.get(m1, {})
                s2 = scaled_by_metric.get(m2, {})
                common = sorted(set(s1.keys()) & set(s2.keys()))
                n = len(common)
                raw_rho: float | None = None
                effective_rho = 0.0
                if n >= min_pair_samples:
                    raw_rho = spearman_corr([s1[k] for k in common], [s2[k] for k in common])
                    if raw_rho is not None:
                        effective_rho = raw_rho
                rho_map[(m1, m2)] = effective_rho
                rho_map[(m2, m1)] = effective_rho
                audit_pairs.append(
                    {
                        "bucket_id": bucket_id,
                        "correlation_group": group_id,
                        "metric_a": m1,
                        "metric_b": m2,
                        "n_common": n,
                        "spearman_rho": round(raw_rho, 4) if raw_rho is not None else None,
                        "applied_rho": round(effective_rho, 4),
                        "low_sample_fallback": n < min_pair_samples,
                    }
                )

    return rho_map, {"min_pair_samples": min_pair_samples, "pairs": audit_pairs}


def aggregate_model_buckets(
    model_id: str,
    scaled_by_metric: dict[str, dict[str, float]],
    norm_raw_by_metric: dict[str, dict[str, float]],
    extra_by_model_metric: dict[tuple[str, str], dict[str, Any]],
    metrics_cfg: dict[str, dict[str, Any]],
    rho_map: dict[tuple[str, str], float],
    *,
    bucket_order: tuple[str, ...] = BUCKET_ORDER,
    corr_lambda: float = 1.0,
) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    """Aggregate one model's scaled metrics into 5 BucketScore entries and MetricObservation entries."""
    buckets_out: dict[str, dict[str, Any]] = {}
    metrics_out: dict[str, dict[str, Any]] = {}

    by_bucket: dict[str, list[str]] = {b: [] for b in bucket_order}
    for mid, mcfg in metrics_cfg.items():
        b = str(mcfg["bucket_id"])
        if b in by_bucket:
            by_bucket[b].append(mid)

    for b in bucket_order:
        observed = [mid for mid in by_bucket[b] if model_id in scaled_by_metric.get(mid, {})]
        if not observed:
            buckets_out[b] = {"score": None, "coverage": 0.0, "n": 0}
            continue

        # Core-only coverage (optional metrics never penalize coverage)
        core_cov = sum(
            float(metrics_cfg[mid]["base_weight"])
            for mid in observed
            if bool(metrics_cfg[mid].get("counts_toward_coverage", metrics_cfg[mid].get("role") == "core"))
        )
        core_cov = clip(core_cov, 0.0, 1.0)

        # Monotone weighted Kish redundancy discount within same correlation_group:
        # Never shrinks a group's effective weight below max(u_j) when adding a correlated
        # optional metric (e.g., terminal_bench_4 0.30 + lmarena_agent 0.10 at rho=0.93),
        # while reducing K identical equal-weight clones (rho=1.0) to exactly 1.0 unit.
        raw_weights: dict[str, float] = {}
        groups: dict[str, str] = {}
        group_caps: dict[str, float] = {}
        by_group: dict[str, list[str]] = {}
        for mid in observed:
            g = str(metrics_cfg[mid]["correlation_group"])
            groups[mid] = g
            group_caps[g] = max(group_caps.get(g, 0.0), float(metrics_cfg[mid]["group_cap"]))
            by_group.setdefault(g, []).append(mid)

        optional_only_groups: set[str] = set()
        for g, gmids in by_group.items():
            if all(
                not bool(metrics_cfg[m].get("counts_toward_coverage", metrics_cfg[m].get("role") == "core"))
                for m in gmids
            ):
                optional_only_groups.add(g)
            us = {m: max(0.0, float(metrics_cfg[m]["base_weight"])) for m in gmids}
            u_sum = sum(us.values())
            if len(gmids) == 1 or u_sum <= 0.0:
                for m in gmids:
                    raw_weights[m] = us[m]
                continue
            u_max = max(us.values())
            pair_num = 0.0
            pair_den = 0.0
            for i in range(len(gmids)):
                for j in range(i + 1, len(gmids)):
                    m1, m2 = gmids[i], gmids[j]
                    w_pair = us[m1] * us[m2]
                    if w_pair <= 0.0:
                        continue
                    rho_pos = max(0.0, float(rho_map.get((m1, m2), 0.0)))
                    pair_num += rho_pos * w_pair
                    pair_den += w_pair
            rho_bar = (pair_num / pair_den) if pair_den > 0.0 else 0.0
            # At rho_bar=0 -> u_sum; at rho_bar=1 -> u_max; monotone for any corr_lambda >= 0
            discount = (1.0 - rho_bar) / (1.0 + max(0.0, corr_lambda - 1.0) * rho_bar) if (1.0 + max(0.0, corr_lambda - 1.0) * rho_bar) > 0.0 else 0.0
            if corr_lambda < 1.0:
                discount = 1.0 - corr_lambda * rho_bar
            g_eff = u_max + clip(discount, 0.0, 1.0) * (u_sum - u_max)
            for m in gmids:
                raw_weights[m] = g_eff * (us[m] / u_sum)

        final_w = apply_group_caps(
            raw_weights,
            groups,
            group_caps,
            optional_only_groups=optional_only_groups,
        )
        if not final_w:
            buckets_out[b] = {"score": None, "coverage": 0.0, "n": 0}
            continue

        bucket_score = sum(final_w[mid] * scaled_by_metric[mid][model_id] for mid in observed)
        buckets_out[b] = {
            "score": round(bucket_score, 3),
            "coverage": round(core_cov, 4),
            "n": len(observed),
        }

        for mid in observed:
            obs_entry: dict[str, Any] = {
                "raw": round(norm_raw_by_metric[mid][model_id], 4),
                "scaled": round(scaled_by_metric[mid][model_id], 2),
                "w": round(final_w[mid], 4),
            }
            meta_extra = extra_by_model_metric.get((model_id, mid)) or {}
            ci = meta_extra.get("ci")
            if (
                isinstance(ci, (list, tuple))
                and len(ci) == 2
                and is_finite_number(ci[0])
                and is_finite_number(ci[1])
            ):
                obs_entry["ci"] = [round(float(ci[0]), 4), round(float(ci[1]), 4)]
            ref = meta_extra.get("ref")
            if isinstance(ref, str) and ref.strip():
                obs_entry["ref"] = ref.strip()
            metrics_out[mid] = obs_entry

    return buckets_out, metrics_out


# ============================================================================
# Stage 5 & 6: Isomorphic pure recompute_all() matching ALGORITHM.md §7 TS
# ============================================================================

def normalize_weights(raw: dict[str, float], cfg: dict[str, Any]) -> dict[str, float]:
    bucket_order = cfg["bucket_order"]
    total = sum(max(0.0, float(raw.get(b, 0.0))) for b in bucket_order)
    if total <= EPS:
        return {b: float(cfg["default_weights"][b]) for b in bucket_order}
    return {b: max(0.0, float(raw.get(b, 0.0))) / total for b in bucket_order}


PRIMARY_TASK_COST_KEYS: tuple[str, ...] = ("aa", "lb", "tb", "lma_agent")
SECONDARY_TASK_COST_KEYS: tuple[str, ...] = ("arc2", "da")
PRIMARY_TASK_TOKEN_KEYS: tuple[str, ...] = ("lb", "tb", "lma_agent", "oc")
SECONDARY_TASK_TOKEN_KEYS: tuple[str, ...] = ("aa_est",)


def _geom_mean(vals: list[float]) -> float | None:
    pos = [float(v) for v in vals if is_finite_number(v) and float(v) > 0.0]
    if not pos:
        return None
    return math.exp(sum(math.log(v) for v in pos) / len(pos))


def compute_task_cost_and_verbosity(
    models: list[dict[str, Any]],
    main_ids: set[str],
    scoring_cfg: dict[str, Any],
) -> None:
    """Compute cross-benchmark standardized per-task USD cost & output tokens per task.

    Anchors each benchmark source k by its Main-cohort median M_k (falling back to all-model
    median if < 3 Main models carry source k), then combines log-ratios via geometric mean so
    heterogeneous task complexities (AA, LiveBench, Terminal-Bench, LMArena Agent) are placed
    on a single comparable scale without raw-dollar averaging bias.
    """
    all_cost_keys = PRIMARY_TASK_COST_KEYS + SECONDARY_TASK_COST_KEYS
    all_tok_keys = PRIMARY_TASK_TOKEN_KEYS + SECONDARY_TASK_TOKEN_KEYS

    cost_medians: dict[str, float] = {}
    for k in all_cost_keys:
        main_vals = [
            float(tc[k])
            for m in models
            if m["eval_variant_id"] in main_ids
            for tc in [((m.get("pricing") or {}).get("task_costs") or {})]
            if k in tc and is_finite_number(tc[k]) and float(tc[k]) > 0.0
        ]
        pool = main_vals
        if len(pool) < 3:
            pool = [
                float(tc[k])
                for m in models
                for tc in [((m.get("pricing") or {}).get("task_costs") or {})]
                if k in tc and is_finite_number(tc[k]) and float(tc[k]) > 0.0
            ]
        if pool:
            cost_medians[k] = round(percentile_type7(pool, 0.5), 4)

    tok_medians_k: dict[str, float] = {}
    for k in all_tok_keys:
        main_vals = [
            float(tt[k])
            for m in models
            if m["eval_variant_id"] in main_ids
            for tt in [((m.get("pricing") or {}).get("task_tokens_k") or {})]
            if k in tt and is_finite_number(tt[k]) and float(tt[k]) > 0.0
        ]
        pool = main_vals
        if len(pool) < 3:
            pool = [
                float(tt[k])
                for m in models
                for tt in [((m.get("pricing") or {}).get("task_tokens_k") or {})]
                if k in tt and is_finite_number(tt[k]) and float(tt[k]) > 0.0
            ]
        if pool:
            tok_medians_k[k] = round(percentile_type7(pool, 0.5), 2)

    vu_cfg = scoring_cfg.setdefault("value_utility", {})
    primary_c_meds = [cost_medians[k] for k in PRIMARY_TASK_COST_KEYS if k in cost_medians]
    c_ref = _geom_mean(primary_c_meds) or float(vu_cfg.get("task_cost_ref_usd", 2.0))
    c_ref = round(float(c_ref), 4)
    vu_cfg["task_cost_ref_usd"] = c_ref
    if cost_medians:
        vu_cfg["task_cost_medians"] = cost_medians

    primary_t_meds = [tok_medians_k[k] for k in PRIMARY_TASK_TOKEN_KEYS if k in tok_medians_k]
    t_ref = _geom_mean(primary_t_meds) or float(vu_cfg.get("task_tokens_ref_k", 80.0))
    t_ref = round(float(t_ref), 2)
    vu_cfg["task_tokens_ref_k"] = t_ref
    if tok_medians_k:
        vu_cfg["task_tokens_medians_k"] = tok_medians_k

    for m in models:
        pricing = m.setdefault("pricing", {})
        tc = pricing.get("task_costs") or {}
        prim_ratios = [
            float(tc[k]) / cost_medians[k]
            for k in PRIMARY_TASK_COST_KEYS
            if k in tc and k in cost_medians and is_finite_number(tc[k]) and float(tc[k]) > 0.0
        ]
        if prim_ratios:
            r_cost = _geom_mean(prim_ratios)
            pricing["task_cost_rel"] = round(r_cost, 4) if r_cost is not None else None
            pricing["task_cost_usd"] = round(r_cost * c_ref, 4) if r_cost is not None else None
            pricing["task_cost_n"] = len(prim_ratios)
            pricing["task_cost_basis"] = "primary"
        else:
            sec_ratios = [
                float(tc[k]) / cost_medians[k]
                for k in SECONDARY_TASK_COST_KEYS
                if k in tc and k in cost_medians and is_finite_number(tc[k]) and float(tc[k]) > 0.0
            ]
            if sec_ratios:
                r_cost = _geom_mean(sec_ratios)
                pricing["task_cost_rel"] = round(r_cost, 4) if r_cost is not None else None
                pricing["task_cost_usd"] = round(r_cost * c_ref, 4) if r_cost is not None else None
                pricing["task_cost_n"] = len(sec_ratios)
                pricing["task_cost_basis"] = "secondary"
            else:
                pricing["task_cost_rel"] = None
                pricing["task_cost_usd"] = None
                pricing["task_cost_n"] = 0
                pricing["task_cost_basis"] = None

        tt = pricing.get("task_tokens_k") or {}
        prim_t_ratios = [
            float(tt[k]) / tok_medians_k[k]
            for k in PRIMARY_TASK_TOKEN_KEYS
            if k in tt and k in tok_medians_k and is_finite_number(tt[k]) and float(tt[k]) > 0.0
        ]
        if prim_t_ratios:
            r_tok = _geom_mean(prim_t_ratios)
            pricing["verbosity_rel"] = round(r_tok, 4) if r_tok is not None else None
            pricing["out_tokens_k"] = round(r_tok * t_ref, 1) if r_tok is not None else None
            pricing["out_tokens_n"] = len(prim_t_ratios)
        else:
            sec_t_ratios = [
                float(tt[k]) / tok_medians_k[k]
                for k in SECONDARY_TASK_TOKEN_KEYS
                if k in tt and k in tok_medians_k and is_finite_number(tt[k]) and float(tt[k]) > 0.0
            ]
            if sec_t_ratios:
                r_tok = _geom_mean(sec_t_ratios)
                pricing["verbosity_rel"] = round(r_tok, 4) if r_tok is not None else None
                pricing["out_tokens_k"] = round(r_tok * t_ref, 1) if r_tok is not None else None
                pricing["out_tokens_n"] = len(sec_t_ratios)
            else:
                pricing["verbosity_rel"] = None
                pricing["out_tokens_k"] = None
                pricing["out_tokens_n"] = 0


def _compute_shrinkage_alpha(coverage: float, cfg: dict[str, Any]) -> float:
    alpha_min = float(cfg.get("alpha_min", 0.0))
    alpha_max = float(cfg.get("alpha_max", 0.75))
    curve = str(cfg.get("shrinkage_curve", "linear"))
    if curve == "quadratic":
        denom_bias = float(cfg.get("shrinkage_denom_bias", 0.15))
        raw_alpha = ((1.0 - coverage) ** 2) / (coverage + max(1e-6, denom_bias))
        return clip(raw_alpha, alpha_min, alpha_max)
    return clip(1.0 - coverage, alpha_min, alpha_max)


def _extract_cost_metric(
    model: dict[str, Any],
    cost_mode: str,
    vu_cfg: dict[str, Any],
) -> tuple[float | None, float, float]:
    """Return (cost_value, ref, floor) for the chosen cost_mode."""
    pricing = model.get("pricing") or {}
    if cost_mode == "task_cost":
        val = pricing.get("task_cost_usd")
        ref = float(vu_cfg.get("task_cost_ref_usd", 2.0))
        floor = float(vu_cfg.get("task_cost_floor_usd", 0.05))
        return (float(val) if is_finite_number(val) else None), ref, floor
    if cost_mode == "task_tokens":
        val = pricing.get("out_tokens_k")
        ref = float(vu_cfg.get("task_tokens_ref_k", 80.0))
        floor = float(vu_cfg.get("task_tokens_floor_k", 2.0))
        return (float(val) if is_finite_number(val) else None), ref, floor
    # Default fallback: unit_price (blended_3to1 $/1M)
    val = pricing.get("blended_3to1")
    ref = float(vu_cfg.get("price_ref_usd", 1.0))
    floor = float(vu_cfg.get("price_floor_usd", 0.05))
    return (float(val) if is_finite_number(val) else None), ref, floor


def recompute_all(
    models: list[dict[str, Any]],
    raw_weights: dict[str, float],
    cfg: dict[str, Any],
    *,
    cost_mode: str | None = None,
) -> dict[str, dict[str, Any]]:
    """Exact Python mirror of ALGORITHM.md §7 TypeScript recomputeAll()."""
    bucket_order: list[str] = list(cfg["bucket_order"])
    W = normalize_weights(raw_weights, cfg)
    active_buckets = [b for b in bucket_order if W[b] > EPS]
    required_buckets = min(int(cfg["main_min_buckets"]), len(active_buckets))

    # Pass 1: Coverage, observed weighted mean, and tier admission
    drafts: list[dict[str, Any]] = []
    for m in models:
        coverage = 0.0
        covered_buckets = 0
        weighted_score_sum = 0.0
        eff_by_bucket: dict[str, float] = {}

        for b in bucket_order:
            bs = m["buckets"][b]
            w_b = W[b]
            score = bs.get("score")
            b_cov = float(bs.get("coverage", 0.0))
            valid = w_b > EPS and score is not None and b_cov > 0.0
            if not valid:
                eff_by_bucket[b] = 0.0
                continue
            eff = w_b * b_cov
            eff_by_bucket[b] = eff
            coverage += eff
            weighted_score_sum += eff * float(score)
            if b_cov + EPS >= float(cfg["bucket_covered_min"]):
                covered_buckets += 1

        coverage = clip(coverage, 0.0, 1.0)
        obs_mean: float | None = (weighted_score_sum / coverage) if coverage > 1e-12 else None

        tier = "library"
        if (
            obs_mean is not None
            and coverage + EPS >= float(cfg["main_min_coverage"])
            and covered_buckets >= required_buckets
        ):
            tier = "main"
        elif obs_mean is not None and coverage + EPS >= float(cfg["preview_min_coverage"]):
            tier = "preview"

        drafts.append(
            {
                "model": m,
                "coverage": coverage,
                "covered_buckets": covered_buckets,
                "obs_mean": obs_mean,
                "tier": tier,
                "eff_by_bucket": eff_by_bucket,
            }
        )

    # Pass 2: Dynamic P35 prior over main cohort (fallback -> preview+main -> default_prior_p35)
    main_obs = [d["obs_mean"] for d in drafts if d["tier"] == "main" and d["obs_mean"] is not None]
    preview_plus_obs = [
        d["obs_mean"]
        for d in drafts
        if d["obs_mean"] is not None and d["coverage"] + EPS >= float(cfg["preview_min_coverage"])
    ]
    q = float(cfg["prior_quantile"])
    if len(main_obs) >= 5:
        prior_p35 = percentile_type7(main_obs, q)
    elif len(preview_plus_obs) >= 5:
        prior_p35 = percentile_type7(preview_plus_obs, q)
    else:
        prior_p35 = float(cfg.get("default_prior_p35", 50.0))

    # Pass 3: Adaptive two-sided conservative shrinkage, waterfall & value utility
    vu_cfg = cfg["value_utility"]
    beta = float(vu_cfg["beta"])
    exclude_zero = bool(vu_cfg["exclude_zero_price_from_pareto"])
    active_cost_mode = str(cost_mode or vu_cfg.get("default_cost_mode", "unit_price"))
    # Graceful fallback for synthetic test models that only populate blended_3to1
    if active_cost_mode == "task_cost" and not any(
        is_finite_number((m.get("pricing") or {}).get("task_cost_usd")) for m in models
    ):
        active_cost_mode = "unit_price"

    bucket_covered_min = float(cfg["bucket_covered_min"])

    results: dict[str, dict[str, Any]] = {}
    for d in drafts:
        m = d["model"]
        alpha = _compute_shrinkage_alpha(d["coverage"], cfg)
        composite: float | None = None
        shrinkage_delta = 0.0

        if d["obs_mean"] is not None:
            mu0 = min(prior_p35, d["obs_mean"])
            composite = (1.0 - alpha) * d["obs_mean"] + alpha * mu0
            shrinkage_delta = composite - d["obs_mean"]

        waterfall: list[dict[str, Any]] = []
        for b in bucket_order:
            bs = m["buckets"][b]
            eff = d["eff_by_bucket"][b]
            eff_w = (eff / d["coverage"]) if (d["coverage"] > 1e-12 and eff > 0.0) else 0.0
            score = bs.get("score")
            obs_contrib = (eff_w * float(score)) if (score is not None and eff_w > 0.0) else 0.0
            waterfall.append(
                {
                    "bucket_id": b,
                    "bucket_score": score,
                    "bucket_coverage": float(bs.get("coverage", 0.0)),
                    "nominal_weight": W[b],
                    "effective_weight": eff_w,
                    "obs_contribution": obs_contrib,
                    "final_contribution": (1.0 - alpha) * obs_contrib,
                    "is_covered": W[b] > EPS and float(bs.get("coverage", 0.0)) + EPS >= bucket_covered_min,
                }
            )

        c_val, c_ref, c_floor = _extract_cost_metric(m, active_cost_mode, vu_cfg)
        value_utility: float | None = None
        if composite is not None and c_val is not None and c_ref > 0.0:
            if not (exclude_zero and c_val <= 0.0 and active_cost_mode != "unit_price"):
                c_eff = max(c_val, c_floor)
                value_utility = composite - beta * math.log10(c_eff / c_ref)

        u_unit: float | None = None
        p_unit, p_ref, p_floor = _extract_cost_metric(m, "unit_price", vu_cfg)
        if composite is not None and p_unit is not None and p_ref > 0.0:
            u_unit = composite - beta * math.log10(max(p_unit, p_floor) / p_ref)

        results[m["eval_variant_id"]] = {
            "eval_variant_id": m["eval_variant_id"],
            "tier": d["tier"],
            "rank": None,
            "is_family_best": False,
            "composite_score": composite,
            "obs_weighted_mean": d["obs_mean"],
            "coverage": d["coverage"],
            "covered_buckets": d["covered_buckets"],
            "shrinkage_alpha": alpha,
            "prior_p35": prior_p35,
            "shrinkage_delta": shrinkage_delta,
            "value_utility": value_utility,
            "value_utility_unit": u_unit,
            "cost_mode": active_cost_mode,
            "is_pareto": False,
            "waterfall": waterfall,
        }

    # Pass 4: Main ranks (deterministic tie-break)
    main_list = [
        r for r in results.values() if r["tier"] == "main" and r["composite_score"] is not None
    ]
    main_list.sort(
        key=lambda r: (
            -round(r["composite_score"] * 1e6),
            -round(r["coverage"], 12),
            -(r["obs_weighted_mean"] if r["obs_weighted_mean"] is not None else -math.inf),
            r["eval_variant_id"],
        )
    )
    for idx, r in enumerate(main_list):
        r["rank"] = idx + 1

    # Pass 5: Family-best folding marker (priority: main > preview > library, then score)
    best_by_family: dict[str, dict[str, Any]] = {}
    for m in models:
        cur = results[m["eval_variant_id"]]
        fam = m["family_id"]
        prev = best_by_family.get(fam)
        if prev is None:
            best_by_family[fam] = cur
            continue
        cur_s = cur["composite_score"] if cur["composite_score"] is not None else -math.inf
        prev_s = prev["composite_score"] if prev["composite_score"] is not None else -math.inf
        better = (
            TIER_RANK[cur["tier"]] > TIER_RANK[prev["tier"]]
            or (
                TIER_RANK[cur["tier"]] == TIER_RANK[prev["tier"]]
                and (
                    cur_s > prev_s + EPS
                    or (abs(cur_s - prev_s) <= EPS and cur["coverage"] > prev["coverage"] + EPS)
                    or (
                        abs(cur_s - prev_s) <= EPS
                        and abs(cur["coverage"] - prev["coverage"]) <= EPS
                        and cur["eval_variant_id"] < prev["eval_variant_id"]
                    )
                )
            )
        )
        if better:
            best_by_family[fam] = cur
    for r in best_by_family.values():
        r["is_family_best"] = True

    # Pass 6: Commercial API Pareto frontier O(N log N) on active cost_mode
    model_by_id = {m["eval_variant_id"]: m for m in models}
    pareto_pool: list[tuple[float, float, dict[str, Any]]] = []
    for r in main_list:
        m = model_by_id[r["eval_variant_id"]]
        c_val, _, c_floor = _extract_cost_metric(m, active_cost_mode, vu_cfg)
        if c_val is None:
            continue
        if exclude_zero and c_val <= 0.0:
            continue
        c_eff = max(c_val, c_floor)
        pareto_pool.append((c_eff, float(r["composite_score"]), r))

    pareto_pool.sort(key=lambda item: (round(item[0], 12), -item[1], item[2]["eval_variant_id"]))

    best_score = -math.inf
    last_frontier_price = -math.inf
    last_frontier_score = -math.inf
    for p_eff, s, r in pareto_pool:
        is_tie = abs(p_eff - last_frontier_price) <= EPS and abs(s - last_frontier_score) <= EPS
        if s > best_score + EPS or is_tie:
            r["is_pareto"] = True
            if s > best_score + EPS:
                best_score = s
                last_frontier_price = p_eff
                last_frontier_score = s

    return results


# ============================================================================
# Stage 7: History deltas, drift verification, budget archiving & payload build
# ============================================================================

def apply_rank_deltas(
    models: list[dict[str, Any]],
    history_dir: Path,
    snapshot_date: str,
    scoring_version: str,
    anchors_version: str,
) -> None:
    """Populate rank_delta_7d and rank_delta_30d when compatible history snapshots exist."""
    try:
        cur_date = date.fromisoformat(snapshot_date)
    except ValueError:
        for m in models:
            m["rank_delta_7d"] = None
            m["rank_delta_30d"] = None
        return

    def _load_ranks_at(target_days: int) -> dict[str, int]:
        if not history_dir.exists():
            return {}
        target_date = cur_date - timedelta(days=target_days)
        best_path: Path | None = None
        best_diff: int | None = None
        for p in history_dir.glob("*.json"):
            if p.name == "index.json":
                continue
            try:
                d = date.fromisoformat(p.stem)
            except ValueError:
                continue
            if d > target_date:
                continue
            diff = (target_date - d).days
            if diff <= 3 and (best_diff is None or diff < best_diff):
                best_diff = diff
                best_path = p
        if best_path is None:
            return {}
        try:
            snap = load_json(best_path)
        except Exception:
            return {}
        if (
            snap.get("scoring_version") != scoring_version
            or snap.get("anchors_version") != anchors_version
        ):
            return {}
        out: dict[str, int] = {}
        for row in snap.get("rows") or []:
            if row.get("tier") == "main" and isinstance(row.get("rank"), int):
                out[str(row["id"])] = int(row["rank"])
        return out

    ranks_7 = _load_ranks_at(7)
    ranks_30 = _load_ranks_at(30)

    for m in models:
        eid = m["eval_variant_id"]
        cur_rank = m.get("rank")
        if m.get("tier") != "main" or cur_rank is None:
            m["rank_delta_7d"] = None
            m["rank_delta_30d"] = None
            continue
        m["rank_delta_7d"] = (ranks_7[eid] - cur_rank) if eid in ranks_7 else None
        m["rank_delta_30d"] = (ranks_30[eid] - cur_rank) if eid in ranks_30 else None


def verify_roundtrip_drift(models: list[dict[str, Any]], scoring_cfg: dict[str, Any]) -> float:
    """Measure max |recomputed - stored| composite_score after JSON round-trip."""
    roundtripped = json.loads(json.dumps(models, ensure_ascii=False, allow_nan=False))
    recomp = recompute_all(roundtripped, scoring_cfg["default_weights"], scoring_cfg)
    max_diff = 0.0
    for m in roundtripped:
        stored = m.get("composite_score")
        calc = recomp[m["eval_variant_id"]]["composite_score"]
        if stored is None or calc is None:
            if stored is not None or calc is not None:
                max_diff = max(max_diff, math.inf)
            continue
        max_diff = max(max_diff, abs(float(calc) - float(stored)))
    return round(max_diff, 6) if math.isfinite(max_diff) else 999.0


def _payload_utf8_bytes(payload: dict[str, Any]) -> int:
    return len(
        json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8")
    )


def _archive_sort_key(m: dict[str, Any]) -> tuple[Any, ...]:
    """Lowest priority first (evicted to archive.json earliest)."""
    rel = m.get("release_date") or "0000-00-00"
    cov = float(m.get("coverage", 0.0))
    score = float(m["composite_score"]) if m.get("composite_score") is not None else -1.0
    return (rel, cov, score, m["eval_variant_id"])


def _model_display_sort_key(m: dict[str, Any]) -> tuple[Any, ...]:
    return (
        -TIER_RANK.get(str(m.get("tier", "library")), 0),
        -(m["composite_score"] if m.get("composite_score") is not None else -math.inf),
        -float(m.get("coverage", 0.0)),
        m["eval_variant_id"],
    )


def build_scoring_config_dict(
    sources_cfg: dict[str, Any],
    default_prior_p35: float = 50.0,
) -> dict[str, Any]:
    s = copy.deepcopy(sources_cfg.get("scoring") or {})
    vu = s.get("value_utility") or {}
    return {
        "bucket_order": list(s.get("bucket_order") or BUCKET_ORDER),
        "default_weights": {
            b: float((s.get("default_weights") or {}).get(b, 0.0))
            for b in (s.get("bucket_order") or BUCKET_ORDER)
        },
        "default_prior_p35": round(float(default_prior_p35), 4),
        "prior_quantile": float(s.get("prior_quantile", 0.35)),
        "alpha_min": float(s.get("alpha_min", 0.0)),
        "alpha_max": float(s.get("alpha_max", 0.75)),
        "shrinkage_curve": str(s.get("shrinkage_curve", "quadratic")),
        "shrinkage_denom_bias": float(s.get("shrinkage_denom_bias", 0.15)),
        "main_min_coverage": float(s.get("main_min_coverage", 0.60)),
        "preview_min_coverage": float(s.get("preview_min_coverage", 0.25)),
        "main_min_buckets": int(s.get("main_min_buckets", 3)),
        "bucket_covered_min": float(s.get("bucket_covered_min", 0.20)),
        "corr_lambda": float(s.get("corr_lambda", 1.0)),
        "value_utility": {
            "beta": float(vu.get("beta", 10.0)),
            "default_cost_mode": str(vu.get("default_cost_mode", "task_cost")),
            "price_ref_usd": float(vu.get("price_ref_usd", 1.0)),
            "price_floor_usd": float(vu.get("price_floor_usd", 0.05)),
            "task_cost_ref_usd": float(vu.get("task_cost_ref_usd", 2.0)),
            "task_cost_floor_usd": float(vu.get("task_cost_floor_usd", 0.05)),
            "task_tokens_ref_k": float(vu.get("task_tokens_ref_k", 80.0)),
            "task_tokens_floor_k": float(vu.get("task_tokens_floor_k", 2.0)),
            "exclude_zero_price_from_pareto": bool(
                vu.get("exclude_zero_price_from_pareto", True)
            ),
        },
        "drift_tolerance": float(s.get("drift_tolerance", 0.01)),
    }


def build_catalog_meta(
    sources_cfg: dict[str, Any],
    anchors_cfg: dict[str, Any],
) -> dict[str, Any]:
    buckets = copy.deepcopy(sources_cfg.get("buckets") or [])
    src_metrics = sources_cfg.get("metrics") or {}
    anc_metrics = anchors_cfg.get("metrics") or {}

    metrics_out: dict[str, Any] = {}
    for mid, am in anc_metrics.items():
        sm = src_metrics.get(mid) or {}
        entry: dict[str, Any] = {
            "id": mid,
            "bucket_id": am["bucket_id"],
            "source_id": am["source_id"],
            "label_zh": sm.get("label_zh", mid),
            "label_en": sm.get("label_en", mid),
            "role": am["role"],
            "counts_toward_coverage": bool(am["counts_toward_coverage"]),
            "unit": am["unit"],
            "base_weight": float(am["base_weight"]),
            "correlation_group": am["correlation_group"],
            "group_cap": float(am["group_cap"]),
            "scaling_mode": am["mode"],
            "transform": am["transform"],
            "higher_is_better": bool(am["higher_is_better"]),
            "anchor_40": am.get("anchor_40"),
            "anchor_85": am.get("anchor_85"),
            "is_composite_source": bool(am.get("is_composite_source", False)),
        }
        overlap_note = am.get("overlap_note") or sm.get("overlap_note")
        if overlap_note:
            entry["overlap_note"] = str(overlap_note)
        metrics_out[mid] = entry

    return {"buckets": buckets, "metrics": metrics_out}


def apply_budget_and_split_archive(
    all_models: list[dict[str, Any]],
    *,
    base_payload: dict[str, Any],
    warn_bytes: int = 250_000,
    max_bytes: int = 300_000,
    max_preview: int = 80,
    max_library_initial: int = 16,
    strict_budget: bool = True,
) -> tuple[dict[str, Any], dict[str, Any], list[str]]:
    """Split long-tail models into archive.json so latest.json stays cleanly < warn_bytes (hard cap max_bytes)."""
    warnings: list[str] = []

    main_models = sorted(
        [m for m in all_models if m.get("tier") == "main"],
        key=_model_display_sort_key,
    )
    preview_models = sorted(
        [m for m in all_models if m.get("tier") == "preview"],
        key=_model_display_sort_key,
    )
    library_models = sorted(
        [m for m in all_models if m.get("tier") == "library"],
        key=_model_display_sort_key,
    )

    archived: list[dict[str, Any]] = []

    # Default retention policy: main all, preview cap 80 (prioritizing high-coverage/multi-bucket/recent
    # previews over legacy sparse rows), library trimmed first to stay comfortably < 250 KB.
    if len(preview_models) > max_preview:
        keep_preview = sorted(
            preview_models,
            key=lambda m: (
                m.get("covered_buckets", 0) >= 4,
                float(m.get("coverage", 0.0)) >= 0.40,
                round(float(m.get("coverage", 0.0)), 2),
                m.get("release_date") or "0000-00-00",
                float(m["composite_score"]) if m.get("composite_score") is not None else -1.0,
                m["eval_variant_id"],
            ),
            reverse=True,
        )[:max_preview]
        keep_preview_ids = {m["eval_variant_id"] for m in keep_preview}
        archived.extend([m for m in preview_models if m["eval_variant_id"] not in keep_preview_ids])
        preview_models = sorted(keep_preview, key=_model_display_sort_key)

    if len(library_models) > max_library_initial:
        # Keep newest/highest-coverage library entries; archive oldest/sparsest
        keep_lib = sorted(library_models, key=_archive_sort_key, reverse=True)[:max_library_initial]
        keep_ids = {m["eval_variant_id"] for m in keep_lib}
        archived.extend([m for m in library_models if m["eval_variant_id"] not in keep_ids])
        library_models = sorted(keep_lib, key=_model_display_sort_key)

    def _pareto_sort_cost(m: dict[str, Any]) -> float:
        p = m.get("pricing") or {}
        mode = str((base_payload.get("scoring") or {}).get("value_utility", {}).get("default_cost_mode", "task_cost"))
        if mode == "task_cost" and is_finite_number(p.get("task_cost_usd")):
            return float(p["task_cost_usd"])
        if mode == "task_tokens" and is_finite_number(p.get("out_tokens_k")):
            return float(p["out_tokens_k"])
        if is_finite_number(p.get("blended_3to1")):
            return float(p["blended_3to1"])
        return 1e9

    def _assemble(active: list[dict[str, Any]], arch: list[dict[str, Any]], byte_est: int) -> dict[str, Any]:
        payload = copy.deepcopy(base_payload)
        active_sorted = sorted(active, key=_model_display_sort_key)
        pareto_ids = [
            m["eval_variant_id"]
            for m in sorted(
                [x for x in active_sorted if x.get("is_pareto")],
                key=lambda x: (_pareto_sort_cost(x), x["eval_variant_id"]),
            )
        ]
        payload["models"] = active_sorted
        payload["pareto_frontier_ids"] = pareto_ids
        payload["archive_available"] = len(arch) > 0
        payload["stats"]["total_models"] = len(active_sorted)
        payload["stats"]["main_count"] = sum(1 for m in active_sorted if m.get("tier") == "main")
        payload["stats"]["preview_count"] = sum(1 for m in active_sorted if m.get("tier") == "preview")
        payload["stats"]["library_count"] = sum(1 for m in active_sorted if m.get("tier") == "library")
        payload["stats"]["archive_count"] = len(arch)
        payload["stats"]["family_count"] = len({m["family_id"] for m in active_sorted})
        payload["stats"]["pareto_count"] = len(pareto_ids)
        payload["stats"]["payload_bytes"] = byte_est
        return payload

    # Evict library entries oldest-first, then lowest-priority preview entries if needed,
    # keeping latest.json cleanly under warn_bytes (soft_target) and hard cap max_bytes.
    soft_target = min(max_bytes, max(180_000, warn_bytes - 10_000))
    evictable_lib = sorted(library_models, key=_archive_sort_key)
    lib_kept_ids = {m["eval_variant_id"] for m in library_models}
    evictable_prev = sorted(preview_models, key=_archive_sort_key)
    prev_kept_ids = {m["eval_variant_id"] for m in preview_models}

    while True:
        active = (
            main_models
            + [m for m in preview_models if m["eval_variant_id"] in prev_kept_ids]
            + [m for m in library_models if m["eval_variant_id"] in lib_kept_ids]
        )
        candidate = _assemble(active, archived, 0)
        size = _payload_utf8_bytes(candidate)
        if size <= soft_target:
            break
        if evictable_lib:
            overshoot = size - soft_target
            drop_n = min(len(evictable_lib), max(1, overshoot // 1000))
            for _ in range(drop_n):
                victim = evictable_lib.pop(0)
                lib_kept_ids.discard(victim["eval_variant_id"])
                archived.append(victim)
        elif evictable_prev:
            overshoot = size - soft_target
            drop_n = min(len(evictable_prev), max(1, overshoot // 2000))
            for _ in range(drop_n):
                victim = evictable_prev.pop(0)
                prev_kept_ids.discard(victim["eval_variant_id"])
                archived.append(victim)
        else:
            if size > max_bytes:
                msg = f"latest.json remains {size} bytes (> {max_bytes}) even after archiving all library & preview models"
                if strict_budget:
                    raise RuntimeError(msg)
                warnings.append(msg)
            break

    active_final = [
        copy.deepcopy(m)
        for m in (
            main_models
            + [m for m in preview_models if m["eval_variant_id"] in prev_kept_ids]
            + [m for m in library_models if m["eval_variant_id"] in lib_kept_ids]
        )
    ]
    # Re-evaluate is_family_best over the retained latest.json cohort so no family is orphaned
    # when a higher-scoring lower-coverage preview sibling is archived, matching TS recomputeAll().
    best_by_family: dict[str, dict[str, Any]] = {}
    for m in active_final:
        m["is_family_best"] = False
        fam = m["family_id"]
        prev = best_by_family.get(fam)
        if prev is None:
            best_by_family[fam] = m
            continue
        cur_tr = TIER_RANK.get(str(m.get("tier", "library")), 0)
        prev_tr = TIER_RANK.get(str(prev.get("tier", "library")), 0)
        cur_s = float(m["composite_score"]) if m.get("composite_score") is not None else -math.inf
        prev_s = float(prev["composite_score"]) if prev.get("composite_score") is not None else -math.inf
        cur_c = float(m.get("coverage", 0.0))
        prev_c = float(prev.get("coverage", 0.0))
        if (
            cur_tr > prev_tr
            or (
                cur_tr == prev_tr
                and (
                    cur_s > prev_s + EPS
                    or (abs(cur_s - prev_s) <= EPS and cur_c > prev_c + EPS)
                )
            )
        ):
            best_by_family[fam] = m
    for m in best_by_family.values():
        m["is_family_best"] = True

    latest_payload = _assemble(active_final, archived, 0)
    # Converge payload_bytes metadata field to exact serialized UTF-8 byte length
    for _ in range(3):
        sz = _payload_utf8_bytes(latest_payload)
        if latest_payload["stats"]["payload_bytes"] == sz:
            break
        latest_payload["stats"]["payload_bytes"] = sz

    final_bytes = _payload_utf8_bytes(latest_payload)
    if final_bytes > warn_bytes:
        warnings.append(f"latest.json payload_bytes={final_bytes} exceeds warn threshold {warn_bytes}")

    archived_sorted = sorted(archived, key=_model_display_sort_key)
    archive_payload = {
        "schema_version": base_payload["schema_version"],
        "scoring_version": base_payload["scoring_version"],
        "anchors_version": base_payload["anchors_version"],
        "generated_at": base_payload["generated_at"],
        "models": archived_sorted,
    }
    return sanitize_json_value(latest_payload), sanitize_json_value(archive_payload), warnings


def score_dataset(
    model_records: dict[str, dict[str, Any]],
    raw_metric_values: dict[str, dict[str, float]],
    extra_by_model_metric: dict[tuple[str, str], dict[str, Any]],
    *,
    sources_cfg: dict[str, Any],
    anchors_cfg: dict[str, Any],
    source_health: list[dict[str, Any]],
    snapshot_date: str,
    generated_at: str | None = None,
    history_dir: Path | None = None,
    strict_budget: bool = True,
) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any], dict[str, Any], list[str]]:
    """Run full Stages 2-7 scoring pipeline and assemble output artifacts.

    Returns (latest_payload, archive_payload, history_snapshot, correlation_audit, warnings).
    """
    warnings: list[str] = []
    gen_at = generated_at or utc_now_iso()
    metrics_cfg: dict[str, dict[str, Any]] = anchors_cfg["metrics"]
    scoring_cfg = build_scoring_config_dict(sources_cfg)
    bucket_order = tuple(scoring_cfg["bucket_order"])
    corr_lambda = float(scoring_cfg["corr_lambda"])

    # Stage 2 & 3: Scale every metric independently
    norm_raw_by_metric: dict[str, dict[str, float]] = {}
    scaled_by_metric: dict[str, dict[str, float]] = {}
    for mid, mcfg in metrics_cfg.items():
        raw_map = raw_metric_values.get(mid, {})
        if not raw_map:
            continue
        norm_raw, scaled, mwarn = scale_metric_observations(raw_map, mcfg, metric_id=mid)
        warnings.extend(mwarn)
        if scaled:
            norm_raw_by_metric[mid] = norm_raw
            scaled_by_metric[mid] = scaled

    # Stage 4: Correlation audit + per-model bucket aggregation
    rho_map, corr_audit = compute_bucket_correlations(scaled_by_metric, metrics_cfg)
    models_list: list[dict[str, Any]] = []
    for eval_id in sorted(model_records.keys()):
        base = copy.deepcopy(model_records[eval_id])
        buckets, metrics_obs = aggregate_model_buckets(
            eval_id,
            scaled_by_metric,
            norm_raw_by_metric,
            extra_by_model_metric,
            metrics_cfg,
            rho_map,
            bucket_order=bucket_order,
            corr_lambda=corr_lambda,
        )
        base["buckets"] = buckets
        base["metrics"] = metrics_obs
        base["epoch_eci"] = (
            round(float(norm_raw_by_metric["epoch_eci"][eval_id]), 4)
            if eval_id in norm_raw_by_metric.get("epoch_eci", {})
            else None
        )
        models_list.append(base)

    # Stage 5 & 6: Compute default_prior_p35, standardize per-task cost & output tokens on Main cohort,
    # then compute final isomorphic scores & Pareto frontier.
    first_pass = recompute_all(models_list, scoring_cfg["default_weights"], scoring_cfg)
    prior_p35 = (
        next(iter(first_pass.values()))["prior_p35"]
        if first_pass
        else float(scoring_cfg["default_prior_p35"])
    )
    scoring_cfg["default_prior_p35"] = round(float(prior_p35), 4)
    main_ids = {eid for eid, r in first_pass.items() if r["tier"] == "main"}
    compute_task_cost_and_verbosity(models_list, main_ids, scoring_cfg)
    final_scores = recompute_all(models_list, scoring_cfg["default_weights"], scoring_cfg)

    for m in models_list:
        r = final_scores[m["eval_variant_id"]]
        m["tier"] = r["tier"]
        m["rank"] = r["rank"]
        m["is_family_best"] = bool(r["is_family_best"])
        m["composite_score"] = round(r["composite_score"], 2) if r["composite_score"] is not None else None
        m["obs_weighted_mean"] = (
            round(r["obs_weighted_mean"], 2) if r["obs_weighted_mean"] is not None else None
        )
        m["coverage"] = round(r["coverage"], 4)
        m["covered_buckets"] = int(r["covered_buckets"])
        m["shrinkage_alpha"] = round(r["shrinkage_alpha"], 4)
        m["shrinkage_delta"] = round(r["shrinkage_delta"], 2)
        m["value_utility"] = round(r["value_utility"], 2) if r["value_utility"] is not None else None
        m["value_utility_unit"] = (
            round(r["value_utility_unit"], 2) if r.get("value_utility_unit") is not None else None
        )
        m["is_pareto"] = bool(r["is_pareto"])
        m.setdefault("rank_delta_7d", None)
        m.setdefault("rank_delta_30d", None)

    anchors_version = str(anchors_cfg.get("anchors_version", "2026-12-v1"))
    scoring_version = str(sources_cfg.get("scoring_version", SCORING_VERSION))

    if history_dir is not None:
        apply_rank_deltas(models_list, history_dir, snapshot_date, scoring_version, anchors_version)

    # Round-trip drift verification (Stage 7)
    drift_max_abs = verify_roundtrip_drift(models_list, scoring_cfg)
    if drift_max_abs >= float(scoring_cfg["drift_tolerance"]):
        warnings.append(
            f"drift_max_abs={drift_max_abs} exceeds tolerance {scoring_cfg['drift_tolerance']}"
        )

    scoring_defaults = sources_cfg.get("scoring") or {}
    warn_bytes = int(scoring_defaults.get("payload_warn_bytes", 250_000))
    max_bytes = int(scoring_defaults.get("payload_max_bytes", 300_000))

    base_payload: dict[str, Any] = {
        "schema_version": SCHEMA_VERSION,
        "scoring_version": scoring_version,
        "anchors_version": anchors_version,
        "generated_at": gen_at,
        "snapshot_date": snapshot_date,
        "scoring": scoring_cfg,
        "presets": copy.deepcopy(sources_cfg.get("presets") or []),
        "catalog": build_catalog_meta(sources_cfg, anchors_cfg),
        "sources": source_health,
        "stats": {
            "total_models": 0,
            "main_count": 0,
            "preview_count": 0,
            "library_count": 0,
            "archive_count": 0,
            "family_count": 0,
            "pareto_count": 0,
            "payload_bytes": 0,
            "drift_max_abs": drift_max_abs,
        },
        "models": [],
        "pareto_frontier_ids": [],
        "archive_available": False,
    }

    latest_payload, archive_payload, budget_warnings = apply_budget_and_split_archive(
        models_list,
        base_payload=base_payload,
        warn_bytes=warn_bytes,
        max_bytes=max_bytes,
        strict_budget=strict_budget,
    )
    warnings.extend(budget_warnings)

    # Build compact daily history snapshot (SCHEMA.md §4.2)
    history_rows = [
        {
            "id": m["eval_variant_id"],
            "f": m["family_id"],
            "tier": m["tier"],
            "rank": m["rank"],
            "score": m["composite_score"],
            "obs": m["obs_weighted_mean"],
            "cov": m["coverage"],
            "u": m["value_utility"],
            "p": (m.get("pricing") or {}).get("blended_3to1"),
            "tok_s": (m.get("perf") or {}).get("tok_s"),
            "ttft_s": (m.get("perf") or {}).get("ttft_s"),
            "eci": m["epoch_eci"],
            "b": {b: m["buckets"][b]["score"] for b in bucket_order},
        }
        for m in sorted(models_list, key=_model_display_sort_key)
    ]
    history_snapshot = sanitize_json_value(
        {
            "schema_version": SCHEMA_VERSION,
            "snapshot_date": snapshot_date,
            "scoring_version": scoring_version,
            "anchors_version": anchors_version,
            "default_prior_p35": scoring_cfg["default_prior_p35"],
            "rows": history_rows,
        }
    )

    corr_audit["generated_at"] = gen_at
    corr_audit["warnings"] = warnings

    return latest_payload, archive_payload, history_snapshot, corr_audit, warnings
