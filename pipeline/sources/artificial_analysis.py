"""Artificial Analysis adapter: official Free API (if key set) or keyless Next.js RSC stream."""

from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import Any

from ..models import ModelMetaRecord, RawObservation, SourceFetchResult
from .http_utils import (
    extract_rsc_stream,
    fetch_json,
    fetch_text,
    make_client,
    safe_float,
    safe_int,
    source_cache_dir,
    utc_now_iso,
)

SOURCE_ID = "artificial_analysis"
AA_LEADERBOARD_URL = "https://artificialanalysis.ai/leaderboards/models"
AA_API_URL = "https://artificialanalysis.ai/api/v2/data/llms/models"

_VERSION_RE = re.compile(r"Intelligence Index (v\d+(?:\.\d+)*)")

# Curated atomic sub-scores from AA `scores` dict.
# Elo-scale scores stay raw; 0..1 ratios are scaled to 0..100 pct.
_ELO_SCORE_KEYS = {"aa-briefcase", "gdpval-aa-normalized"}
_SUBSCORE_METRICS: dict[str, str] = {
    "aa-briefcase": "aa_briefcase",
    "omniscience-accuracy": "aa_omniscience_accuracy",
    "omniscience-non-hallucination": "aa_omniscience_non_hallucination",
    "terminalbench-4-1": "aa_terminalbench_4_1",
    "terminal-bench-science": "aa_terminal_bench_science",
    "frontiercode-2-0": "aa_frontiercode_2_0",
    "gpqa-diamond": "aa_gpqa_diamond",
    "hle-diamond": "aa_hle_diamond",
    "humanitys-last-exam": "aa_hle",
    "critpt-v2-hard": "aa_critpt_v2_hard",
    "ifbench": "aa_ifbench",
    "mmmu-pro": "aa_mmmu_pro",
    "gdp-pdf": "aa_gdp_pdf",
    "gdpval-aa-normalized": "aa_gdpval_normalized",
    "scicode": "aa_scicode",
}


def _parse_api_models(
    payload: Any,
    fetched_at: str,
    etag: str | None,
) -> SourceFetchResult:
    rows = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(rows, list) or not rows:
        raise ValueError("Unexpected AA API v2 response shape (missing non-empty data list)")

    observations: list[RawObservation] = []
    metadata: list[ModelMetaRecord] = []

    for row in rows:
        if not isinstance(row, dict):
            continue
        name = str(row.get("name") or "").strip()
        if not name:
            continue
        slug = str(row.get("slug") or "").strip() or None
        creator = row.get("model_creator") or {}
        creator_name = str(creator.get("name") or "").strip() or None if isinstance(creator, dict) else None
        evals = row.get("evaluations") or {}
        pricing = row.get("pricing") or {}

        ii = safe_float(evals.get("artificial_analysis_intelligence_index")) if isinstance(evals, dict) else None
        if ii is not None:
            observations.append(
                RawObservation(
                    source_id=SOURCE_ID,
                    metric_id="aa_intelligence_index",
                    raw_model_name=name,
                    raw_score=ii,
                    provider_hint=creator_name,
                    extra={"slug": slug, "via": "official_api_v2"},
                )
            )

        tok_s = safe_float(row.get("median_output_tokens_per_second"))
        ttft = safe_float(row.get("median_time_to_first_token_seconds"))
        p_in = safe_float(pricing.get("price_1m_input_tokens")) if isinstance(pricing, dict) else None
        p_out = safe_float(pricing.get("price_1m_output_tokens")) if isinstance(pricing, dict) else None
        metadata.append(
            ModelMetaRecord(
                source_id=SOURCE_ID,
                raw_model_name=name,
                canonical_id_hint=slug,
                display_name=name,
                provider=creator_name,
                price_input_per_m=p_in if (p_in is not None and p_in >= 0) else None,
                price_output_per_m=p_out if (p_out is not None and p_out >= 0) else None,
                output_speed_tps=tok_s if (tok_s is not None and tok_s > 0) else None,
                ttft_seconds=ttft if (ttft is not None and ttft >= 0) else None,
                extra={"via": "official_api_v2", "slug": slug},
            )
        )

    return SourceFetchResult(
        source_id=SOURCE_ID,
        ok=bool(observations or metadata),
        fetched_at=fetched_at,
        observations=observations,
        metadata=metadata,
        etag_or_commit=etag,
        raw_record_count=len(rows),
    )


def _extract_initial_models(html: str) -> tuple[list[dict[str, Any]], str | None]:
    rsc_text = extract_rsc_stream(html)
    version_match = _VERSION_RE.search(rsc_text) or _VERSION_RE.search(html)
    index_version = version_match.group(1) if version_match else None

    marker = '"initialModels":'
    idx = rsc_text.find(marker)
    if idx == -1:
        raise ValueError('Could not locate "initialModels": in Artificial Analysis RSC payload')
    start = rsc_text.find("[", idx + len(marker))
    if start == -1:
        raise ValueError('Could not locate opening "[" after "initialModels":')
    models, _ = json.JSONDecoder().raw_decode(rsc_text, start)
    if not isinstance(models, list):
        raise ValueError('"initialModels" payload is not a JSON array')
    return models, index_version


