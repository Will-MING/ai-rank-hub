"""Metadata foundation adapters: models.dev and OpenRouter /api/v1/models."""

from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path
import re
from typing import Any

from ..models import ModelMetaRecord, RawObservation, SourceFetchResult
from .http_utils import fetch_json, make_client, safe_float, safe_int, source_cache_dir, utc_now_iso

MODELS_DEV_SOURCE_ID = "models_dev"
OPENROUTER_SOURCE_ID = "openrouter"

MODELS_DEV_URL = "https://models.dev/api.json"
OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models"

_CHINESE_PROVIDERS = {
    "deepseek",
    "alibaba",
    "alibaba-cn",
    "dashscope",
    "qwen",
    "zhipu",
    "zhipuai",
    "zai",
    "z-ai",
    "moonshot",
    "moonshotai",
    "kimi",
    "minimax",
    "bytedance",
    "bytedance-seed",
    "volcengine",
    "doubao",
    "baichuan",
    "stepfun",
    "01ai",
    "tencent",
    "baidu",
    "sensetime",
    "iflytek",
    "xiaomi",
    "china-mobile",
}

_OFFICIAL_PROVIDER_ALIASES: dict[str, set[str]] = {
    "openai": {"openai"},
    "anthropic": {"anthropic"},
    "google": {"google", "google-ai-studio"},
    "deepseek": {"deepseek"},
    "alibaba": {"alibaba", "alibaba-cn", "dashscope", "qwen"},
    "qwen": {"alibaba", "alibaba-cn", "dashscope", "qwen"},
    "xai": {"xai", "x-ai"},
    "x-ai": {"xai", "x-ai"},
    "zhipu": {"zhipu", "zhipuai", "zai", "z-ai"},
    "zhipuai": {"zhipu", "zhipuai", "zai", "z-ai"},
    "zai": {"zhipu", "zhipuai", "zai", "z-ai"},
    "z-ai": {"zhipu", "zhipuai", "zai", "z-ai"},
    "moonshotai": {"moonshot", "moonshotai"},
    "moonshot": {"moonshot", "moonshotai"},
    "minimax": {"minimax"},
    "meta": {"meta", "meta-llama"},
    "mistral": {"mistral", "mistralai"},
    "mistralai": {"mistral", "mistralai"},
    "bytedance": {"bytedance", "bytedance-seed", "volcengine"},
    "bytedance-seed": {"bytedance", "bytedance-seed", "volcengine"},
    "xiaomi": {"xiaomi"},
    "stepfun": {"stepfun", "stepfun-ai"},
    "amazon": {"amazon", "amazon-bedrock", "bedrock"},
    "cohere": {"cohere"},
    "nvidia": {"nvidia"},
    "reflection": {"reflection"},
    "tencent": {"tencent"},
    "upstage": {"upstage"},
    "ibm": {"ibm", "ibm-watsonx"},
    "ai21": {"ai21"},
}

_CODING_PLAN_KEYWORDS = (
    "coding-plan",
    "coding_plan",
    "code-plan",
    "token-plan",
    "step-plan",
    "subscription",
)
_GATEWAY_KEYWORDS = (
    "gateway",
    "router",
    "302ai",
    "siliconflow",
    "azure-cognitive",
    "cloudflare",
)
_REPUTABLE_COMMERCIAL_HOSTS = frozenset(
    {
        "togetherai",
        "together",
        "fireworks",
        "fireworks-ai",
        "deepinfra",
        "nebius",
        "azure",
        "google-vertex",
        "vertex",
        "amazon-bedrock",
        "bedrock",
        "volcengine",
        "groq",
        "cerebras",
        "sambanova",
        "modal",
        "baseten",
        "wandb",
    }
)
_NOISY_MODEL_KEY_TAGS = (":peft", ":tee", ":free", "-free", "-fast", "-uncensored", "-abliterated")

_OR_EXCLUDED_SUFFIXES = (":batch", ":tee", ":free")
_METRIC_SLUG_RE = re.compile(r"[^a-z0-9]+")


def _is_chinese_provider(provider: str | None) -> bool | None:
    if not provider:
        return None
    low = provider.strip().lower()
    if low in _CHINESE_PROVIDERS:
        return True
    return False


