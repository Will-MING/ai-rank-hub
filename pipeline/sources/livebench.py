"""LiveBench 2.0 adapter with dynamic main.*.js release discovery."""

from __future__ import annotations

import csv
import io
import json
import re
from pathlib import Path
from typing import Any

from ..models import ModelMetaRecord, RawObservation, SourceFetchResult
from .http_utils import fetch_json, fetch_text, make_client, safe_float, source_cache_dir, utc_now_iso

SOURCE_ID = "livebench"
LIVEBENCH_HOME = "https://livebench.ai/"
_MAIN_JS_RE = re.compile(r'static/js/(main\.[a-f0-9]+\.js)')
_RELEASE_LIST_RE = re.compile(r'\["(20\d{6})"(?:,"(20\d{6})")*\]')
_RELEASE_ARRAY_FULL_RE = re.compile(r'\[(?:"20\d{6}",?)+\]')

# Honest mapping of LiveBench 2.0 table.csv columns to PrismRank metric IDs.
# Note: LiveBench 2.0 replaced v1's language/IF/math suites with research/browser/design/long_agentic.
_V2_COL_TO_METRIC: dict[str, str] = {
    "reasoning": "livebench_reasoning",
    "coding": "livebench_coding",
    "data_analysis": "livebench_data_analysis",
    "long_agentic": "livebench_agentic_coding",
    "research": "livebench_research",
    "browser": "livebench_browser",
    "design": "livebench_design",
}
_SUITE_COLS = list(_V2_COL_TO_METRIC.keys())


def _discover_latest_release(js_text: str) -> str:
    # Prefer the longest array of 8-digit release dates (e.g. Yt=["20261014","20261025",...]).
    candidates: list[list[str]] = []
    for match in _RELEASE_ARRAY_FULL_RE.finditer(js_text):
        try:
            arr = json.loads(match.group(0))
        except json.JSONDecodeError:
            continue
        if isinstance(arr, list) and arr and all(isinstance(x, str) and len(x) == 8 for x in arr):
            candidates.append(arr)
    if not candidates:
        raise ValueError("Could not find LiveBench 2.0 release date array in main.*.js")
    best = max(candidates, key=lambda arr: (len(arr), max(arr)))
    return max(best)


def _format_release_date(release: str) -> str:
    if len(release) == 8 and release.isdigit():
        return f"{release[:4]}-{release[4:6]}-{release[6:8]}"
    return release


def _parse_csv_rows(csv_text: str) -> list[dict[str, str]]:
    return list(csv.DictReader(io.StringIO(csv_text)))


def _compute_category_weights(categories_json: dict[str, Any]) -> dict[str, float]:
    """Build column -> weight map matching LiveBench 2.0 JS weighted average."""
    overrides = categories_json.get("_overall_weights")
    override_map = overrides if isinstance(overrides, dict) else {}
    col_weights: dict[str, float] = {}
    for cat_name, cols in categories_json.items():
        if cat_name.startswith("_") or not isinstance(cols, list):
            continue
        w = safe_float(override_map.get(cat_name))
        if w is None or w <= 0:
            w = 1.0
        for col in cols:
            if isinstance(col, str):
                col_weights[col] = w
    return col_weights


