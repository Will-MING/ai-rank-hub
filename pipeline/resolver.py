"""Three-tier model entity resolver and canonicalizer.

Implements docs/ALGORITHM.md §8 and docs/SOURCE_CONTRACTS.md §9:
  - Strict three-tier primary keys: family_id / checkpoint_id / eval_variant_id (<checkpoint_id>::<effort>)
  - Exclusion of routers, human baselines, provider adapters, dynamic '~' aliases, anonymous codenames
  - Tier 0: source_overrides (source-scoped, resolves collisions such as deepseek-flash 1017 vs 1214)
            -> exact_aliases (source-scoped, then safe global) -> external_ids -> dynamic registry
  - Tier 1: deterministic canonicalization rules (prefix strip, effort extraction, date normalization,
            safe suffix stripping, family prefix completion, version separator normalization)
  - Tier 2: hard-guardrailed RapidFuzz matching (never merges across provider/effort/version/params/role/date)
  - Unmapped tracking exported to data/unmapped.json sorted by frequency and source.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from rapidfuzz import fuzz

from pipeline.common import CHECKPOINT_ID_RE, EFFORT_TIERS, FAMILY_ID_RE
from pipeline.models import ModelMetaRecord

EFFORT_SET = set(EFFORT_TIERS)

# Bare ambiguous names that must never be resolved globally without source_overrides
AMBIGUOUS_BARE_NAMES = {"deepseek-flash", "deepseek flash"}

# Role / positioning tokens that act as hard guardrails against cross-variant merging
ROLE_GUARD_TOKENS = frozenset(
    {
        "mini",
        "nano",
        "flash",
        "lite",
        "pro",
        "ultra",
        "turbo",
        "air",
        "coder",
        "instruct",
        "chat",
        "base",
        "distill",
        "exp",
        "preview",
        "highspeed",
        "healthcare",
        "prime",
        "customtools",
        "gguf",
        "nvfp4",
        "fp4",
        "int4",
        "int8",
        "plus",
        "haiku",
        "sonnet",
        "opus",
        "fable",
        "astra",
        "sol",
        "carbon",
        "neon",
        "helium",
        "scout",
        "maverick",
        "r1",
        "v3",
        "v4",
    }
)

# Model families where trailing "-max" is part of the product name, NOT a reasoning effort
MAX_IS_NAME_PREFIX_RE = re.compile(r"^(?:qwen\d*(?:\.\d+)?|minimax|doubao|step|glm|ernie|hunyuan|abab)-max$")

_PAREN_GROUP_RE = re.compile(r"[\(\[]([^()\[\]]+)[\)\]]")

_PART_EXPLICIT_EFFORT_RE = re.compile(
    r"^(?:non[-\s]?thinking|non[-\s]?reasoning|no[-\s]?think|nothink|thinking[-\s]?off|none|"
    r"x[-\s]?high|extra[-\s]?high|max(?:imum)?|high|med(?:ium)?|low|minimal)(?:\s+effort)?$",
    re.IGNORECASE,
)

_PART_THINKING_RE = re.compile(
    r"^(?:thinking(?:\s+\d+k)?|reasoning(?:\s+\d+k)?)$",
    re.IGNORECASE,
)

_PART_BUDGET_RE = re.compile(r"^\d+k$", re.IGNORECASE)

_PART_NOISE_RE = re.compile(
    r"^(?:default\s+fallback|persistent|based\s+on\s+.+)$",
    re.IGNORECASE,
)

_EXPLICIT_EFFORT_PHRASE_RE = re.compile(
    r"(?:^|[\s\-_@:])"
    r"(?P<tag>"
    r"non[-\s]?thinking|non[-\s]?reasoning|no[-\s]?think|nothink|thinking[-\s]?off|"
    r"thinking[-\s]?(?:\d+k[-\s]?)?(?:x[-\s]?high|extra[-\s]?high|max|high|med(?:ium)?|low|minimal)|"
    r"reasoning[-\s]?(?:x[-\s]?high|extra[-\s]?high|max|high|med(?:ium)?|low|minimal)|"
    r"adaptive[-\s]?max|"
    r"(?:x[-\s]?high|extra[-\s]?high|max(?:imum)?|high|med(?:ium)?|low|minimal)[-\s]?effort"
    r")"
    r"(?:$|[\s\-_@:])",
    re.IGNORECASE,
)

_TRAILING_AT_EFFORT_RE = re.compile(
    r"@(?P<tag>non[-\s]?thinking|none|x[-\s]?high|extra[-\s]?high|max|high|med(?:ium)?|low|minimal)$",
    re.IGNORECASE,
)

_TRAILING_UNDERSCORE_EFFORT_RE = re.compile(
    r"_(?P<tag>non[-\s]?thinking|none|x[-\s]?high|extra[-\s]?high|max|high|med(?:ium)?|low|minimal|unknown|\d+k)$",
    re.IGNORECASE,
)

_TRAILING_DASH_EFFORT_RE = re.compile(
    r"-(?P<tag>non-thinking|xhigh|x-high|extra-high|high|medium|med|low|minimal|max)$",
    re.IGNORECASE,
)

_DATE_8_RE = re.compile(
    r"(?:^|(?<=[\s\-_@/\(\[,]))(?P<y>20[2-3]\d)[-]?(?P<m>0[1-9]|1[0-2])[-]?(?P<d>0[1-9]|[12]\d|3[01])(?=$|[\s\-_@\)\],])"
)
_DATE_YM_RE = re.compile(
    r"(?:^|(?<=[\s\-_@/\(\[,]))(?P<y>20[2-3]\d)-(?P<m>0[1-9]|1[0-2])(?=$|[\s\-_@\)\],])"
)
_DATE_MY_RE = re.compile(
    r"(?:^|(?<=[\s\-_@/\(\[,]))(?P<m>0[1-9]|1[0-2])-(?P<y>20[2-3]\d)(?=$|[\s\-_@\)\],])"
)
_DATE_MMDD_RE = re.compile(
    r"(?<=[\s\-_\(\[,])(?P<m>0[1-9]|1[0-2])(?P<d>0[1-9]|[12]\d|3[01])(?=$|[\s\-_@\)\],])"
)

# Pre-2026 legacy families whose 4-digit MMDD snapshot tags MUST NEVER be stamped with 2026-.
_LEGACY_PRE_2026_RE = re.compile(
    r"(?:gpt[\s\-_]*(?:3(?:\.5)?|4(?:o)?)|claude[\s\-_]*3|deepseek[\s\-_]*(?:r1|v[23])|"
    r"grok[\s\-_]*(?:2|4(?!\.(?:20|[5-9])))|gemini[\s\-_]*[12]|qwen[\s\-_]*2|"
    r"kimi[\s\-_]*k2|command[\s\-_]*r|llama[\s\-_]*3)",
    re.IGNORECASE,
)

# Explicit 2026 model families where bare 4-digit MMDD tags safely correspond to 2026-MM-DD.
_FAMILY_2026_MMDD_RE = re.compile(
    r"(?:deepseek[\s\-_]*v4|qwen[\s\-_]*(?:3[\.\-_]*8|4)|glm[\s\-_]*5|"
    r"gpt[\s\-_]*(?:5[\.\-_]*[56]|6)|claude[\s\-_]*(?:opus|sonnet|haiku|fable)[\s\-_]*5|"
    r"gemini[\s\-_]*(?:3[\.\-_]*[5678]|4|helium)|kimi[\s\-_]*k3|minimax[\s\-_]*m[34]|"
    r"grok[\s\-_]*4[\.\-_]*(?:20|[567])|seed[\s\-_]*2[\.\-_]*[12]|"
    r"mimo[\s\-_]*v?2[\.\-_]*6|mistral[\s\-_]*5|muse[\s\-_]*(?:wonder|spark|ember|glimmer)|"
    r"inkling|step[\s\-_]*5|hy4|ergo|beam[\s\-_]*1)",
    re.IGNORECASE,
)

_PARAM_TOKEN_RE = re.compile(r"(?:^|[\s\-_])(\d+(?:\.\d+)?b(?:-a\d+(?:\.\d+)?b)?|\d+t)(?:$|[\s\-_])", re.IGNORECASE)
_VERSION_TOKEN_RE = re.compile(r"(?<![a-z0-9])\d+(?:\.\d+)+(?![a-z0-9])|(?<=[a-z\-])\d+(?=$|[\s\-_.])")
_OR_COLON_SUFFIX_RE = re.compile(r":(?:batch|free|tee|beta|extended|exacto|nitro|online)$", re.IGNORECASE)
_OR_NAME_PREFIX_RE = re.compile(r"^[A-Za-z0-9.\- ()/]+:\s+")
_THINKING_BUDGET_RE = re.compile(r"-thinking(?:-\d+k)?", re.IGNORECASE)


def _normalize_effort_tag(tag: str) -> str:
    t = re.sub(r"[\s_]+", "-", tag.strip().lower())
    if "non-thinking" in t or "non-reasoning" in t or "no-think" in t or "nothink" in t or "thinking-off" in t or t == "none":
        return "non-thinking"
    if "x-high" in t or "xhigh" in t or "extra-high" in t:
        return "xhigh"
    if "max" in t:
        return "max"
    if "high" in t:
        return "high"
    if "med" in t:
        return "medium"
    if "minimal" in t:
        return "minimal"
    if "low" in t:
        return "low"
    return "default"


def _slugify(text: str) -> str:
    slug = text.strip().lower()
    slug = slug.replace("+", "-plus")
    slug = slug.replace(".", "-")
    slug = re.sub(r"[^a-z0-9]+", "-", slug)
    slug = re.sub(r"-{2,}", "-", slug).strip("-")
    return slug or "unknown"


def _safe_family_id(raw: str) -> str:
    cleaned = _slugify(raw)
    if FAMILY_ID_RE.match(cleaned):
        return cleaned
    return "unknown-model"


def _safe_checkpoint_id(family_or_cp: str) -> str:
    if CHECKPOINT_ID_RE.match(family_or_cp):
        return family_or_cp
    if "@" in family_or_cp:
        base, tag = family_or_cp.split("@", 1)
        cand = f"{_safe_family_id(base)}@{tag}"
        if CHECKPOINT_ID_RE.match(cand):
            return cand
    return _safe_family_id(family_or_cp)


@dataclass
class CanonicalEntityRecord:
    """Internal entry stored in EntityResolver registry."""

    family_id: str
    checkpoint_id: str
    family_name: str
    provider: str
    is_open_weights: bool | None = None
    release_date: str | None = None
    external_ids: dict[str, str] = field(default_factory=dict)
    variant_display_names: dict[str, str] = field(default_factory=dict)
    known_efforts: set[str] = field(default_factory=set)
    source: str = "aliases"
    notes: str | None = None


@dataclass
class ResolvedEntity:
    """Output of EntityResolver.resolve()."""

    excluded: bool
    eval_variant_id: str = ""
    checkpoint_id: str = ""
    family_id: str = ""
    effort: str = "default"
    family_name: str = ""
    display_name: str = ""
    provider: str = "unknown"
    provider_label: str = "Unknown"
    is_domestic: bool = False
    is_open_weights: bool | None = None
    release_date: str | None = None
    external_ids: dict[str, str] = field(default_factory=dict)
    tier_matched: str = "unmapped"
    confidence: float = 0.0
    review_required: bool = False
    matched_by: str = ""
    notes: str | None = None
    exclude_reason: str | None = None


def _effort_label(effort: str) -> str:
    mapping = {
        "non-thinking": "Non-Thinking",
        "minimal": "Minimal",
        "low": "Low",
        "medium": "Medium",
        "high": "High",
        "xhigh": "xHigh",
        "max": "Max",
        "default": "",
    }
    return mapping.get(effort, effort.title())


def _build_display_name(family_name: str, effort: str, date_suffix: str | None = None) -> str:
    parts = [family_name]
    if date_suffix and date_suffix not in family_name:
        short = date_suffix.replace("-", "")
        if len(short) == 8:
            mmdd = short[4:]
            if mmdd not in family_name:
                parts.append(mmdd)
    name = " ".join(parts)
    elabel = _effort_label(effort)
    if elabel:
        return f"{name} ({elabel})"
    return name


def _canonical_comparison_key(text: str) -> str:
    """Normalize version dots, dashes, underscores, and spaces for comparison."""
    s = text.strip().lower()
    s = s.replace("+", "-plus")
    s = re.sub(r"[._/]+", "-", s)
    s = re.sub(r"\s+", "-", s)
    s = re.sub(r"-{2,}", "-", s).strip("-")
    return s


def _tokenize(text: str) -> set[str]:
    norm = _canonical_comparison_key(text)
    return {tok for tok in norm.split("-") if tok}


def extract_version_tuple(text: str) -> tuple[str, ...]:
    """Extract numeric version tokens after date tags are removed."""
    s = text.strip().lower()
    # Normalize "v4 1" or "4-1" only when clearly separated decimals after letters/digits
    # Protect parameter tokens like 70b, 235b-a22b, 3t
    s_no_params = _PARAM_TOKEN_RE.sub(" ", s)
    s_no_dates = _DATE_8_RE.sub(" ", s_no_params)
    s_no_dates = _DATE_YM_RE.sub(" ", s_no_dates)
    s_no_dates = _DATE_MMDD_RE.sub(" ", s_no_dates)
    # Collapse dashed decimals like "claude-opus-5-6" -> "claude-opus-5.6", "deepseek-v4-1-flash" -> "deepseek-v4.1-flash"
    s_ver = re.sub(r"(?<=\b[a-z])(\d+)-(\d+)\b", r"\1.\2", s_no_dates)
    s_ver = re.sub(r"(?<=\b)(\d+)-(\d+)(?=-|$|\s)", r"\1.\2", s_ver)
    s_ver = re.sub(r"(?<=\b)(\d+)-(\d+)(?=-|$|\s)", r"\1.\2", s_ver)
    tokens = []
    for m in _VERSION_TOKEN_RE.finditer(s_ver):
        tokens.append(m.group(0))
    return tuple(tokens)


def extract_param_tuple(text: str) -> tuple[str, ...]:
    """Extract model parameter size tokens (e.g., 70b, 235b-a22b, 3t)."""
    return tuple(sorted(m.group(1).lower() for m in _PARAM_TOKEN_RE.finditer(text.lower())))


def extract_role_tokens(text: str) -> frozenset[str]:
    """Extract protected positioning / variant tokens that prevent cross-variant merging."""
    toks = _tokenize(text)
    return frozenset(t for t in toks if t in ROLE_GUARD_TOKENS)


class EntityResolver:
    """Stateful resolver implementing Tier 0 -> Tier 1 -> Tier 2 canonicalization."""

    def __init__(self, aliases_cfg: dict[str, Any]) -> None:
        self.aliases_cfg = aliases_cfg or {}
        self.exclude_regexes = [
            re.compile(pat, re.IGNORECASE) for pat in (self.aliases_cfg.get("exclude_patterns") or [])
        ]
        self.providers_cfg: dict[str, dict[str, Any]] = dict(self.aliases_cfg.get("providers") or {})
        self.strip_prefixes: list[str] = list(self.aliases_cfg.get("strip_prefixes") or [])
        self.strip_suffixes: list[str] = sorted(
            list(self.aliases_cfg.get("strip_suffixes") or []),
            key=len,
            reverse=True,
        )

        # Registries
        self.entities_by_checkpoint: dict[str, CanonicalEntityRecord] = {}
        self.checkpoints_by_family: dict[str, list[str]] = {}
        self.source_overrides: dict[str, dict[str, dict[str, Any]]] = {}
        self.source_exact_aliases: dict[tuple[str, str], tuple[str, str]] = {}
        self.global_exact_aliases: dict[str, tuple[str, str]] = {}
        self.external_id_map: dict[tuple[str, str], str] = {}
        self.comp_key_index: dict[tuple[str, str], list[str]] = {}  # (provider, comp_key) -> [checkpoint_id]

        # Tracking
        self._unmapped_agg: dict[tuple[str, str], dict[str, Any]] = {}
        self.alias_matches: list[dict[str, Any]] = []

        self._load_aliases_config()

    def _load_aliases_config(self) -> None:
        # 1. source_overrides (highest priority)
        raw_overrides = self.aliases_cfg.get("source_overrides") or {}
        for src_id, mapping in raw_overrides.items():
            if not isinstance(mapping, dict):
                continue
            bucket = self.source_overrides.setdefault(src_id.strip().lower(), {})
            for raw_alias, target in mapping.items():
                if isinstance(target, dict):
                    bucket[str(raw_alias).strip().lower()] = dict(target)

        # 2. entities (Tier 0 authoritative registry)
        raw_entities = self.aliases_cfg.get("entities") or {}
        for cp_key, meta in raw_entities.items():
            if not isinstance(meta, dict):
                continue
            family_id = _safe_family_id(str(meta.get("family_id") or cp_key.split("@")[0]))
            checkpoint_id = _safe_checkpoint_id(str(cp_key))
            provider = str(meta.get("provider") or self._infer_provider(checkpoint_id))
            family_name = str(meta.get("family_name") or checkpoint_id)
            ext_ids = {str(k): str(v) for k, v in (meta.get("external_ids") or {}).items() if v}

            rec = CanonicalEntityRecord(
                family_id=family_id,
                checkpoint_id=checkpoint_id,
                family_name=family_name,
                provider=provider,
                is_open_weights=meta.get("is_open_weights"),
                release_date=meta.get("release_date"),
                external_ids=ext_ids,
                source="aliases",
                notes=meta.get("notes"),
            )
            self._register_entity(rec)

            for ext_src, ext_val in ext_ids.items():
                self.external_id_map[(ext_src.lower(), ext_val.strip().lower())] = checkpoint_id

            variants = meta.get("variants") or {}
            for effort_raw, vmeta in variants.items():
                effort = effort_raw if effort_raw in EFFORT_SET else _normalize_effort_tag(str(effort_raw))
                rec.known_efforts.add(effort)
                if not isinstance(vmeta, dict):
                    continue
                if vmeta.get("display_name"):
                    rec.variant_display_names[effort] = str(vmeta["display_name"])
                exact_aliases = vmeta.get("exact_aliases") or {}
                for src_id, alias_list in exact_aliases.items():
                    if not isinstance(alias_list, list):
                        continue
                    for alias in alias_list:
                        norm = str(alias).strip().lower()
                        if not norm:
                            continue
                        self.source_exact_aliases[(src_id.lower(), norm)] = (checkpoint_id, effort)
                        if norm not in AMBIGUOUS_BARE_NAMES:
                            self.global_exact_aliases.setdefault(norm, (checkpoint_id, effort))

    def _register_entity(self, rec: CanonicalEntityRecord) -> None:
        existing = self.entities_by_checkpoint.get(rec.checkpoint_id)
        if existing is not None:
            # Prefer authoritative aliases over dynamic metadata
            if existing.source == "aliases" and rec.source != "aliases":
                for k, v in rec.external_ids.items():
                    existing.external_ids.setdefault(k, v)
                if existing.release_date is None and rec.release_date:
                    existing.release_date = rec.release_date
                if existing.is_open_weights is None and rec.is_open_weights is not None:
                    existing.is_open_weights = rec.is_open_weights
                return
        self.entities_by_checkpoint[rec.checkpoint_id] = rec
        cps = self.checkpoints_by_family.setdefault(rec.family_id, [])
        if rec.checkpoint_id not in cps:
            cps.append(rec.checkpoint_id)

        # Index comparison key for Tier 1 matching
        base_no_date = rec.checkpoint_id.split("@")[0]
        for cand in {base_no_date, rec.family_name, rec.family_id}:
            ckey = _canonical_comparison_key(cand)
            idx_list = self.comp_key_index.setdefault((rec.provider, ckey), [])
            if rec.checkpoint_id not in idx_list:
                idx_list.append(rec.checkpoint_id)

    def register_dynamic_metadata(self, records: list[ModelMetaRecord]) -> int:
        """Register models.dev / OpenRouter metadata into Tier 0/1 dynamic registry.

        Never overwrites explicit source_overrides or entities from aliases.yaml.
        """
        added = 0
        for rec in records:
            if not rec.raw_model_name:
                continue
            src = rec.source_id.lower()
            raw_low = rec.raw_model_name.strip().lower()
            # Skip excluded dynamic aliases (~...latest) and override-protected bare collisions
            if self._is_excluded(rec.raw_model_name, src, rec.extra):
                continue
            if raw_low in self.source_overrides.get(src, {}):
                # Wire external_id onto the override target instead of creating a conflicting entry
                ov = self.source_overrides[src][raw_low]
                cp_id = _safe_checkpoint_id(str(ov["checkpoint_id"]))
                if cp_id in self.entities_by_checkpoint:
                    self.entities_by_checkpoint[cp_id].external_ids.setdefault(src, rec.raw_model_name)
                    self.external_id_map[(src, raw_low)] = cp_id
                continue

            hint = (rec.canonical_id_hint or rec.raw_model_name).strip()
            if self._is_excluded(hint, src, rec.extra):
                continue

            cleaned, effort, date_tag = self.canonicalize_string(hint, source_id=src, provider_hint=rec.provider)
            if not cleaned:
                continue

            provider = self._infer_provider(hint, rec.provider)
            family_id = _safe_family_id(cleaned)
            if date_tag:
                cp_id = _safe_checkpoint_id(f"{family_id}@{date_tag}")
            else:
                cp_id = _safe_checkpoint_id(family_id)

            # Attach external_id if already registered
            existing_cp = self.external_id_map.get((src, raw_low))
            if existing_cp and existing_cp in self.entities_by_checkpoint:
                ent = self.entities_by_checkpoint[existing_cp]
                ent.external_ids.setdefault(src, rec.raw_model_name)
                continue

            family_name = rec.display_name or cleaned
            # Strip provider prefix from OpenRouter display_name like "OpenAI: GPT-6.3 Astra"
            family_name = _OR_NAME_PREFIX_RE.sub("", family_name).strip()
            ent = CanonicalEntityRecord(
                family_id=family_id,
                checkpoint_id=cp_id,
                family_name=family_name or family_id,
                provider=provider,
                is_open_weights=rec.is_open_weight,
                release_date=rec.release_date,
                external_ids={src: rec.raw_model_name},
                source=f"dynamic:{src}",
            )
            if cp_id not in self.entities_by_checkpoint:
                self._register_entity(ent)
                added += 1
            else:
                self.entities_by_checkpoint[cp_id].external_ids.setdefault(src, rec.raw_model_name)
            self.external_id_map[(src, raw_low)] = cp_id
            hint_low = hint.lower()
            if hint_low not in AMBIGUOUS_BARE_NAMES:
                self.external_id_map.setdefault((src, hint_low), cp_id)
        return added

    def _provider_info(self, provider: str) -> tuple[str, bool]:
        cfg = self.providers_cfg.get(provider)
        if cfg:
            return str(cfg.get("label") or provider.title()), bool(cfg.get("is_domestic", False))
        return (provider.title() if provider and provider != "unknown" else "Unknown"), False

    def _infer_provider(self, raw_name: str, provider_hint: str | None = None) -> str:
        candidates = []
        if provider_hint:
            candidates.append(provider_hint.strip().lower())
        candidates.append(raw_name.strip().lower())

        for cand in candidates:
            # Strip leading openrouter/ or ~
            c = cand.lstrip("~").strip()
            if c.startswith("openrouter/"):
                c = c[len("openrouter/") :]
            if c in self.providers_cfg:
                return c
            # Check display name match or alias hint
            if "google" in c and "deepmind" in c:
                return "google"
            if c in {"zai", "z-ai", "z.ai", "zhipuai", "zhipu ai"} or "zhipu" in c or c.startswith("z.ai"):
                return "zhipu"
            if c in {"qwen", "dashscope", "alibaba"}:
                return "alibaba"
            if c in {"x-ai", "xai"}:
                return "xai"
            if c in {"moonshotai", "moonshot", "moonshot ai"}:
                return "moonshot"
            if c in {"mistralai", "mistral", "mistral ai"} or c.startswith("mistral ai"):
                return "mistral"
            if c in {"meta", "meta-llama", "meta ai"}:
                return "meta"
            if c in {"amazon", "amazon-bedrock", "bedrock"} or c.startswith("global.amazon."):
                return "amazon"
            if c in {"reflection", "reflection ai"}:
                return "reflection"
            if "thinking machines" in c or c == "thinkingmachines":
                return "thinkingmachines"
            if c in {"bytedance", "bytedance-seed", "volcengine"}:
                return "bytedance"
            for pid, pcfg in self.providers_cfg.items():
                prefixes = [str(p).lower() for p in (pcfg.get("prefixes") or [])]
                if any(c.startswith(pfx) for pfx in prefixes):
                    return pid
        return "unknown"

    def _is_excluded(self, raw_name: str, source_id: str, extra: dict[str, Any] | None = None) -> bool:
        if extra:
            if extra.get("is_router") is True:
                return True
            if extra.get("is_provider_adapter") is True:
                return True
        norm = re.sub(r"\s+", " ", raw_name.strip().lower())
        if not norm:
            return True
        if source_id == "openrouter" and norm.startswith("~"):
            return True
        for rx in self.exclude_regexes:
            if rx.search(norm):
                return True
        return False

    def _strip_prefixes(self, text: str) -> str:
        s = text.strip()
        s = _OR_NAME_PREFIX_RE.sub("", s)
        changed = True
        while changed:
            changed = False
            low = s.lower()
            for pfx in self.strip_prefixes:
                if low.startswith(pfx.lower()):
                    s = s[len(pfx) :].strip()
                    changed = True
                    break
        return s

    def _strip_safe_suffixes(self, text: str) -> str:
        s = text.strip()
        changed = True
        while changed:
            changed = False
            s_new = _OR_COLON_SUFFIX_RE.sub("", s).strip()
            if s_new != s:
                s = s_new
                changed = True
            low = s.lower()
            for sfx in self.strip_suffixes:
                if low.endswith(sfx.lower()):
                    s = s[: len(s) - len(sfx)].strip(" ,;-_")
                    changed = True
                    break
        return s

    def extract_effort(
        self,
        text: str,
        *,
        source_id: str = "",
        extra_effort: str | None = None,
    ) -> tuple[str, str]:
        """Extract reasoning effort without destroying model name tokens (e.g., Qwen4-Max, MiniMax-M4)."""
        s = text.strip()
        # First remove AA "(Persistent)" and ", Default Fallback" modifiers
        s = re.sub(r",\s*default\s+fallback", "", s, flags=re.IGNORECASE)
        s = re.sub(r"\(\s*persistent\s*\)", "", s, flags=re.IGNORECASE)
        s = re.sub(r"\s+", " ", s).strip()

        extracted: str | None = None

        # 1. Parenthesized or bracketed single or compound tags:
        #    e.g. "(Max)", "(High, 20260813)", "(High, 32K, 20251101)", "(Reasoning, 0309)",
        #    "(Non-Thinking, 09-2025)", "(Preview, Minimal)", "(Max, Based on GLM-5.3)",
        #    "(Thinking, None)", "(Thinking, 64K)", "(120K, Low)".
        def _process_paren_group(match: re.Match[str]) -> str:
            nonlocal extracted
            inner = match.group(1)
            parts = [p.strip() for p in inner.split(",") if p.strip()]
            if not parts:
                return " "

            group_explicit: str | None = None
            group_thinking = False
            has_noise_only = False
            unclassified: list[str] = []

            for part in parts:
                if _PART_EXPLICIT_EFFORT_RE.match(part):
                    group_explicit = _normalize_effort_tag(part)
                elif _PART_THINKING_RE.match(part):
                    group_thinking = True
                elif _PART_NOISE_RE.match(part):
                    has_noise_only = True
                else:
                    unclassified.append(part)

            if group_explicit is None and not group_thinking and not has_noise_only:
                # Non-effort parenthesized group (e.g. "(NVFP4)", "(0902)", "(08-2024)") -> leave intact.
                return match.group(0)

            # Explicit effort tag takes priority over generic Thinking/Reasoning (e.g. "(Thinking, None)").
            if group_explicit is not None or group_thinking:
                if extracted is None:
                    extracted = group_explicit if group_explicit is not None else "high"
                # Drop token-budget parts like "32K" / "64K" / "120K" when paired with effort/thinking.
                kept_parts = [p for p in unclassified if not _PART_BUDGET_RE.match(p)]
            else:
                kept_parts = unclassified

            if kept_parts:
                return " " + " ".join(kept_parts) + " "
            return " "

        s = _PAREN_GROUP_RE.sub(_process_paren_group, s)
        s = re.sub(r"\s+", " ", s).strip()

        # 2. Trailing @effort (terminal_bench style: claude-opus-4.5@high)
        if extracted is None:
            m = _TRAILING_AT_EFFORT_RE.search(s)
            if m:
                extracted = _normalize_effort_tag(m.group("tag"))
                s = s[: m.start()].strip()

        # 3. Trailing _effort or thinking budget _16K/_32K/_59K/_64K (Epoch style)
        if extracted is None:
            m = _TRAILING_UNDERSCORE_EFFORT_RE.search(s)
            if m:
                tag = m.group("tag").lower()
                if tag.endswith("k"):
                    # Preserve thinking vs non-thinking separation instead of merging into ::default!
                    extracted = "high"
                elif tag != "unknown":
                    extracted = _normalize_effort_tag(tag)
                s = s[: m.start()].strip()

        # 4. Explicit multi-word phrases (non-thinking, thinking-32k-high, xhigh-effort, etc.)
        if extracted is None:
            m = _EXPLICIT_EFFORT_PHRASE_RE.search(s)
            if m:
                extracted = _normalize_effort_tag(m.group("tag"))
                s = (s[: m.start()] + " " + s[m.end() :]).strip(" -_")

        # 5. Trailing -effort (DesignArena / LB v1: gpt-6.3-astra-max, gpt-5.2-xhigh, gpt-5.2-low)
        if extracted is None:
            m = _TRAILING_DASH_EFFORT_RE.search(s)
            if m:
                tag = m.group("tag").lower()
                low_s = s.lower()
                # Guard product names where "-max" is a model tier (e.g., qwen4-max, glm-4-max)
                is_max_product = tag == "max" and bool(MAX_IS_NAME_PREFIX_RE.match(low_s))
                if not is_max_product:
                    extracted = _normalize_effort_tag(tag)
                    s = s[: m.start()].strip(" -_")

        # Handle -thinking / -thinking-32k without silently merging into ::default!
        if _THINKING_BUDGET_RE.search(s):
            if extracted is None:
                extracted = "high"
            s = _THINKING_BUDGET_RE.sub("", s)
        s = re.sub(r"\s+", " ", s).strip(" ,;-_()")

        # Use explicit extra_effort (e.g., Terminal-Bench metadata.reasoning_effort) only when text has none
        if extracted is None and extra_effort:
            candidate = _normalize_effort_tag(str(extra_effort))
            if candidate in EFFORT_SET:
                extracted = candidate

        return s, (extracted or "default")

    def extract_date_tag(self, text: str) -> tuple[str, str | None]:
        """Extract date snapshot tag normalized to YYYY-MM-DD or YYYY-MM."""
        s = text.strip()
        m = _DATE_8_RE.search(s)
        if m:
            y, mo, d = m.group("y"), m.group("m"), m.group("d")
            s = (s[: m.start()] + " " + s[m.end() :])
            s = re.sub(r"[\(\[]\s*[\)\]]", " ", s)
            return re.sub(r"\s+", " ", s).strip(" -_"), f"{y}-{mo}-{d}"

        m = _DATE_YM_RE.search(s)
        if m:
            y, mo = m.group("y"), m.group("m")
            s = (s[: m.start()] + " " + s[m.end() :])
            s = re.sub(r"[\(\[]\s*[\)\]]", " ", s)
            return re.sub(r"\s+", " ", s).strip(" -_"), f"{y}-{mo}"

        m = _DATE_MY_RE.search(s)
        if m:
            mo, y = m.group("m"), m.group("y")
            s = (s[: m.start()] + " " + s[m.end() :])
            s = re.sub(r"[\(\[]\s*[\)\]]", " ", s)
            return re.sub(r"\s+", " ", s).strip(" -_"), f"{y}-{mo}"

        m = _DATE_MMDD_RE.search(s)
        if m:
            # Only infer 2026-MM-DD for explicitly recognized 2026 families; never fabricate 2026-
            # on legacy 2023-2025 snapshots (e.g. DeepSeek-R1-0528, GPT-4-0314, Grok-2-1212).
            if _FAMILY_2026_MMDD_RE.search(s) and not _LEGACY_PRE_2026_RE.search(s):
                mo, d = m.group("m"), m.group("d")
                s = (s[: m.start()] + " " + s[m.end() :])
                s = re.sub(r"[\(\[]\s*[\)\]]", " ", s)
                return re.sub(r"\s+", " ", s).strip(" -_"), f"2026-{mo}-{d}"

        return s, None

    def canonicalize_string(
        self,
        raw_name: str,
        *,
        source_id: str = "",
        provider_hint: str | None = None,
        extra_effort: str | None = None,
    ) -> tuple[str, str, str | None]:
        """Apply the 8 canonicalizer rules and return (clean_base_name, effort, date_tag)."""
        s = self._strip_prefixes(raw_name)
        s = self._strip_safe_suffixes(s)
        s, effort = self.extract_effort(s, source_id=source_id, extra_effort=extra_effort)
        # Re-strip safe suffixes exposed after effort extraction (e.g., "-together" before "_max")
        s = self._strip_safe_suffixes(s)
        s, date_tag = self.extract_date_tag(s)
        s = self._strip_safe_suffixes(s)

        # Complete omitted Claude family prefix (Terminal-Bench quirk: "Opus 5.6", "Fable 5.2")
        low = s.strip().lower()
        provider = self._infer_provider(raw_name, provider_hint)
        if (source_id == "terminal_bench" or provider == "anthropic") and re.match(
            r"^(?:opus|sonnet|haiku|fable)\s+\d", low
        ):
            s = f"Claude {s}"

        s = re.sub(r"\s+", " ", s).strip(" ,;-_()")
        return s, effort, date_tag

    def _make_result(
        self,
        rec: CanonicalEntityRecord,
        effort: str,
        *,
        tier_matched: str,
        confidence: float,
        review_required: bool,
        matched_by: str,
        extra_notes: str | None = None,
    ) -> ResolvedEntity:
        eff = effort if effort in EFFORT_SET else "default"
        prov_label, is_dom = self._provider_info(rec.provider)
        date_part = rec.checkpoint_id.split("@")[1] if "@" in rec.checkpoint_id else None
        display = rec.variant_display_names.get(eff) or _build_display_name(rec.family_name, eff, date_part)
        return ResolvedEntity(
            excluded=False,
            eval_variant_id=f"{rec.checkpoint_id}::{eff}",
            checkpoint_id=rec.checkpoint_id,
            family_id=rec.family_id,
            effort=eff,
            family_name=rec.family_name,
            display_name=display,
            provider=rec.provider,
            provider_label=prov_label,
            is_domestic=is_dom,
            is_open_weights=rec.is_open_weights,
            release_date=rec.release_date,
            external_ids=dict(rec.external_ids),
            tier_matched=tier_matched,
            confidence=confidence,
            review_required=review_required,
            matched_by=matched_by,
            notes=extra_notes or rec.notes,
        )

    def _record_unmapped(
        self,
        source_id: str,
        raw_model_name: str,
        *,
        metric_id: str | None,
        normalized_slug: str,
        assigned_eval_variant_id: str,
        reason: str,
        top_candidate: str | None = None,
        similarity: float | None = None,
    ) -> None:
        key = (source_id, raw_model_name)
        entry = self._unmapped_agg.get(key)
        if entry is None:
            entry = {
                "source_id": source_id,
                "raw_model_name": raw_model_name,
                "count": 0,
                "metrics": set(),
                "normalized_slug": normalized_slug,
                "assigned_eval_variant_id": assigned_eval_variant_id,
                "reason": reason,
                "top_candidate": top_candidate,
                "similarity": round(similarity, 4) if similarity is not None else None,
            }
            self._unmapped_agg[key] = entry
        entry["count"] += 1
        if metric_id:
            entry["metrics"].add(metric_id)

    def _match_override(
        self,
        source_id: str,
        raw_low: str,
        extra_effort: str | None,
    ) -> ResolvedEntity | None:
        src_map = self.source_overrides.get(source_id)
        if not src_map:
            return None
        ov = src_map.get(raw_low)
        if ov is None:
            return None

        cp_id = _safe_checkpoint_id(str(ov["checkpoint_id"]))
        fam_id = _safe_family_id(str(ov.get("family_id") or cp_id.split("@")[0]))
        ov_effort = str(ov.get("effort") or "default")
        if ov_effort not in EFFORT_SET:
            ov_effort = _normalize_effort_tag(ov_effort)

        # If override specifies default effort and upstream supplies a concrete effort tag, preserve it
        if ov_effort == "default" and extra_effort:
            ext_eff = _normalize_effort_tag(str(extra_effort))
            if ext_eff in EFFORT_SET and ext_eff != "default":
                ov_effort = ext_eff

        rec = self.entities_by_checkpoint.get(cp_id)
        if rec is None:
            prov = str(ov.get("provider") or self._infer_provider(cp_id))
            rec = CanonicalEntityRecord(
                family_id=fam_id,
                checkpoint_id=cp_id,
                family_name=str(ov.get("family_name") or fam_id),
                provider=prov,
                is_open_weights=ov.get("is_open_weights"),
                release_date=ov.get("release_date"),
                source="source_override",
                notes=ov.get("notes"),
            )
            self._register_entity(rec)

        return self._make_result(
            rec,
            ov_effort,
            tier_matched="source_override",
            confidence=1.0,
            review_required=False,
            matched_by=f"source_overrides[{source_id}][{raw_low}]",
            extra_notes=ov.get("notes"),
        )

    def resolve(
        self,
        raw_model_name: str,
        *,
        source_id: str,
        provider_hint: str | None = None,
        metric_id: str | None = None,
        extra: dict[str, Any] | None = None,
    ) -> ResolvedEntity:
        """Resolve a raw upstream model name to a strict three-tier identity."""
        src = source_id.strip().lower()
        raw_clean = re.sub(r"\s+", " ", str(raw_model_name or "").strip())
        raw_low = raw_clean.lower()
        extra_dict = extra or {}
        extra_effort = extra_dict.get("reasoning_effort") or extra_dict.get("effort")
        if provider_hint is None:
            provider_hint = extra_dict.get("model_org") or extra_dict.get("organization")

        if self._is_excluded(raw_clean, src, extra_dict):
            return ResolvedEntity(excluded=True, exclude_reason="excluded_pattern_or_router")

        # === Tier 0a: Source-scoped overrides (highest priority, resolves cross-site collisions) ===
        ov_hit = self._match_override(src, raw_low, extra_effort)
        if ov_hit is not None:
            self.alias_matches.append(
                {
                    "source_id": src,
                    "raw": raw_clean,
                    "eval_variant_id": ov_hit.eval_variant_id,
                    "tier": ov_hit.tier_matched,
                    "confidence": ov_hit.confidence,
                    "review_required": False,
                }
            )
            return ov_hit

        # === Tier 0b: Source-scoped exact aliases ===
        exact_hit = self.source_exact_aliases.get((src, raw_low))
        if exact_hit is not None:
            cp_id, eff = exact_hit
            if eff == "default" and extra_effort:
                cand_eff = _normalize_effort_tag(str(extra_effort))
                if cand_eff in EFFORT_SET and cand_eff != "default":
                    eff = cand_eff
            rec = self.entities_by_checkpoint[cp_id]
            res = self._make_result(
                rec,
                eff,
                tier_matched="tier0_exact",
                confidence=1.0,
                review_required=False,
                matched_by=f"exact_aliases[{src}]",
            )
            return res

        # === Tier 0c: External IDs (models.dev / openrouter) ===
        # Protect ambiguous bare names from leaking across sources
        if raw_low not in AMBIGUOUS_BARE_NAMES:
            ext_cp = self.external_id_map.get((src, raw_low))
            if ext_cp and ext_cp in self.entities_by_checkpoint:
                _, eff, _ = self.canonicalize_string(
                    raw_clean, source_id=src, provider_hint=provider_hint, extra_effort=extra_effort
                )
                return self._make_result(
                    self.entities_by_checkpoint[ext_cp],
                    eff,
                    tier_matched="tier0_registry",
                    confidence=1.0,
                    review_required=False,
                    matched_by=f"external_ids[{src}]",
                )

            # Global exact alias (only for non-ambiguous names)
            glob_hit = self.global_exact_aliases.get(raw_low)
            if glob_hit is not None:
                cp_id, eff = glob_hit
                if eff == "default" and extra_effort:
                    cand_eff = _normalize_effort_tag(str(extra_effort))
                    if cand_eff in EFFORT_SET and cand_eff != "default":
                        eff = cand_eff
                return self._make_result(
                    self.entities_by_checkpoint[cp_id],
                    eff,
                    tier_matched="tier0_exact",
                    confidence=0.98,
                    review_required=False,
                    matched_by="global_exact_alias",
                )

        # === Tier 1: Deterministic rule-based canonicalization ===
        clean_base, effort, date_tag = self.canonicalize_string(
            raw_clean, source_id=src, provider_hint=provider_hint, extra_effort=extra_effort
        )
        # Check override again using stripped base name ONLY if source_override exists
        ov_base_hit = self._match_override(src, clean_base.lower(), effort if effort != "default" else extra_effort)
        if ov_base_hit is not None:
            return ov_base_hit

        provider = self._infer_provider(raw_clean, provider_hint)
        comp_key = _canonical_comparison_key(clean_base)

        # Hard protection: bare ambiguous strings never auto-merge in Tier 1/2
        if comp_key in AMBIGUOUS_BARE_NAMES or raw_low in AMBIGUOUS_BARE_NAMES:
            prov_label, is_dom = self._provider_info(provider)
            cp_id = _safe_checkpoint_id(f"{src}-{_safe_family_id(clean_base)}")
            eval_id = f"{cp_id}::{effort}"
            self._record_unmapped(
                src,
                raw_clean,
                metric_id=metric_id,
                normalized_slug=cp_id,
                assigned_eval_variant_id=eval_id,
                reason="ambiguous_bare_alias_requires_source_override",
            )
            return ResolvedEntity(
                excluded=False,
                eval_variant_id=eval_id,
                checkpoint_id=cp_id,
                family_id=cp_id,
                effort=effort,
                family_name=clean_base or raw_clean,
                display_name=_build_display_name(clean_base or raw_clean, effort),
                provider=provider,
                provider_label=prov_label,
                is_domestic=is_dom,
                tier_matched="unmapped",
                confidence=0.0,
                review_required=True,
                matched_by="ambiguous_quarantine",
            )

        candidates = list(self.comp_key_index.get((provider, comp_key), []))
        # Also allow matching when provider was unknown in raw string if unique match exists
        if not candidates and provider == "unknown":
            for (cand_prov, cand_key), cps in self.comp_key_index.items():
                if cand_key == comp_key:
                    candidates.extend(cps)
            candidates = list(dict.fromkeys(candidates))

        if candidates:
            date_matched: list[str] = []
            undated_only: list[str] = []
            for cp_id in candidates:
                cp_date = cp_id.split("@")[1] if "@" in cp_id else None
                if date_tag and cp_date == date_tag:
                    date_matched.append(cp_id)
                elif date_tag is None and cp_date is None:
                    date_matched.append(cp_id)
                elif date_tag is None and cp_date is not None:
                    undated_only.append(cp_id)

            chosen_cp: str | None = None
            if len(date_matched) == 1:
                chosen_cp = date_matched[0]
            elif len(date_matched) == 0 and len(undated_only) == 1 and len(candidates) == 1:
                # Only allow undated -> dated binding when family has a SINGLE registered snapshot
                chosen_cp = undated_only[0]

            if chosen_cp is not None:
                rec = self.entities_by_checkpoint[chosen_cp]
                # Double-check hard guardrails (version / params / role) before Tier 1 merge
                if self._hard_guardrails_pass(clean_base, rec, provider, date_tag):
                    res = self._make_result(
                        rec,
                        effort,
                        tier_matched="tier1_rule",
                        confidence=0.92,
                        review_required=False,
                        matched_by="tier1_canonical_key",
                    )
                    self.alias_matches.append(
                        {
                            "source_id": src,
                            "raw": raw_clean,
                            "eval_variant_id": res.eval_variant_id,
                            "tier": res.tier_matched,
                            "confidence": res.confidence,
                            "review_required": False,
                        }
                    )
                    return res

        # === Tier 2: Hard-guardrailed RapidFuzz matching (never force-merge!) ===
        base_tokens = _tokenize(clean_base)
        base_vers = extract_version_tuple(clean_base)
        base_params = extract_param_tuple(clean_base)
        base_roles = extract_role_tokens(clean_base)

        scored_cands: list[tuple[float, CanonicalEntityRecord]] = []
        for rec in self.entities_by_checkpoint.values():
            # Hard guardrail 1: provider must match (when both known)
            if provider != "unknown" and rec.provider != "unknown" and provider != rec.provider:
                continue
            # Hard guardrail 2: date snapshots must match (never merge 1017 with 1214!)
            cp_date = rec.checkpoint_id.split("@")[1] if "@" in rec.checkpoint_id else None
            if date_tag and cp_date and date_tag != cp_date:
                continue
            if (date_tag is None) != (cp_date is None) and len(self.checkpoints_by_family.get(rec.family_id, [])) > 1:
                continue

            rec_base = rec.checkpoint_id.split("@")[0]
            # Hard guardrail 3: version tuple
            if base_vers != extract_version_tuple(rec_base):
                continue
            # Hard guardrail 4: parameter tuple
            if base_params != extract_param_tuple(rec_base):
                continue
            # Hard guardrail 5: role/variant tokens (mini/flash/highspeed/healthcare/opus/fable...)
            if base_roles != extract_role_tokens(rec_base):
                continue
            # Hard guardrail 6: effort isolation for candidate review
            if rec.known_efforts and effort not in rec.known_efforts:
                # Never merge into a different effort variant; still allowed to create same checkpoint_id::effort
                # only if similarity passes strictly below.
                pass

            cand_key = _canonical_comparison_key(rec_base)
            cand_tokens = _tokenize(rec_base)
            union = base_tokens | cand_tokens
            jaccard = (len(base_tokens & cand_tokens) / len(union)) if union else 0.0
            lev = fuzz.ratio(comp_key, cand_key) / 100.0
            sim = 0.5 * jaccard + 0.5 * lev
            scored_cands.append((sim, rec))

        scored_cands.sort(key=lambda item: item[0], reverse=True)
        top_sim = scored_cands[0][0] if scored_cands else 0.0
        top_rec = scored_cands[0][1] if scored_cands else None
        second_sim = scored_cands[1][0] if len(scored_cands) >= 2 else 0.0

        if top_rec is not None and top_sim >= 0.95 and (top_sim - second_sim) >= 0.05:
            res = self._make_result(
                top_rec,
                effort,
                tier_matched="tier2_fuzzy",
                confidence=round(top_sim, 4),
                review_required=True,
                matched_by=f"tier2_rapidfuzz({top_sim:.3f})",
            )
            self.alias_matches.append(
                {
                    "source_id": src,
                    "raw": raw_clean,
                    "eval_variant_id": res.eval_variant_id,
                    "tier": res.tier_matched,
                    "confidence": res.confidence,
                    "review_required": True,
                }
            )
            return res

        # Otherwise isolate as standalone staged key (never silent merge)
        slug = _safe_family_id(clean_base or raw_clean)
        cp_id = _safe_checkpoint_id(f"{slug}@{date_tag}" if date_tag else slug)
        eval_id = f"{cp_id}::{effort}"
        reason = (
            "tier2_candidate_below_auto_threshold"
            if (top_rec is not None and top_sim >= 0.80)
            else "unmatched_new_model"
        )
        self._record_unmapped(
            src,
            raw_clean,
            metric_id=metric_id,
            normalized_slug=slug,
            assigned_eval_variant_id=eval_id,
            reason=reason,
            top_candidate=top_rec.checkpoint_id if top_rec is not None else None,
            similarity=top_sim if top_rec is not None else None,
        )
        prov_label, is_dom = self._provider_info(provider)
        return ResolvedEntity(
            excluded=False,
            eval_variant_id=eval_id,
            checkpoint_id=cp_id,
            family_id=slug,
            effort=effort,
            family_name=clean_base or raw_clean,
            display_name=_build_display_name(clean_base or raw_clean, effort, date_tag),
            provider=provider,
            provider_label=prov_label,
            is_domestic=is_dom,
            tier_matched="unmapped",
            confidence=round(top_sim, 4),
            review_required=False,
            matched_by="isolated_new_variant",
        )

    def _hard_guardrails_pass(
        self,
        clean_base: str,
        rec: CanonicalEntityRecord,
        provider: str,
        date_tag: str | None,
    ) -> bool:
        if provider != "unknown" and rec.provider != "unknown" and provider != rec.provider:
            return False
        cp_date = rec.checkpoint_id.split("@")[1] if "@" in rec.checkpoint_id else None
        if date_tag and cp_date and date_tag != cp_date:
            return False
        rec_base = rec.checkpoint_id.split("@")[0]
        if extract_version_tuple(clean_base) != extract_version_tuple(rec_base):
            return False
        if extract_param_tuple(clean_base) != extract_param_tuple(rec_base):
            return False
        if extract_role_tokens(clean_base) != extract_role_tokens(rec_base):
            return False
        return True

    def export_unmapped(self) -> list[dict[str, Any]]:
        """Export unmapped raw names sorted by frequency desc, source_id asc, raw_model_name asc."""
        items = []
        for entry in self._unmapped_agg.values():
            items.append(
                {
                    "source_id": entry["source_id"],
                    "raw_model_name": entry["raw_model_name"],
                    "count": entry["count"],
                    "metrics": sorted(entry["metrics"]),
                    "normalized_slug": entry["normalized_slug"],
                    "assigned_eval_variant_id": entry["assigned_eval_variant_id"],
                    "reason": entry["reason"],
                    "top_candidate": entry["top_candidate"],
                    "similarity": entry["similarity"],
                }
            )
        items.sort(key=lambda x: (-x["count"], x["source_id"], x["raw_model_name"].lower()))
        return items