def _extract_models_dev_reasoning_options(raw_opts: Any) -> list[str]:
    if not isinstance(raw_opts, list):
        return []
    out: list[str] = []
    for opt in raw_opts:
        if not isinstance(opt, dict):
            continue
        if opt.get("type") == "effort":
            vals = opt.get("values")
            if isinstance(vals, list):
                for v in vals:
                    s = str(v).strip().lower()
                    if s and s not in out:
                        out.append(s)
        elif opt.get("type") == "toggle":
            if "toggle" not in out:
                out.append("toggle")
    return out


def _provider_rank(
    provider_key: str,
    canonical_id: str,
    status: str | None,
) -> tuple[int, int, int, int, int, str]:
    """Compute provider tier signals: active, official, coding_plan, gateway, exact_prefix, p_low."""
    is_active = 0 if (status or "").strip().lower() == "deprecated" else 1
    p_low = provider_key.strip().lower()
    canon_prefix = canonical_id.split("/", 1)[0].strip().lower() if "/" in canonical_id else ""
    allowed_official = _OFFICIAL_PROVIDER_ALIASES.get(canon_prefix, {canon_prefix} if canon_prefix else set())
    is_official = 1 if p_low in allowed_official else 0
    is_coding_plan = 1 if any(k in p_low for k in _CODING_PLAN_KEYWORDS) else 0
    is_gateway = 1 if any(k in p_low for k in _GATEWAY_KEYWORDS) else 0
    exact_prefix = 1 if (canon_prefix and p_low == canon_prefix) else 0
    return (is_active, is_official, is_coding_plan, is_gateway, exact_prefix, p_low)


def _nonneg_price(val: Any, multiplier: float = 1.0) -> float | None:
    num = safe_float(val)
    if num is None or num < 0:
        return None
    scaled = num * multiplier
    return round(scaled, 8) if multiplier != 1.0 else scaled


def _unix_to_iso_date(ts: Any) -> str | None:
    num = safe_float(ts)
    if num is None or num <= 0:
        return None
    try:
        return datetime.fromtimestamp(num, tz=timezone.utc).strftime("%Y-%m-%d")
    except (OverflowError, OSError, ValueError):
        return None


