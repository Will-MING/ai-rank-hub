"""Comprehensive unit & integration tests T01-T12 for PrismRank core engine."""

from __future__ import annotations

import json
import math
import subprocess
from pathlib import Path

import pytest

from pipeline.build import run_pipeline
from pipeline.calibrate import calibrate_anchors
from pipeline.common import (
    ALIASES_YAML,
    ANCHORS_JSON,
    BUCKET_ORDER,
    CHECKPOINT_ID_RE,
    EFFORT_TIERS,
    FAMILY_ID_RE,
    SOURCE_IDS,
    SOURCES_YAML,
    load_json,
    load_pipeline_configs,
    reconcile_source_result,
    resolve_proxy,
    utc_now_iso,
)
from pipeline.models import ModelMetaRecord, RawObservation, SourceFetchResult
from pipeline.resolver import EntityResolver
from pipeline.scoring import (
    CORE_BENCHMARK_SOURCE_IDS,
    aggregate_model_buckets,
    apply_group_caps,
    apply_source_filter,
    build_scoring_config_dict,
    normalize_disabled_sources,
    percentile_type7,
    recompute_all,
    scale_dual_anchor,
    scale_metric_observations,
    scale_robust_z_batch,
    score_dataset,
    spearman_corr,
    transform_value,
)


@pytest.fixture(scope="module")
def configs():
    return load_pipeline_configs(SOURCES_YAML, ALIASES_YAML, ANCHORS_JSON)


def _make_synthetic_model(
    eval_id: str,
    bucket_scores: dict[str, tuple[float | None, float, int]],
    *,
    family_id: str | None = None,
    price: float | None = 1.0,
    release_date: str | None = "2026-11-01",
) -> dict:
    fid = family_id or eval_id.split("::")[0].split("@")[0]
    cp_id = eval_id.split("::")[0]
    effort = eval_id.split("::")[1] if "::" in eval_id else "default"
    return {
        "eval_variant_id": eval_id,
        "checkpoint_id": cp_id,
        "family_id": fid,
        "display_name": eval_id,
        "family_name": fid,
        "provider": "openai",
        "provider_label": "OpenAI",
        "effort": effort,
        "is_reasoning": effort != "non-thinking",
        "is_open_weights": False,
        "is_domestic": False,
        "release_date": release_date,
        "context_k": 200,
        "params_b": None,
        "active_params_b": None,
        "tier": "library",
        "rank": None,
        "is_family_best": False,
        "composite_score": None,
        "obs_weighted_mean": None,
        "coverage": 0.0,
        "covered_buckets": 0,
        "shrinkage_alpha": 0.75,
        "shrinkage_delta": 0.0,
        "rank_delta_7d": None,
        "rank_delta_30d": None,
        "value_utility": None,
        "is_pareto": False,
        "pricing": {
            "input": price,
            "output": price,
            "cached": None,
            "blended_3to1": price,
            "is_free_tier": (price == 0.0),
            "source": "models_dev" if price is not None else None,
            "lb_avg_cost": None,
            "tb_avg_cost": None,
        },
        "perf": {"tok_s": 80.0, "ttft_s": 1.0, "source": "artificial_analysis"},
        "epoch_eci": None,
        "buckets": {
            b: {
                "score": bucket_scores.get(b, (None, 0.0, 0))[0],
                "coverage": bucket_scores.get(b, (None, 0.0, 0))[1],
                "n": bucket_scores.get(b, (None, 0.0, 0))[2],
            }
            for b in BUCKET_ORDER
        },
        "metrics": {},
    }


# ============================================================================
# T01: Weight conservation across buckets, metrics, and presets
# ============================================================================

def test_t01_weight_conservation(configs):
    sources_cfg, _, anchors_cfg = configs
    assert set(sources_cfg["sources"].keys()) == set(SOURCE_IDS)
    assert len(sources_cfg["sources"]) == 10
    assert len(sources_cfg["buckets"]) == 5

    # Default bucket weights sum == 1.0
    dw = sources_cfg["scoring"]["default_weights"]
    assert abs(sum(dw[b] for b in BUCKET_ORDER) - 1.0) <= 1e-6

    # All 21 active metrics (16 core + 5 optional) present and core sums == 1.0 per bucket
    metrics = anchors_cfg["metrics"]
    assert len(metrics) == 21
    core_count = sum(1 for m in metrics.values() if m["role"] == "core")
    opt_count = sum(1 for m in metrics.values() if m["role"] == "optional")
    assert core_count == 16
    assert opt_count == 5

    for b in BUCKET_ORDER:
        core_sum = sum(
            m["base_weight"]
            for m in metrics.values()
            if m["bucket_id"] == b and m["counts_toward_coverage"]
        )
        assert abs(core_sum - 1.0) <= 1e-6, f"Bucket {b} core weights sum to {core_sum}"

    # All 5 presets sum == 1.0
    presets = sources_cfg["presets"]
    assert len(presets) == 5
    for p in presets:
        wsum = sum(p["weights"][b] for b in BUCKET_ORDER)
        assert abs(wsum - 1.0) <= 1e-6, f"Preset {p['id']} weights sum to {wsum}"

    # sources.yaml metrics stay consistent with anchors.json
    assert set(sources_cfg["metrics"].keys()) == set(metrics.keys())


# ============================================================================
# T02: 40/85 dual-anchor linearity, uncapped top, non-negative floor
# ============================================================================

def test_t02_dual_anchor_properties():
    a40, a85 = 1280.0, 1460.0
    assert scale_dual_anchor(a40, a40, a85) == pytest.approx(40.0)
    assert scale_dual_anchor(a85, a40, a85) == pytest.approx(85.0)
    # Uncapped top: one full anchor span above a85 -> 130.0
    assert scale_dual_anchor(a85 + (a85 - a40), a40, a85) == pytest.approx(130.0)
    # Extreme low outlier clamped at 0.0
    assert scale_dual_anchor(500.0, a40, a85) == pytest.approx(0.0)

    # Check semantic pre-transforms
    assert transform_value(0.624, "unit_to_pct") == pytest.approx(62.4)
    assert transform_value(50.0, "logit_pct") == pytest.approx(0.0)
    assert transform_value(10.0, "identity", higher_is_better=False) == pytest.approx(-10.0)
    assert transform_value(0.0, "log1p_inv") == pytest.approx(0.0)


# ============================================================================
# T03: Zero dynamic Min-Max pollution
# ============================================================================

def test_t03_no_dynamic_minmax_pollution(configs):
    _, _, anchors_cfg = configs
    mcfg = anchors_cfg["metrics"]["lmarena_overall"]
    baseline = {"m1": 1300.0, "m2": 1400.0, "m3": 1490.0}
    _, scaled_before, _ = scale_metric_observations(baseline, mcfg, metric_id="lmarena_overall")

    polluted = {**baseline, "extreme_high": 3000.0, "extreme_low": 100.0}
    _, scaled_after, warns = scale_metric_observations(polluted, mcfg, metric_id="lmarena_overall")

    assert any("invalid_raw" in w for w in warns)  # elo=100 rejected by physical domain guard
    for k in baseline:
        assert scaled_after[k] == scaled_before[k]


# ============================================================================
# T04: Robust Z-score fallback degeneracy protection
# ============================================================================

def test_t04_robust_z_degeneracy():
    # Single sample
    s1, w1 = scale_robust_z_batch({"only_model": 1350.0}, metric_id="design_arena_elo")
    assert s1["only_model"] == pytest.approx(62.5)
    assert any("degenerate_metric" in w for w in w1)

    # All tied values
    tied = {f"m{i}": 42.0 for i in range(10)}
    s2, w2 = scale_robust_z_batch(tied, metric_id="arc_agi_3")
    assert all(v == pytest.approx(62.5) for v in s2.values())
    assert any("degenerate_metric" in w for w in w2)

    # Normal distribution -> median maps to 62.5
    spread = {f"m{i}": float(10 + i * 5) for i in range(5)}
    s3, w3 = scale_robust_z_batch(spread, metric_id="lmarena_agent")
    assert s3["m2"] == pytest.approx(62.5)
    assert not w3


# ============================================================================
# T05: Kish correlation discount & iterative water-filling group_cap
# ============================================================================

def test_t05_kish_discount_and_group_cap():
    # 3 identical clones (rho=1.0) in group 'dup' vs 1 independent metric in group 'ind'
    rho = 1.0
    raw_weights = {}
    groups = {"clone_1": "dup", "clone_2": "dup", "clone_3": "dup", "ind": "ind"}
    group_caps = {"dup": 0.60, "ind": 1.00}

    # Each clone has base_weight=0.5, redundancy = 2*1.0 = 2.0 -> gamma = 1/3 -> 0.5/3
    for c in ("clone_1", "clone_2", "clone_3"):
        raw_weights[c] = 0.5 * (1.0 / (1.0 + 2.0 * rho))
    raw_weights["ind"] = 0.5 * 1.0

    capped = apply_group_caps(raw_weights, groups, group_caps)
    assert sum(capped.values()) == pytest.approx(1.0)
    # Sum of 3 clones equals exactly 1 unit of base_weight (0.5) — same as 'ind' (0.5)
    assert sum(capped[f"clone_{i}"] for i in range(1, 4)) == pytest.approx(0.5)
    assert capped["ind"] == pytest.approx(0.5)

    # Tighter cap test: dup tries to take 0.80 raw share but capped at 0.45
    capped_tight = apply_group_caps(
        {"a1": 0.4, "a2": 0.4, "b1": 0.2},
        {"a1": "A", "a2": "A", "b1": "B"},
        {"A": 0.45, "B": 1.0},
    )
    assert capped_tight["a1"] + capped_tight["a2"] == pytest.approx(0.45)
    assert capped_tight["b1"] == pytest.approx(0.55)
    assert sum(capped_tight.values()) == pytest.approx(1.0)

    # Spearman sanity check
    assert spearman_corr([1, 2, 3, 4, 5], [10, 20, 30, 40, 50]) == pytest.approx(1.0)
    assert spearman_corr([1, 2, 3, 4, 5], [5, 4, 3, 2, 1]) == pytest.approx(-1.0)


