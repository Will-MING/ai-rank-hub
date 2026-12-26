"""LMArena (lmarena-ai/leaderboard-dataset) adapter via HuggingFace Parquet files."""

from __future__ import annotations

import io
import json
from pathlib import Path
from typing import Any

from ..models import ModelMetaRecord, RawObservation, SourceFetchResult
from .http_utils import fetch_bytes, fetch_json, make_client, safe_float, safe_int, source_cache_dir, utc_now_iso

SOURCE_ID = "lmarena"
HF_META_URL = "https://huggingface.co/api/datasets/lmarena-ai/leaderboard-dataset"
HF_PARQUET_TMPL = (
    "https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset/resolve/main/"
    "{config}/latest-00000-of-00001.parquet"
)

_TEXT_TRACK_METRICS: dict[str, str] = {
    "overall": "lmarena_overall",
    "coding": "lmarena_coding",
    "math": "lmarena_math",
    "chinese": "lmarena_chinese",
}

# (config, category_filter_map, kind)
# kind == "elo" uses `rating`; "agent_score" uses 0~1 `score` (*100 pct);
# "agent_index" uses Elo-scale `index_score`.
# Primary 4 text tracks use `text_style_control` (controls for length/markdown formatting bias);
# raw `text` emits diagnostic `lmarena_overall_raw` and acts as automatic fallback if
# `text_style_control` fails or is missing any text category.
_CONFIG_SPECS: list[tuple[str, dict[str, str], str]] = [
    (
        "text_style_control",
        dict(_TEXT_TRACK_METRICS),
        "elo",
    ),
    (
        "text",
        {
            "overall": "lmarena_overall_raw",
        },
        "elo",
    ),
    (
        "webdev",
        {
            "overall": "lmarena_webdev",
        },
        "elo",
    ),
    (
        "agent",
        {
            "overall": "lmarena_agent_score",
        },
        "agent_score",
    ),
    (
        "agent_capability",
        {
            "overall": "lmarena_agent",
        },
        "agent_index",
    ),
    (
        "agent_task_outcome",
        {
            "overall": "lmarena_agent_task_outcome",
        },
        "agent_index",
    ),
]

_OPEN_LICENSE_KEYWORDS = ("apache", "mit", "llama", "qwen", "gemma", "bsd", "cc-by", "open", "rail")


def _infer_open_weight(license_str: str | None) -> bool | None:
    if not license_str:
        return None
    low = license_str.strip().lower()
    if not low:
        return None
    if "proprietary" in low or "commercial" in low or "closed" in low:
        return False
    if any(kw in low for kw in _OPEN_LICENSE_KEYWORDS):
        return True
    return None


def _read_parquet_rows(parquet_bytes: bytes) -> list[dict[str, Any]]:
    import pyarrow.parquet as pq  # type: ignore[import-untyped]

    table = pq.read_table(io.BytesIO(parquet_bytes))
    return table.to_pylist()


def _dedup_and_filter_latest(
    rows: list[dict[str, Any]],
    category: str,
    score_col: str,
    count_col: str,
) -> tuple[list[dict[str, Any]], str | None, int]:
    """Filter rows to a single category's latest publish_date and deduplicate model_name."""
    cat_rows = [r for r in rows if (r.get("category") or "") == category]
    if not cat_rows:
        return [], None, 0

    dates = [str(r["leaderboard_publish_date"]) for r in cat_rows if r.get("leaderboard_publish_date")]
    latest_date = max(dates) if dates else None
    if latest_date:
        cat_rows = [r for r in cat_rows if str(r.get("leaderboard_publish_date") or "") == latest_date]

    # Deduplicate same model_name (e.g. Qwen3.8-27B appearing twice in text/overall):
    # keep the row with higher (vote/observation count, score).
    best_by_model: dict[str, dict[str, Any]] = {}
    dup_dropped = 0
    for row in cat_rows:
        name = str(row.get("model_name") or "").strip()
        if not name:
            continue
        score = safe_float(row.get(score_col))
        if score is None:
            continue
        cnt = safe_float(row.get(count_col)) or 0.0
        key = name.lower()
        prev = best_by_model.get(key)
        if prev is None:
            best_by_model[key] = row
        else:
            dup_dropped += 1
            prev_cnt = safe_float(prev.get(count_col)) or 0.0
            prev_score = safe_float(prev.get(score_col)) or float("-inf")
            if (cnt, score) > (prev_cnt, prev_score):
                best_by_model[key] = row
    return list(best_by_model.values()), latest_date, dup_dropped