def _parse_livebench(
    release: str,
    categories_data: Any,
    table_csv: str,
    cost_csv: str,
    time_csv: str,
    *,
    fetched_at: str,
    etag: str | None = None,
) -> SourceFetchResult:
    release_iso = _format_release_date(release)
    table_rows = _parse_csv_rows(table_csv)
    cost_rows = {r["model"].strip(): r for r in _parse_csv_rows(cost_csv) if r.get("model")}
    time_rows = {r["model"].strip(): r for r in _parse_csv_rows(time_csv) if r.get("model")}
    col_weights = _compute_category_weights(categories_data if isinstance(categories_data, dict) else {})

    observations: list[RawObservation] = []
    metadata: list[ModelMetaRecord] = []

    for row in table_rows:
        model = (row.get("model") or "").strip()
        if not model:
            continue

        c_row = cost_rows.get(model) or {}
        t_row = time_rows.get(model) or {}

        p_in = safe_float(c_row.get("input_price_per_million"))
        p_out = safe_float(c_row.get("output_price_per_million"))
        suite_costs: dict[str, float] = {}
        suite_times: dict[str, float] = {}
        nq_map: dict[str, float] = {}
        out_tok_map: dict[str, float] = {}

        for col in _SUITE_COLS:
            cv = safe_float(c_row.get(col))
            if cv is not None:
                suite_costs[col] = cv
            nqv = safe_float(c_row.get(f"nq_{col}"))
            if nqv is not None and nqv > 0:
                nq_map[col] = nqv
            otv = safe_float(c_row.get(f"out_{col}"))
            if otv is not None and otv >= 0:
                out_tok_map[col] = otv
            tv = safe_float(t_row.get(col))
            if tv is not None:
                suite_times[col] = tv

        # Official LiveBench per-question cost = sum(suite costs) / sum(nq_<suite>).
        total_suite_cost = sum(suite_costs.values()) if suite_costs else None
        total_nq = sum(nq_map.get(col, 0.0) for col in suite_costs if nq_map.get(col, 0.0) > 0)
        lb_cost_per_q: float | None = None
        if total_suite_cost is not None:
            lb_cost_per_q = (total_suite_cost / total_nq) if total_nq > 0 else (total_suite_cost / 464.0)

        avg_input_tokens = safe_float(c_row.get("avg_input_tokens"))
        avg_output_tokens = safe_float(c_row.get("avg_output_tokens"))
        out_weighted_num = 0.0
        out_weighted_den = 0.0
        for col, otv in out_tok_map.items():
            nqv = nq_map.get(col, 0.0)
            if nqv > 0:
                out_weighted_num += otv * nqv
                out_weighted_den += nqv
        lb_out_tok_per_q = (out_weighted_num / out_weighted_den) if out_weighted_den > 0 else avg_output_tokens

        weighted_sum = 0.0
        weight_total = 0.0
        suite_scores: dict[str, float] = {}

        for col, metric_id in _V2_COL_TO_METRIC.items():
            # safe_float returns None for empty string "" — never treat missing as 0!
            val = safe_float(row.get(col))
            if val is None or not (0.0 <= val <= 100.5):
                continue
            suite_scores[col] = val
            observations.append(
                RawObservation(
                    source_id=SOURCE_ID,
                    metric_id=metric_id,
                    raw_model_name=model,
                    raw_score=val,
                    upstream_updated_at=release_iso,
                    extra={"release": release, "v2_column": col},
                )
            )
            w = col_weights.get(col, 1.0)
            weighted_sum += val * w
            weight_total += w

        overall: float | None = None
        if weight_total > 0 and len(suite_scores) == len(col_weights):
            overall = weighted_sum / weight_total
            overall_extra: dict[str, Any] = {
                "release": release,
                "suite_count": len(suite_scores),
                "lb_avg_cost": lb_cost_per_q,
                "lb_cost_per_q": lb_cost_per_q,
                "lb_out_tok_per_q": lb_out_tok_per_q,
                "avg_output_tokens": avg_output_tokens,
                "avg_input_tokens": avg_input_tokens,
            }
            observations.append(
                RawObservation(
                    source_id=SOURCE_ID,
                    metric_id="livebench_overall",
                    raw_model_name=model,
                    raw_score=overall,
                    upstream_updated_at=release_iso,
                    extra=overall_extra,
                )
            )

        extra: dict[str, Any] = {
            "release": release,
            "overall": overall,
            "lb_avg_cost": lb_cost_per_q,
            "lb_cost_per_q": lb_cost_per_q,
            "lb_total_cost_usd": total_suite_cost,
            "lb_total_questions": int(total_nq) if total_nq > 0 else None,
            "lb_out_tok_per_q": lb_out_tok_per_q,
            "suite_costs_usd": suite_costs,
            "suite_times_s": suite_times,
            "avg_input_tokens": avg_input_tokens,
            "avg_output_tokens": avg_output_tokens,
        }
        metadata.append(
            ModelMetaRecord(
                source_id=SOURCE_ID,
                raw_model_name=model,
                canonical_id_hint=model,
                price_input_per_m=p_in if (p_in is not None and p_in >= 0) else None,
                price_output_per_m=p_out if (p_out is not None and p_out >= 0) else None,
                extra=extra,
            )
        )

    return SourceFetchResult(
        source_id=SOURCE_ID,
        ok=bool(observations),
        fetched_at=fetched_at,
        upstream_updated_at=release_iso,
        observations=observations,
        metadata=metadata,
        etag_or_commit=etag,
        raw_record_count=len(table_rows),
    )


