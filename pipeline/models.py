"""Shared internal data contracts between source fetchers, resolver, and scoring engine."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


@dataclass
class RawObservation:
    """One raw benchmark score fetched from an upstream source before normalization."""

    source_id: str
    metric_id: str
    raw_model_name: str
    raw_score: float
    ci_low: float | None = None
    ci_high: float | None = None
    votes_or_trials: int | None = None
    is_provisional: bool = False
    is_official_harness: bool = True
    provider_hint: str | None = None
    upstream_updated_at: str | None = None
    extra: dict[str, Any] = field(default_factory=dict)


@dataclass
class ModelMetaRecord:
    """Raw model metadata / pricing / speed record from a catalog or benchmark source."""

    source_id: str
    raw_model_name: str
    canonical_id_hint: str | None = None
    display_name: str | None = None
    provider: str | None = None
    release_date: str | None = None
    is_open_weight: bool | None = None
    is_chinese_provider: bool | None = None
    context_length: int | None = None
    max_output_tokens: int | None = None
    price_input_per_m: float | None = None
    price_output_per_m: float | None = None
    price_cache_read_per_m: float | None = None
    output_speed_tps: float | None = None
    ttft_seconds: float | None = None
    reasoning_options: list[str] = field(default_factory=list)
    extra: dict[str, Any] = field(default_factory=dict)


@dataclass
class SourceFetchResult:
    """Result envelope returned by every source adapter in pipeline/sources/."""

    source_id: str
    ok: bool
    fetched_at: str
    upstream_updated_at: str | None = None
    observations: list[RawObservation] = field(default_factory=list)
    metadata: list[ModelMetaRecord] = field(default_factory=list)
    error: str | None = None
    etag_or_commit: str | None = None
    raw_record_count: int = 0
