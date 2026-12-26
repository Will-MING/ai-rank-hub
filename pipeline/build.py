"""End-to-end PrismRank build pipeline CLI.

Orchestrates:
  SOURCE_FETCHERS -> fallback cache merge -> EntityResolver -> optional calibration
  -> scoring engine (Stages 2-7) -> atomic output writes:
     data/latest.json, data/archive.json, data/unmapped.json,
     data/history/YYYY-MM-DD.json, data/history/index.json,
     reports/correlation_audit.json, reports/alias_matches.json
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Any, Callable

from pipeline.calibrate import calibrate_anchors
from pipeline.common import (
    ALIAS_MATCHES_JSON,
    ALIASES_YAML,
    ANCHORS_JSON,
    ARCHIVE_JSON,
    CORRELATION_AUDIT_JSON,
    DATA_DIR,
    HISTORY_DIR,
    HISTORY_INDEX_JSON,
    LATEST_JSON,
    RAW_CACHE_DIR,
    REPORTS_DIR,
    SCHEMA_VERSION,
    SOURCES_YAML,
    UNMAPPED_JSON,
    atomic_write_json,
    is_finite_number,
    load_json,
    load_pipeline_configs,
    load_raw_snapshot,
    reconcile_source_result,
    resolve_proxy,
    save_raw_snapshot,
    utc_now_iso,
    utc_today_str,
)
from pipeline.models import ModelMetaRecord, RawObservation, SourceFetchResult
from pipeline.resolver import EntityResolver, ResolvedEntity
from pipeline.scoring import score_dataset

PRICING_PRIORITY = {"models_dev": 3, "openrouter": 2, "artificial_analysis": 1}
PERF_PRIORITY = {"artificial_analysis": 2, "opencompass": 1}


def _load_source_fetchers() -> dict[str, Callable[[str | None, Path | None], SourceFetchResult]]:
    """Dynamically import SOURCE_FETCHERS from pipeline.sources (owned by sibling engineer)."""
    try:
        from pipeline import sources as sources_pkg  # type: ignore[attr-defined]
    except Exception as exc:
        raise RuntimeError(f"Failed to import pipeline.sources: {exc}") from exc
    fetchers = getattr(sources_pkg, "SOURCE_FETCHERS", None)
    if not isinstance(fetchers, dict):
        raise RuntimeError(
            "pipeline.sources does not export SOURCE_FETCHERS dict yet. "
            "Use --skip-fetch to build from cached snapshots."
        )
    return fetchers


def _empty_model_entry(ent: ResolvedEntity) -> dict[str, Any]:
    return {
        "eval_variant_id": ent.eval_variant_id,
        "checkpoint_id": ent.checkpoint_id,
        "family_id": ent.family_id,
        "display_name": ent.display_name,
        "family_name": ent.family_name,
        "provider": ent.provider,
        "provider_label": ent.provider_label,
        "effort": ent.effort,
        "is_reasoning": ent.effort != "non-thinking",
        "is_open_weights": bool(ent.is_open_weights) if ent.is_open_weights is not None else False,
        "is_domestic": bool(ent.is_domestic),
        "release_date": ent.release_date,
        "context_k": None,
        "params_b": None,
        "active_params_b": None,
        "tier": "library",
        "rank": None,
        "is_family_best": False,
        "composite_score": None,
        "obs_weighted_mean": None,
        "coverage": 0.0,
        "covered_buckets": 0,
        "shrinkage_alpha": 0.75,
        "shrinkage_delta": 0.0,
        "rank_delta_7d": None,
        "rank_delta_30d": None,
        "value_utility": None,
        "value_utility_unit": None,
        "is_pareto": False,
        "pricing": {
            "input": None,
            "output": None,
            "cached": None,
            "blended_3to1": None,
            "is_free_tier": False,
            "source": None,
            "lb_avg_cost": None,
            "tb_avg_cost": None,
            "task_cost_usd": None,
            "task_cost_rel": None,
            "task_cost_n": 0,
            "task_cost_basis": None,
            "out_tokens_k": None,
            "verbosity_rel": None,
            "out_tokens_n": 0,
            "task_costs": {},
            "task_tokens_k": {},
        },
        "perf": {
            "tok_s": None,
            "ttft_s": None,
            "source": None,
        },
        "epoch_eci": None,
        "buckets": {},
        "metrics": {},
        "_pricing_prio": (0, 0, 0),
        "_perf_prio": 0,
        "_has_explicit_open_weight": ent.is_open_weights is not None,
        "_external_ids": dict(ent.external_ids),
        "_reasoning_options": [],
        "_notes": ent.notes,
    }


def _record_task_telemetry(
    model: dict[str, Any],
    source_id: str,
    extra: dict[str, Any] | None,
    *,
    output_speed_tps: float | None = None,
    n_trials: int | None = None,
    metric_id: str | None = None,
) -> None:
    """Attach exact-variant benchmark per-task USD cost and output tokens (in K tokens)."""
    if not extra:
        return
    pricing = model["pricing"]
    tc = pricing.setdefault("task_costs", {})
    tt = pricing.setdefault("task_tokens_k", {})

    def _set_pos(d: dict[str, float], key: str, val: Any, decimals: int = 4, div: float = 1.0) -> None:
        if key in d or not is_finite_number(val):
            return
        num = float(val) / div
        if num > 0.0:
            d[key] = round(num, decimals)

    if source_id == "artificial_analysis":
        _set_pos(tc, "aa", extra.get("aa_cost_per_task_usd"), 4)
        t_s = extra.get("aa_time_per_task_s")
        spd = output_speed_tps or (model.get("perf") or {}).get("tok_s")
        if is_finite_number(t_s) and float(t_s) > 0.0 and is_finite_number(spd) and float(spd) > 0.0:
            _set_pos(tt, "aa_est", float(t_s) * float(spd), 1, div=1000.0)
    elif source_id == "livebench":
        lb_c = extra.get("lb_cost_per_q")
        if lb_c is None:
            lb_c = extra.get("lb_avg_cost")
        _set_pos(tc, "lb", lb_c, 4)
        if pricing["lb_avg_cost"] is None and is_finite_number(lb_c) and float(lb_c) >= 0.0:
            pricing["lb_avg_cost"] = round(float(lb_c), 4)
        lb_tok = extra.get("lb_out_tok_per_q")
        if lb_tok is None:
            lb_tok = extra.get("avg_output_tokens")
        _set_pos(tt, "lb", lb_tok, 1, div=1000.0)
    elif source_id == "terminal_bench":
        tb_c = extra.get("tb_avg_cost")
        _set_pos(tc, "tb", tb_c, 4)
        if pricing["tb_avg_cost"] is None and is_finite_number(tb_c) and float(tb_c) >= 0.0:
            pricing["tb_avg_cost"] = round(float(tb_c), 4)
        tb_tok = extra.get("tb_out_tok_per_trial")
        if tb_tok is None and is_finite_number(extra.get("output_tokens")) and n_trials and n_trials > 0:
            tb_tok = float(extra["output_tokens"]) / float(n_trials)
        _set_pos(tt, "tb", tb_tok, 1, div=1000.0)
    elif source_id == "lmarena":
        _set_pos(tc, "lma_agent", extra.get("agent_cost_per_task_p50_usd"), 4)
        _set_pos(tt, "lma_agent", extra.get("agent_output_tokens_per_task_p50"), 1, div=1000.0)
    elif source_id == "arc_prize":
        if metric_id in (None, "arc_agi_2"):
            _set_pos(tc, "arc2", extra.get("cost_per_task_usd"), 4)
    elif source_id == "opencompass":
        if extra.get("edition") in (None, "benchmark_v3"):
            _set_pos(tt, "oc", extra.get("oc_response_tokens"), 1, div=1000.0)
    elif source_id == "design_arena":
        if metric_id in (None, "design_arena_elo") or extra.get("category") in (None, "website"):
            _set_pos(tc, "da", extra.get("da_avg_cost_usd"), 4)


def _merge_meta_into_model(
    model: dict[str, Any],
    rec: ModelMetaRecord,
    ent: ResolvedEntity,
    *,
    match_specificity: int = 3,
    allow_task_telemetry: bool = True,
    allow_perf: bool = True,
) -> None:
    if model.get("release_date") is None and rec.release_date:
        model["release_date"] = str(rec.release_date)[:10]

    if rec.is_open_weight is not None and not model.get("_has_explicit_open_weight"):
        model["is_open_weights"] = bool(rec.is_open_weight)
        model["_has_explicit_open_weight"] = True

    if rec.is_chinese_provider is True:
        model["is_domestic"] = True

    if is_finite_number(rec.context_length) and float(rec.context_length) > 0:
        ctx_k = round(float(rec.context_length) / 1000.0, 1)
        # Keep integer if exact
        ctx_val: int | float = int(ctx_k) if ctx_k.is_integer() else ctx_k
        if model["context_k"] is None or ctx_val > model["context_k"]:
            model["context_k"] = ctx_val

    params_b = (rec.extra or {}).get("params_b")
    if model["params_b"] is None and is_finite_number(params_b) and float(params_b) > 0:
        model["params_b"] = float(params_b)
    active_b = (rec.extra or {}).get("active_params_b")
    if model["active_params_b"] is None and is_finite_number(active_b) and float(active_b) > 0:
        model["active_params_b"] = float(active_b)

    # External IDs
    if rec.source_id in {"models_dev", "openrouter"}:
        model["_external_ids"].setdefault(rec.source_id, rec.raw_model_name)

    # Reasoning options (models.dev / openrouter)
    if rec.reasoning_options:
        existing_opts = set(model["_reasoning_options"])
        for opt in rec.reasoning_options:
            if opt and opt not in existing_opts:
                model["_reasoning_options"].append(str(opt))
                existing_opts.add(str(opt))

    # Pricing (specificity: exact variant 3 > checkpoint 2 > family 1; commercial > $0; models_dev > OR > AA)
    p_prio = PRICING_PRIORITY.get(rec.source_id, 0)
    if p_prio > 0 and is_finite_number(rec.price_input_per_m) and is_finite_number(rec.price_output_per_m):
        p_in = max(0.0, float(rec.price_input_per_m))
        p_out = max(0.0, float(rec.price_output_per_m))
        blended = (3.0 * p_in + p_out) / 4.0
        has_nonzero = 1 if (p_in > 0.0 or p_out > 0.0) else 0
        cand_prio = (match_specificity, has_nonzero, p_prio)
        prev_prio = model["_pricing_prio"]
        # Use strict > on non-exact fallbacks so sibling checkpoints NEVER clobber exact checkpoint prices
        should_update = (cand_prio > prev_prio) or (match_specificity == 3 and cand_prio == prev_prio)
        if should_update:
            model["_pricing_prio"] = cand_prio
            model["pricing"]["input"] = round(p_in, 4)
            model["pricing"]["output"] = round(p_out, 4)
            model["pricing"]["cached"] = (
                round(max(0.0, float(rec.price_cache_read_per_m)), 4)
                if is_finite_number(rec.price_cache_read_per_m)
                else None
            )
            model["pricing"]["blended_3to1"] = round(blended, 4)
            model["pricing"]["is_free_tier"] = blended == 0.0
            model["pricing"]["source"] = rec.source_id

    # Perf (artificial_analysis > opencompass) — only on exact variant match!
    perf_prio = PERF_PRIORITY.get(rec.source_id, 0) if allow_perf else 0
    if perf_prio > 0 and (
        is_finite_number(rec.output_speed_tps) or is_finite_number(rec.ttft_seconds)
    ):
        if perf_prio >= model["_perf_prio"]:
            model["_perf_prio"] = perf_prio
            if is_finite_number(rec.output_speed_tps) and float(rec.output_speed_tps) > 0:
                model["perf"]["tok_s"] = round(float(rec.output_speed_tps), 2)
            if is_finite_number(rec.ttft_seconds) and float(rec.ttft_seconds) >= 0:
                model["perf"]["ttft_s"] = round(float(rec.ttft_seconds), 2)
            model["perf"]["source"] = rec.source_id

    # Exact-variant benchmark per-task cost & output token telemetry (never broadcast across efforts)
    if allow_task_telemetry:
        _record_task_telemetry(
            model,
            rec.source_id,
            rec.extra,
            output_speed_tps=rec.output_speed_tps,
        )


def _finalize_model_optional_fields(model: dict[str, Any]) -> dict[str, Any]:
    """Strip internal scratch keys and omit empty optional keys per SCHEMA.md §3.6."""
    ext_ids = model.pop("_external_ids", {})
    reasoning_opts = model.pop("_reasoning_options", [])
    notes = model.pop("_notes", None)
    model.pop("_pricing_prio", None)
    model.pop("_perf_prio", None)
    model.pop("_has_explicit_open_weight", None)

    if ext_ids:
        model["external_ids"] = {k: v for k, v in ext_ids.items() if v}
    if reasoning_opts:
        model["reasoning_options"] = reasoning_opts
    if notes:
        model["notes"] = str(notes)
    # Keep pricing payload compact by omitting empty sub-dicts
    pricing = model.get("pricing") or {}
    if not pricing.get("task_costs"):
        pricing.pop("task_costs", None)
    if not pricing.get("task_tokens_k"):
        pricing.pop("task_tokens_k", None)
    return model


def _build_source_health_entry(
    source_id: str,
    src_cfg: dict[str, Any],
    result: SourceFetchResult,
    status: str,
    last_error: str | None,
) -> dict[str, Any]:
    return {
        "id": source_id,
        "name": str(src_cfg.get("name", source_id)),
        "kind": str(src_cfg.get("kind", "benchmark")),
        "tier": str(src_cfg.get("tier", "core")),
        "status": status,
        "homepage_url": str(src_cfg.get("homepage_url", "")),
        "license": str(src_cfg.get("license", "")),
        "attribution": str(src_cfg.get("attribution", "")),
        "last_fetched_at": result.fetched_at if (result.observations or result.metadata or result.ok) else None,
        "source_updated_at": result.upstream_updated_at,
        "record_count": len(result.observations) + len(result.metadata),
        "stale_after_hours": int(src_cfg.get("stale_after_hours", 72)),
        "last_error": last_error,
    }


def _update_history_index(
    history_dir: Path,
    snapshot: dict[str, Any],
    updated_at: str,
) -> dict[str, Any]:
    index_path = history_dir / "index.json"
    existing_entries: dict[str, dict[str, Any]] = {}
    if index_path.exists():
        try:
            old = load_json(index_path)
            for item in old.get("snapshots") or []:
                if isinstance(item, dict) and item.get("date"):
                    existing_entries[str(item["date"])] = item
        except Exception:
            pass

    sdate = snapshot["snapshot_date"]
    rows = snapshot.get("rows") or []
    existing_entries[sdate] = {
        "date": sdate,
        "path": f"data/history/{sdate}.json",
        "scoring_version": snapshot["scoring_version"],
        "anchors_version": snapshot["anchors_version"],
        "main_count": sum(1 for r in rows if r.get("tier") == "main"),
        "model_count": len(rows),
    }

    index_payload = {
        "schema_version": SCHEMA_VERSION,
        "updated_at": updated_at,
        "snapshots": [existing_entries[k] for k in sorted(existing_entries.keys())],
    }
    atomic_write_json(index_path, index_payload, compact=False)
    return index_payload


def run_pipeline(
    *,
    sources_cfg: dict[str, Any],
    aliases_cfg: dict[str, Any],
    anchors_cfg: dict[str, Any],
    source_results: dict[str, SourceFetchResult] | None = None,
    proxy: str | None = None,
    skip_fetch: bool = False,
    do_calibrate: bool = False,
    selected_sources: set[str] | None = None,
    anchors_path: Path = ANCHORS_JSON,
    data_dir: Path = DATA_DIR,
    cache_dir: Path = RAW_CACHE_DIR,
    reports_dir: Path = REPORTS_DIR,
    snapshot_date: str | None = None,
    strict_budget: bool = True,
) -> dict[str, Any]:
    """Execute the full PrismRank pipeline and write all artifacts atomically."""
    gen_at = utc_now_iso()
    sdate = snapshot_date or utc_today_str()
    history_dir = data_dir / "history"
    defaults = sources_cfg.get("defaults") or {}
    max_drop = float(defaults.get("max_record_drop_ratio", 0.20))

    fetchers: dict[str, Callable[[str | None, Path | None], SourceFetchResult]] = {}
    if source_results is None and not skip_fetch:
        fetchers = _load_source_fetchers()

    effective_results: list[SourceFetchResult] = []
    source_health: list[dict[str, Any]] = []

    for source_id, src_cfg in (sources_cfg.get("sources") or {}).items():
        enabled = bool(src_cfg.get("enabled", True))
        stale_hours = float(src_cfg.get("stale_after_hours", 72))
        cached = load_raw_snapshot(source_id, cache_dir)
        fresh: SourceFetchResult | None = None

        if enabled:
            if source_results is not None and source_id in source_results:
                fresh = source_results[source_id]
            elif (
                not skip_fetch
                and (selected_sources is None or source_id in selected_sources)
                and source_id in fetchers
            ):
                try:
                    fresh = fetchers[source_id](proxy, cache_dir)
                except Exception as exc:
                    fresh = SourceFetchResult(
                        source_id=source_id,
                        ok=False,
                        fetched_at=utc_now_iso(),
                        error=f"{type(exc).__name__}: {exc}",
                    )

        eff, status, last_err, should_cache = reconcile_source_result(
            source_id,
            fresh,
            cached,
            max_record_drop_ratio=max_drop,
            stale_after_hours=stale_hours,
            enabled=enabled,
        )
        if should_cache:
            try:
                save_raw_snapshot(eff, cache_dir)
            except Exception as exc:
                print(f"[build] warn: failed saving cache for {source_id}: {exc}", file=sys.stderr)

        effective_results.append(eff)
        source_health.append(_build_source_health_entry(source_id, src_cfg, eff, status, last_err))

    # Stage 1: Entity resolution (dynamic registry from metadata底座 first, never overrides config)
    resolver = EntityResolver(aliases_cfg)
    for res in effective_results:
        if res.source_id in {"models_dev", "openrouter"} and res.metadata:
            resolver.register_dynamic_metadata(res.metadata)

    known_metrics = set((anchors_cfg.get("metrics") or {}).keys())
    model_records: dict[str, dict[str, Any]] = {}
    best_obs: dict[tuple[str, str], tuple[tuple[int, int, int, float], RawObservation]] = {}

    # Align observations (native sources strictly outrank mirrors like OpenRouter embedded snapshots)
    for res in effective_results:
        for obs in res.observations:
            if obs.metric_id not in known_metrics:
                continue
            ent = resolver.resolve(
                obs.raw_model_name,
                source_id=obs.source_id,
                provider_hint=obs.provider_hint,
                metric_id=obs.metric_id,
                extra=obs.extra,
            )
            if ent.excluded:
                continue
            if ent.eval_variant_id not in model_records:
                model_records[ent.eval_variant_id] = _empty_model_entry(ent)

            key = (ent.eval_variant_id, obs.metric_id)
            rank_key = (
                0 if (obs.extra or {}).get("is_mirror") else 1,
                1 if obs.is_official_harness else 0,
                0 if obs.is_provisional else 1,
                int(obs.votes_or_trials or 0),
                float(obs.raw_score) if is_finite_number(obs.raw_score) else -1e18,
            )
            prev = best_obs.get(key)
            if prev is None or rank_key > prev[0]:
                best_obs[key] = (rank_key, obs)

    # Unspecified-effort attribution:
    # Benchmarks that do not tag reasoning effort in model names (LiveBench 2.0, Epoch AI ECI/FM,
    # DesignArena) evaluate flagship reasoning models at their default flagship configuration.
    # Never mix two explicit effort tiers (e.g. medium vs max), never duplicate agnostic runs onto
    # both ::default and an explicit tier, and respect explicit `primary_effort` in aliases.yaml.
    effort_agnostic_sources = {"livebench", "epoch_ai", "design_arena"}
    effort_tier_rank = {"max": 5, "xhigh": 4, "high": 3, "medium": 2, "low": 1}
    explicit_primary_effort: dict[str, str] = {}
    for cp_key, meta in (aliases_cfg.get("entities") or {}).items():
        if isinstance(meta, dict) and meta.get("primary_effort"):
            explicit_primary_effort[str(cp_key).strip()] = str(meta["primary_effort"]).strip().lower()

    obs_by_variant: dict[str, dict[str, tuple[tuple[int, int, int, int, float], RawObservation]]] = {}
    for (eid, mid), item in best_obs.items():
        obs_by_variant.setdefault(eid, {})[mid] = item

    cp_variants: dict[str, list[str]] = {}
    for eid, mrec in model_records.items():
        cp_variants.setdefault(mrec["checkpoint_id"], []).append(eid)

    def _native_source_count(eid: str) -> int:
        return len(
            {
                obs.source_id
                for _, obs in obs_by_variant.get(eid, {}).values()
                if not (obs.extra or {}).get("is_mirror")
            }
        )

    def _native_metric_count(eid: str) -> int:
        return sum(
            1
            for _, obs in obs_by_variant.get(eid, {}).values()
            if not (obs.extra or {}).get("is_mirror")
        )

    shadow_defaults_to_drop: set[str] = set()
    # Track exact relocated target variant for effort-agnostic benchmark metadata (e.g. LiveBench cost/tokens)
    agnostic_target_by_src_cp: dict[tuple[str, str], str] = {}

    for cp_id, eids in cp_variants.items():
        default_eid = f"{cp_id}::default"
        if default_eid not in obs_by_variant:
            continue
        explicit_eids = [
            e for e in eids
            if model_records[e]["effort"] in effort_tier_rank and e in obs_by_variant
        ]
        if not explicit_eids:
            continue

        preferred_effort = explicit_primary_effort.get(cp_id)
        primary_eid = max(
            explicit_eids,
            key=lambda e: (
                1 if (preferred_effort and model_records[e]["effort"] == preferred_effort) else 0,
                _native_source_count(e),
                effort_tier_rank.get(model_records[e]["effort"], 0),
                _native_metric_count(e),
                e,
            ),
        )
        default_obs_map = obs_by_variant[default_eid]

        # Conditional LMArena effort-agnostic attribution:
        # If NO explicit effort variant of this checkpoint has ANY native LMArena observation
        # (meaning LMArena never split effort tiers for this checkpoint, e.g. GLM-5.3-Flash,
        # MiniMax-M4, DeepSeek V4 Pro), treat lmarena::default as effort-agnostic too!
        # Conversely, if LMArena explicitly tagged effort (e.g. Claude Opus 5.6 Medium/High),
        # NEVER merge across effort tiers.
        any_explicit_has_lmarena = any(
            obs.source_id == "lmarena" and not (obs.extra or {}).get("is_mirror")
            for eid in explicit_eids
            for _, obs in obs_by_variant.get(eid, {}).values()
        )
        cp_agnostic_sources = set(effort_agnostic_sources)
        if not any_explicit_has_lmarena:
            cp_agnostic_sources.add("lmarena")

        default_non_agnostic_native = [
            (mid, obs)
            for mid, (_, obs) in default_obs_map.items()
            if obs.source_id not in cp_agnostic_sources and not (obs.extra or {}).get("is_mirror")
        ]
        default_non_agnostic_sources = {obs.source_id for _, obs in default_non_agnostic_native}
        all_agnostic_or_mirror = len(default_non_agnostic_native) == 0

        should_move_agnostic = all_agnostic_or_mirror or (
            _native_source_count(primary_eid) > len(default_non_agnostic_sources)
            and _native_source_count(primary_eid) >= 2
            and _native_metric_count(primary_eid) >= len(default_non_agnostic_native)
        )
        if not should_move_agnostic:
            continue

        for mid in list(default_obs_map.keys()):
            rk, obs = default_obs_map[mid]
            is_agnostic = obs.source_id in cp_agnostic_sources
            is_mirror = bool((obs.extra or {}).get("is_mirror"))
            if is_agnostic:
                if (primary_eid, mid) not in best_obs:
                    best_obs[(primary_eid, mid)] = (rk, obs)
                    obs_by_variant.setdefault(primary_eid, {})[mid] = (rk, obs)
                    agnostic_target_by_src_cp[(obs.source_id, cp_id)] = primary_eid
                # Remove from ::default so effort-agnostic runs are never double-counted
                best_obs.pop((default_eid, mid), None)
                default_obs_map.pop(mid, None)
            elif is_mirror and all_agnostic_or_mirror:
                best_obs.pop((default_eid, mid), None)
                default_obs_map.pop(mid, None)

        if all_agnostic_or_mirror or not default_obs_map:
            shadow_defaults_to_drop.add(default_eid)

    for drop_eid in shadow_defaults_to_drop:
        model_records.pop(drop_eid, None)
        for mid in list(obs_by_variant.get(drop_eid, {}).keys()):
            best_obs.pop((drop_eid, mid), None)

    # Extract per-task cost & token telemetry directly from surviving benchmark observations
    for (eval_id, mid), (_, obs) in best_obs.items():
        if eval_id in model_records and not (obs.extra or {}).get("is_mirror"):
            _record_task_telemetry(
                model_records[eval_id],
                obs.source_id,
                obs.extra,
                n_trials=obs.votes_or_trials,
                metric_id=mid,
            )

    # Align metadata onto observed models only (avoid dumping 10k unused models.dev rows)
    # 1) Static catalog metadata (models_dev / openrouter) cascades to exact variant (3),
    #    ALL checkpoint siblings (2), and family fallback (1) — never blocked by surviving ::default!
    # 2) Benchmark metadata (AA, LB, TB, LMArena, OpenCompass, DesignArena) attaches ONLY to its
    #    exact variant (or the exact relocated agnostic target variant that received its scores) —
    #    preventing both ::default stealing and cross-effort cost leakage!
    cp_to_variants: dict[str, list[str]] = {}
    fam_to_variants: dict[str, list[str]] = {}
    for eid, mrec in model_records.items():
        cp_to_variants.setdefault(mrec["checkpoint_id"], []).append(eid)
        fam_to_variants.setdefault(mrec["family_id"], []).append(eid)

    static_catalog_sources = {"models_dev", "openrouter"}
    for res in effective_results:
        for mmeta in res.metadata:
            ent = resolver.resolve(
                mmeta.raw_model_name,
                source_id=mmeta.source_id,
                provider_hint=mmeta.provider,
                extra=mmeta.extra,
            )
            if ent.excluded:
                continue

            if mmeta.source_id in static_catalog_sources:
                if ent.eval_variant_id in model_records:
                    _merge_meta_into_model(
                        model_records[ent.eval_variant_id],
                        mmeta,
                        ent,
                        match_specificity=3,
                        allow_task_telemetry=False,
                        allow_perf=False,
                    )
                if ent.effort == "default" and ent.checkpoint_id in cp_to_variants:
                    for vid in cp_to_variants[ent.checkpoint_id]:
                        if vid == ent.eval_variant_id:
                            continue
                        _merge_meta_into_model(
                            model_records[vid],
                            mmeta,
                            ent,
                            match_specificity=2,
                            allow_task_telemetry=False,
                            allow_perf=False,
                        )
                if ent.effort == "default" and ent.family_id in fam_to_variants:
                    for vid in fam_to_variants[ent.family_id]:
                        if model_records[vid]["checkpoint_id"] == ent.checkpoint_id:
                            continue
                        _merge_meta_into_model(
                            model_records[vid],
                            mmeta,
                            ent,
                            match_specificity=1,
                            allow_task_telemetry=False,
                            allow_perf=False,
                        )
            else:
                # Benchmark-specific metadata: check relocated agnostic target first!
                target_eid = agnostic_target_by_src_cp.get((mmeta.source_id, ent.checkpoint_id))
                if target_eid and target_eid in model_records and ent.effort == "default":
                    _merge_meta_into_model(
                        model_records[target_eid],
                        mmeta,
                        ent,
                        match_specificity=3,
                        allow_task_telemetry=True,
                        allow_perf=(mmeta.source_id in PERF_PRIORITY),
                    )
                elif ent.eval_variant_id in model_records:
                    _merge_meta_into_model(
                        model_records[ent.eval_variant_id],
                        mmeta,
                        ent,
                        match_specificity=3,
                        allow_task_telemetry=True,
                        allow_perf=True,
                    )
                elif (
                    mmeta.source_id == "artificial_analysis"
                    and ent.effort == "default"
                    and ent.checkpoint_id in cp_to_variants
                ):
                    # Allow AA unit-price fallback to checkpoint siblings WITHOUT leaking AA task cost/perf
                    for vid in cp_to_variants[ent.checkpoint_id]:
                        _merge_meta_into_model(
                            model_records[vid],
                            mmeta,
                            ent,
                            match_specificity=2,
                            allow_task_telemetry=False,
                            allow_perf=False,
                        )

    # Build raw_metric_values & extra CI/ref lookup
    raw_metric_values: dict[str, dict[str, float]] = {}
    extra_by_model_metric: dict[tuple[str, str], dict[str, Any]] = {}
    for (eval_id, mid), (_, obs) in best_obs.items():
        raw_val = float(obs.raw_score)
        if obs.extra.get("raw_is_unit_ratio"):
            raw_val *= 100.0
        raw_metric_values.setdefault(mid, {})[eval_id] = raw_val
        extra_info: dict[str, Any] = {}
        if obs.ci_low is not None and obs.ci_high is not None:
            extra_info["ci"] = [obs.ci_low, obs.ci_high]
        ref = obs.extra.get("ref") or obs.extra.get("url") or obs.extra.get("results_url")
        if isinstance(ref, str) and ref.strip():
            extra_info["ref"] = ref.strip()
        if extra_info:
            extra_by_model_metric[(eval_id, mid)] = extra_info

    # Optional anchor calibration before scoring (always pass sources_cfg so metadata stays synced)
    if do_calibrate:
        anchors_cfg = calibrate_anchors(
            raw_metric_values,
            anchors_cfg,
            sources_cfg=sources_cfg,
            scale_version=f"{sdate[:7]}-v3",
            frozen_date=sdate,
        )
        atomic_write_json(anchors_path, anchors_cfg, compact=False)

    # Finalize optional fields on model records before scoring
    for eval_id in list(model_records.keys()):
        model_records[eval_id] = _finalize_model_optional_fields(model_records[eval_id])

    # Stages 2-7: Score, drift-check, archive split
    latest_payload, archive_payload, history_snapshot, corr_audit, warnings = score_dataset(
        model_records,
        raw_metric_values,
        extra_by_model_metric,
        sources_cfg=sources_cfg,
        anchors_cfg=anchors_cfg,
        source_health=source_health,
        snapshot_date=sdate,
        generated_at=gen_at,
        history_dir=history_dir,
        strict_budget=strict_budget,
    )

    unmapped = resolver.export_unmapped()

    # Atomic writes
    latest_bytes = atomic_write_json(data_dir / "latest.json", latest_payload, compact=True)
    atomic_write_json(data_dir / "archive.json", archive_payload, compact=True)
    atomic_write_json(data_dir / "unmapped.json", unmapped, compact=False)
    atomic_write_json(history_dir / f"{sdate}.json", history_snapshot, compact=True)
    _update_history_index(history_dir, history_snapshot, gen_at)
    atomic_write_json(reports_dir / "correlation_audit.json", corr_audit, compact=False)
    atomic_write_json(reports_dir / "alias_matches.json", resolver.alias_matches, compact=False)

    return {
        "latest_bytes": latest_bytes,
        "latest": latest_payload,
        "archive": archive_payload,
        "unmapped_count": len(unmapped),
        "warnings": warnings,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build PrismRank (ai-rank-hub) data artifacts.")
    parser.add_argument("--proxy", type=str, default=None, help="HTTP proxy URL or 'none' for direct.")
    parser.add_argument("--skip-fetch", action="store_true", help="Reuse cached raw snapshots only.")
    parser.add_argument("--calibrate", action="store_true", help="Recalibrate P20/P95 anchors before scoring.")
    parser.add_argument(
        "--sources",
        type=str,
        default=None,
        help="Comma-separated subset of source_ids to freshly fetch.",
    )
    parser.add_argument("--date", type=str, default=None, help="Override UTC snapshot_date (YYYY-MM-DD).")
    parser.add_argument("--output-dir", type=Path, default=DATA_DIR)
    parser.add_argument("--cache-dir", type=Path, default=RAW_CACHE_DIR)
    parser.add_argument("--reports-dir", type=Path, default=REPORTS_DIR)
    parser.add_argument("--anchors", type=Path, default=ANCHORS_JSON)
    args = parser.parse_args(argv)

    proxy = resolve_proxy(args.proxy)
    selected = (
        {s.strip() for s in args.sources.split(",") if s.strip()}
        if args.sources
        else None
    )
    sources_cfg, aliases_cfg, anchors_cfg = load_pipeline_configs(
        SOURCES_YAML, ALIASES_YAML, args.anchors
    )

    summary = run_pipeline(
        sources_cfg=sources_cfg,
        aliases_cfg=aliases_cfg,
        anchors_cfg=anchors_cfg,
        proxy=proxy,
        skip_fetch=args.skip_fetch,
        do_calibrate=args.calibrate,
        selected_sources=selected,
        anchors_path=args.anchors,
        data_dir=args.output_dir,
        cache_dir=args.cache_dir,
        reports_dir=args.reports_dir,
        snapshot_date=args.date,
    )
    stats = summary["latest"]["stats"]
    print(
        f"[build] done: main={stats['main_count']} preview={stats['preview_count']} "
        f"library={stats['library_count']} archive={stats['archive_count']} "
        f"unmapped={summary['unmapped_count']} bytes={summary['latest_bytes']} "
        f"drift={stats['drift_max_abs']}"
    )
    for w in summary["warnings"]:
        print(f"[build][warn] {w}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