def parse_from_cache(
    cache_dir: Path,
    *,
    fetched_at: str | None = None,
    etag: str | None = None,
) -> SourceFetchResult:
    """Re-parse LiveBench 2.0 from locally cached upstream files without network calls."""
    ts = fetched_at or utc_now_iso()
    s_cache = cache_dir / SOURCE_ID if (cache_dir / SOURCE_ID).is_dir() else cache_dir
    try:
        table_files = sorted(s_cache.glob("*_table.csv"))
        if not table_files:
            raise FileNotFoundError(f"No *_table.csv found in {s_cache}")
        latest_table = table_files[-1]
        release = latest_table.name.split("_", 1)[0]
        categories_data = json.loads((s_cache / f"{release}_categories.json").read_text(encoding="utf-8"))
        table_csv = latest_table.read_text(encoding="utf-8")
        cost_csv = (s_cache / f"{release}_cost.csv").read_text(encoding="utf-8")
        time_csv = (s_cache / f"{release}_llm_time.csv").read_text(encoding="utf-8")
        return _parse_livebench(
            release,
            categories_data,
            table_csv,
            cost_csv,
            time_csv,
            fetched_at=ts,
            etag=etag,
        )
    except Exception as exc:
        return SourceFetchResult(
            source_id=SOURCE_ID,
            ok=False,
            fetched_at=ts,
            error=str(exc),
        )


def fetch(proxy: str | None = None, cache_dir: Path | None = None) -> SourceFetchResult:
    """Fetch LiveBench 2.0 scores, categories, pricing/cost, and timing CSVs."""
    fetched_at = utc_now_iso()
    s_cache = source_cache_dir(cache_dir, SOURCE_ID)

    try:
        with make_client(proxy=proxy, timeout=30.0) as client:
            home_html, home_headers = fetch_text(
                client,
                LIVEBENCH_HOME,
                cache_path=(s_cache / "index.html") if s_cache else None,
            )
            js_match = _MAIN_JS_RE.search(home_html)
            if not js_match:
                raise ValueError("Could not locate static/js/main.*.js in livebench.ai HTML")
            js_rel_path = js_match.group(1)
            js_text, _ = fetch_text(
                client,
                f"{LIVEBENCH_HOME}static/js/{js_rel_path}",
                cache_path=(s_cache / js_rel_path) if s_cache else None,
            )
            release = _discover_latest_release(js_text)
            base_url = f"{LIVEBENCH_HOME}data/{release}"

            categories_data, _ = fetch_json(
                client,
                f"{base_url}/categories.json",
                cache_path=(s_cache / f"{release}_categories.json") if s_cache else None,
            )
            table_csv, table_headers = fetch_text(
                client,
                f"{base_url}/table.csv",
                cache_path=(s_cache / f"{release}_table.csv") if s_cache else None,
            )
            cost_csv, _ = fetch_text(
                client,
                f"{base_url}/cost.csv",
                cache_path=(s_cache / f"{release}_cost.csv") if s_cache else None,
            )
            time_csv, _ = fetch_text(
                client,
                f"{base_url}/llm_time.csv",
                cache_path=(s_cache / f"{release}_llm_time.csv") if s_cache else None,
            )

        return _parse_livebench(
            release,
            categories_data,
            table_csv,
            cost_csv,
            time_csv,
            fetched_at=fetched_at,
            etag=table_headers.get("etag") or home_headers.get("etag"),
        )
    except Exception as exc:
        return SourceFetchResult(
            source_id=SOURCE_ID,
            ok=False,
            fetched_at=fetched_at,
            error=str(exc),
        )