# ============================================================================
# T06: Optional metrics confer zero coverage penalty
# ============================================================================

def test_t06_optional_zero_penalty(configs):
    sources_cfg, _, anchors_cfg = configs
    metrics_cfg = anchors_cfg["metrics"]
    scoring_cfg = build_scoring_config_dict(sources_cfg)

    scaled_with_opt = {
        "lmarena_overall": {"m": 80.0},
        "livebench_design": {"m": 75.0},
        "lmarena_webdev": {"m": 90.0},
        "design_arena_elo": {"m": 85.0},
        "arc_agi_3": {"m": 70.0},
        "lmarena_agent": {"m": 88.0},
        "livebench_reasoning": {"m": 82.0},
        "terminal_bench_4": {"m": 79.0},
    }
    scaled_no_opt = {
        k: v for k, v in scaled_with_opt.items() if metrics_cfg[k]["role"] == "core"
    }

    b_with, _ = aggregate_model_buckets("m", scaled_with_opt, scaled_with_opt, {}, metrics_cfg, {})
    b_without, _ = aggregate_model_buckets("m", scaled_no_opt, scaled_no_opt, {}, metrics_cfg, {})

    for b in BUCKET_ORDER:
        assert b_with[b]["coverage"] == pytest.approx(b_without[b]["coverage"])

    # Also confirm optional-only bucket does NOT contribute to covered_buckets or coverage
    m_with = _make_synthetic_model(
        "m::default",
        {b: (v["score"], v["coverage"], v["n"]) for b, v in b_with.items()},
    )
    m_without = _make_synthetic_model(
        "m::default",
        {b: (v["score"], v["coverage"], v["n"]) for b, v in b_without.items()},
    )
    r_with = recompute_all([m_with], scoring_cfg["default_weights"], scoring_cfg)["m::default"]
    r_without = recompute_all([m_without], scoring_cfg["default_weights"], scoring_cfg)["m::default"]
    assert r_with["coverage"] == pytest.approx(r_without["coverage"])
    assert r_with["covered_buckets"] == r_without["covered_buckets"]


# ============================================================================
# T07: Anti-gaming shrinkage & zero free-ride for weak models
# ============================================================================

def test_t07_shrinkage_anti_gaming_and_weak_no_freeride(configs):
    sources_cfg, _, _ = configs
    cfg = build_scoring_config_dict(sources_cfg, default_prior_p35=55.0)

    # Create 5 main cohort peers with deterministic P35 == 55.0
    # Sorted: [40, 50, 60, 70, 80]; h = 0.35 * 4 = 1.4 -> 50 + 0.4 * (60-50) = 54.0
    # Tune so exact P35 == 55.0: [45, 50, 62.5, 70, 80] -> 50 + 0.4*12.5 = 55.0
    peers = [
        _make_synthetic_model(
            f"peer-{i}::default",
            {b: (val, 1.0, 2) for b in BUCKET_ORDER},
        )
        for i, val in enumerate([45.0, 50.0, 62.5, 70.0, 80.0])
    ]

    # Single-bucket high-scorer: C = 0.25, obs = 92.0 -> alpha=0.75, mu0=55 -> 0.25*92 + 0.75*55 = 64.25
    gamer = _make_synthetic_model("gamer::default", {"reasoning_math": (92.0, 1.0, 3)})
    # Well-rounded flagship: C = 0.85+0.05 = 0.90, obs = 85.0 -> alpha=0.15, mu0=55 -> 80.50
    flagship = _make_synthetic_model(
        "flagship::default",
        {
            "human_pref": (85.0, 1.0, 3),
            "reasoning_math": (85.0, 1.0, 5),
            "coding_agent": (85.0, 1.0, 5),
            "chinese": (85.0, 0.5, 2),       # contributes 0.15 * 0.5 = 0.075
            "composite_scale": (85.0, 0.8333333333, 2),  # contributes 0.15 * 0.8333 = 0.125 -> total C = 0.90
        },
    )
    # Weak sparse model: obs = 35.0 (< 55.0), C = 0.30 -> mu0 = 35.0 -> composite == 35.0, delta == 0.0
    weak = _make_synthetic_model(
        "weak::default",
        {"coding_agent": (35.0, 1.0, 3), "composite_scale": (35.0, 1.0 / 3.0, 1)},
    )

    # Note: peers alone determine P35 only if flagship isn't in main; keep gamer/weak non-main
    # Check exact P35 dynamically from main cohort = peers + flagship
    res = recompute_all([*peers, gamer, flagship, weak], cfg["default_weights"], cfg)
    assert res["gamer::default"]["tier"] == "preview"
    assert res["flagship::default"]["tier"] == "main"
    assert res["gamer::default"]["composite_score"] < res["flagship::default"]["composite_score"]

    assert res["weak::default"]["composite_score"] == pytest.approx(35.0)
    assert res["weak::default"]["shrinkage_delta"] == pytest.approx(0.0)

    # Direct exact arithmetic check matching v2 quadratic shrinkage curve
    assert res["gamer::default"]["prior_p35"] >= 54.0
    # At C=0.25: (0.75^2)/(0.25+0.15) = 1.40625 -> clipped to 0.75 (full anti-gaming!)
    assert res["gamer::default"]["shrinkage_alpha"] == pytest.approx(0.75)
    # At C=0.90: (0.10^2)/(0.90+0.15) = 0.0095238 (gentle flagship penalty, zero at C=1.0)
    expected_flag_alpha = (0.10 ** 2) / (0.90 + 0.15)
    assert res["flagship::default"]["shrinkage_alpha"] == pytest.approx(expected_flag_alpha, abs=1e-4)
    assert res["peer-4::default"]["shrinkage_alpha"] == pytest.approx(0.0)


# ============================================================================
# T08: Three-tier admission & extreme single-bucket slider
# ============================================================================

def test_t08_admission_tiers_and_single_bucket_slider(configs):
    sources_cfg, _, _ = configs
    cfg = build_scoring_config_dict(sources_cfg, default_prior_p35=55.0)

    # (C=0.60, buckets=3) -> main: human_pref(0.20*1=0.20) + reasoning(0.25*1=0.25) + chinese(0.15*1=0.15) = 0.60
    m_main = _make_synthetic_model(
        "m-main::default",
        {
            "human_pref": (70.0, 1.0, 3),
            "reasoning_math": (70.0, 1.0, 5),
            "chinese": (70.0, 1.0, 3),
        },
    )
    # (C=0.60, buckets=2) -> preview: reasoning(0.25) + coding(0.25) + human_pref(0.20*0.1=0.02? need exact 0.60 with 2 buckets>=0.20)
    # Wait: max sum of 2 buckets is 0.25+0.25=0.50; give 3rd bucket coverage 0.16 (< 0.20 threshold) so covered_buckets==2
    # Wait: 0.25 + 0.25 + 0.20*0.15 = 0.53; to reach C=0.60 with covered_buckets==2 isn't even possible under default weights unless slider shifts!
    # Under custom weights [0.35, 0.35, 0.10, 0.10, 0.10]: 0.35+0.35 = 0.70 with only 2 buckets -> preview!
    m_two_bucket = _make_synthetic_model(
        "m-two::default",
        {
            "human_pref": (75.0, 1.0, 3),
            "reasoning_math": (75.0, 1.0, 5),
        },
    )
    m_lib = _make_synthetic_model(
        "m-lib::default",
        {
            "human_pref": (80.0, 1.0, 3),
            "chinese": (80.0, 0.2666, 1),  # 0.20 + 0.03999 = 0.23999 < 0.25 -> library
        },
    )

    res_def = recompute_all([m_main, m_two_bucket, m_lib], cfg["default_weights"], cfg)
    assert res_def["m-main::default"]["tier"] == "main"
    assert res_def["m-two::default"]["tier"] == "preview"
    assert res_def["m-two::default"]["rank"] is None
    assert res_def["m-lib::default"]["tier"] == "library"
    assert res_def["m-lib::default"]["rank"] is None

    # Shifted weights where C=0.70 >= 0.60 but only 2 buckets covered -> still preview!
    shifted = {
        "human_pref": 0.35,
        "reasoning_math": 0.35,
        "coding_agent": 0.10,
        "chinese": 0.10,
        "composite_scale": 0.10,
    }
    res_shift = recompute_all([m_two_bucket], shifted, cfg)
    assert res_shift["m-two::default"]["coverage"] == pytest.approx(0.70)
    assert res_shift["m-two::default"]["covered_buckets"] == 2
    assert res_shift["m-two::default"]["tier"] == "preview"

    # Single-bucket 100% slider -> requiredBuckets == 1 -> does NOT empty leaderboard!
    solo_w = {
        "human_pref": 0.0,
        "reasoning_math": 0.0,
        "coding_agent": 1.0,
        "chinese": 0.0,
        "composite_scale": 0.0,
    }
    m_coder = _make_synthetic_model("m-coder::default", {"coding_agent": (88.0, 1.0, 5)})
    res_solo = recompute_all([m_coder], solo_w, cfg)
    assert res_solo["m-coder::default"]["tier"] == "main"
    assert res_solo["m-coder::default"]["rank"] == 1


# ============================================================================
# T09: Effort isolation, cross-site alignment, and deepseek-flash collision
# ============================================================================

