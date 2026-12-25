"""Epoch AI adapter: eci_scores.csv + benchmark_data.zip (metadata-driven FrontierMath & suites)."""

from __future__ import annotations

import csv
import io
import zipfile
from pathlib import Path
from typing import Any

from ..models import ModelMetaRecord, RawObservation, SourceFetchResult
from .http_utils import fetch_bytes, fetch_text, make_client, safe_float, source_cache_dir, utc_now_iso

SOURCE_ID = "epoch_ai"
ECI_CSV_URL = "https://epoch.ai/data/eci_scores.csv"
BENCHMARK_ZIP_URL = "https://epoch.ai/data/benchmark_data.zip"

# Source CSV filenames inside benchmark_data.zip -> PrismRank metric_id.
# Only active (non-superseded) v2 FrontierMath Tiers 1-3 maps to core `frontiermath`.
_ZIP_FILE_METRICS: dict[str, str] = {
    "frontiermath_tiers_1_3_v2.csv": "frontiermath",
    "frontiermath_tier_4_v2.csv": "frontiermath_tier_4_v2",
    "frontiermath_erdos.csv": "frontiermath_erdos",
    "gpqa_diamond.csv": "epoch_gpqa_diamond",
    "simpleqa_verified.csv": "epoch_simpleqa_verified",
}


def _find_zip_member(names: list[str], basename: str) -> str | None:
    target = basename.lower()
    for name in names:
        if name.lower() == target or name.lower().endswith(f"/{target}"):
            return name
    return None


def _parse_open_weight(accessibility_group: str | None) -> bool | None:
    if not accessibility_group:
        return None
    low = accessibility_group.strip().lower()
    if "open" in low:
        return True
    if "closed" in low:
        return False
    return None


def _normalize_pct_score(raw_val: float, meta_scale: float | None) -> float | None:
    """Convert Epoch benchmark CSV score to 0..100 pct based on metadata scale."""
    if meta_scale is not None and meta_scale > 0:
        if abs(meta_scale - 1.0) < 1e-6:
            pct = raw_val * 100.0
        elif abs(meta_scale - 100.0) < 1e-6:
            pct = raw_val
        else:
            # scale represents fraction/unit ceiling in benchmark_metadata.csv
            pct = (raw_val / meta_scale) * 100.0 if meta_scale <= 1.0 else raw_val * meta_scale
    else:
        pct = raw_val * 100.0 if 0.0 <= raw_val <= 1.0 else raw_val
    if not (0.0 <= pct <= 100.5):
        return None
    return pct


