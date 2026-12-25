"""OpenCompass (司南) adapter handling forced-gzip CDN responses and CNY pricing isolation."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from ..models import ModelMetaRecord, RawObservation, SourceFetchResult
from .http_utils import fetch_json, make_client, safe_float, source_cache_dir, utc_now_iso

SOURCE_ID = "opencompass"
BENCHMARK_URL = "https://cdn.opencompass.org.cn/assets/lm/data-lm-ability_benchmark.json"
OFFICIAL_FULL_URL = "https://cdn.opencompass.org.cn/assets/lm/data-lm-ability_official_full.json"

# Reference FX rate documented in SOURCE_CONTRACTS.md (checked against GPT-6.3 Astra & Claude Opus 5.6).
_CNY_PER_USD_REF = 6.77
_DATE_RE = re.compile(r"(20\d{2}[-/]\d{2}[-/]\d{2})")


def _normalize_date(value: Any) -> str | None:
    if not value:
        return None
    s = str(value).strip()
    m = _DATE_RE.search(s)
    if not m:
        return None
    return m.group(1).replace("/", "-")


def _parse_open_source(value: Any) -> bool | None:
    if not isinstance(value, str):
        return None
    upper = value.strip().upper()
    if upper == "YES":
        return True
    if upper == "NO":
        return False
    return None


def _build_meta_record(key: str, mb: dict[str, Any], release_date: str | None, edition: str) -> ModelMetaRecord:
    model_name = str(mb.get("model") or key).strip()
    org = str(mb.get("org") or "").strip() or None
    speed = safe_float(mb.get("inferenceSpeed"))
    api_price_cny = safe_float(mb.get("apiPrice"))
    is_cn = mb.get("is_cn") if isinstance(mb.get("is_cn"), bool) else None
    is_open = _parse_open_source(mb.get("open_source"))
    eval_date = _normalize_date(mb.get("date"))
    update_date = _normalize_date(mb.get("update_date"))

    extra: dict[str, Any] = {
        "key": key,
        "edition": edition,
        "country": mb.get("country"),
        "para_num": mb.get("para_num"),
        "eval_date": eval_date,
        "update_date": update_date,
        "model_link": mb.get("model_link"),
    }
    if api_price_cny is not None:
        # Never overwrite USD primary pricing; store CNY and labeled FX reference estimate in extra only.
        extra["api_price_cny_output_per_m"] = api_price_cny
        extra["api_price_usd_est_output_per_m"] = round(api_price_cny / _CNY_PER_USD_REF, 4)
        extra["fx_rate_cny_per_usd"] = _CNY_PER_USD_REF

    return ModelMetaRecord(
        source_id=SOURCE_ID,
        raw_model_name=model_name,
        canonical_id_hint=key,
        display_name=model_name,
        provider=org,
        release_date=release_date or eval_date,
        is_open_weight=is_open,
        is_chinese_provider=is_cn,
        price_output_per_m=None,
        output_speed_tps=speed if (speed is not None and speed > 0) else None,
        extra=extra,
    )


def fetch(proxy: str | None = None, cache_dir: Path | None = None) -> SourceFetchResult:
    """Fetch OpenCompass V3.0 benchmark + official_full leaderboards (auto-decompressing gzip)."""
    fetched_at = utc_now_iso()
    s_cache = source_cache_dir(cache_dir, SOURCE_ID)

    try:
        observations: list[RawObservation] = []
        meta_by_key: dict[str, ModelMetaRecord] = {}
        raw_count = 0
        updated_at: str | None = None
        last_modified: str | None = None
        errors: list[str] = []

        with make_client(proxy=proxy, timeout=30.0) as client:
            # 1. Primary V3.0 benchmark JSON (37 models)
            try:
                bench, b_headers = fetch_json(
                    client,
                    BENCHMARK_URL,
                    cache_path=(s_cache / "data-lm-ability_benchmark.json") if s_cache else None,
                )
                last_modified = b_headers.get("last-modified")
                if isinstance(bench, dict):
                    gdata = bench.get("globalData") or {}
                    desc = (gdata.get("tableDesc") or {}).get("zh-CN") if isinstance(gdata, dict) else None
                    updated_at = _normalize_date(desc)

                    model_base = bench.get("modelBase") or {}
                    overall_rows = bench.get("OverallTable") or []
                    raw_count += len(overall_rows)

                    for row in overall_rows:
                        if not isinstance(row, dict):
                            continue
                        key = str(row.get("key") or "").strip()
                        if not key:
                            continue
                        mb = model_base.get(key) if isinstance(model_base, dict) else {}
                        mb = mb if isinstance(mb, dict) else {}
                        model_name = str(mb.get("model") or key).strip()
                        org = str(mb.get("org") or "").strip() or None
                        rel_date = _normalize_date(row.get("release_date"))
                        row_updated = _normalize_date(mb.get("update_date")) or updated_at or rel_date
                        if row_updated and (updated_at is None or row_updated > updated_at):
                            updated_at = row_updated

                        meta_by_key[key] = _build_meta_record(key, mb, rel_date, edition="benchmark_v3")

                        col_map = {
                            "Average": "opencompass_cn_overall",
                            "KnowledgeWork": "opencompass_knowledge_work",
                            "Programming": "opencompass_programming",
                            "General": "opencompass_general",
                            "Science": "opencompass_science",
                        }
                        for col, metric_id in col_map.items():
                            val = safe_float(row.get(col))
                            if val is None or not (0.0 <= val <= 100.5):
                                continue
                            observations.append(
                                RawObservation(
                                    source_id=SOURCE_ID,
                                    metric_id=metric_id,
                                    raw_model_name=model_name,
                                    raw_score=val,
                                    provider_hint=org,
                                    upstream_updated_at=row_updated,
                                    extra={
                                        "key": key,
                                        "edition": "benchmark_v3",
                                        "is_cn": mb.get("is_cn"),
                                        "open_source": mb.get("open_source"),
                                        "column": col,
                                    },
                                )
                            )
            except Exception as exc:
                errors.append(f"benchmark_v3: {exc}")

            # 2. Official full JSON (27 models, provides Reasoning dimension -> opencompass_cn_reasoning)
            try:
                off, o_headers = fetch_json(
                    client,
                    OFFICIAL_FULL_URL,
                    cache_path=(s_cache / "data-lm-ability_official_full.json") if s_cache else None,
                )
                if not last_modified:
                    last_modified = o_headers.get("last-modified")
                if isinstance(off, dict):
                    model_base = off.get("modelBase") or {}
                    overall_rows = off.get("OverallTable") or []
                    raw_count += len(overall_rows)

                    for row in overall_rows:
                        if not isinstance(row, dict):
                            continue
                        key = str(row.get("key") or "").strip()
                        if not key:
                            continue
                        mb = model_base.get(key) if isinstance(model_base, dict) else {}
                        mb = mb if isinstance(mb, dict) else {}
                        model_name = str(mb.get("model") or key).strip()
                        org = str(mb.get("org") or "").strip() or None
                        rel_date = _normalize_date(row.get("release_date"))
                        eval_date = _normalize_date(mb.get("date"))

                        if key not in meta_by_key:
                            meta_by_key[key] = _build_meta_record(key, mb, rel_date, edition="official_full")

                        for col, metric_id in (
                            ("Reasoning", "opencompass_cn_reasoning"),
                            ("Average", "opencompass_official_overall"),
                        ):
                            val = safe_float(row.get(col))
                            if val is None or not (0.0 <= val <= 100.5):
                                continue
                            observations.append(
                                RawObservation(
                                    source_id=SOURCE_ID,
                                    metric_id=metric_id,
                                    raw_model_name=model_name,
                                    raw_score=val,
                                    provider_hint=org,
                                    upstream_updated_at=eval_date or rel_date,
                                    extra={
                                        "key": key,
                                        "edition": "official_full",
                                        "is_cn": mb.get("is_cn"),
                                        "open_source": mb.get("open_source"),
                                        "column": col,
                                    },
                                )
                            )
            except Exception as exc:
                errors.append(f"official_full: {exc}")

        if not observations:
            return SourceFetchResult(
                source_id=SOURCE_ID,
                ok=False,
                fetched_at=fetched_at,
                upstream_updated_at=updated_at or last_modified,
                raw_record_count=raw_count,
                error="; ".join(errors) if errors else "No OpenCompass observations parsed",
            )

        return SourceFetchResult(
            source_id=SOURCE_ID,
            ok=True,
            fetched_at=fetched_at,
            upstream_updated_at=updated_at or last_modified,
            observations=observations,
            metadata=list(meta_by_key.values()),
            error="; ".join(errors) if errors else None,
            etag_or_commit=last_modified or updated_at,
            raw_record_count=raw_count,
        )
    except Exception as exc:
        return SourceFetchResult(
            source_id=SOURCE_ID,
            ok=False,
            fetched_at=fetched_at,
            error=str(exc),
        )