def test_t09_effort_isolation_and_cross_site_aliases(configs):
    _, aliases_cfg, _ = configs
    resolver = EntityResolver(aliases_cfg)

    # Effort isolation (SCHEMA.md / ALGORITHM.md T09)
    g_low = resolver.resolve("gpt-5.2-low", source_id="lmarena")
    g_xhigh = resolver.resolve("gpt-5.2-xhigh", source_id="lmarena")
    assert g_low.eval_variant_id == "gpt-5-2@2025-12-11::low"
    assert g_xhigh.eval_variant_id == "gpt-5-2@2025-12-11::xhigh"
    assert g_low.eval_variant_id != g_xhigh.eval_variant_id
    assert g_low.family_id == g_xhigh.family_id == "gpt-5-2"

    c_nt = resolver.resolve("claude-opus-4-5-20251101", source_id="lmarena")
    c_hi = resolver.resolve("claude-opus-4-5-20251101-thinking-32k", source_id="lmarena")
    assert c_nt.eval_variant_id == "claude-opus-4-5@2025-11::non-thinking"
    assert c_hi.eval_variant_id == "claude-opus-4-5@2025-11::high"
    assert c_nt.eval_variant_id != c_hi.eval_variant_id

    # Critical collision: deepseek-flash means 1017 in OpenCompass vs 1214 in models.dev!
    # Even AFTER registering models.dev dynamic metadata, OpenCompass MUST stay pinned to 1017.
    resolver.register_dynamic_metadata(
        [
            ModelMetaRecord(
                source_id="models_dev",
                raw_model_name="deepseek/deepseek-flash",
                canonical_id_hint="deepseek/deepseek-v4.1-flash-1214",
                provider="deepseek",
            )
        ]
    )
    oc_ds = resolver.resolve("deepseek-flash", source_id="opencompass")
    md_ds = resolver.resolve("deepseek/deepseek-flash", source_id="models_dev")
    assert oc_ds.checkpoint_id == "deepseek-v4-1-flash@2026-10-17"
    assert md_ds.checkpoint_id == "deepseek-v4-1-flash@2026-12-14"
    assert oc_ds.checkpoint_id != md_ds.checkpoint_id
    assert oc_ds.family_id == md_ds.family_id == "deepseek-v4-1-flash"
    assert resolver.resolve("deepseek-v4.1-flash-1017", source_id="livebench").checkpoint_id == "deepseek-v4-1-flash@2026-10-17"
    assert resolver.resolve("deepseek-v4.1-flash-1214", source_id="livebench").checkpoint_id == "deepseek-v4-1-flash@2026-12-14"

    # Cross-site flagship normalization (SOURCE_CONTRACTS.md §9)
    assert resolver.resolve("Claude Opus 5.6 (Max, Default Fallback)", source_id="artificial_analysis").eval_variant_id == "claude-opus-5-6::max"
    assert resolver.resolve("Claude Opus 5.6 (Xhigh, Default Fallback)", source_id="artificial_analysis").eval_variant_id == "claude-opus-5-6::xhigh"
    assert resolver.resolve("GPT-6.3 Astra (Persistent)", source_id="artificial_analysis").checkpoint_id == "gpt-6-3-astra"
    assert resolver.resolve("kimi-k3.1-pro-together_max", source_id="epoch_ai").eval_variant_id == "kimi-k3-1-pro::max"
    assert resolver.resolve("claude-fable-5-2-fallback_max", source_id="epoch_ai").eval_variant_id == "claude-fable-5-2::max"
    assert resolver.resolve("Opus 5.6", source_id="terminal_bench", extra={"reasoning_effort": "max"}).eval_variant_id == "claude-opus-5-6::max"
    assert resolver.resolve("Fable 5.2", source_id="terminal_bench", extra={"reasoning_effort": "max"}).eval_variant_id == "claude-fable-5-2::max"
    assert resolver.resolve("DeepSeek-V4.1-Flash-20261214 (Max)", source_id="lmarena").eval_variant_id == "deepseek-v4-1-flash@2026-12-14::max"
    assert resolver.resolve("deepseek-v4-1-flash-1214", source_id="design_arena").checkpoint_id == "deepseek-v4-1-flash@2026-12-14"
    assert resolver.resolve("GLM 5.4", source_id="terminal_bench", extra={"reasoning_effort": "max"}).eval_variant_id == "glm-5-4::max"
    assert resolver.resolve("Qwen4-Max", source_id="livebench").eval_variant_id == "qwen4-max::default"

    # Anti cross-version / cross-variant mis-merge guardrails
    mm = resolver.resolve("MiniMax-M4", source_id="lmarena")
    mm_hs = resolver.resolve("minimax-m4-highspeed", source_id="design_arena")
    assert mm.checkpoint_id != mm_hs.checkpoint_id
    gpt_hc = resolver.resolve("openai/gpt-6.3-astra-healthcare", source_id="openrouter")
    assert gpt_hc.checkpoint_id != "gpt-6-3-astra"
    # Different parameter size must NEVER merge
    l70 = resolver.resolve("meta-llama/llama-3.3-70b-instruct", source_id="openrouter")
    l8 = resolver.resolve("meta-llama/llama-3.3-8b-instruct", source_id="openrouter")
    assert l70.checkpoint_id != l8.checkpoint_id
    # Different version must NEVER merge
    opus_46 = resolver.resolve("claude-opus-4-6-20260101", source_id="lmarena")
    assert opus_46.checkpoint_id != "claude-opus-4-5@2025-11"

    # Exclusions (routers, provider adapters, dynamic '~' aliases, anonymous codenames)
    assert resolver.resolve("Copilot Fusion", source_id="terminal_bench", extra={"is_router": True}).excluded
    assert resolver.resolve("Gemini 4 Neon (Provider Adapter)", source_id="arc_prize").excluded
    assert resolver.resolve("gemini-4-neon-provider-adapter", source_id="arc_prize").excluded
    assert resolver.resolve("~google/gemini-helium-latest", source_id="openrouter").excluded
    assert resolver.resolve("ohio", source_id="design_arena").excluded

    # ID regex validity across resolved entities
    for ent in [g_low, g_xhigh, c_nt, c_hi, oc_ds, md_ds, mm, mm_hs, gpt_hc, l70, l8, opus_46]:
        assert FAMILY_ID_RE.match(ent.family_id), ent.family_id
        assert CHECKPOINT_ID_RE.match(ent.checkpoint_id), ent.checkpoint_id
        assert ent.effort in EFFORT_TIERS
        assert ent.eval_variant_id == f"{ent.checkpoint_id}::{ent.effort}"


# ============================================================================
# T10: Value utility U_m & commercial API Pareto frontier
# ============================================================================

def test_t10_value_utility_and_pareto(configs):
    sources_cfg, _, _ = configs
    cfg = build_scoring_config_dict(sources_cfg, default_prior_p35=55.0)
    # Use full-coverage models with controlled alpha=0.15; solve obs so composite == 80, 90, 70
    # With P35 = 55.0: composite = 0.85 * obs + 0.15 * 55 -> obs = (target - 8.25) / 0.85
    peers = [
        _make_synthetic_model(f"p{i}::default", {b: (val, 1.0, 2) for b in BUCKET_ORDER}, price=5.0)
        for i, val in enumerate([45.0, 50.0, 62.5, 70.0, 80.0])
    ]
    # Recompute exact P35 using a model set of 3 test items + peers
    # Easier: set alpha_min=0.0 only for exact U_m check
    cfg_exact = {**cfg, "alpha_min": 0.0, "alpha_max": 0.0}
    m1 = _make_synthetic_model("u1::default", {b: (80.0, 1.0, 2) for b in BUCKET_ORDER}, price=1.0)
    m2 = _make_synthetic_model("u10::default", {b: (90.0, 1.0, 2) for b in BUCKET_ORDER}, price=10.0)
    m3 = _make_synthetic_model("u01::default", {b: (70.0, 1.0, 2) for b in BUCKET_ORDER}, price=0.1)
    m_dom = _make_synthetic_model("dom::default", {b: (75.0, 1.0, 2) for b in BUCKET_ORDER}, price=2.0)
    m_free = _make_synthetic_model("free::default", {b: (95.0, 1.0, 2) for b in BUCKET_ORDER}, price=0.0)

    res = recompute_all([m1, m2, m3, m_dom, m_free], cfg_exact["default_weights"], cfg_exact)
    assert res["u1::default"]["value_utility"] == pytest.approx(80.0, abs=1e-6)
    assert res["u10::default"]["value_utility"] == pytest.approx(80.0, abs=1e-6)
    assert res["u01::default"]["value_utility"] == pytest.approx(80.0, abs=1e-6)

    # Free tier must NOT produce NaN and must NOT dominate commercial API Pareto frontier
    assert math.isfinite(res["free::default"]["value_utility"])
    assert res["free::default"]["is_pareto"] is False
    assert res["u01::default"]["is_pareto"] is True
    assert res["u1::default"]["is_pareto"] is True
    assert res["u10::default"]["is_pareto"] is True
    assert res["dom::default"]["is_pareto"] is False


# ============================================================================
# T11: Zero-drift Python vs Node/TS isomorphic recomputeAll() check
# ============================================================================