def _parse_models_dev(
    payload: Any,
    *,
    fetched_at: str,
    last_modified: str | None = None,
    etag: str | None = None,
) -> SourceFetchResult:
    if not isinstance(payload, dict):
        raise ValueError("models.dev payload is not a JSON object")

    raw_count = 0
    best_by_canon: dict[str, tuple[tuple[Any, ...], ModelMetaRecord]] = {}
    latest_updated: str | None = None

    for provider_key, provider_obj in payload.items():
        if not isinstance(provider_obj, dict):
            continue
        models_dict = provider_obj.get("models")
        if not isinstance(models_dict, dict):
            continue

        for model_key, model_obj in models_dict.items():
            if not isinstance(model_obj, dict):
                continue
            raw_count += 1
            model_id = str(model_obj.get("id") or model_key).strip()
            canonical_id = str(model_obj.get("canonical_model_id") or "").strip()
            if not canonical_id:
                canonical_id = f"{provider_key}/{model_id}" if "/" not in model_id else model_id

            status = str(model_obj.get("status") or "").strip() or None
            is_active, is_official, is_coding_plan, is_gateway, exact_prefix, p_low = _provider_rank(
                str(provider_key), canonical_id, status
            )

            vendor = canonical_id.split("/", 1)[0].strip().lower() if "/" in canonical_id else p_low
            cost = model_obj.get("cost") if isinstance(model_obj.get("cost"), dict) else {}
            limit = model_obj.get("limit") if isinstance(model_obj.get("limit"), dict) else {}
            modalities = model_obj.get("modalities") if isinstance(model_obj.get("modalities"), dict) else {}
            release_date = str(model_obj.get("release_date") or "").strip() or None
            last_updated = str(model_obj.get("last_updated") or "").strip() or None
            if last_updated and (latest_updated is None or last_updated > latest_updated):
                latest_updated = last_updated

            # models.dev cost is ALREADY USD / 1M tokens (numeric).
            p_in = _nonneg_price(cost.get("input"))
            p_out = _nonneg_price(cost.get("output"))
            p_cache = _nonneg_price(cost.get("cache_read"))

            # A flat-rate subscription/coding plan is NOT a $0 API token price!
            if is_coding_plan == 1 and p_in == 0 and p_out == 0:
                p_in = None
                p_out = None
                p_cache = None

            has_commercial_price = (
                1 if (p_in is not None and p_out is not None and (p_in > 0 or p_out > 0)) else 0
            )
            has_any_price = 1 if (p_in is not None and p_out is not None) else 0

            m_low = str(model_key).strip().lower()
            is_clean_mkey = 0 if any(tag in m_low for tag in _NOISY_MODEL_KEY_TAGS) else 1
            is_non_regional = 0 if m_low.startswith(("us.", "eu.", "ap.")) else 1
            is_reputable = 1 if p_low in _REPUTABLE_COMMERCIAL_HOSTS else 0

            # Official commercial APIs always beat coding plans, $0/$0 entries, and third-party gateways.
            full_rank = (
                is_active,
                is_official,
                1 - is_coding_plan,
                has_commercial_price,
                1 - is_gateway,
                has_any_price,
                exact_prefix,
                is_clean_mkey,
                is_non_regional,
                is_reputable,
                -len(p_low),
                p_low,
            )

            prev = best_by_canon.get(canonical_id.lower())
            if prev is not None and prev[0] >= full_rank:
                continue

            record = ModelMetaRecord(
                source_id=MODELS_DEV_SOURCE_ID,
                raw_model_name=canonical_id,
                canonical_id_hint=canonical_id,
                display_name=str(model_obj.get("name") or model_id).strip(),
                provider=vendor,
                release_date=release_date,
                is_open_weight=model_obj.get("open_weights") if isinstance(model_obj.get("open_weights"), bool) else None,
                is_chinese_provider=_is_chinese_provider(vendor),
                context_length=safe_int(limit.get("context")),
                max_output_tokens=safe_int(limit.get("output")),
                price_input_per_m=p_in,
                price_output_per_m=p_out,
                price_cache_read_per_m=p_cache,
                reasoning_options=_extract_models_dev_reasoning_options(model_obj.get("reasoning_options")),
                extra={
                    "provider_key": str(provider_key),
                    "model_key": str(model_key),
                    "family": model_obj.get("family"),
                    "status": status,
                    "reasoning": bool(model_obj.get("reasoning", False)),
                    "tool_call": bool(model_obj.get("tool_call", False)),
                    "knowledge": model_obj.get("knowledge"),
                    "last_updated": last_updated,
                    "input_modalities": modalities.get("input"),
                    "output_modalities": modalities.get("output"),
                },
            )
            best_by_canon[canonical_id.lower()] = (full_rank, record)

    metadata = [pair[1] for pair in best_by_canon.values()]
    return SourceFetchResult(
        source_id=MODELS_DEV_SOURCE_ID,
        ok=bool(metadata),
        fetched_at=fetched_at,
        upstream_updated_at=latest_updated or last_modified,
        metadata=metadata,
        etag_or_commit=etag,
        raw_record_count=raw_count,
    )


def parse_models_dev_from_cache(
    cache_dir: Path,
    *,
    fetched_at: str | None = None,
    etag: str | None = None,
) -> SourceFetchResult:
    """Re-parse models.dev from locally cached api.json without network calls."""
    ts = fetched_at or utc_now_iso()
    s_cache = cache_dir / MODELS_DEV_SOURCE_ID if (cache_dir / MODELS_DEV_SOURCE_ID).is_dir() else cache_dir
    try:
        payload = json.loads((s_cache / "api.json").read_text(encoding="utf-8"))
        return _parse_models_dev(payload, fetched_at=ts, etag=etag)
    except Exception as exc:
        return SourceFetchResult(
            source_id=MODELS_DEV_SOURCE_ID,
            ok=False,
            fetched_at=ts,
            error=str(exc),
        )


def fetch_models_dev(proxy: str | None = None, cache_dir: Path | None = None) -> SourceFetchResult:
    """Fetch models.dev canonical metadata registry, preferring official commercial providers."""
    fetched_at = utc_now_iso()
    s_cache = source_cache_dir(cache_dir, MODELS_DEV_SOURCE_ID)

    try:
        with make_client(proxy=proxy, timeout=60.0) as client:
            payload, headers = fetch_json(
                client,
                MODELS_DEV_URL,
                cache_path=(s_cache / "api.json") if s_cache else None,
            )

        return _parse_models_dev(
            payload,
            fetched_at=fetched_at,
            last_modified=headers.get("last-modified"),
            etag=headers.get("etag"),
        )
    except Exception as exc:
        return SourceFetchResult(
            source_id=MODELS_DEV_SOURCE_ID,
            ok=False,
            fetched_at=fetched_at,
            error=str(exc),
        )


