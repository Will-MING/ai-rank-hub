"""DesignArena adapter filtering anonymous codenames across model categories."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from ..models import ModelMetaRecord, RawObservation, SourceFetchResult
from .http_utils import fetch_json, make_client, safe_float, safe_int, source_cache_dir, utc_now_iso

SOURCE_ID = "design_arena"
DA_API_TMPL = "https://www.designarena.ai/api/leaderboard?arenaType=models&category={category}"

# `website` maps to core/optional SCHEMA.md metric `design_arena_elo`.
# Skip `music` (0 rows upstream).
_CATEGORIES: list[tuple[str, str]] = [
    ("website", "design_arena_elo"),
    ("gamedev", "design_arena_gamedev"),
    ("3d", "design_arena_3d"),
    ("uicomponent", "design_arena_uicomponent"),
    ("dataviz", "design_arena_dataviz"),
    ("svg", "design_arena_svg"),
]

_KNOWN_ANONYMOUS = {
    "ohio",
    "arbela",
    "idaho",
    "california",
    "washington",
    "hampshire",
    "colorado",
    "cortado",
    "grogu",
    "snowhare",
    "yoda",
    "evergreen",
    "coconut",
    "notebook",
    "radon",
    "riftrunner",
    "deepocto",
    "inkling",
    "deepmolt",
    "lavender",
    "galapagos",
    "candycane",
    "mumble",
    "rockhopper",
    "macaroni",
    "flint",
    "honeycomb",
}
_SINGLE_WORD_ALPHA_RE = re.compile(r"^[a-z]+$")


def _is_anonymous_codename(model_id: str) -> bool:
    low = model_id.strip().lower()
    if not low:
        return True
    if low in _KNOWN_ANONYMOUS:
        return True
    # Every real public LLM identifier contains a digit or hyphen (e.g. gpt-6.3, kimi-k3, o3);
    # DesignArena anonymous test codenames are single lowercase words (states, foods, etc.).
    return bool(_SINGLE_WORD_ALPHA_RE.fullmatch(low))


def fetch(proxy: str | None = None, cache_dir: Path | None = None) -> SourceFetchResult:
    """Fetch DesignArena Elo leaderboards while filtering anonymous codenames."""
    fetched_at = utc_now_iso()
    s_cache = source_cache_dir(cache_dir, SOURCE_ID)

    try:
        observations: list[RawObservation] = []
        meta_by_id: dict[str, ModelMetaRecord] = {}
        raw_count = 0
        latest_update: str | None = None
        errors: list[str] = []
        website_ok = False

        with make_client(proxy=proxy, timeout=30.0) as client:
            for category, metric_id in _CATEGORIES:
                url = DA_API_TMPL.format(category=category)
                try:
                    payload, _ = fetch_json(
                        client,
                        url,
                        cache_path=(s_cache / f"models_{category}.json") if s_cache else None,
                    )
                except Exception as exc:
                    errors.append(f"{category}: {exc}")
                    continue

                if not isinstance(payload, dict):
                    errors.append(f"{category}: unexpected payload type")
                    continue

                meta = payload.get("metadata") or {}
                if isinstance(meta, dict):
                    upd = str(meta.get("lastUpdateTime") or "").strip() or None
                    if upd and (latest_update is None or upd > latest_update):
                        latest_update = upd

                rows = payload.get("data") or []
                if not isinstance(rows, list):
                    continue
                raw_count += len(rows)
                if category == "website" and rows:
                    website_ok = True

                for row in rows:
                    if not isinstance(row, dict):
                        continue
                    model_id = str(row.get("modelId") or "").strip()
                    if not model_id or _is_anonymous_codename(model_id):
                        continue
                    elo = safe_float(row.get("elo"))
                    if elo is None or elo < 500.0:
                        continue

                    std_err = safe_float(row.get("btStdErr"))
                    ci_low = elo - 1.96 * std_err if (std_err is not None and std_err >= 0) else None
                    ci_high = elo + 1.96 * std_err if (std_err is not None and std_err >= 0) else None
                    battles = safe_int(row.get("battles"))
                    avg_cost = safe_float(row.get("avgCostUsd"))
                    avg_time_ms = safe_float(row.get("avgGenerationTimeMs"))
                    win_rate = safe_float(row.get("winRate"))

                    extra: dict[str, Any] = {
                        "arena_type": "models",
                        "category": category,
                        "wins": safe_int(row.get("wins")),
                        "losses": safe_int(row.get("losses")),
                        "win_rate": win_rate,
                        "bt_std_err": std_err,
                    }
                    if avg_cost is not None:
                        extra["da_avg_cost_usd"] = avg_cost
                    if avg_time_ms is not None:
                        extra["da_avg_gen_time_ms"] = avg_time_ms

                    observations.append(
                        RawObservation(
                            source_id=SOURCE_ID,
                            metric_id=metric_id,
                            raw_model_name=model_id,
                            raw_score=elo,
                            ci_low=ci_low,
                            ci_high=ci_high,
                            votes_or_trials=battles,
                            upstream_updated_at=latest_update,
                            extra=extra,
                        )
                    )

                    rec = meta_by_id.get(model_id)
                    if rec is None:
                        rec = ModelMetaRecord(
                            source_id=SOURCE_ID,
                            raw_model_name=model_id,
                            canonical_id_hint=model_id,
                            extra={"categories": [category]},
                        )
                        meta_by_id[model_id] = rec
                    else:
                        cats = rec.extra.setdefault("categories", [])
                        if category not in cats:
                            cats.append(category)

                    if category == "website" or "da_avg_cost_usd" not in rec.extra:
                        if avg_cost is not None:
                            rec.extra["da_avg_cost_usd"] = avg_cost
                    if category == "website" or "da_avg_gen_time_ms" not in rec.extra:
                        if avg_time_ms is not None:
                            rec.extra["da_avg_gen_time_ms"] = avg_time_ms

        if not observations:
            return SourceFetchResult(
                source_id=SOURCE_ID,
                ok=False,
                fetched_at=fetched_at,
                upstream_updated_at=latest_update,
                raw_record_count=raw_count,
                error="; ".join(errors) if errors else "No DesignArena observations parsed",
            )

        err_msg = "; ".join(errors) if (errors and not website_ok) else ("; ".join(errors) if errors else None)
        return SourceFetchResult(
            source_id=SOURCE_ID,
            ok=True,
            fetched_at=fetched_at,
            upstream_updated_at=latest_update,
            observations=observations,
            metadata=list(meta_by_id.values()),
            error=err_msg,
            etag_or_commit=latest_update,
            raw_record_count=raw_count,
        )
    except Exception as exc:
        return SourceFetchResult(
            source_id=SOURCE_ID,
            ok=False,
            fetched_at=fetched_at,
            error=str(exc),
        )