def test_t11_python_vs_ts_zero_drift(configs, tmp_path: Path):
    sources_cfg, aliases_cfg, anchors_cfg = configs
    raw_results = _build_mock_sources()

    summary = run_pipeline(
        sources_cfg=sources_cfg,
        aliases_cfg=aliases_cfg,
        anchors_cfg=anchors_cfg,
        source_results=raw_results,
        data_dir=tmp_path / "data",
        cache_dir=tmp_path / "cache",
        reports_dir=tmp_path / "reports",
        snapshot_date="2026-12-26",
    )
    latest_path = tmp_path / "data" / "latest.json"
    latest = load_json(latest_path)
    # Stored composite_score is rounded to 2 decimals -> max theoretical |recomp - stored| <= 0.005 < 0.01
    assert latest["stats"]["drift_max_abs"] < 0.006
    assert latest["stats"]["drift_max_abs"] < latest["scoring"]["drift_tolerance"]
    py_recomp = recompute_all(latest["models"], latest["scoring"]["default_weights"], latest["scoring"])

    # Run v3 exact JS mirror via Node.js
    js_script = r"""
const fs = require("fs");
const payload = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const EPS = 1e-9;
const clip = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const isFiniteNum = (v) => typeof v === "number" && Number.isFinite(v);
const DEFAULT_BUCKET_SIGMA = { human_pref: 7.0, reasoning_math: 5.5, coding_agent: 5.5, chinese: 6.5, composite_scale: 5.5 };
function percentileType7(values, q) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const h = q * (s.length - 1);
  const i = Math.floor(h);
  const f = h - i;
  return s[i] + f * (s[Math.min(i + 1, s.length - 1)] - s[i]);
}
function normalizeWeights(raw, cfg) {
  const sum = cfg.bucket_order.reduce((acc, b) => acc + Math.max(0, raw[b] ?? 0), 0);
  if (sum <= EPS) return { ...cfg.default_weights };
  const out = {};
  for (const b of cfg.bucket_order) out[b] = Math.max(0, raw[b] ?? 0) / sum;
  return out;
}
function computeScoreSeEb(m, coverage, W, cfg) {
  if (!isFiniteNum(m.eb_se_theta)) return null;
  if (coverage >= 1 - 1e-6) return 0;
  const bSigma = cfg.bucket_sigma ?? DEFAULT_BUCKET_SIGMA;
  const rCorr = isFiniteNum(cfg.bucket_corr_r) ? cfg.bucket_corr_r : 0.4;
  let sumSq = 0, sumLin = 0;
  for (const b of cfg.bucket_order) {
    if (W[b] <= EPS) continue;
    const t = W[b] * Math.max(0, 1 - (m.buckets[b]?.coverage ?? 0)) * (bSigma[b] ?? 6.0);
    sumSq += t * t;
    sumLin += t;
  }
  return Math.sqrt((1 - coverage) ** 2 * (m.eb_se_theta ** 2) + (1 - rCorr) * sumSq + rCorr * (sumLin ** 2));
}
function recomputeAll(models, rawWeights, cfg) {
  const W = normalizeWeights(rawWeights, cfg);
  const active = cfg.bucket_order.filter((b) => W[b] > EPS);
  const reqBuckets = Math.min(cfg.main_min_buckets, active.length);
  const maxPrelimSe = cfg.preliminary?.max_score_se ?? 6.5;
  const drafts = models.map((m) => {
    let coverage = 0, coveredBuckets = 0, ws = 0;
    for (const b of cfg.bucket_order) {
      const bs = m.buckets[b];
      const wB = W[b];
      const valid = wB > EPS && bs.score !== null && bs.coverage > 0;
      if (!valid) continue;
      const eff = wB * bs.coverage;
      coverage += eff;
      ws += eff * bs.score;
      if (bs.coverage + EPS >= cfg.bucket_covered_min) coveredBuckets += 1;
    }
    coverage = clip(coverage, 0, 1);
    const obsMean = coverage > 1e-12 ? ws / coverage : null;
    let tier = "library";
    if (obsMean !== null && coverage + EPS >= cfg.main_min_coverage && coveredBuckets >= reqBuckets) tier = "main";
    else if (obsMean !== null && coverage + EPS >= cfg.preview_min_coverage) tier = "preview";
    return { model: m, coverage, coveredBuckets, obsMean, tier, scoreSeEb: computeScoreSeEb(m, coverage, W, cfg) };
  });
  const mainObs = drafts.filter((d) => d.tier === "main" && d.obsMean !== null).map((d) => d.obsMean);
  const prevObs = drafts.filter((d) => d.obsMean !== null && d.coverage + EPS >= cfg.preview_min_coverage).map((d) => d.obsMean);
  const priorP35 = mainObs.length >= 5 ? percentileType7(mainObs, cfg.prior_quantile)
    : prevObs.length >= 5 ? percentileType7(prevObs, cfg.prior_quantile)
    : cfg.default_prior_p35;
  const out = new Map();
  const vu = cfg.value_utility;
  const excludeZero = vu.exclude_zero_price_from_pareto;
  let activeMode = vu.default_cost_mode ?? "unit_price";
  if (activeMode === "task_cost" && !models.some((m) => isFiniteNum(m.pricing?.task_cost_usd))) {
    activeMode = "unit_price";
  }
  const getCost = (m, mode) => {
    if (mode === "task_cost") return { val: isFiniteNum(m.pricing?.task_cost_usd) ? m.pricing.task_cost_usd : null, ref: vu.task_cost_ref_usd ?? 2.0, floor: vu.task_cost_floor_usd ?? 0.05 };
    if (mode === "task_tokens") return { val: isFiniteNum(m.pricing?.out_tokens_k) ? m.pricing.out_tokens_k : null, ref: vu.task_tokens_ref_k ?? 80.0, floor: vu.task_tokens_floor_k ?? 2.0 };
    return { val: isFiniteNum(m.pricing?.blended_3to1) ? m.pricing.blended_3to1 : null, ref: vu.price_ref_usd ?? 1.0, floor: vu.price_floor_usd ?? 0.05 };
  };
  const calcVu = (m, comp) => {
    const { val: cVal, ref: cRef, floor: cFloor } = getCost(m, activeMode);
    if (comp !== null && cVal !== null && cRef > 0 && !(excludeZero && cVal <= 0 && activeMode !== "unit_price")) {
      return comp - vu.beta * Math.log10(Math.max(cVal, cFloor) / cRef);
    }
    return null;
  };
  for (const d of drafts) {
    const m = d.model;
    const cov = d.coverage;
    const hasEb = isFiniteNum(m.eb_theta) && d.scoreSeEb !== null;
    const isPrelimEb = d.tier !== "main" && Boolean(m.preliminary_eligible) && hasEb && d.scoreSeEb <= maxPrelimSe + EPS;
    let comp = null, scoreSe = d.scoreSeEb, method = "direct", isPrelim = false;
    if (d.obsMean !== null) {
      if (cov >= 1 - 1e-6) { comp = d.obsMean; scoreSe = hasEb ? 0 : null; }
      else if (hasEb && (d.tier === "main" || isPrelimEb)) {
        comp = Math.max(0, cov * d.obsMean + (1 - cov) * m.eb_theta);
        method = "eb_blend";
        isPrelim = d.tier !== "main";
      } else {
        const alpha = cfg.shrinkage_curve === "quadratic"
          ? clip(((1 - cov) ** 2) / (cov + Math.max(1e-6, cfg.shrinkage_denom_bias ?? 0.15)), cfg.alpha_min, cfg.alpha_max)
          : clip(1 - cov, cfg.alpha_min, cfg.alpha_max);
        comp = (1 - alpha) * d.obsMean + alpha * Math.min(priorP35, d.obsMean);
      }
    }
    out.set(m.eval_variant_id, {
      id: m.eval_variant_id, tier: d.tier, rank: null, composite: comp,
      coverage: cov, score_se: scoreSe, estimation_method: method, is_preliminary: isPrelim,
      value_utility: calcVu(m, comp), is_pareto: false,
    });
  }
  for (const d of drafts) {
    const m = d.model;
    if (d.tier === "main" || !m.sibling_anchor) continue;
    const p = out.get(m.sibling_anchor.parent_id);
    if (!p || p.composite === null) continue;
    const compSib = Math.max(0, p.composite + m.sibling_anchor.delta);
    const r = out.get(m.eval_variant_id);
    r.composite = compSib;
    r.score_se = (1 - d.coverage) * m.sibling_anchor.se_base;
    r.estimation_method = "sibling_anchor";
    r.is_preliminary = true;
    r.value_utility = calcVu(m, compSib);
  }
  const mainList = [...out.values()].filter((r) => r.tier === "main" && r.composite !== null)
    .sort((a, b) => {
      const sa = Math.round(a.composite * 1e6), sb = Math.round(b.composite * 1e6);
      if (sb !== sa) return sb - sa;
      if (Math.abs(b.coverage - a.coverage) > EPS) return b.coverage - a.coverage;
      return a.id.localeCompare(b.id);
    });
  mainList.forEach((r, idx) => { r.rank = idx + 1; });
  const byId = new Map(models.map((m) => [m.eval_variant_id, m]));
  const pool = mainList.map((r) => {
    const { val: cVal, floor: cFloor } = getCost(byId.get(r.id), activeMode);
    if (cVal === null) return null;
    if (excludeZero && cVal <= 0) return null;
    return { r, pEff: Math.max(cVal, cFloor), s: r.composite };
  }).filter(Boolean).sort((a, b) => (Math.abs(a.pEff - b.pEff) > EPS ? a.pEff - b.pEff : b.s - a.s));
  let best = -Infinity, lp = -Infinity, ls = -Infinity;
  for (const it of pool) {
    const tie = Math.abs(it.pEff - lp) <= EPS && Math.abs(it.s - ls) <= EPS;
    if (it.s > best + EPS || tie) {
      it.r.is_pareto = true;
      if (it.s > best + EPS) { best = it.s; lp = it.pEff; ls = it.s; }
    }
  }
  let maxDiff = 0;
  const scoresById = {};
  for (const m of models) {
    const r = out.get(m.eval_variant_id);
    if (r.tier !== m.tier) throw new Error(`tier mismatch ${m.eval_variant_id}: ${r.tier} vs ${m.tier}`);
    if (r.rank !== m.rank) throw new Error(`rank mismatch ${m.eval_variant_id}: ${r.rank} vs ${m.rank}`);
    if (r.is_pareto !== m.is_pareto) throw new Error(`pareto mismatch ${m.eval_variant_id}`);
    scoresById[m.eval_variant_id] = r.composite;
    if (m.composite_score !== null) {
      const diff = Math.abs(Math.round(r.composite * 100) / 100 - m.composite_score);
      maxDiff = Math.max(maxDiff, Math.abs(r.composite - m.composite_score));
      if (diff > 0.01) throw new Error(`score drift ${m.eval_variant_id}: ${r.composite} vs ${m.composite_score}`);
    }
  }
  console.log(JSON.stringify({ ok: true, count: models.length, maxDiff, scoresById }));
}
recomputeAll(payload.models, payload.scoring.default_weights, payload.scoring);
"""
    proc = subprocess.run(
        ["node", "-e", js_script, str(latest_path)],
        capture_output=True,
        text=True,
        check=True,
    )
    js_out = json.loads(proc.stdout.strip())
    assert js_out["ok"] is True
    assert js_out["maxDiff"] < 0.006  # Python rounds stored composite_score to 2 decimals (+/-0.005)
    # Exact Python vs Node/TS isomorphic formula drift on identical JSON input MUST be < 0.001 (near 1e-12)
    for eid, js_val in js_out["scoresById"].items():
        py_val = py_recomp[eid]["composite_score"]
        if py_val is None or js_val is None:
            assert py_val is None and js_val is None
        else:
            assert abs(js_val - py_val) < 0.001, f"JS vs Py drift for {eid}: {js_val} vs {py_val}"
    assert summary["latest"]["stats"]["drift_max_abs"] < 0.006
    assert (tmp_path / "data" / "history" / "2026-12-26.json").exists()
    assert (tmp_path / "data" / "history" / "index.json").exists()
    assert (tmp_path / "data" / "unmapped.json").exists()
    assert (tmp_path / "data" / "archive.json").exists()