def _parse_lmarena_parquets(
    parquet_bytes_by_config: dict[str, bytes],
    *,
    fetched_at: str,
    sha: str | None = None,
    last_modified: str | None = None,
    config_errors: list[str] | None = None,
) -> SourceFetchResult:
    observations: list[RawObservation] = []
    meta_by_model: dict[str, ModelMetaRecord] = {}
    agent_telemetry_by_model: dict[str, dict[str, float]] = {}
    raw_record_count = 0
    max_publish_date: str | None = None
    errs = list(config_errors or [])
    covered_text_cats: set[str] = set()

    for config, cat_map, kind in _CONFIG_SPECS:
        p_bytes = parquet_bytes_by_config.get(config)
        if not p_bytes:
            continue

        try:
            rows = _read_parquet_rows(p_bytes)
        except Exception as exc:
            errs.append(f"{config}_parse: {exc}")
            continue

        raw_record_count += len(rows)
        if kind == "elo":
            score_col, ci_lo_col, ci_hi_col, count_col = (
                "rating",
                "rating_lower",
                "rating_upper",
                "vote_count",
            )
        elif kind == "agent_score":
            score_col, ci_lo_col, ci_hi_col, count_col = (
                "score",
                "score_ci_lower",
                "score_ci_upper",
                "observation_count",
            )
        else:
            score_col, ci_lo_col, ci_hi_col, count_col = (
                "index_score",
                "index_score_ci_lower",
                "index_score_ci_upper",
                "session_count",
            )

        effective_cat_map = dict(cat_map)
        fallback_cats: set[str] = set()
        if config == "text":
            effective_cat_map = {}
            for t_cat, t_metric in _TEXT_TRACK_METRICS.items():
                if t_cat not in covered_text_cats:
                    effective_cat_map[t_cat] = t_metric
                    fallback_cats.add(t_cat)
            if "overall" in covered_text_cats:
                effective_cat_map["overall"] = "lmarena_overall_raw"

        for cat, metric_id in effective_cat_map.items():
            kept, latest_date, dup_dropped = _dedup_and_filter_latest(rows, cat, score_col, count_col)
            if config == "text_style_control" and kept:
                covered_text_cats.add(cat)
            if latest_date and (max_publish_date is None or latest_date > max_publish_date):
                max_publish_date = latest_date

            for row in kept:
                model_name = str(row.get("model_name") or "").strip()
                org = str(row.get("organization") or "").strip() or None
                lic = str(row.get("license") or "").strip() or None
                raw_val = safe_float(row.get(score_col))
                if not model_name or raw_val is None:
                    continue

                mkey = model_name.lower()
                cost_p50 = safe_float(row.get("cost_per_task_p50"))
                out_tok_p50 = safe_float(row.get("output_tokens_per_task_p50"))

                # ALWAYS save agent cost/output-token p50 telemetry into metadata & lookup BEFORE
                # filtering signed negative `agent_score` rows!
                if kind == "agent_score" or cost_p50 is not None or out_tok_p50 is not None:
                    meta = meta_by_model.get(mkey)
                    if meta is None:
                        meta = ModelMetaRecord(
                            source_id=SOURCE_ID,
                            raw_model_name=model_name,
                            provider=org,
                            is_open_weight=_infer_open_weight(lic),
                            extra={"license": lic} if lic else {},
                        )
                        meta_by_model[mkey] = meta
                    tel = agent_telemetry_by_model.setdefault(mkey, {})
                    if cost_p50 is not None:
                        meta.extra["agent_cost_per_task_p50_usd"] = cost_p50
                        tel["agent_cost_per_task_p50_usd"] = cost_p50
                    if out_tok_p50 is not None:
                        meta.extra["agent_output_tokens_per_task_p50"] = out_tok_p50
                        tel["agent_output_tokens_per_task_p50"] = out_tok_p50

                ci_low = safe_float(row.get(ci_lo_col))
                ci_high = safe_float(row.get(ci_hi_col))
                scale_factor = 100.0 if kind == "agent_score" and 0.0 <= raw_val <= 1.0 else 1.0
                score_val = raw_val * scale_factor
                if kind == "agent_score" and scale_factor == 100.0:
                    ci_low = ci_low * 100.0 if ci_low is not None else None
                    ci_high = ci_high * 100.0 if ci_high is not None else None
                elif kind in ("elo", "agent_index") and score_val < 500.0:
                    continue

                if kind == "agent_score" and not (0.0 <= score_val <= 100.5):
                    continue

                extra: dict[str, Any] = {
                    "lmarena_config": config,
                    "category": cat,
                    "score_kind": kind,
                    "license": lic,
                }
                if config == "text_style_control":
                    extra["style_control"] = True
                elif config == "text":
                    extra["style_control"] = False
                    if cat in fallback_cats:
                        extra["style_control_fallback"] = True
                if row.get("rank") is not None:
                    extra["rank"] = safe_int(row.get("rank"))
                if dup_dropped:
                    extra["category_duplicates_dropped"] = dup_dropped

                if cost_p50 is not None:
                    extra["agent_cost_per_task_p50_usd"] = cost_p50
                if out_tok_p50 is not None:
                    extra["agent_output_tokens_per_task_p50"] = out_tok_p50

                observations.append(
                    RawObservation(
                        source_id=SOURCE_ID,
                        metric_id=metric_id,
                        raw_model_name=model_name,
                        raw_score=score_val,
                        ci_low=ci_low,
                        ci_high=ci_high,
                        votes_or_trials=safe_int(row.get(count_col)),
                        provider_hint=org,
                        upstream_updated_at=latest_date,
                        extra=extra,
                    )
                )

                meta = meta_by_model.get(mkey)
                if meta is None:
                    meta = ModelMetaRecord(
                        source_id=SOURCE_ID,
                        raw_model_name=model_name,
                        provider=org,
                        is_open_weight=_infer_open_weight(lic),
                        extra={"license": lic} if lic else {},
                    )
                    meta_by_model[mkey] = meta
                if cost_p50 is not None:
                    meta.extra["agent_cost_per_task_p50_usd"] = cost_p50
                if out_tok_p50 is not None:
                    meta.extra["agent_output_tokens_per_task_p50"] = out_tok_p50

    # Attach agent cost/token telemetry onto all matching `lmarena_agent` (agent_capability)
    # observations and metadata records regardless of parquet iteration order.
    for obs in observations:
        if obs.metric_id == "lmarena_agent":
            tel = agent_telemetry_by_model.get(obs.raw_model_name.strip().lower())
            if tel:
                if "agent_cost_per_task_p50_usd" in tel:
                    obs.extra["agent_cost_per_task_p50_usd"] = tel["agent_cost_per_task_p50_usd"]
                if "agent_output_tokens_per_task_p50" in tel:
                    obs.extra["agent_output_tokens_per_task_p50"] = tel["agent_output_tokens_per_task_p50"]

    for mkey, tel in agent_telemetry_by_model.items():
        meta = meta_by_model.get(mkey)
        if meta is not None:
            if "agent_cost_per_task_p50_usd" in tel:
                meta.extra["agent_cost_per_task_p50_usd"] = tel["agent_cost_per_task_p50_usd"]
            if "agent_output_tokens_per_task_p50" in tel:
                meta.extra["agent_output_tokens_per_task_p50"] = tel["agent_output_tokens_per_task_p50"]

    if not observations:
        err = "; ".join(errs) if errs else "No LMArena observations parsed"
        return SourceFetchResult(
            source_id=SOURCE_ID,
            ok=False,
            fetched_at=fetched_at,
            upstream_updated_at=max_publish_date or last_modified,
            etag_or_commit=sha,
            raw_record_count=raw_record_count,
            error=err,
        )

    return SourceFetchResult(
        source_id=SOURCE_ID,
        ok=True,
        fetched_at=fetched_at,
        upstream_updated_at=max_publish_date or last_modified,
        observations=observations,
        metadata=list(meta_by_model.values()),
        error="; ".join(errs) if errs else None,
        etag_or_commit=sha,
        raw_record_count=raw_record_count,
    )


