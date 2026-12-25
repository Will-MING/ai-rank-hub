"""Shared HTTP, gzip, RSC decoding, caching, and parsing helpers for source adapters."""

from __future__ import annotations

import gzip
import json
import math
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx

DEFAULT_USER_AGENT = "ai-rank-hub/1.0 (+https://github.com/Will-MING/ai-rank-hub)"
_RETRYABLE_STATUS_CODES = {429, 500, 502, 503, 504}
_NEXT_F_PUSH_RE = re.compile(r'self\.__next_f\.push\(\[1,"((?:\\.|[^"\\])*)"\]\)')


def utc_now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 format with trailing Z."""
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def maybe_decompress_gzip(data: bytes) -> bytes:
    """Decompress raw bytes if they start with the gzip magic header (\\x1f\\x8b)."""
    if len(data) >= 2 and data[:2] == b"\x1f\x8b":
        try:
            return gzip.decompress(data)
        except OSError:
            return data
    return data


def make_client(
    proxy: str | None = None,
    timeout: float = 30.0,
    headers: dict[str, str] | None = None,
) -> httpx.Client:
    """Create a configured httpx.Client respecting explicit proxy or environment proxy."""
    merged_headers = {
        "User-Agent": DEFAULT_USER_AGENT,
        "Accept": "*/*",
    }
    if headers:
        merged_headers.update(headers)
    kwargs: dict[str, Any] = {
        "timeout": httpx.Timeout(timeout),
        "follow_redirects": True,
        "headers": merged_headers,
        "trust_env": True,
    }
    if proxy:
        kwargs["proxy"] = proxy
    return httpx.Client(**kwargs)


def fetch_bytes(
    client: httpx.Client,
    url: str,
    *,
    cache_path: Path | None = None,
    max_retries: int = 2,
    backoff_base: float = 1.5,
    headers: dict[str, str] | None = None,
) -> tuple[bytes, httpx.Headers]:
    """Fetch raw bytes with retry/backoff and automatic gzip magic decompression."""
    last_exc: Exception | None = None
    for attempt in range(max_retries + 1):
        try:
            resp = client.get(url, headers=headers)
            if resp.status_code in _RETRYABLE_STATUS_CODES and attempt < max_retries:
                time.sleep(backoff_base * (2**attempt))
                continue
            resp.raise_for_status()
            body = maybe_decompress_gzip(resp.content)
            if cache_path is not None:
                cache_path.parent.mkdir(parents=True, exist_ok=True)
                tmp_path = cache_path.with_suffix(cache_path.suffix + ".tmp")
                tmp_path.write_bytes(body)
                tmp_path.replace(cache_path)
            return body, resp.headers
        except (httpx.RequestError, httpx.HTTPStatusError) as exc:
            last_exc = exc
            if isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code not in _RETRYABLE_STATUS_CODES:
                raise
            if attempt < max_retries:
                time.sleep(backoff_base * (2**attempt))
            else:
                raise
    assert last_exc is not None
    raise last_exc


def fetch_text(
    client: httpx.Client,
    url: str,
    *,
    cache_path: Path | None = None,
    max_retries: int = 2,
    backoff_base: float = 1.5,
    headers: dict[str, str] | None = None,
    encoding: str = "utf-8",
) -> tuple[str, httpx.Headers]:
    """Fetch URL and decode as text (handling forced gzip streams)."""
    body, resp_headers = fetch_bytes(
        client,
        url,
        cache_path=cache_path,
        max_retries=max_retries,
        backoff_base=backoff_base,
        headers=headers,
    )
    return body.decode(encoding, errors="replace"), resp_headers


def fetch_json(
    client: httpx.Client,
    url: str,
    *,
    cache_path: Path | None = None,
    max_retries: int = 2,
    backoff_base: float = 1.5,
    headers: dict[str, str] | None = None,
) -> tuple[Any, httpx.Headers]:
    """Fetch URL and parse JSON payload (handling forced gzip streams)."""
    text, resp_headers = fetch_text(
        client,
        url,
        cache_path=cache_path,
        max_retries=max_retries,
        backoff_base=backoff_base,
        headers=headers,
    )
    return json.loads(text), resp_headers


def extract_rsc_stream(html: str) -> str:
    """Concatenate and decode Next.js App Router self.__next_f.push([1, "..."]) payloads."""
    chunks: list[str] = []
    for raw_chunk in _NEXT_F_PUSH_RE.findall(html):
        try:
            decoded = json.loads(f'"{raw_chunk}"')
        except json.JSONDecodeError:
            continue
        chunks.append(decoded)
    return "".join(chunks)


def safe_float(value: Any) -> float | None:
    """Convert value to finite float, returning None for empty/null/NaN/Inf."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, str):
        stripped = value.strip()
        if not stripped or stripped.lower() in {"nan", "inf", "-inf", "n/a", "null", "none", "-"}:
            return None
        value = stripped
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(num):
        return None
    return num


def safe_int(value: Any) -> int | None:
    """Convert value to int safely via safe_float."""
    num = safe_float(value)
    if num is None:
        return None
    return int(round(num))


def source_cache_dir(cache_dir: Path | None, source_id: str) -> Path | None:
    """Return per-source cache subdirectory when caching is enabled."""
    if cache_dir is None:
        return None
    sub = cache_dir / source_id
    sub.mkdir(parents=True, exist_ok=True)
    return sub