def fetch(proxy: str | None = None, cache_dir: Path | None = None) -> SourceFetchResult:
    """Fetch Artificial Analysis Intelligence Index, atomic scores, pricing, and speed."""
    fetched_at = utc_now_iso()
    s_cache = source_cache_dir(cache_dir, SOURCE_ID)

    api_key = (os.environ.get("ARTIFICIAL_ANALYSIS_API_KEY") or os.environ.get("AA_API_KEY") or "").strip()
    api_error: str | None = None

    try:
        with make_client(proxy=proxy, timeout=40.0) as client:
            if api_key:
                try:
                    payload, headers = fetch_json(
                        client,
                        AA_API_URL,
                        headers={"x-api-key": api_key},
                        cache_path=(s_cache / "api_models.json") if s_cache else None,
                    )
                    res = _parse_api_models(payload, fetched_at, headers.get("etag"))
                    if res.ok and res.observations:
                        return res
                except Exception as exc:
                    api_error = f"API v2 fallback to RSC: {exc}"

            html, headers = fetch_text(
                client,
                AA_LEADERBOARD_URL,
                cache_path=(s_cache / "leaderboards_models.html") if s_cache else None,
            )
            models, index_version = _extract_initial_models(html)

        observations: list[RawObservation] = []
        metadata: list[ModelMetaRecord] = []

        for item in models:
            if not isinstance(item, dict):
                continue
            name = str(item.get("name") or "").strip()
            if not name:
                continue
            short_name = str(item.get("shortName") or "").strip() or None
            release = item.get("release") or {}
            slug = str(release.get("slug") or "").strip() or None if isinstance(release, dict) else None
            creator = str(item.get("modelCreatorName") or "").strip() or None
            deprecated = bool(item.get("deprecated", False))
            is_open_weights = item.get("isOpenWeights") if isinstance(item.get("isOpenWeights"), bool) else None
            params_b = safe_float(item.get("parameters"))
            ctx = safe_int(item.get("contextWindowTokens"))
            p_in = safe_float(item.get("price1mInputTokens"))
            p_out = safe_float(item.get("price1mOutputTokens"))
            p_cache = safe_float(item.get("cacheHitPrice"))
            tok_s = safe_float(item.get("outputSpeed"))
            ttft = safe_float(item.get("timeToFirstToken"))
            cost_per_task = safe_float(item.get("intelligenceIndexCostPerTask"))
            time_per_task = safe_float(item.get("intelligenceIndexTimePerTask"))
            ttfat = safe_float(item.get("timeToFirstAnswerToken"))

            base_extra: dict[str, Any] = {
                "slug": slug,
                "short_name": short_name,
                "deprecated": deprecated,
                "is_reasoning": bool(item.get("isReasoning", False)),
                "index_version": index_version,
            }
            if params_b is not None:
                base_extra["parameters_b"] = params_b
            if cost_per_task is not None:
                base_extra["aa_cost_per_task_usd"] = cost_per_task
            if time_per_task is not None:
                base_extra["aa_time_per_task_s"] = time_per_task
            if ttfat is not None:
                base_extra["time_to_first_answer_token_s"] = ttfat

            metadata.append(
                ModelMetaRecord(
                    source_id=SOURCE_ID,
                    raw_model_name=name,
                    canonical_id_hint=slug,
                    display_name=short_name or name,
                    provider=creator,
                    is_open_weight=is_open_weights,
                    context_length=ctx if (ctx is not None and ctx > 0) else None,
                    price_input_per_m=p_in if (p_in is not None and p_in >= 0) else None,
                    price_output_per_m=p_out if (p_out is not None and p_out >= 0) else None,
                    price_cache_read_per_m=p_cache if (p_cache is not None and p_cache >= 0) else None,
                    output_speed_tps=tok_s if (tok_s is not None and tok_s > 0) else None,
                    ttft_seconds=ttft if (ttft is not None and ttft >= 0) else None,
                    extra=base_extra,
                )
            )

            ii = safe_float(item.get("intelligenceIndex"))
            if ii is not None:
                observations.append(
                    RawObservation(
                        source_id=SOURCE_ID,
                        metric_id="aa_intelligence_index",
                        raw_model_name=name,
                        raw_score=ii,
                        provider_hint=creator,
                        extra=dict(base_extra),
                    )
                )

            omni = safe_float(item.get("omniscience"))
            if omni is not None:
                observations.append(
                    RawObservation(
                        source_id=SOURCE_ID,
                        metric_id="aa_omniscience",
                        raw_model_name=name,
                        raw_score=omni,
                        provider_hint=creator,
                        extra={"slug": slug, "short_name": short_name, "deprecated": deprecated},
                    )
                )

            scores = item.get("scores")
            if isinstance(scores, dict):
                for raw_key, metric_id in _SUBSCORE_METRICS.items():
                    val = safe_float(scores.get(raw_key))
                    if val is None:
                        continue
                    if raw_key in _ELO_SCORE_KEYS:
                        scaled = val
                        raw_unit = "elo"
                    elif 0.0 <= val <= 1.0:
                        scaled = val * 100.0
                        raw_unit = "pct"
                    else:
                        scaled = val
                        raw_unit = "raw"
                    observations.append(
                        RawObservation(
                            source_id=SOURCE_ID,
                            metric_id=metric_id,
                            raw_model_name=name,
                            raw_score=scaled,
                            provider_hint=creator,
                            extra={
                                "slug": slug,
                                "aa_score_key": raw_key,
                                "raw_unit": raw_unit,
                                "deprecated": deprecated,
                            },
                        )
                    )

        return SourceFetchResult(
            source_id=SOURCE_ID,
            ok=bool(observations),
            fetched_at=fetched_at,
            upstream_updated_at=f"Intelligence Index {index_version}" if index_version else None,
            observations=observations,
            metadata=metadata,
            error=api_error,
            etag_or_commit=headers.get("etag"),
            raw_record_count=len(models),
        )
    except Exception as exc:
        return SourceFetchResult(
            source_id=SOURCE_ID,
            ok=False,
            fetched_at=fetched_at,
            error=str(exc),
        )
