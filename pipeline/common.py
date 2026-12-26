"""Shared utilities, paths, atomic IO, cache/degradation, and proxy resolution."""

from __future__ import annotations

import json
import math
import os
import re
from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import yaml

from pipeline.models import ModelMetaRecord, RawObservation, SourceFetchResult

# ============================================================================
# Canonical paths & protocol constants
# ============================================================================

REPO_ROOT: Path = Path(__file__).resolve().parent.parent
CONFIG_DIR: Path = REPO_ROOT / "config"
DATA_DIR: Path = REPO_ROOT / "data"
CACHE_DIR: Path = REPO_ROOT / ".cache"
RAW_CACHE_DIR: Path = CACHE_DIR / "raw"
HISTORY_DIR: Path = DATA_DIR / "history"
REPORTS_DIR: Path = REPO_ROOT / "reports"

SOURCES_YAML: Path = CONFIG_DIR / "sources.yaml"
ALIASES_YAML: Path = CONFIG_DIR / "aliases.yaml"
ANCHORS_JSON: Path = CONFIG_DIR / "anchors.json"

LATEST_JSON: Path = DATA_DIR / "latest.json"
ARCHIVE_JSON: Path = DATA_DIR / "archive.json"
UNMAPPED_JSON: Path = DATA_DIR / "unmapped.json"
HISTORY_INDEX_JSON: Path = HISTORY_DIR / "index.json"
CORRELATION_AUDIT_JSON: Path = REPORTS_DIR / "correlation_audit.json"
ALIAS_MATCHES_JSON: Path = REPORTS_DIR / "alias_matches.json"

SCHEMA_VERSION: str = "1.0.0"
SCORING_VERSION: str = "2026-Q4-v3"

BUCKET_ORDER: tuple[str, ...] = (
    "human_pref",
    "reasoning_math",
    "coding_agent",
    "chinese",
    "composite_scale",
)

SOURCE_IDS: tuple[str, ...] = (
    "lmarena",
    "artificial_analysis",
    "livebench",
    "terminal_bench",
    "epoch_ai",
    "arc_prize",
    "opencompass",
    "design_arena",
    "models_dev",
    "openrouter",
)

EFFORT_TIERS: tuple[str, ...] = (
    "non-thinking",
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
    "default",
)

FAMILY_ID_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9.]+)*$")
CHECKPOINT_ID_RE = re.compile(
    r"^[a-z0-9]+(?:-[a-z0-9.]+)*(?:@(?:[0-9]{4}-[0-9]{2}(?:-[0-9]{2})?|latest|preview))?$"
)


# ============================================================================
# Time & numeric helpers
# ============================================================================

def utc_now() -> datetime:
    """Return timezone-aware current UTC datetime."""
    return datetime.now(timezone.utc)


def utc_now_iso() -> str:
    """Return ISO-8601 UTC timestamp string ending with 'Z'."""
    return utc_now().strftime("%Y-%m-%dT%H:%M:%SZ")


def utc_today_str() -> str:
    """Return current UTC date as YYYY-MM-DD."""
    return utc_now().strftime("%Y-%m-%d")