# ============================================================================
# T12: < 300 KB budget auto-archiving & strict JSON contract validation
# ============================================================================

def test_t12_payload_budget_archiving_and_strict_json(configs):
    sources_cfg, _, anchors_cfg = configs
    source_health = [
        {
            "id": sid,
            "name": sid,
            "kind": scfg["kind"],
            "tier": scfg["tier"],
            "status": "ok",
            "homepage_url": scfg["homepage_url"],
            "license": scfg["license"],
            "attribution": scfg["attribution"],
            "last_fetched_at": utc_now_iso(),
            "source_updated_at": None,
            "record_count": 100,
            "stale_after_hours": scfg["stale_after_hours"],
            "last_error": None,
        }
        for sid, scfg in sources_cfg["sources"].items()
    ]

    # Build 20 main models + 320 library models (> 300 KB before archiving!)
    model_records = {}
    raw_values: dict[str, dict[str, float]] = {}
    for i in range(20):
        eid = f"flagship-{i:02d}::max"
        model_records[eid] = _make_synthetic_model(eid, {}, price=0.5 + i * 0.5)
        for mid, val in [
            ("lmarena_overall", 1320.0 + i * 8),
            ("livebench_design", 60.0 + i),
            ("livebench_reasoning", 55.0 + i),
            ("frontiermath", 12.0 + i),
            ("terminal_bench_4", 30.0 + i * 2),
            ("opencompass_cn_overall", 62.0 + i),
            ("aa_intelligence_index", 35.0 + i * 1.5),
            ("epoch_eci", 132.0 + i),
        ]:
            raw_values.setdefault(mid, {})[eid] = val

    for i in range(320):
        eid = f"tail-model-{i:03d}::default"
        model_records[eid] = _make_synthetic_model(
            eid, {}, price=1.0, release_date=f"2025-01-{(i % 28) + 1:02d}"
        )
        raw_values.setdefault("lmarena_overall", {})[eid] = 1280.0 + (i % 50)

    latest, archive, hist, corr, _ = score_dataset(
        model_records,
        raw_values,
        {},
        sources_cfg=sources_cfg,
        anchors_cfg=anchors_cfg,
        source_health=source_health,
        snapshot_date="2026-12-26",
    )

    encoded = json.dumps(latest, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8")
    assert len(encoded) < 300_000
    assert latest["stats"]["payload_bytes"] == len(encoded)
    assert latest["archive_available"] is True
    assert latest["stats"]["archive_count"] == len(archive["models"])
    assert archive["models"]

    # Validate required root keys matching docs/rankings.d.ts
    for req_key in (
        "schema_version",
        "scoring_version",
        "anchors_version",
        "generated_at",
        "snapshot_date",
        "scoring",
        "presets",
        "catalog",
        "sources",
        "stats",
        "models",
        "pareto_frontier_ids",
        "archive_available",
    ):
        assert req_key in latest

    # Validate every ModelEntry key contract
    for m in latest["models"]:
        for key in (
            "eval_variant_id", "checkpoint_id", "family_id", "display_name", "family_name",
            "provider", "provider_label", "effort", "is_reasoning", "is_open_weights",
            "is_domestic", "release_date", "context_k", "params_b", "active_params_b",
            "tier", "rank", "is_family_best", "composite_score", "obs_weighted_mean",
            "coverage", "covered_buckets", "shrinkage_alpha", "shrinkage_delta",
            "rank_delta_7d", "rank_delta_30d", "value_utility", "is_pareto",
            "pricing", "perf", "epoch_eci", "buckets", "metrics",
        ):
            assert key in m
        for b in BUCKET_ORDER:
            assert b in m["buckets"]
            assert {"score", "coverage", "n"} == set(m["buckets"][b].keys())

    assert hist["rows"]
    assert "pairs" in corr


# ============================================================================
# Bonus: Calibration, cache fallback (stale/degraded), and proxy resolution
# ============================================================================

def test_calibration_and_cache_degradation(configs, monkeypatch):
    _, _, anchors_cfg = configs
    vals = {
        "lmarena_overall": {f"m{i}": 1200.0 + i * 20.0 for i in range(20)},
        "arc_agi_3": {"m0": 10.0, "m1": 20.0},  # below min_samples=10 -> stays robust_z_fallback
    }
    cal = calibrate_anchors(vals, anchors_cfg, low_pct=20.0, high_pct=95.0, min_samples=10, scale_version="2026-12-v2")
    assert cal["calibrated"] is True
    assert cal["scale_version"] == "2026-12-v2"
    assert cal["metrics"]["lmarena_overall"]["mode"] == "dual_anchor"
    assert cal["metrics"]["lmarena_overall"]["anchor_40"] == pytest.approx(
        percentile_type7(list(vals["lmarena_overall"].values()), 0.20), abs=1e-3
    )
    assert cal["metrics"]["lmarena_overall"]["anchor_85"] == pytest.approx(
        percentile_type7(list(vals["lmarena_overall"].values()), 0.95), abs=1e-3
    )
    assert cal["metrics"]["arc_agi_3"]["mode"] == "robust_z_fallback"
    assert len(cal["anchor_models"]) == 20

    # Cache fallback -> stale on failure, degraded on >20% drop
    now = utc_now_iso()
    cached = SourceFetchResult(
        source_id="livebench",
        ok=True,
        fetched_at=now,
        observations=[RawObservation("livebench", "livebench_coding", f"m{i}", 70.0) for i in range(10)],
        raw_record_count=10,
    )
    failed = SourceFetchResult(source_id="livebench", ok=False, fetched_at=now, error="HTTP 503")
    eff, status, err, should_cache = reconcile_source_result("livebench", failed, cached)
    assert status == "stale"
    assert eff is cached
    assert should_cache is False
    assert "HTTP 503" in (err or "")

    shrunk = SourceFetchResult(
        source_id="livebench",
        ok=True,
        fetched_at=now,
        observations=[RawObservation("livebench", "livebench_coding", "m0", 70.0)],
        raw_record_count=1,
    )
    eff2, status2, err2, should_cache2 = reconcile_source_result("livebench", shrunk, cached)
    assert status2 == "degraded"
    assert eff2 is cached
    assert should_cache2 is False
    assert "dropped sharply" in (err2 or "")

    # Proxy resolution priority
    monkeypatch.delenv("HTTPS_PROXY", raising=False)
    monkeypatch.delenv("HTTP_PROXY", raising=False)
    monkeypatch.delenv("ALL_PROXY", raising=False)
    assert resolve_proxy() is None
    assert resolve_proxy("http://127.0.0.1:7897") == "http://127.0.0.1:7897"
    assert resolve_proxy("none") is None
    monkeypatch.setenv("HTTPS_PROXY", "http://10.0.0.1:8888")
    assert resolve_proxy() == "http://10.0.0.1:8888"
    assert resolve_proxy("direct") is None


def _build_mock_sources() -> dict[str, SourceFetchResult]:
    now = utc_now_iso()
    names = [
        ("GPT-6.3 Astra (Max)", "openai/gpt-6.3-astra", 1500, 88, 92, 90, 42, 48, 65, 84, 82, 80, 1480, 82, 78, 1430, 61.5, 174.6, 8.0, 40.0),
        ("Claude Opus 5.6 (Max, Default Fallback)", "anthropic/claude-opus-5-6", 1490, 90, 91, 92, 39, 51, 69, 88, 80, 84, 1490, 84, 79, 1440, 65.2, 174.7, 4.0, 20.0),
        ("Claude Fable 5.2 (Max, Default Fallback)", "anthropic/claude-fable-5-2", 1475, 87, 89, 88, 36, 44, 62, 79, 82, 81, 1470, 81, 76, 1420, 61.9, 172.1, 8.0, 40.0),
        ("Gemini 4 Carbon (High)", "google/gemini-4-carbon", 1465, 84, 88, 86, 33, 41, 58, 78, 77, 79, 1460, 80, 75, 1425, 58.0, 168.0, 2.0, 12.0),
        ("Gemini 4 Neon (xHigh)", "google/gemini-4-neon", 1455, 83, 86, 84, 30, 39, 55, 76, 75, 77, 1450, 79, 74, 1415, 56.4, 166.5, 1.5, 8.0),
        ("DeepSeek V4.1 Flash 1214 (Max)", "deepseek/deepseek-v4.1-flash-1214", 1448, 81, 85, 82, 28, 36, 54, 77, 74, 76, 1445, 83, 80, 1435, 55.2, 164.0, 0.2, 0.8),
        ("Qwen4-Max (xHigh)", "alibaba/qwen4-max", 1440, 80, 83, 80, 24, 33, 50, 73, 72, 74, 1430, 85, 82, 1442, 53.0, 161.2, 0.8, 4.0),
        ("Grok 4.7 (xHigh)", "xai/grok-4.7", 1442, 79, 82, 81, 25, 34, 49, 72, 70, 73, 1435, 76, 72, 1400, 52.5, 160.5, 1.5, 6.0),
    ]
    lmarena_obs, aa_obs, lb_obs, tb_obs, ep_obs, arc_obs, oc_obs, md_meta, aa_meta = (
        [], [], [], [], [], [], [], [], []
    )
    for row in names:
        aa_name, md_id, elo, lbl, lbif, lbr, fm, arc2, tb4, lbc, lbac, lbda, lmc, oco, ocr, lmzh, aai, eci, pin, pout = row
        # Use same alias styles as live sites
        lmarena_obs.extend([
            RawObservation("lmarena", "lmarena_overall", aa_name, elo),
            RawObservation("lmarena", "lmarena_coding", aa_name, lmc),
            RawObservation("lmarena", "lmarena_chinese", aa_name, lmzh),
        ])
        aa_obs.append(RawObservation("artificial_analysis", "aa_intelligence_index", aa_name, aai))
        aa_meta.append(ModelMetaRecord("artificial_analysis", aa_name, output_speed_tps=105.0, ttft_seconds=1.2, price_input_per_m=pin, price_output_per_m=pout))
        lb_obs.extend([
            RawObservation("livebench", "livebench_design", aa_name, lbl),
            RawObservation("livebench", "livebench_research", aa_name, lbif),
            RawObservation("livebench", "livebench_reasoning", aa_name, lbr),
            RawObservation("livebench", "livebench_coding", aa_name, lbc),
            RawObservation("livebench", "livebench_agentic_coding", aa_name, lbac),
            RawObservation("livebench", "livebench_data_analysis", aa_name, lbda),
        ])
        tb_obs.append(RawObservation("terminal_bench", "terminal_bench_4", aa_name, tb4, ci_low=tb4 - 2.0, ci_high=tb4 + 2.0))
        ep_obs.extend([
            RawObservation("epoch_ai", "frontiermath", aa_name, fm),
            RawObservation("epoch_ai", "epoch_eci", aa_name, eci),
        ])
        arc_obs.append(RawObservation("arc_prize", "arc_agi_2", aa_name, arc2))
        oc_obs.extend([
            RawObservation("opencompass", "opencompass_cn_overall", aa_name, oco),
            RawObservation("opencompass", "opencompass_cn_reasoning", aa_name, ocr),
        ])
        md_meta.append(ModelMetaRecord("models_dev", md_id, canonical_id_hint=md_id, context_length=200000, price_input_per_m=pin, price_output_per_m=pout))

    # Add one genuinely unmapped brand-new model to verify unmapped.json export
    lmarena_obs.append(RawObservation("lmarena", "lmarena_overall", "BrandNew-Zeta-99", 1360.0))

    return {
        "lmarena": SourceFetchResult("lmarena", True, now, observations=lmarena_obs, raw_record_count=len(lmarena_obs)),
        "artificial_analysis": SourceFetchResult("artificial_analysis", True, now, observations=aa_obs, metadata=aa_meta, raw_record_count=len(aa_obs)),
        "livebench": SourceFetchResult("livebench", True, now, observations=lb_obs, raw_record_count=len(lb_obs)),
        "terminal_bench": SourceFetchResult("terminal_bench", True, now, observations=tb_obs, raw_record_count=len(tb_obs)),
        "epoch_ai": SourceFetchResult("epoch_ai", True, now, observations=ep_obs, raw_record_count=len(ep_obs)),
        "arc_prize": SourceFetchResult("arc_prize", True, now, observations=arc_obs, raw_record_count=len(arc_obs)),
        "opencompass": SourceFetchResult("opencompass", True, now, observations=oc_obs, raw_record_count=len(oc_obs)),
        "design_arena": SourceFetchResult("design_arena", True, now, raw_record_count=0),
        "models_dev": SourceFetchResult("models_dev", True, now, metadata=md_meta, raw_record_count=len(md_meta)),
        "openrouter": SourceFetchResult("openrouter", True, now, raw_record_count=0),
    }


# ============================================================================
# T13: v2 Per-task cost, output token verbosity, monotone Kish & optional cap
# ============================================================================

def test_t13_task_cost_pareto_and_monotone_kish(configs):
    from pipeline.scoring import compute_task_cost_and_verbosity

    sources_cfg, _, anchors_cfg = configs
    cfg = build_scoring_config_dict(sources_cfg, default_prior_p35=60.0)
    cfg["alpha_min"] = 0.0
    cfg["alpha_max"] = 0.0

    # Two models with identical $/1M ($16/M), but verbose burns 5x more tokens and costs 4x more per task!
    concise = _make_synthetic_model("concise::max", {b: (85.0, 1.0, 2) for b in BUCKET_ORDER}, price=16.0)
    concise["pricing"]["task_costs"] = {"aa": 4.0, "tb": 4.0, "lb": 2.0}
    concise["pricing"]["task_tokens_k"] = {"tb": 50.0, "lb": 40.0}

    verbose = _make_synthetic_model("verbose::max", {b: (84.0, 1.0, 2) for b in BUCKET_ORDER}, price=16.0)
    verbose["pricing"]["task_costs"] = {"aa": 16.0, "tb": 20.0, "lb": 8.0}
    verbose["pricing"]["task_tokens_k"] = {"tb": 250.0, "lb": 160.0}

    # Cheap-token-price but token-hog model: $0.5/M yet costs $3.0/task (more expensive per task than mid!)
    cheap_hog = _make_synthetic_model("cheap-hog::max", {b: (72.0, 1.0, 2) for b in BUCKET_ORDER}, price=0.5)
    cheap_hog["pricing"]["task_costs"] = {"aa": 3.0, "tb": 3.5, "lb": 1.8}
    cheap_hog["pricing"]["task_tokens_k"] = {"tb": 180.0, "lb": 150.0}

    mid = _make_synthetic_model("mid::max", {b: (78.0, 1.0, 2) for b in BUCKET_ORDER}, price=4.0)
    mid["pricing"]["task_costs"] = {"aa": 1.0, "tb": 1.0, "lb": 0.5}
    mid["pricing"]["task_tokens_k"] = {"tb": 35.0, "lb": 30.0}

    models = [concise, verbose, cheap_hog, mid]
    compute_task_cost_and_verbosity(models, {m["eval_variant_id"] for m in models}, cfg)

    assert concise["pricing"]["task_cost_usd"] < verbose["pricing"]["task_cost_usd"]
    assert mid["pricing"]["task_cost_usd"] < cheap_hog["pricing"]["task_cost_usd"]
    assert mid["pricing"]["out_tokens_k"] < cheap_hog["pricing"]["out_tokens_k"]

    res_task = recompute_all(models, cfg["default_weights"], cfg, cost_mode="task_cost")
    # Under per-task cost, mid beats cheap_hog on BOTH capability AND cost -> cheap_hog is NOT Pareto!
    assert res_task["mid::max"]["is_pareto"] is True
    assert res_task["concise::max"]["is_pareto"] is True
    assert res_task["cheap-hog::max"]["is_pareto"] is False
    assert res_task["verbose::max"]["is_pareto"] is False
    assert res_task["mid::max"]["value_utility"] > res_task["cheap-hog::max"]["value_utility"]

    # Under unit price ($/1M), cheap_hog ($0.5/M) WOULD look Pareto!
    res_unit = recompute_all(models, cfg["default_weights"], cfg, cost_mode="unit_price")
    assert res_unit["cheap-hog::max"]["is_pareto"] is True

    # Monotone Kish: adding correlated optional lmarena_agent (0.10, rho=0.93) to terminal_bench_4 (0.30)
    # must NEVER shrink tb_agent combined weight below 0.30!
    metrics_cfg = anchors_cfg["metrics"]
    scaled_no_opt = {
        "terminal_bench_4": {"m": 80.0},
        "livebench_coding": {"m": 70.0},
        "livebench_agentic_coding": {"m": 70.0},
        "livebench_data_analysis": {"m": 70.0},
        "lmarena_coding": {"m": 70.0},
    }
    scaled_with_opt = {**scaled_no_opt, "lmarena_agent": {"m": 80.0}}
    rho_map = {("terminal_bench_4", "lmarena_agent"): 0.93, ("lmarena_agent", "terminal_bench_4"): 0.93}
    _, m_no = aggregate_model_buckets("m", scaled_no_opt, scaled_no_opt, {}, metrics_cfg, rho_map)
    _, m_with = aggregate_model_buckets("m", scaled_with_opt, scaled_with_opt, {}, metrics_cfg, rho_map)
    assert (m_with["terminal_bench_4"]["w"] + m_with["lmarena_agent"]["w"]) >= m_no["terminal_bench_4"]["w"] - 1e-4

    # Optional-only group cap guard: when lmarena_overall is missing in human_pref,
    # arena_web (group_cap=0.25) must NOT exceed 0.25!
    hp_no_arena = {
        "livebench_design": {"m": 80.0},
        "lmarena_webdev": {"m": 90.0},
        "design_arena_elo": {"m": 90.0},
    }
    _, m_hp = aggregate_model_buckets("m", hp_no_arena, hp_no_arena, {}, metrics_cfg, {})
    assert (m_hp["lmarena_webdev"]["w"] + m_hp["design_arena_elo"]["w"]) <= 0.25 + 1e-4


# ============================================================================
# T14: v3 Clean Blend EB, Calibrated F2 +/-SE, Preliminary & Sibling Anchors
# ============================================================================

def test_t14_v3_eb_blend_preliminary_and_sibling_anchors(configs):
    from pipeline.scoring import compute_eb_stats, compute_sibling_anchors

    sources_cfg, _, anchors_cfg = configs
    metrics_cfg = anchors_cfg["metrics"]
    cfg = build_scoring_config_dict(sources_cfg, default_prior_p35=65.0)

    # Full-coverage flagship parent (cov = 1.0, strong on AA=92, weaker on LMA=76 -> overall 84)
    parent = _make_synthetic_model(
        "flagship-v3::max",
        {
            "human_pref": (76.0, 1.0, 2),
            "reasoning_math": (84.0, 1.0, 4),
            "coding_agent": (86.0, 1.0, 4),
            "chinese": (82.0, 1.0, 2),
            "composite_scale": (92.0, 1.0, 2),
        },
        price=10.0,
    )
    parent["pricing"]["task_cost_usd"] = 10.0
    parent["metrics"] = {
        "lmarena_overall": {"raw": 1490.0, "scaled": 76.0, "w": 0.7},
        "aa_intelligence_index": {"raw": 62.0, "scaled": 92.0, "w": 0.65},
        "arc_agi_2": {"raw": 92.0, "scaled": 84.0, "w": 0.25},
    }

    # Lower-effort sibling (High) with AA=88 (-4 vs parent) and ARC2=82 (-2 vs parent), cheaper $2.0/task!
    # Without sibling anchoring, AA=88 alone would invert above parent's 84.0!
    sib_high = _make_synthetic_model(
        "flagship-v3::high",
        {
            "reasoning_math": (82.0, 0.25, 1),
            "composite_scale": (88.0, 0.65, 1),
        },
        family_id="flagship-v3",
        price=10.0,
    )
    sib_high["pricing"]["task_cost_usd"] = 2.0
    sib_high["metrics"] = {
        "aa_intelligence_index": {"raw": 58.5, "scaled": 88.0, "w": 1.0},
        "arc_agi_2": {"raw": 90.0, "scaled": 82.0, "w": 1.0},
    }

    # Brand-new early release with AA only (high-signal single source, AA=90) -> Preliminary!
    early_aa = _make_synthetic_model(
        "fresh-new-model::max",
        {"composite_scale": (90.0, 0.65, 1)},
        price=3.0,
        release_date="2026-12-25",
    )
    early_aa["pricing"]["task_cost_usd"] = 3.0
    early_aa["metrics"] = {
        "aa_intelligence_index": {"raw": 60.5, "scaled": 90.0, "w": 1.0},
    }

    # Noisy single-source model (ARC only -> NOT high-signal single source) -> stays conservatively shrunk!
    noisy_arc = _make_synthetic_model(
        "noisy-gamer::max",
        {"reasoning_math": (94.0, 0.25, 1)},
        price=1.0,
        release_date="2026-12-25",
    )
    noisy_arc["pricing"]["task_cost_usd"] = 1.0
    noisy_arc["metrics"] = {
        "arc_agi_2": {"raw": 98.0, "scaled": 94.0, "w": 1.0},
    }

    # Partial-coverage Main model (cov=0.675, missing LMArena) -> EB Blend, zero harsh P35 penalty!
    partial_main = _make_synthetic_model(
        "partial-main::max",
        {
            "human_pref": (88.0, 0.30, 1),
            "reasoning_math": (88.0, 0.65, 3),
            "coding_agent": (90.0, 0.85, 4),
            "chinese": (91.0, 0.60, 1),
            "composite_scale": (93.0, 1.00, 2),
        },
        price=6.0,
    )
    partial_main["pricing"]["task_cost_usd"] = 6.0
    partial_main["metrics"] = {
        "livebench_design": {"raw": 84.0, "scaled": 88.0, "w": 1.0},
        "terminal_bench_4": {"raw": 70.0, "scaled": 90.0, "w": 0.45},
        "opencompass_cn_overall": {"raw": 76.0, "scaled": 91.0, "w": 1.0},
        "aa_intelligence_index": {"raw": 63.0, "scaled": 93.0, "w": 0.65},
    }

    models = [parent, sib_high, early_aa, noisy_arc, partial_main]
    compute_eb_stats(models, metrics_cfg, cfg)
    first = recompute_all(models, cfg["default_weights"], cfg)
    main_ids = {eid for eid, r in first.items() if r["tier"] == "main"}
    assert main_ids == {"flagship-v3::max", "partial-main::max"}

    compute_sibling_anchors(models, main_ids, metrics_cfg, cfg)
    assert "sibling_anchor" in sib_high
    assert sib_high["sibling_anchor"]["parent_id"] == "flagship-v3::max"
    assert sib_high["sibling_anchor"]["delta"] < 0.0

    # Default recompute (Main-only ranking/Pareto)
    res_def = recompute_all(models, cfg["default_weights"], cfg)
    assert res_def["flagship-v3::max"]["estimation_method"] == "direct"
    assert res_def["flagship-v3::max"]["score_se"] == pytest.approx(0.0)
    assert res_def["partial-main::max"]["estimation_method"] == "eb_blend"
    assert res_def["partial-main::max"]["score_se"] is not None and 0.0 < res_def["partial-main::max"]["score_se"] < 3.0
    assert res_def["partial-main::max"]["composite_score"] > 88.0

    # Sibling monotonicity: flagship-v3::high MUST stay strictly below flagship-v3::max!
    assert res_def["flagship-v3::high"]["estimation_method"] == "sibling_anchor"
    assert res_def["flagship-v3::high"]["is_preliminary"] is True
    assert res_def["flagship-v3::high"]["rank"] is None
    assert res_def["flagship-v3::high"]["composite_score"] < res_def["flagship-v3::max"]["composite_score"]
    assert res_def["flagship-v3::high"]["composite_score"] == pytest.approx(
        res_def["flagship-v3::max"]["composite_score"] + sib_high["sibling_anchor"]["delta"], abs=1e-6
    )
    assert res_def["flagship-v3::high"]["value_utility"] > res_def["flagship-v3::max"]["value_utility"]

    # Preliminary early AA model qualifies (rank=None in default mode, ranked when include_preliminary=True!)
    assert res_def["fresh-new-model::max"]["is_preliminary"] is True
    assert res_def["fresh-new-model::max"]["estimation_method"] == "eb_blend"
    assert res_def["fresh-new-model::max"]["score_se"] <= cfg["preliminary"]["max_score_se"]
    assert res_def["fresh-new-model::max"]["rank"] is None
    assert res_def["fresh-new-model::max"]["composite_score"] > 84.0

    # Anti-gaming: ARC-only single noisy source does NOT qualify for Preliminary & stays shrunk!
    assert res_def["noisy-gamer::max"]["is_preliminary"] is False
    assert res_def["noisy-gamer::max"]["composite_score"] < 75.0

    # Toggle include_preliminary & include_sibling_efforts -> live ranks & Pareto include sibling!
    res_full = recompute_all(
        models,
        cfg["default_weights"],
        cfg,
        cost_mode="task_cost",
        include_preliminary=True,
        include_sibling_efforts=True,
    )
    assert res_full["fresh-new-model::max"]["rank"] is not None
    assert res_full["flagship-v3::high"]["rank"] is not None
    assert res_full["noisy-gamer::max"]["rank"] is None
    assert res_full["flagship-v3::high"]["is_pareto"] is True

    # Custom slider live propagation: shifting to coding_agent=100% updates parent & sibling identically!
    coding_w = {"human_pref": 0.0, "reasoning_math": 0.0, "coding_agent": 1.0, "chinese": 0.0, "composite_scale": 0.0}
    res_code = recompute_all(models, coding_w, cfg)
    assert res_code["flagship-v3::max"]["composite_score"] == pytest.approx(86.0)
    assert res_code["flagship-v3::high"]["composite_score"] == pytest.approx(
        86.0 + sib_high["sibling_anchor"]["delta"], abs=1e-6
    )


# ============================================================================
# T15: Dynamic benchmark-source ablation zero-drift, zero ghost residual & guardrails
# ============================================================================

def test_t15_source_ablation_zero_ghost_and_py_vs_ts_zero_drift(configs):
    import copy
    import shutil

    sources_cfg, _, anchors_cfg = configs
    latest_path = Path(__file__).resolve().parents[2] / "data" / "latest.json"
    ts_scoring_path = Path(__file__).resolve().parents[2] / "web" / "src" / "lib" / "scoring.ts"
    assert latest_path.exists(), "data/latest.json must exist for T15"
    payload = load_json(latest_path)
    models = payload["models"]
    catalog_metrics = payload["catalog"]["metrics"]
    scoring_cfg = payload["scoring"]

    # 1. within_bucket_rho persisted for client-side Stage 4 recomputation
    assert isinstance(scoring_cfg.get("within_bucket_rho"), dict)
    assert len(scoring_cfg["within_bucket_rho"]) >= 4

    # 2. Fast-path no-op when disabled_sources is empty
    proj_noop, mask_noop, cfg_noop, dis_noop = apply_source_filter(
        models, [], catalog_metrics, scoring_cfg
    )
    assert proj_noop is models
    assert all(mask_noop.values())
    assert cfg_noop is scoring_cfg
    assert dis_noop == set()

    # 3. Guardrail: cannot disable all core benchmark sources; missing metrics_cfg raises ValueError
    assert normalize_disabled_sources(list(CORE_BENCHMARK_SOURCE_IDS), catalog_metrics) == set()
    proj_guard, mask_guard, _, dis_guard = apply_source_filter(
        models, list(CORE_BENCHMARK_SOURCE_IDS), catalog_metrics, scoring_cfg
    )
    assert proj_guard is models
    assert all(mask_guard.values())
    assert dis_guard == set()
    with pytest.raises(ValueError, match="metrics_cfg"):
        recompute_all(models, scoring_cfg["default_weights"], scoring_cfg, disabled_sources={"lmarena"})

    # 4. Zero ghost residual test: corrupting ALL lmarena metrics by +40 pts must have EXACTLY 0.0 effect when lmarena is disabled!
    corrupted = copy.deepcopy(models)
    for m in corrupted:
        for mid, obs in (m.get("metrics") or {}).items():
            if catalog_metrics.get(mid, {}).get("source_id") == "lmarena":
                obs["scaled"] = round(float(obs["scaled"]) + 40.0, 2)
        # Also corrupt precomputed eb_theta / buckets / sibling_anchor to prove full recomputation!
        m["eb_theta"] = 12.345
        m["eb_se_theta"] = 9.999
        m["buckets"]["human_pref"]["score"] = 1.0

    r_clean = recompute_all(
        models,
        scoring_cfg["default_weights"],
        scoring_cfg,
        include_preliminary=True,
        include_sibling_efforts=True,
        disabled_sources={"lmarena"},
        metrics_cfg=catalog_metrics,
    )
    r_corrupt = recompute_all(
        corrupted,
        scoring_cfg["default_weights"],
        scoring_cfg,
        include_preliminary=True,
        include_sibling_efforts=True,
        disabled_sources={"lmarena"},
        metrics_cfg=catalog_metrics,
    )
    for eid in r_clean:
        sc1, sc2 = r_clean[eid]["composite_score"], r_corrupt[eid]["composite_score"]
        assert (sc1 is None) == (sc2 is None)
        if sc1 is not None:
            assert abs(sc1 - sc2) == pytest.approx(0.0, abs=1e-12)
        assert r_clean[eid]["tier"] == r_corrupt[eid]["tier"]
        assert r_clean[eid]["rank"] == r_corrupt[eid]["rank"]
        assert r_clean[eid]["estimation_method"] == r_corrupt[eid]["estimation_method"]

    # 5. Empty-bucket auto-masking: disabling artificial_analysis + epoch_ai empties composite_scale cleanly
    _, mask_empty, eff_cfg_empty, _ = apply_source_filter(
        models, {"artificial_analysis", "epoch_ai"}, catalog_metrics, scoring_cfg
    )
    assert mask_empty["composite_scale"] is False
    assert eff_cfg_empty["default_weights"]["composite_scale"] == pytest.approx(0.0)
    assert sum(eff_cfg_empty["default_weights"].values()) == pytest.approx(1.0, abs=1e-9)

    # 6. Exact Python vs REAL TypeScript (web/src/lib/scoring.ts) zero-drift canary across 4 ablation scenarios
    #    (including full latest.json + archive.json merged corpus of ~1,000 models)!
    node_bin = shutil.which("node")
    if node_bin is None or not ts_scoring_path.exists():
        pytest.skip("node binary or web/src/lib/scoring.ts unavailable")

    ver_proc = subprocess.run([node_bin, "-v"], capture_output=True, text=True, encoding="utf-8", check=True)
    ver_str = ver_proc.stdout.strip().lstrip("v")
    ver_parts = tuple(int(p) for p in ver_str.split(".")[:2])
    if ver_parts < (22, 6):
        pytest.skip(f"Node {ver_str} does not support native TypeScript type-stripping (need >= 22.6)")
    extra_node_flags = ["--experimental-strip-types"] if ver_parts < (22, 18) else []

    archive_path = Path(__file__).resolve().parents[2] / "data" / "archive.json"
    merged_models = list(models)
    if archive_path.exists():
        arch_payload = load_json(archive_path)
        seen_ids = {m["eval_variant_id"] for m in merged_models}
        for am in arch_payload.get("models") or []:
            if am["eval_variant_id"] not in seen_ids:
                seen_ids.add(am["eval_variant_id"])
                merged_models.append(am)

    test_cases = [
        (
            "drop_lmarena_full_pool",
            models,
            False,
            ["lmarena"],
            scoring_cfg["default_weights"],
            True,
            True,
        ),
        (
            "objective_only_custom_weights",
            models,
            False,
            ["lmarena", "design_arena"],
            {"human_pref": 0.05, "reasoning_math": 0.35, "coding_agent": 0.35, "chinese": 0.10, "composite_scale": 0.15},
            True,
            False,
        ),
        (
            "empty_composite_bucket",
            models,
            False,
            ["artificial_analysis", "epoch_ai"],
            scoring_cfg["default_weights"],
            False,
            False,
        ),
        (
            "drop_lmarena_merged_archive",
            merged_models,
            True,
            ["lmarena", "design_arena"],
            scoring_cfg["default_weights"],
            True,
            True,
        ),
    ]

    node_script = """
import fs from 'node:fs';
const mod = await import(process.argv[1]);
const payload = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const spec = JSON.parse(process.argv[3]);
let inputModels = payload.models;
if (spec.includeArchive && spec.archivePath && fs.existsSync(spec.archivePath)) {
  const arch = JSON.parse(fs.readFileSync(spec.archivePath, 'utf8'));
  const seen = new Set(inputModels.map((m) => m.eval_variant_id));
  inputModels = [...inputModels];
  for (const am of (arch.models || [])) {
    if (!seen.has(am.eval_variant_id)) {
      seen.add(am.eval_variant_id);
      inputModels.push(am);
    }
  }
}
const filtered = mod.applySourceFilter(
  inputModels,
  spec.disabledSources,
  payload.catalog.metrics,
  payload.scoring
);
const maskedW = mod.maskWeightsByActiveBuckets(
  spec.weights,
  filtered.activeBucketMask,
  payload.scoring.bucket_order
);
const resMap = mod.recomputeAll(
  filtered.models,
  maskedW,
  filtered.effectiveScoring,
  payload.scoring.value_utility.default_cost_mode,
  {
    includePreliminary: spec.includePreliminary,
    includeSiblingEfforts: spec.includeSiblingEfforts,
  }
);
const out = {};
for (const [eid, r] of resMap.entries()) {
  out[eid] = {
    tier: r.tier,
    rank: r.rank,
    composite_score: r.composite_score,
    obs_weighted_mean: r.obs_weighted_mean,
    coverage: r.coverage,
    score_se: r.score_se,
    estimation_method: r.estimation_method,
    is_preliminary: Boolean(r.is_preliminary),
    is_pareto: Boolean(r.is_pareto),
  };
}
console.log(JSON.stringify(out));
"""

    for label, py_models, inc_archive, disabled_list, weights, inc_prelim, inc_sib in test_cases:
        py_res = recompute_all(
            py_models,
            weights,
            scoring_cfg,
            include_preliminary=inc_prelim,
            include_sibling_efforts=inc_sib,
            disabled_sources=disabled_list,
            metrics_cfg=catalog_metrics,
        )
        spec_json = json.dumps(
            {
                "includeArchive": inc_archive,
                "archivePath": str(archive_path.resolve()) if archive_path.exists() else None,
                "disabledSources": disabled_list,
                "weights": weights,
                "includePreliminary": inc_prelim,
                "includeSiblingEfforts": inc_sib,
            }
        )
        proc = subprocess.run(
            [
                node_bin,
                *extra_node_flags,
                "--input-type=module",
                "-e",
                node_script,
                ts_scoring_path.resolve().as_uri(),
                str(latest_path.resolve()),
                spec_json,
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=True,
        )
        ts_res = json.loads(proc.stdout.strip())
        assert set(ts_res.keys()) == set(py_res.keys()), f"{label}: key mismatch"

        max_score_diff = 0.0
        max_se_diff = 0.0
        for eid, pr in py_res.items():
            tr = ts_res[eid]
            assert tr["tier"] == pr["tier"], f"{label} {eid}: tier {tr['tier']} != {pr['tier']}"
            assert tr["rank"] == pr["rank"], f"{label} {eid}: rank {tr['rank']} != {pr['rank']}"
            assert tr["is_pareto"] == pr["is_pareto"], f"{label} {eid}: pareto mismatch"
            assert tr["estimation_method"] == pr["estimation_method"], f"{label} {eid}: method mismatch"
            assert tr["is_preliminary"] == pr["is_preliminary"], f"{label} {eid}: prelim mismatch"
            if pr["composite_score"] is None:
                assert tr["composite_score"] is None
            else:
                max_score_diff = max(max_score_diff, abs(float(tr["composite_score"]) - float(pr["composite_score"])))
            if pr["score_se"] is not None and tr["score_se"] is not None:
                max_se_diff = max(max_se_diff, abs(float(tr["score_se"]) - float(pr["score_se"])))

        assert max_score_diff < 0.002, f"{label}: max_score_diff={max_score_diff}"
        assert max_se_diff < 0.002, f"{label}: max_se_diff={max_se_diff}"