def fetch(proxy: str | None = None, cache_dir: Path | None = None) -> SourceFetchResult:
    """Fetch Epoch AI Capabilities Index (ECI) and non-superseded benchmark CSVs."""
    fetched_at = utc_now_iso()
    s_cache = source_cache_dir(cache_dir, SOURCE_ID)

    try:
        with make_client(proxy=proxy, timeout=60.0) as client:
            eci_text, eci_headers = fetch_text(
                client,
                ECI_CSV_URL,
                cache_path=(s_cache / "eci_scores.csv") if s_cache else None,
            )
            zip_bytes, zip_headers = fetch_bytes(
                client,
                BENCHMARK_ZIP_URL,
                cache_path=(s_cache / "benchmark_data.zip") if s_cache else None,
            )

        observations: list[RawObservation] = []
        metadata: list[ModelMetaRecord] = []
        raw_record_count = 0
        latest_date: str | None = None

        # 1. Parse eci_scores.csv
        eci_rows = list(csv.DictReader(io.StringIO(eci_text)))
        raw_record_count += len(eci_rows)
        for row in eci_rows:
            model = (row.get("Model") or "").strip()
            display = (row.get("Display name") or "").strip() or model
            eci = safe_float(row.get("eci"))
            if not model or eci is None:
                continue
            ci_low = safe_float(row.get("eci_ci_low"))
            ci_high = safe_float(row.get("eci_ci_high"))
            date_str = (row.get("date") or "").strip() or None
            org = (row.get("Organization") or "").strip() or None
            country = (row.get("Country (of organization)") or "").strip() or None
            access = (row.get("Model accessibility") or "").strip() or None
            access_group = (row.get("Accessibility group") or "").strip() or None
            model_versions = (row.get("model_versions") or "").strip() or None

            if date_str and (latest_date is None or date_str > latest_date):
                latest_date = date_str

            observations.append(
                RawObservation(
                    source_id=SOURCE_ID,
                    metric_id="epoch_eci",
                    raw_model_name=model,
                    raw_score=eci,
                    ci_low=ci_low,
                    ci_high=ci_high,
                    provider_hint=org,
                    upstream_updated_at=date_str,
                    extra={
                        "display_name": display,
                        "country": country,
                        "accessibility": access,
                        "accessibility_group": access_group,
                        "model_versions": model_versions,
                    },
                )
            )
            metadata.append(
                ModelMetaRecord(
                    source_id=SOURCE_ID,
                    raw_model_name=model,
                    display_name=display,
                    provider=org,
                    release_date=date_str,
                    is_open_weight=_parse_open_weight(access_group),
                    extra={
                        "country": country,
                        "accessibility": access,
                        "accessibility_group": access_group,
                        "model_versions": model_versions,
                    },
                )
            )

        # 2. Parse benchmark_data.zip using benchmark_metadata.csv rules
        with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
            names = zf.namelist()
            bm_meta: dict[str, dict[str, str]] = {}
            meta_member = _find_zip_member(names, "benchmark_metadata.csv")
            if meta_member:
                meta_text = zf.read(meta_member).decode("utf-8", errors="replace")
                for mrow in csv.DictReader(io.StringIO(meta_text)):
                    src_file = (mrow.get("source_file") or "").strip()
                    if src_file:
                        bm_meta[Path(src_file).name.lower()] = mrow

            for filename, metric_id in _ZIP_FILE_METRICS.items():
                meta_row = bm_meta.get(filename.lower()) or {}
                if (meta_row.get("superseded_by") or "").strip():
                    # Skip superseded benchmarks automatically.
                    continue

                member = _find_zip_member(names, filename)
                if not member:
                    continue

                score_col = (meta_row.get("score_column") or "").strip() or "Best score (across scorers)"
                meta_scale = safe_float(meta_row.get("scale"))
                csv_text = zf.read(member).decode("utf-8", errors="replace")
                rows = list(csv.DictReader(io.StringIO(csv_text)))
                raw_record_count += len(rows)

                for row in rows:
                    model_ver = (row.get("Model version") or "").strip()
                    if not model_ver:
                        continue
                    raw_val = safe_float(row.get(score_col))
                    if raw_val is None:
                        raw_val = safe_float(row.get("mean_score"))
                    if raw_val is None:
                        continue

                    pct_score = _normalize_pct_score(raw_val, meta_scale)
                    if pct_score is None:
                        continue

                    stderr = safe_float(row.get("stderr"))
                    ci_low: float | None = None
                    ci_high: float | None = None
                    if stderr is not None and stderr >= 0:
                        se_pct = stderr * 100.0 if (meta_scale is None or abs(meta_scale - 1.0) < 1e-6) else stderr
                        ci_low = max(0.0, pct_score - 1.96 * se_pct)
                        ci_high = min(100.0, pct_score + 1.96 * se_pct)

                    rel_date = (row.get("Release date") or "").strip() or None
                    org = (row.get("Organization") or "").strip() or None
                    if rel_date and (latest_date is None or rel_date > latest_date):
                        latest_date = rel_date

                    observations.append(
                        RawObservation(
                            source_id=SOURCE_ID,
                            metric_id=metric_id,
                            raw_model_name=model_ver,
                            raw_score=pct_score,
                            ci_low=ci_low,
                            ci_high=ci_high,
                            provider_hint=org,
                            upstream_updated_at=rel_date,
                            extra={
                                "source_file": filename,
                                "benchmark": (meta_row.get("benchmark") or "").strip() or filename,
                                "raw_unit_value": raw_val,
                                "scale_meta": meta_scale,
                                "country": (row.get("Country") or "").strip() or None,
                                "log_viewer": (row.get("Log viewer") or "").strip() or None,
                            },
                        )
                    )

        etag = zip_headers.get("etag") or zip_headers.get("last-modified") or eci_headers.get("etag")
        return SourceFetchResult(
            source_id=SOURCE_ID,
            ok=bool(observations),
            fetched_at=fetched_at,
            upstream_updated_at=latest_date or zip_headers.get("last-modified"),
            observations=observations,
            metadata=metadata,
            etag_or_commit=etag,
            raw_record_count=raw_record_count,
        )
    except Exception as exc:
        return SourceFetchResult(
            source_id=SOURCE_ID,
            ok=False,
            fetched_at=fetched_at,
            error=str(exc),
        )