def parse_iso_utc(value: str | None) -> datetime | None:
    """Parse an ISO-8601 timestamp into UTC datetime, returning None on failure."""
    if not value or not isinstance(value, str):
        return None
    raw = value.strip()
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(raw)
    except ValueError:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def is_finite_number(value: Any) -> bool:
    """True iff value is a real int/float (not bool) and finite (not NaN/Inf)."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    return math.isfinite(float(value))


def sanitize_json_value(obj: Any) -> Any:
    """Recursively reject non-finite floats so JSON serialization never leaks NaN/Inf."""
    if isinstance(obj, float):
        if not math.isfinite(obj):
            raise ValueError(f"Non-finite float encountered in JSON payload: {obj!r}")
        return obj
    if isinstance(obj, dict):
        return {k: sanitize_json_value(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [sanitize_json_value(v) for v in obj]
    return obj


# ============================================================================
# Proxy resolution
# ============================================================================

def resolve_proxy(explicit_proxy: str | None = None) -> str | None:
    """Determine HTTP proxy URL.

    Priority:
      1. Explicit CLI flag (--proxy). Values 'none'/'direct'/'' force direct mode.
      2. Environment variables (HTTPS_PROXY, HTTP_PROXY, ALL_PROXY and lowercase forms).
      3. Direct connection (None), including GitHub Actions when no proxy env is set.
    """
    if explicit_proxy is not None:
        cleaned = explicit_proxy.strip()
        if not cleaned or cleaned.lower() in {"none", "direct", "off"}:
            return None
        return cleaned

    for key in ("HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"):
        val = os.environ.get(key)
        if val and val.strip():
            return val.strip()

    return None


# ============================================================================
# Config & atomic file IO
# ============================================================================

def load_yaml(path: Path) -> dict[str, Any]:
    """Read a YAML file as UTF-8 dict."""
    with path.open("r", encoding="utf-8") as fh:
        data = yaml.safe_load(fh)
    return data if isinstance(data, dict) else {}


def load_json(path: Path) -> Any:
    """Read a JSON file as UTF-8."""
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def dumps_json(data: Any, *, compact: bool = False, sort_keys: bool = False) -> str:
    """Serialize data as strict UTF-8 JSON with allow_nan=False."""
    if compact:
        return json.dumps(
            data,
            ensure_ascii=False,
            allow_nan=False,
            separators=(",", ":"),
            sort_keys=sort_keys,
        )
    return json.dumps(
        data,
        ensure_ascii=False,
        allow_nan=False,
        indent=2,
        sort_keys=sort_keys,
    ) + "\n"


def atomic_write_text(path: Path, text: str) -> int:
    """Atomically write UTF-8 text via sibling temporary file + os.replace.

    Returns the UTF-8 byte length of the written file.
    """
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = text.encode("utf-8")
    tmp_path = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        with tmp_path.open("wb") as fh:
            fh.write(raw)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_path, path)
    except Exception:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass
        raise
    return len(raw)


def atomic_write_json(
    path: Path,
    data: Any,
    *,
    compact: bool = False,
    sort_keys: bool = False,
) -> int:
    """Atomically serialize strict JSON (forbidding NaN/Infinity) and return byte size."""
    text = dumps_json(data, compact=compact, sort_keys=sort_keys)
    return atomic_write_text(path, text)


def load_pipeline_configs(
    sources_path: Path = SOURCES_YAML,
    aliases_path: Path = ALIASES_YAML,
    anchors_path: Path = ANCHORS_JSON,
) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    """Load sources.yaml, aliases.yaml, and anchors.json."""
    return load_yaml(sources_path), load_yaml(aliases_path), load_json(anchors_path)


# ============================================================================
# Raw source snapshot caching & fallback degradation
# ============================================================================

def serialize_fetch_result(result: SourceFetchResult) -> dict[str, Any]:
    """Convert a SourceFetchResult dataclass into JSON-safe dict."""
    observations = []
    for obs in result.observations:
        d = asdict(obs)
        if not is_finite_number(d.get("raw_score")):
            continue
        if d.get("ci_low") is not None and not is_finite_number(d["ci_low"]):
            d["ci_low"] = None
        if d.get("ci_high") is not None and not is_finite_number(d["ci_high"]):
            d["ci_high"] = None
        observations.append(d)

    metadata = []
    for rec in result.metadata:
        d = asdict(rec)
        for num_field in (
            "price_input_per_m",
            "price_output_per_m",
            "price_cache_read_per_m",
            "output_speed_tps",
            "ttft_seconds",
        ):
            if d.get(num_field) is not None and not is_finite_number(d[num_field]):
                d[num_field] = None
        metadata.append(d)

    return sanitize_json_value(
        {
            "source_id": result.source_id,
            "ok": bool(result.ok),
            "fetched_at": result.fetched_at,
            "upstream_updated_at": result.upstream_updated_at,
            "observations": observations,
            "metadata": metadata,
            "error": result.error,
            "etag_or_commit": result.etag_or_commit,
            "raw_record_count": int(result.raw_record_count),
        }
    )


def deserialize_fetch_result(data: dict[str, Any]) -> SourceFetchResult:
    """Reconstruct a SourceFetchResult from cached JSON dict."""
    observations = [
        RawObservation(
            source_id=str(item.get("source_id", data.get("source_id", ""))),
            metric_id=str(item["metric_id"]),
            raw_model_name=str(item["raw_model_name"]),
            raw_score=float(item["raw_score"]),
            ci_low=item.get("ci_low"),
            ci_high=item.get("ci_high"),
            votes_or_trials=item.get("votes_or_trials"),
            is_provisional=bool(item.get("is_provisional", False)),
            is_official_harness=bool(item.get("is_official_harness", True)),
            provider_hint=item.get("provider_hint"),
            upstream_updated_at=item.get("upstream_updated_at"),
            extra=dict(item.get("extra") or {}),
        )
        for item in (data.get("observations") or [])
        if is_finite_number(item.get("raw_score"))
    ]

    metadata = [
        ModelMetaRecord(
            source_id=str(item.get("source_id", data.get("source_id", ""))),
            raw_model_name=str(item["raw_model_name"]),
            canonical_id_hint=item.get("canonical_id_hint"),
            display_name=item.get("display_name"),
            provider=item.get("provider"),
            release_date=item.get("release_date"),
            is_open_weight=item.get("is_open_weight"),
            is_chinese_provider=item.get("is_chinese_provider"),
            context_length=item.get("context_length"),
            max_output_tokens=item.get("max_output_tokens"),
            price_input_per_m=item.get("price_input_per_m"),
            price_output_per_m=item.get("price_output_per_m"),
            price_cache_read_per_m=item.get("price_cache_read_per_m"),
            output_speed_tps=item.get("output_speed_tps"),
            ttft_seconds=item.get("ttft_seconds"),
            reasoning_options=list(item.get("reasoning_options") or []),
            extra=dict(item.get("extra") or {}),
        )
        for item in (data.get("metadata") or [])
    ]

    return SourceFetchResult(
        source_id=str(data.get("source_id", "")),
        ok=bool(data.get("ok", False)),
        fetched_at=str(data.get("fetched_at") or utc_now_iso()),
        upstream_updated_at=data.get("upstream_updated_at"),
        observations=observations,
        metadata=metadata,
        error=data.get("error"),
        etag_or_commit=data.get("etag_or_commit"),
        raw_record_count=int(data.get("raw_record_count") or (len(observations) + len(metadata))),
    )


def raw_snapshot_path(source_id: str, cache_dir: Path = RAW_CACHE_DIR) -> Path:
    return cache_dir / f"{source_id}.json"


def save_raw_snapshot(result: SourceFetchResult, cache_dir: Path = RAW_CACHE_DIR) -> Path:
    """Persist a successful SourceFetchResult as the raw fallback snapshot."""
    path = raw_snapshot_path(result.source_id, cache_dir)
    atomic_write_json(path, serialize_fetch_result(result), compact=True)
    return path


def load_raw_snapshot(source_id: str, cache_dir: Path = RAW_CACHE_DIR) -> SourceFetchResult | None:
    """Load the most recent cached snapshot for source_id if present and valid."""
    path = raw_snapshot_path(source_id, cache_dir)
    if not path.exists():
        return None
    try:
        payload = load_json(path)
        if not isinstance(payload, dict):
            return None
        return deserialize_fetch_result(payload)
    except Exception:
        return None


def is_timestamp_stale(
    fetched_at: str | None,
    stale_after_hours: float,
    now: datetime | None = None,
) -> bool:
    """Return True if fetched_at is missing or older than stale_after_hours."""
    dt = parse_iso_utc(fetched_at)
    if dt is None:
        return True
    ref = now or utc_now()
    age_hours = (ref - dt).total_seconds() / 3600.0
    return age_hours > stale_after_hours


def reconcile_source_result(
    source_id: str,
    fresh: SourceFetchResult | None,
    cached: SourceFetchResult | None,
    *,
    max_record_drop_ratio: float = 0.20,
    stale_after_hours: float = 72.0,
    enabled: bool = True,
) -> tuple[SourceFetchResult, str, str | None, bool]:
    """Resolve effective SourceFetchResult, SourceStatus, last_error, and whether to update cache.

    Rules:
      - Disabled source -> empty result, status='disabled'.
      - Successful fresh fetch with sharp drop (> max_record_drop_ratio vs cached >= 5) ->
        block dirty overwrite, keep cached, status='degraded'.
      - Successful fresh fetch -> status='ok' (or 'stale' if timestamp itself exceeds threshold).
      - Skipped fetch (fresh is None, e.g. --skip-fetch or subset --sources) + usable cached
        snapshot -> status='ok' with no error when cached.ok and within stale_after_hours;
        status='stale' only if cached snapshot is older than stale_after_hours or unhealthy.
      - Failed fresh fetch (fresh is not None and not fresh.ok) + usable cached snapshot ->
        fallback to cached, status='stale' with underlying error preserved.
      - Failed/missing fresh fetch + no usable cache -> empty result, status='error'.
    """
    if not enabled:
        return (
            SourceFetchResult(source_id=source_id, ok=False, fetched_at=utc_now_iso()),
            "disabled",
            None,
            False,
        )

    if fresh is not None and fresh.ok:
        fresh_count = fresh.raw_record_count or (len(fresh.observations) + len(fresh.metadata))
        if fresh.raw_record_count == 0 and fresh_count > 0:
            fresh.raw_record_count = fresh_count

        if cached is not None:
            cached_count = cached.raw_record_count or (len(cached.observations) + len(cached.metadata))
            if (
                cached_count >= 5
                and fresh_count < cached_count * (1.0 - max_record_drop_ratio)
            ):
                err = (
                    f"Record count dropped sharply ({cached_count} -> {fresh_count}); "
                    "kept previous snapshot"
                )
                return cached, "degraded", err, False

        status = "stale" if is_timestamp_stale(fresh.fetched_at, stale_after_hours) else "ok"
        return fresh, status, None, True

    # Intentional cache reuse (e.g. --skip-fetch or unselected source in --sources subset)
    if fresh is None:
        if cached is not None and (cached.observations or cached.metadata):
            if not cached.ok:
                cached_err = cached.error or "ok=False"
                return cached, "stale", f"Cached snapshot unhealthy: {cached_err}", False
            if is_timestamp_stale(cached.fetched_at, stale_after_hours):
                dt = parse_iso_utc(cached.fetched_at)
                if dt is not None:
                    age_hours = (utc_now() - dt).total_seconds() / 3600.0
                    stale_err = (
                        f"Cached snapshot expired ({age_hours:.1f}h old > "
                        f"{stale_after_hours:g}h threshold)"
                    )
                else:
                    stale_err = "Cached snapshot missing valid fetched_at timestamp"
                return cached, "stale", stale_err, False
            return cached, "ok", None, False

        no_fetch_err = "No fresh fetch available"
        empty = SourceFetchResult(
            source_id=source_id,
            ok=False,
            fetched_at=utc_now_iso(),
            error=no_fetch_err,
        )
        return empty, "error", no_fetch_err, False

    # Actual fresh fetch failure (fresh is not None and not fresh.ok)
    fresh_err = fresh.error or "Fresh fetch failed"
    if cached is not None and (cached.observations or cached.metadata):
        return cached, "stale", f"Fallback to cached snapshot: {fresh_err}", False

    return fresh, "error", fresh_err, False