def parse_from_cache(
    cache_dir: Path,
    *,
    fetched_at: str | None = None,
) -> SourceFetchResult:
    """Re-parse LMArena leaderboards from locally cached Parquet files without network calls."""
    ts = fetched_at or utc_now_iso()
    s_cache = cache_dir / SOURCE_ID if (cache_dir / SOURCE_ID).is_dir() else cache_dir
    sha: str | None = None
    last_modified: str | None = None
    hf_meta_path = s_cache / "hf_meta.json"
    if hf_meta_path.exists():
        try:
            hf_meta = json.loads(hf_meta_path.read_text(encoding="utf-8"))
            if isinstance(hf_meta, dict):
                sha = str(hf_meta.get("sha")) if hf_meta.get("sha") else None
                last_modified = str(hf_meta.get("lastModified")) if hf_meta.get("lastModified") else None
        except Exception:
            pass

    parquet_bytes: dict[str, bytes] = {}
    errors: list[str] = []
    for config, _, _ in _CONFIG_SPECS:
        p = s_cache / f"{config}_latest.parquet"
        if p.exists():
            parquet_bytes[config] = p.read_bytes()
        else:
            errors.append(f"{config}: missing cache file {p}")
    return _parse_lmarena_parquets(
        parquet_bytes,
        fetched_at=ts,
        sha=sha,
        last_modified=last_modified,
        config_errors=errors,
    )


