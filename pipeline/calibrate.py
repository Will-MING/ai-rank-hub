"""Dual-anchor calibration script (P20 -> 40, P95 -> 85).

Reads the most recent cached observations (or an already aligned mapping),
computes frozen 40/85 dual anchors per metric in transformed space, and writes
config/anchors.json with scale_version, anchors_version, frozen_at, and anchor_models.
"""

from __future__ import annotations

import argparse
import copy
from pathlib import Path
from typing import Any

from pipeline.common import (
    ALIASES_YAML,
    ANCHORS_JSON,
    RAW_CACHE_DIR,
    SOURCE_IDS,
    atomic_write_json,
    load_json,
    load_raw_snapshot,
    load_yaml,
    utc_today_str,
)
from pipeline.resolver import EntityResolver
from pipeline.scoring import is_valid_raw_score, percentile_type7, transform_value


def calibrate_anchors(
    raw_metric_values: dict[str, dict[str, float]],
    anchors_cfg: dict[str, Any],
    *,
    low_pct: float = 20.0,
    high_pct: float = 95.0,
    min_samples: int = 10,
    scale_version: str | None = None,
    frozen_date: str | None = None,
) -> dict[str, Any]:
    """Compute P20/P95 dual anchors in transformed space for metrics with sufficient samples."""
    updated = copy.deepcopy(anchors_cfg)
    today = frozen_date or utc_today_str()
    ver = scale_version or str(updated.get("scale_version") or updated.get("anchors_version") or f"{today[:7]}-v1")
    updated["scale_version"] = ver
    updated["anchors_version"] = ver
    updated["frozen_at"] = today

    anchor_model_ids: set[str] = set()
    calibrated_count = 0

    for mid, mcfg in (updated.get("metrics") or {}).items():
        obs_map = raw_metric_values.get(mid, {})
        unit = str(mcfg.get("unit", "pct"))
        transform = str(mcfg.get("transform", "identity"))
        higher_is_better = bool(mcfg.get("higher_is_better", True))

        phi_vals: list[float] = []
        valid_ids: list[str] = []
        for model_id, raw_val in sorted(obs_map.items()):
            if not is_valid_raw_score(raw_val, unit, metric_id=mid):
                continue
            phi_vals.append(transform_value(float(raw_val), transform, higher_is_better))
            valid_ids.append(model_id)

        n = len(phi_vals)
        if n < min_samples:
            mcfg["mode"] = "robust_z_fallback"
            mcfg["anchor_40"] = None
            mcfg["anchor_85"] = None
            mcfg["anchor_ref_40"] = f"insufficient_samples (n={n} < {min_samples})"
            mcfg["anchor_ref_85"] = f"insufficient_samples (n={n} < {min_samples})"
            continue

        a40 = percentile_type7(phi_vals, low_pct / 100.0)
        a85 = percentile_type7(phi_vals, high_pct / 100.0)
        if a85 <= a40 + 1e-6:
            mcfg["mode"] = "robust_z_fallback"
            mcfg["anchor_40"] = None
            mcfg["anchor_85"] = None
            mcfg["anchor_ref_40"] = f"degenerate_spread (n={n})"
            mcfg["anchor_ref_85"] = f"degenerate_spread (n={n})"
            continue

        mcfg["mode"] = "dual_anchor"
        mcfg["anchor_40"] = round(a40, 4)
        mcfg["anchor_85"] = round(a85, 4)
        mcfg["anchor_ref_40"] = f"P{low_pct:g} frozen calibration (n={n})"
        mcfg["anchor_ref_85"] = f"P{high_pct:g} frozen calibration (n={n})"
        anchor_model_ids.update(valid_ids)
        calibrated_count += 1

    updated["anchor_models"] = sorted(anchor_model_ids)
    updated["calibrated"] = calibrated_count > 0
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
    best: dict[tuple[str, str], tuple[tuple[int, int, int, float], float]] = {}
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
    parser.add_argument("--aliases", type=Path, default=ALIASES_YAML)
    parser.add_argument("--anchors", type=Path, default=ANCHORS_JSON)
    parser.add_argument("--output", type=Path, default=ANCHORS_JSON)
    parser.add_argument("--low-pct", type=float, default=20.0)
    parser.add_argument("--high-pct", type=float, default=95.0)
    parser.add_argument("--min-samples", type=int, default=10)
    parser.add_argument("--scale-version", type=str, default=None)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)

    aliases_cfg = load_yaml(args.aliases)
    anchors_cfg = load_json(args.anchors)
    known_metrics = set((anchors_cfg.get("metrics") or {}).keys())

    by_metric = _collect_cached_observations(args.cache_dir, aliases_cfg, known_metrics)
    updated = calibrate_anchors(
        by_metric,
        anchors_cfg,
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
        f"scale_version={updated['scale_version']}"
    )
    if not args.dry_run:
        atomic_write_json(args.output, updated, compact=False)
        print(f"[calibrate] wrote {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
