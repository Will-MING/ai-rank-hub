"""ARC Prize adapter (ARC-AGI v2 & v3) with strict Provider Adapter filtering."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from ..models import ModelMetaRecord, RawObservation, SourceFetchResult
from .http_utils import fetch_json, make_client, safe_float, source_cache_dir, utc_now_iso

SOURCE_ID = "arc_prize"
ARC_V2_URL = "https://arcprize.org/media/data/leaderboard/v2.json"
ARC_V3_URL = "https://arcprize.org/media/data/leaderboard/v3.json"


def _is_provider_adapter(entry: dict[str, Any]) -> bool:
    model_id = str(entry.get("modelId") or "").lower()
    display_name = str(entry.get("modelDisplayName") or "").lower()
    return "-provider-adapter" in model_id or "provider adapter" in display_name


def _parse_version(
    payload: dict[str, Any],
    *,
    version: str,
    metric_id: str,
    dataset_id: str,
    allowed_types: set[str],
) -> tuple[list[RawObservation], list[ModelMetaRecord], int, str | None]:
    evals = payload.get("evaluations") or []
    if not isinstance(evals, list):
        return [], [], 0, None

    generated_at = str(payload.get("generatedAt") or "").strip() or None
    observations: list[RawObservation] = []
    metadata: list[ModelMetaRecord] = []

    for entry in evals:
        if not isinstance(entry, dict):
            continue
        if entry.get("datasetId") != dataset_id:
            continue
        if entry.get("display") is not True:
            continue
        if _is_provider_adapter(entry):
            continue
        if version == "v2" and str(entry.get("providerId") or "") == "Human":
            continue
        model_type = str(entry.get("modelType") or "").strip()
        if model_type not in allowed_types:
            continue

        model_id = str(entry.get("modelId") or "").strip()
        display_name = str(entry.get("modelDisplayName") or "").strip() or model_id
        if not model_id:
            continue

        score = safe_float(entry.get("score"))
        if score is None:
            continue
        pct_score = score * 100.0 if 0.0 <= score <= 1.0 else score
        if not (0.0 <= pct_score <= 100.5):
            continue

        provider_name = str(entry.get("providerDisplayName") or entry.get("providerId") or "").strip() or None
        release_date = str(entry.get("modelReleaseDate") or "").strip() or None

        # Crucial contract distinction: v2 uses `costPerTask`, v3 uses total `cost`.
        cost_per_task = safe_float(entry.get("costPerTask")) if version == "v2" else None
        total_cost = safe_float(entry.get("cost")) if version == "v3" else None

        extra: dict[str, Any] = {
            "arc_version": version,
            "model_id": model_id,
            "model_group": entry.get("modelGroup"),
            "model_type": model_type,
            "dataset_id": dataset_id,
            "results_url": entry.get("resultsUrl"),
        }
        if cost_per_task is not None:
            extra["cost_per_task_usd"] = cost_per_task
        if total_cost is not None:
            extra["total_cost_usd"] = total_cost

        observations.append(
            RawObservation(
                source_id=SOURCE_ID,
                metric_id=metric_id,
                raw_model_name=display_name,
                raw_score=pct_score,
                provider_hint=provider_name,
                upstream_updated_at=generated_at,
                extra=extra,
            )
        )
        metadata.append(
            ModelMetaRecord(
                source_id=SOURCE_ID,
                raw_model_name=display_name,
                canonical_id_hint=model_id,
                display_name=display_name,
                provider=provider_name,
                release_date=release_date,
                extra=extra,
            )
        )

    return observations, metadata, len(evals), generated_at


def fetch(proxy: str | None = None, cache_dir: Path | None = None) -> SourceFetchResult:
    """Fetch ARC-AGI v2 and v3 leaderboards, strictly excluding Provider Adapter rows."""
    fetched_at = utc_now_iso()
    s_cache = source_cache_dir(cache_dir, SOURCE_ID)

    try:
        observations: list[RawObservation] = []
        metadata: list[ModelMetaRecord] = []
        raw_count = 0
        latest_gen: str | None = None
        errors: list[str] = []

        with make_client(proxy=proxy, timeout=30.0) as client:
            specs = [
                ("v2", ARC_V2_URL, "arc_agi_2", "v2_Semi_Private", {"CoT", "Base LLM", "Diffusion"}),
                ("v3", ARC_V3_URL, "arc_agi_3", "v3_Semi_Private", {"CoT", "Diffusion"}),
            ]
            for ver, url, metric_id, dataset_id, allowed_types in specs:
                try:
                    payload, _ = fetch_json(
                        client,
                        url,
                        cache_path=(s_cache / f"{ver}.json") if s_cache else None,
                    )
                    if not isinstance(payload, dict):
                        errors.append(f"{ver}: unexpected payload type")
                        continue
                    obs, metas, cnt, gen_at = _parse_version(
                        payload,
                        version=ver,
                        metric_id=metric_id,
                        dataset_id=dataset_id,
                        allowed_types=allowed_types,
                    )
                    observations.extend(obs)
                    metadata.extend(metas)
                    raw_count += cnt
                    if gen_at and (latest_gen is None or gen_at > latest_gen):
                        latest_gen = gen_at
                except Exception as exc:
                    errors.append(f"{ver}: {exc}")

        if not observations:
            return SourceFetchResult(
                source_id=SOURCE_ID,
                ok=False,
                fetched_at=fetched_at,
                upstream_updated_at=latest_gen,
                raw_record_count=raw_count,
                error="; ".join(errors) if errors else "No ARC Prize observations after filtering",
            )

        return SourceFetchResult(
            source_id=SOURCE_ID,
            ok=True,
            fetched_at=fetched_at,
            upstream_updated_at=latest_gen,
            observations=observations,
            metadata=metadata,
            error="; ".join(errors) if errors else None,
            etag_or_commit=latest_gen,
            raw_record_count=raw_count,
        )
    except Exception as exc:
        return SourceFetchResult(
            source_id=SOURCE_ID,
            ok=False,
            fetched_at=fetched_at,
            error=str(exc),
        )