def _parse_openrouter(
    payload: Any,
    *,
    fetched_at: str,
    etag: str | None = None,
) -> SourceFetchResult:
    rows = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(rows, list):
        raise ValueError("OpenRouter /api/v1/models payload missing data list")

    metadata: list[ModelMetaRecord] = []
    observations: list[RawObservation] = []
    latest_date: str | None = None
    filtered_out = 0

    for item in rows:
        if not isinstance(item, dict):
            continue
        model_id = str(item.get("id") or "").strip()
        if not model_id:
            continue

        # Filter out dynamic `~` aliases and `:batch`/`:tee`/`:free` routing variants.
        if model_id.startswith("~") or model_id.lower().endswith(_OR_EXCLUDED_SUFFIXES):
            filtered_out += 1
            continue

        vendor = model_id.split("/", 1)[0].strip().lower() if "/" in model_id else None
        canonical_slug = str(item.get("canonical_slug") or "").strip() or model_id
        display_name = str(item.get("name") or model_id).strip()
        release_date = _unix_to_iso_date(item.get("created"))
        if release_date and (latest_date is None or release_date > latest_date):
            latest_date = release_date

        top_provider = item.get("top_provider") if isinstance(item.get("top_provider"), dict) else {}
        arch = item.get("architecture") if isinstance(item.get("architecture"), dict) else {}
        pricing = item.get("pricing") if isinstance(item.get("pricing"), dict) else {}
        reasoning = item.get("reasoning") if isinstance(item.get("reasoning"), dict) else {}

        # CRITICAL: OpenRouter pricing is USD / 1 token string -> multiply strictly by 1e6!
        # Negative values (e.g. "-1") are dynamic/unknown sentinels -> treat as None.
        p_in = _nonneg_price(pricing.get("prompt"), multiplier=1_000_000.0)
        p_out = _nonneg_price(pricing.get("completion"), multiplier=1_000_000.0)
        p_cache = _nonneg_price(pricing.get("input_cache_read"), multiplier=1_000_000.0)

        supported_efforts = reasoning.get("supported_efforts")
        reasoning_opts = (
            [str(e).strip().lower() for e in supported_efforts if str(e).strip()]
            if isinstance(supported_efforts, list)
            else []
        )

        ctx_len = safe_int(item.get("context_length")) or safe_int(top_provider.get("context_length"))
        max_out = safe_int(top_provider.get("max_completion_tokens"))
        is_open = item.get("is_open_weight") if isinstance(item.get("is_open_weight"), bool) else None

        meta_extra: dict[str, Any] = {
            "canonical_slug": canonical_slug,
            "hugging_face_id": item.get("hugging_face_id"),
            "knowledge_cutoff": item.get("knowledge_cutoff"),
            "input_modalities": arch.get("input_modalities"),
            "output_modalities": arch.get("output_modalities"),
            "default_effort": reasoning.get("default_effort"),
            "reasoning_mandatory": reasoning.get("mandatory"),
            "filtered_variants_count": filtered_out,
        }

        benchmarks = item.get("benchmarks")
        if isinstance(benchmarks, dict):
            aa_bm = benchmarks.get("artificial_analysis")
            if isinstance(aa_bm, dict):
                aa_sub = {k: v for k, v in aa_bm.items() if v is not None}
                meta_extra["embedded_aa_benchmarks"] = aa_sub
                ii = safe_float(aa_bm.get("intelligence_index"))
                if ii is not None:
                    observations.append(
                        RawObservation(
                            source_id=OPENROUTER_SOURCE_ID,
                            metric_id="aa_intelligence_index",
                            raw_model_name=model_id,
                            raw_score=ii,
                            provider_hint=vendor,
                            upstream_updated_at=release_date,
                            extra={
                                "mirror_of": "artificial_analysis",
                                "is_mirror": True,
                                "canonical_slug": canonical_slug,
                                "aa_sub_indices": aa_sub,
                            },
                        )
                    )

            da_bm = benchmarks.get("design_arena")
            if isinstance(da_bm, list):
                meta_extra["embedded_da_benchmarks"] = da_bm
                for entry in da_bm:
                    if not isinstance(entry, dict):
                        continue
                    arena = _METRIC_SLUG_RE.sub("_", str(entry.get("arena") or "models").strip().lower()).strip("_")
                    category = _METRIC_SLUG_RE.sub("_", str(entry.get("category") or "").strip().lower()).strip("_")
                    elo = safe_float(entry.get("elo"))
                    if not category or elo is None or elo < 500.0:
                        continue
                    if arena == "models" and category == "website":
                        metric_id = "design_arena_elo"
                    elif arena == "models":
                        metric_id = f"design_arena_{category}"
                    else:
                        metric_id = f"design_arena_{arena}_{category}"
                    observations.append(
                        RawObservation(
                            source_id=OPENROUTER_SOURCE_ID,
                            metric_id=metric_id,
                            raw_model_name=model_id,
                            raw_score=elo,
                            provider_hint=vendor,
                            upstream_updated_at=release_date,
                            extra={
                                "mirror_of": "design_arena",
                                "is_mirror": True,
                                "arena": arena,
                                "category": category,
                                "win_rate": safe_float(entry.get("win_rate")),
                                "rank": safe_int(entry.get("rank")),
                                "canonical_slug": canonical_slug,
                            },
                        )
                    )

        metadata.append(
            ModelMetaRecord(
                source_id=OPENROUTER_SOURCE_ID,
                raw_model_name=model_id,
                canonical_id_hint=model_id,
                display_name=display_name,
                provider=vendor,
                release_date=release_date,
                is_open_weight=is_open,
                is_chinese_provider=_is_chinese_provider(vendor),
                context_length=ctx_len if (ctx_len is not None and ctx_len > 0) else None,
                max_output_tokens=max_out if (max_out is not None and max_out > 0) else None,
                price_input_per_m=p_in,
                price_output_per_m=p_out,
                price_cache_read_per_m=p_cache,
                reasoning_options=reasoning_opts,
                extra=meta_extra,
            )
        )

    return SourceFetchResult(
        source_id=OPENROUTER_SOURCE_ID,
        ok=bool(metadata),
        fetched_at=fetched_at,
        upstream_updated_at=latest_date,
        observations=observations,
        metadata=metadata,
        etag_or_commit=etag,
        raw_record_count=len(rows),
    )


