"""Upstream leaderboard and metadata source adapters registry."""

from __future__ import annotations

from pathlib import Path
from typing import Callable

from ..models import SourceFetchResult
from . import arc_prize, artificial_analysis, design_arena, epoch_ai, livebench, lmarena, metadata, opencompass, terminal_bench

SourceFetcher = Callable[[str | None, Path | None], SourceFetchResult]

SOURCE_FETCHERS: dict[str, SourceFetcher] = {
    "lmarena": lmarena.fetch,
    "artificial_analysis": artificial_analysis.fetch,
    "livebench": livebench.fetch,
    "terminal_bench": terminal_bench.fetch,
    "epoch_ai": epoch_ai.fetch,
    "arc_prize": arc_prize.fetch,
    "opencompass": opencompass.fetch,
    "design_arena": design_arena.fetch,
    "models_dev": metadata.fetch_models_dev,
    "openrouter": metadata.fetch_openrouter,
}

__all__ = ["SOURCE_FETCHERS", "SourceFetcher"]
