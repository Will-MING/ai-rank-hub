"""Terminal-Bench 4.1 adapter: tbench.ai RSC JSON primary + git sparse leaderboard/ enrichment."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any

from ..models import ModelMetaRecord, RawObservation, SourceFetchResult
from .http_utils import extract_rsc_stream, fetch_text, make_client, safe_float, safe_int, source_cache_dir, utc_now_iso

SOURCE_ID = "terminal_bench"
TBENCH_URL = "https://www.tbench.ai/"
TB_REPO_URL = "https://github.com/harbor-framework/terminal-bench.git"
TB_BLOB_BASE = "https://github.com/harbor-framework/terminal-bench/blob/main/leaderboard/submissions"

# Fallback prefix repair when sparse git enrichment doesn't match a row (e.g. "Opus 5.6" -> "Claude Opus 5.6").
_ANTHROPIC_SHORT_PREFIXES = ("opus ", "sonnet ", "haiku ", "fable ")

# Cloud / proxy LiteLLM prefixes that should always be stripped when wrapping another vendor's model.
_PROXY_HOST_PREFIXES = frozenset({"bedrock", "azure", "vertex", "vertex_ai", "litellm"})

# Expected provider prefixes per normalized model_org to detect LiteLLM/Claude-Code proxy mismatches
# (e.g. `anthropic/glm-5.3` with `model_org="Z.ai"`, or `openai/inkling-small-...` with Thinking Machines).
_VENDOR_PREFIX_CANDIDATES = frozenset(
    {"anthropic", "openai", "gemini", "google", "cohere", "mistral", "mistralai", "xai", "x-ai"}
)
_ORG_TO_ALLOWED_PREFIXES: dict[str, set[str]] = {
    "anthropic": {"anthropic"},
    "openai": {"openai"},
    "google": {"google", "gemini"},
    "z.ai": {"z-ai", "zai", "zhipu", "zhipuai"},
    "zhipu": {"z-ai", "zai", "zhipu", "zhipuai"},
    "deepseek": {"deepseek"},
    "alibaba": {"alibaba", "qwen", "dashscope"},
    "moonshot": {"moonshot", "moonshotai"},
    "meta": {"meta", "meta-llama"},
    "amazon": {"amazon"},
    "xiaomi": {"xiaomi"},
    "tencent": {"tencent"},
    "mistral": {"mistral", "mistralai"},
    "minimax": {"minimax"},
    "xai": {"xai", "x-ai"},
    "nvidia": {"nvidia"},
    "reflection": {"reflection"},
    "fireworks": {"fireworks"},
    "thinking machines": {"thinkingmachines"},
}


def _sanitize_sf_model_name(sf_model_name: str, model_org: str | None) -> str:
    """Strip misleading LiteLLM/Claude-Code proxy prefixes conflicting with authoritative model_org."""
    cleaned = sf_model_name.strip()
    if "/" not in cleaned:
        return cleaned

    prefix, rest = cleaned.split("/", 1)
    p_low = prefix.strip().lower()
    if p_low in _PROXY_HOST_PREFIXES:
        return rest.strip()

    if model_org and p_low in _VENDOR_PREFIX_CANDIDATES:
        org_low = model_org.strip().lower()
        allowed: set[str] | None = None
        for org_key, pfx_set in _ORG_TO_ALLOWED_PREFIXES.items():
            if org_key in org_low:
                allowed = pfx_set
                break
        if allowed is not None and p_low not in allowed:
            return rest.strip()

    return cleaned


def _index_submissions_dir(
    sub_dir: Path,
) -> tuple[dict[tuple[Any, ...], dict[str, str]], dict[tuple[str, str, str], dict[str, str]]]:
    by_exact: dict[tuple[Any, ...], dict[str, str]] = {}
    by_label: dict[tuple[str, str, str], dict[str, str]] = {}
    if not sub_dir.is_dir():
        return by_exact, by_label

    for fp in sorted(sub_dir.glob("*.json")):
        try:
            data = json.loads(fp.read_text(encoding="utf-8"))
        except Exception:
            continue
        if not isinstance(data, dict):
            continue
        sf = data.get("source_filter") or {}
        md = data.get("metadata") or {}
        mt = data.get("metrics") or {}
        sf_model = str(sf.get("model_name") or "").strip() if isinstance(sf, dict) else ""
        if not sf_model:
            continue

        info = {
            "sf_model_name": sf_model,
            "ref_url": f"{TB_BLOB_BASE}/{fp.name}",
            "submission_file": fp.name,
            "leaderboard": str(data.get("leaderboard") or ""),
        }
        agent_label = str(((md.get("agent_display") or {}).get("label")) or "").strip().lower()
        model_label = str(((md.get("model_display") or {}).get("label")) or "").strip().lower()
        effort = str(md.get("reasoning_effort") or "").strip().lower()
        date_str = str(md.get("date") or "").strip()
        acc = safe_float(mt.get("accuracy"))
        n_trials = safe_int(mt.get("n_trials"))

        if acc is not None and n_trials is not None:
            acc_key = round(acc, 2)
            if model_label:
                by_exact[(model_label, acc_key, n_trials, agent_label, date_str)] = info
                by_exact.setdefault((model_label, acc_key, n_trials, agent_label), info)
                by_exact.setdefault((model_label, acc_key, n_trials), info)
        if model_label:
            by_label.setdefault((model_label, effort, agent_label), info)
            by_label.setdefault((model_label, effort, ""), info)
    return by_exact, by_label


def _extract_tbench_payload(html: str) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    rsc_text = extract_rsc_stream(html)
    decoder = json.JSONDecoder()

    # Locate the JSON object containing both dict `leaderboard` (with `id`) and list `rows`.
    for marker in ('{"leaderboard":{"id":', '{"leaderboard":{'):
        search_from = 0
        while True:
            idx = rsc_text.find(marker, search_from)
            if idx == -1:
                break
            try:
                obj, _ = decoder.raw_decode(rsc_text, idx)
            except json.JSONDecodeError:
                search_from = idx + 1
                continue
            if (
                isinstance(obj, dict)
                and isinstance(obj.get("leaderboard"), dict)
                and isinstance(obj.get("rows"), list)
                and obj["rows"]
            ):
                return obj["leaderboard"], obj["rows"]
            search_from = idx + 1

    raise ValueError("Could not locate Terminal-Bench leaderboard/rows JSON object in tbench.ai RSC stream")


def _run_git(args: list[str], cwd: Path | None = None, proxy: str | None = None, timeout: int = 45) -> None:
    cmd = ["git"]
    if proxy:
        cmd.extend(["-c", f"http.proxy={proxy}", "-c", f"https.proxy={proxy}"])
    cmd.extend(args)
    env = dict(os.environ)
    env["GIT_TERMINAL_PROMPT"] = "0"
    subprocess.run(
        cmd,
        cwd=str(cwd) if cwd else None,
        env=env,
        check=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=timeout,
    )


def _load_sparse_submissions(
    cache_dir: Path | None,
    proxy: str | None,
    *,
    offline: bool = False,
) -> tuple[dict[tuple[Any, ...], dict[str, str]], dict[tuple[str, str, str], dict[str, str]], str | None]:
    """Sparse-checkout leaderboard/ submissions to recover authoritative source_filter.model_name."""
    by_exact: dict[tuple[Any, ...], dict[str, str]] = {}
    by_label: dict[tuple[str, str, str], dict[str, str]] = {}

    tmp_ctx: tempfile.TemporaryDirectory[str] | None = None
    if cache_dir is not None:
        repo_dir = cache_dir / "terminal-bench-sparse"
    else:
        tmp_ctx = tempfile.TemporaryDirectory(prefix="tb_sparse_")
        repo_dir = Path(tmp_ctx.name) / "repo"

    warning: str | None = None
    try:
        if not offline:
            def _fresh_sparse_clone() -> None:
                if repo_dir.exists():
                    shutil.rmtree(repo_dir, ignore_errors=True)
                repo_dir.parent.mkdir(parents=True, exist_ok=True)
                _run_git(
                    ["clone", "--depth", "1", "--filter=blob:none", "--sparse", TB_REPO_URL, str(repo_dir)],
                    proxy=proxy,
                    timeout=45,
                )
                _run_git(["sparse-checkout", "set", "leaderboard"], cwd=repo_dir, proxy=proxy, timeout=30)

            if (repo_dir / ".git").exists():
                try:
                    _run_git(["fetch", "--depth", "1", "origin", "main"], cwd=repo_dir, proxy=proxy, timeout=30)
                    _run_git(["reset", "--hard", "FETCH_HEAD"], cwd=repo_dir, proxy=proxy, timeout=20)
                except Exception:
                    _fresh_sparse_clone()
            else:
                _fresh_sparse_clone()

        sub_dir = repo_dir / "leaderboard" / "submissions"
        if not sub_dir.is_dir():
            return by_exact, by_label, "sparse checkout missing leaderboard/submissions"
        by_exact, by_label = _index_submissions_dir(sub_dir)
    except Exception as exc:
        warning = f"sparse git enrichment skipped: {exc}"
    finally:
        if tmp_ctx is not None:
            tmp_ctx.cleanup()

    return by_exact, by_label, warning


def _repair_model_label(label: str, org: str | None) -> str:
    clean = label.strip()
    if org and org.strip().lower() == "anthropic":
        low = clean.lower()
        if not low.startswith("claude") and any(low.startswith(p) for p in _ANTHROPIC_SHORT_PREFIXES):
            return f"Claude {clean}"
    return clean


def _format_raw_model_name(base_name: str, effort: str | None) -> str:
    if not effort:
        return base_name
    eff = effort.strip().lower()
    if not eff:
        return base_name
    if f"({eff})" in base_name.lower() or f"[{eff}]" in base_name.lower():
        return base_name
    return f"{base_name} ({eff})"


def _parse_tbench(
    leaderboard: dict[str, Any],
    rows: list[dict[str, Any]],
    by_exact: dict[tuple[Any, ...], dict[str, str]],
    by_label: dict[tuple[str, str, str], dict[str, str]],
    *,
    fetched_at: str,
    etag: str | None = None,
    sparse_warning: str | None = None,
) -> SourceFetchResult:
    updated_at = str(leaderboard.get("updated_at") or "").strip() or None
    lb_name = str(leaderboard.get("name") or "").strip() or None

    observations: list[RawObservation] = []
    metadata: list[ModelMetaRecord] = []
    routers_filtered = 0
    enriched_count = 0

    for row in rows:
        if not isinstance(row, dict):
            continue
        status = str(row.get("status") or "display").strip().lower()
        if status != "display":
            continue

        md = row.get("metadata") or {}
        mt = row.get("metrics") or {}
        if not isinstance(md, dict) or not isinstance(mt, dict):
            continue

        if md.get("is_router") is True:
            routers_filtered += 1
            continue

        accuracy = safe_float(mt.get("accuracy"))
        if accuracy is None or not (0.0 <= accuracy <= 100.5):
            continue

        model_display_obj = md.get("model_display") or {}
        model_org_obj = md.get("model_org") or {}
        agent_display_obj = md.get("agent_display") or {}
        agent_org_obj = md.get("agent_org") or {}

        model_label = str(model_display_obj.get("label") or "").strip() if isinstance(model_display_obj, dict) else ""
        model_org = str(model_org_obj.get("label") or "").strip() or None if isinstance(model_org_obj, dict) else None
        agent_label = str(agent_display_obj.get("label") or "").strip() if isinstance(agent_display_obj, dict) else ""
        agent_org = str(agent_org_obj.get("label") or "").strip() or None if isinstance(agent_org_obj, dict) else None
        agent_norm = agent_label.lower()
        effort = str(md.get("reasoning_effort") or "").strip().lower() or None
        row_date = str(md.get("date") or "").strip() or None
        n_trials = safe_int(mt.get("n_trials") or row.get("n_trials"))

        if not model_label:
            continue

        # Attempt authoritative source_filter.model_name recovery from sparse clone.
        # Always include model_label in match keys to prevent colliding tied rows (e.g. Opus 5.5 vs Fable 5.2).
        match_info: dict[str, str] | None = None
        acc_key = round(accuracy, 2)
        label_low = model_label.lower()
        if n_trials is not None:
            match_info = by_exact.get((label_low, acc_key, n_trials, agent_norm, row_date or ""))
            if match_info is None:
                match_info = by_exact.get((label_low, acc_key, n_trials, agent_norm))
            if match_info is None:
                match_info = by_exact.get((label_low, acc_key, n_trials))
        if match_info is None:
            match_info = by_label.get((label_low, effort or "", agent_norm))
        if match_info is None:
            match_info = by_label.get((label_low, effort or "", ""))

        sf_model_name: str | None = None
        ref_url: str | None = None
        if match_info is not None:
            sf_model_name = match_info["sf_model_name"]
            ref_url = match_info["ref_url"]
            enriched_count += 1
            base_name = _sanitize_sf_model_name(sf_model_name, model_org)
        else:
            base_name = _repair_model_label(model_label, model_org)

        raw_model_name = _format_raw_model_name(base_name, effort)

        ci_hw = safe_float(mt.get("accuracy_ci95_half_width"))
        ci_low = max(0.0, accuracy - ci_hw) if ci_hw is not None else None
        ci_high = min(100.0, accuracy + ci_hw) if ci_hw is not None else None

        total_cost = safe_float(mt.get("total_cost_usd"))
        avg_cost = (total_cost / n_trials) if (total_cost is not None and n_trials and n_trials > 0) else None
        avg_duration = safe_float(mt.get("avg_trial_duration_sec"))
        total_tokens = safe_int(mt.get("total_tokens"))
        output_tokens = safe_int(mt.get("output_tokens"))
        tb_out_tok_per_trial = (
            (output_tokens / n_trials) if (output_tokens is not None and n_trials and n_trials > 0) else None
        )
        tb_total_tok_per_trial = (
            (total_tokens / n_trials) if (total_tokens is not None and n_trials and n_trials > 0) else None
        )

        extra: dict[str, Any] = {
            "leaderboard_name": lb_name,
            "rank": safe_int(row.get("rank")),
            "model_display_label": model_label,
            "agent_label": agent_label,
            "agent_norm": agent_norm,
            "agent_org": agent_org,
            "reasoning_effort": effort,
            "date": row_date,
            "routers_filtered": routers_filtered,
        }
        if sf_model_name:
            extra["source_filter_model_name"] = sf_model_name
        if ref_url:
            extra["ref_url"] = ref_url
        if total_cost is not None:
            extra["tb_total_cost_usd"] = total_cost
        if avg_cost is not None:
            extra["tb_avg_cost"] = avg_cost
        if avg_duration is not None:
            extra["avg_trial_duration_sec"] = avg_duration
        if total_tokens is not None:
            extra["total_tokens"] = total_tokens
        if output_tokens is not None:
            extra["output_tokens"] = output_tokens
        if tb_out_tok_per_trial is not None:
            extra["tb_out_tok_per_trial"] = tb_out_tok_per_trial
        if tb_total_tok_per_trial is not None:
            extra["tb_total_tok_per_trial"] = tb_total_tok_per_trial
        for k in ("pass_at_2", "pass_at_3", "pass_at_4", "pass_at_5"):
            pv = safe_float(mt.get(k))
            if pv is not None:
                extra[k] = pv

        observations.append(
            RawObservation(
                source_id=SOURCE_ID,
                metric_id="terminal_bench_4",
                raw_model_name=raw_model_name,
                raw_score=accuracy,
                ci_low=ci_low,
                ci_high=ci_high,
                votes_or_trials=n_trials,
                provider_hint=model_org,
                upstream_updated_at=row_date or updated_at,
                extra=extra,
            )
        )

        meta_extra: dict[str, Any] = {
            "tb_total_cost_usd": total_cost,
            "tb_avg_cost": avg_cost,
            "avg_trial_duration_sec": avg_duration,
            "total_tokens": total_tokens,
            "output_tokens": output_tokens,
            "tb_out_tok_per_trial": tb_out_tok_per_trial,
            "tb_total_tok_per_trial": tb_total_tok_per_trial,
            "agent_norm": agent_norm,
            "reasoning_effort": effort,
            "source_filter_model_name": sf_model_name,
            "enriched_from_sparse_git": sf_model_name is not None,
        }
        metadata.append(
            ModelMetaRecord(
                source_id=SOURCE_ID,
                raw_model_name=raw_model_name,
                canonical_id_hint=base_name if sf_model_name else None,
                display_name=base_name,
                provider=model_org,
                release_date=row_date,
                extra=meta_extra,
            )
        )

    return SourceFetchResult(
        source_id=SOURCE_ID,
        ok=bool(observations),
        fetched_at=fetched_at,
        upstream_updated_at=updated_at,
        observations=observations,
        metadata=metadata,
        error=sparse_warning,
        etag_or_commit=etag or f"{lb_name}:{enriched_count}",
        raw_record_count=len(rows),
    )


def parse_from_cache(
    cache_dir: Path,
    *,
    fetched_at: str | None = None,
    etag: str | None = None,
) -> SourceFetchResult:
    """Re-parse Terminal-Bench from locally cached HTML + sparse submissions without network calls."""
    ts = fetched_at or utc_now_iso()
    s_cache = cache_dir / SOURCE_ID if (cache_dir / SOURCE_ID).is_dir() else cache_dir
    try:
        html = (s_cache / "tbench_home.html").read_text(encoding="utf-8")
        leaderboard, rows = _extract_tbench_payload(html)
        by_exact, by_label, sparse_warning = _load_sparse_submissions(s_cache, proxy=None, offline=True)
        return _parse_tbench(
            leaderboard,
            rows,
            by_exact,
            by_label,
            fetched_at=ts,
            etag=etag,
            sparse_warning=sparse_warning,
        )
    except Exception as exc:
        return SourceFetchResult(
            source_id=SOURCE_ID,
            ok=False,
            fetched_at=ts,
            error=str(exc),
        )


def fetch(proxy: str | None = None, cache_dir: Path | None = None) -> SourceFetchResult:
    """Fetch Terminal-Bench 4.1 leaderboard from tbench.ai enriched with sparse GitHub submissions."""
    fetched_at = utc_now_iso()
    s_cache = source_cache_dir(cache_dir, SOURCE_ID)

    try:
        with make_client(proxy=proxy, timeout=40.0) as client:
            html, headers = fetch_text(
                client,
                TBENCH_URL,
                cache_path=(s_cache / "tbench_home.html") if s_cache else None,
            )
        leaderboard, rows = _extract_tbench_payload(html)
        by_exact, by_label, sparse_warning = _load_sparse_submissions(s_cache, proxy, offline=False)

        return _parse_tbench(
            leaderboard,
            rows,
            by_exact,
            by_label,
            fetched_at=fetched_at,
            etag=headers.get("etag"),
            sparse_warning=sparse_warning,
        )
    except Exception as exc:
        return SourceFetchResult(
            source_id=SOURCE_ID,
            ok=False,
            fetched_at=fetched_at,
            error=str(exc),
        )