def parse_openrouter_from_cache(
    cache_dir: Path,
    *,
    fetched_at: str | None = None,
    etag: str | None = None,
) -> SourceFetchResult:
    """Re-parse OpenRouter from locally cached models.json without network calls."""
    ts = fetched_at or utc_now_iso()
    s_cache = cache_dir / OPENROUTER_SOURCE_ID if (cache_dir / OPENROUTER_SOURCE_ID).is_dir() else cache_dir
    try:
        payload = json.loads((s_cache / "models.json").read_text(encoding="utf-8"))
        return _parse_openrouter(payload, fetched_at=ts, etag=etag)
    except Exception as exc:
        return SourceFetchResult(
            source_id=OPENROUTER_SOURCE_ID,
            ok=False,
            fetched_at=ts,
            error=str(exc),
        )


def fetch_openrouter(proxy: str | None = None, cache_dir: Path | None = None) -> SourceFetchResult:
    """Fetch OpenRouter /api/v1/models pricing (x1e6 to USD/1M) + embedded AA/DA benchmarks."""
    fetched_at = utc_now_iso()
    s_cache = source_cache_dir(cache_dir, OPENROUTER_SOURCE_ID)

    try:
        with make_client(proxy=proxy, timeout=40.0) as client:
            payload, headers = fetch_json(
                client,
                OPENROUTER_MODELS_URL,
                cache_path=(s_cache / "models.json") if s_cache else None,
            )

        return _parse_openrouter(
            payload,
            fetched_at=fetched_at,
            etag=headers.get("etag"),
        )
    except Exception as exc:
        return SourceFetchResult(
            source_id=OPENROUTER_SOURCE_ID,
            ok=False,
            fetched_at=fetched_at,
            error=str(exc),
        )