def fetch(proxy: str | None = None, cache_dir: Path | None = None) -> SourceFetchResult:
    """Fetch LMArena leaderboards directly from HuggingFace Parquet snapshots."""
    fetched_at = utc_now_iso()
    s_cache = source_cache_dir(cache_dir, SOURCE_ID)

    try:
        import pyarrow.parquet  # type: ignore[import-untyped]  # noqa: F401

        has_pyarrow = True
    except ImportError:
        has_pyarrow = False

    try:
        sha: str | None = None
        last_modified: str | None = None
        downloaded_bytes: dict[str, int] = {}
        parquet_bytes_by_config: dict[str, bytes] = {}
        config_errors: list[str] = []

        with make_client(proxy=proxy, timeout=60.0) as client:
            try:
                hf_meta, _ = fetch_json(
                    client,
                    HF_META_URL,
                    cache_path=(s_cache / "hf_meta.json") if s_cache else None,
                )
                if isinstance(hf_meta, dict):
                    sha = str(hf_meta.get("sha")) if hf_meta.get("sha") else None
                    last_modified = str(hf_meta.get("lastModified")) if hf_meta.get("lastModified") else None
            except Exception as exc:
                config_errors.append(f"hf_meta: {exc}")

            for config, _, _ in _CONFIG_SPECS:
                url = HF_PARQUET_TMPL.format(config=config)
                cache_path = (s_cache / f"{config}_latest.parquet") if s_cache else None
                try:
                    p_bytes, _ = fetch_bytes(client, url, cache_path=cache_path)
                    downloaded_bytes[config] = len(p_bytes)
                    parquet_bytes_by_config[config] = p_bytes
                except Exception as exc:
                    config_errors.append(f"{config}: {exc}")
                    continue

        if not has_pyarrow:
            dl_summary = ", ".join(f"{k}={v}B" for k, v in downloaded_bytes.items())
            return SourceFetchResult(
                source_id=SOURCE_ID,
                ok=False,
                fetched_at=fetched_at,
                upstream_updated_at=last_modified,
                etag_or_commit=sha,
                error=(
                    f"pyarrow not installed; Parquet files downloaded ({dl_summary or 'none'}). "
                    "Install pyarrow to parse LMArena snapshots."
                ),
            )

        return _parse_lmarena_parquets(
            parquet_bytes_by_config,
            fetched_at=fetched_at,
            sha=sha,
            last_modified=last_modified,
            config_errors=config_errors,
        )
    except Exception as exc:
        return SourceFetchResult(
            source_id=SOURCE_ID,
            ok=False,
            fetched_at=fetched_at,
            error=str(exc),
        )
