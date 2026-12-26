import React, { useMemo, useRef, useState, useEffect } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronRight,
  Diamond,
  Layers,
  Loader2,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import type {
  AdmissionTier,
  BucketId,
  BucketMeta,
  CostMode,
  DynamicSortKey,
  ModelEntry,
  RecomputedModelResult,
  ScoringConfig,
  SortDirection,
} from "../types/rankings";
import {
  BUCKET_COLORS,
  BUCKET_SHORT_LABELS,
  COST_MODE_LABELS,
  EFFORT_LABELS,
  buildPricingTooltip,
  formatContext,
  formatPct,
  formatPrice,
  formatScore,
  formatScoreSe,
  formatShortPrice,
  formatSpeed,
  formatTaskCost,
  formatTaskTokens,
  formatTtft,
  getEstimationBadgeMeta,
  getScoreBandClass,
  getVerbosityColorClass,
} from "../lib/formatters";
import { ProviderIcon } from "./ProviderIcon";

interface LeaderboardViewProps {
  models: ModelEntry[];
  recomputedMap: Map<string, RecomputedModelResult>;
  scoring: ScoringConfig;
  buckets: BucketMeta[];
  costMode: CostMode;
  onCostModeChange: (mode: CostMode) => void;
  tierTab: AdmissionTier;
  onTierTabChange: (tier: AdmissionTier) => void;
  sortKey: DynamicSortKey;
  sortDir: SortDirection;
  onSortChange: (key: DynamicSortKey) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onlyOpen: boolean;
  onToggleOpen: () => void;
  onlyDomestic: boolean;
  onToggleDomestic: () => void;
  reasoningFilter: "all" | "yes" | "no";
  onCycleReasoning: () => void;
  onlyPareto: boolean;
  onTogglePareto: () => void;
  includePreliminary: boolean;
  onTogglePreliminary: () => void;
  includeSiblingEfforts: boolean;
  onToggleSiblingEfforts: () => void;
  selectedProviders: string[];
  onProvidersChange: (providers: string[]) => void;
  maxPrice: number | null;
  onMaxPriceChange: (p: number | null) => void;
  minCtx: number | null;
  onMinCtxChange: (c: number | null) => void;
  expandAllVariants: boolean;
  onToggleExpandAll: () => void;
  compareIds: string[];
  onToggleCompare: (id: string) => void;
  onSelectDetail: (id: string) => void;
  archiveLoading: boolean;
  archiveLoaded: boolean;
  archiveError: boolean;
  archiveCount: number;
  onResetFilters: () => void;
}

const PRICE_OPTIONS_BY_MODE: Record<CostMode, { label: string; value: number | null }[]> = {
  task_cost: [
    { label: "成本不限", value: null },
    { label: "≤ $0.5/任务", value: 0.5 },
    { label: "≤ $1/任务", value: 1 },
    { label: "≤ $2/任务", value: 2 },
    { label: "≤ $5/任务", value: 5 },
    { label: "≤ $10/任务", value: 10 },
  ],
  unit_price: [
    { label: "单价不限", value: null },
    { label: "≤ $0.5/M", value: 0.5 },
    { label: "≤ $2/M", value: 2 },
    { label: "≤ $5/M", value: 5 },
    { label: "≤ $15/M", value: 15 },
  ],
  task_tokens: [
    { label: "Token 不限", value: null },
    { label: "≤ 50K/任务", value: 50 },
    { label: "≤ 100K/任务", value: 100 },
    { label: "≤ 150K/任务", value: 150 },
  ],
};

const CTX_OPTIONS: { label: string; value: number | null }[] = [
  { label: "上下文不限", value: null },
  { label: "≥ 128K", value: 128 },
  { label: "≥ 200K", value: 200 },
  { label: "≥ 1M", value: 1000 },
];

function getSortValue(
  model: ModelEntry,
  res: RecomputedModelResult,
  key: DynamicSortKey
): number | string | null {
  switch (key) {
    case "composite_score":
      return res.composite_score;
    case "value_utility":
      return res.value_utility;
    case "task_cost_usd":
      return model.pricing.task_cost_usd ?? null;
    case "out_tokens_k":
      return model.pricing.out_tokens_k ?? null;
    case "blended_3to1_per_1m_usd":
      return model.pricing.blended_3to1;
    case "output_tok_per_s":
      return model.perf.tok_s;
    case "ttft_s":
      return model.perf.ttft_s;
    case "epoch_eci":
      return model.epoch_eci;
    case "release_date":
      return model.release_date;
    case "human_pref":
    case "reasoning_math":
    case "coding_agent":
    case "chinese":
    case "composite_scale":
      return model.buckets[key]?.score ?? null;
    default:
      return model.metrics[key]?.scaled ?? null;
  }
}

export const LeaderboardView: React.FC<LeaderboardViewProps> = ({
  models,
  recomputedMap,
  scoring,
  buckets,
  costMode,
  onCostModeChange,
  tierTab,
  onTierTabChange,
  sortKey,
  sortDir,
  onSortChange,
  searchQuery,
  onSearchChange,
  onlyOpen,
  onToggleOpen,
  onlyDomestic,
  onToggleDomestic,
  reasoningFilter,
  onCycleReasoning,
  onlyPareto,
  onTogglePareto,
  includePreliminary,
  onTogglePreliminary,
  includeSiblingEfforts,
  onToggleSiblingEfforts,
  selectedProviders,
  onProvidersChange,
  maxPrice,
  onMaxPriceChange,
  minCtx,
  onMinCtxChange,
  expandAllVariants,
  onToggleExpandAll,
  compareIds,
  onToggleCompare,
  onSelectDetail,
  archiveLoading,
  archiveLoaded,
  archiveError,
  archiveCount,
  onResetFilters,
}) => {
  const [expandedFamilies, setExpandedFamilies] = useState<Set<string>>(new Set());
  const [providerDropdownOpen, setProviderDropdownOpen] = useState(false);
  const providerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!providerDropdownOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (providerRef.current && !providerRef.current.contains(e.target as Node)) {
        setProviderDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [providerDropdownOpen]);

  const modelNameMap = useMemo(
    () => new Map(models.map((m) => [m.eval_variant_id, m.display_name])),
    [models]
  );

  // All sibling variants map across ALL loaded models (never merge effort/checkpoint)
  const siblingsByFamily = useMemo(() => {
    const map = new Map<string, ModelEntry[]>();
    for (const m of models) {
      const list = map.get(m.family_id) ?? [];
      list.push(m);
      map.set(m.family_id, list);
    }
    const variantPriority = (r: RecomputedModelResult | undefined): number => {
      if (!r) return 0;
      if (r.tier === "main") return 4;
      if (r.is_preliminary && r.estimation_method !== "sibling_anchor") return 3;
      if (r.estimation_method === "sibling_anchor") return 2;
      if (r.tier === "preview") return 1;
      return 0;
    };
    map.forEach((list) => {
      list.sort((a, b) => {
        const ra = recomputedMap.get(a.eval_variant_id);
        const rb = recomputedMap.get(b.eval_variant_id);
        const ta = variantPriority(ra);
        const tb = variantPriority(rb);
        if (tb !== ta) return tb - ta;
        return (rb?.composite_score ?? -Infinity) - (ra?.composite_score ?? -Infinity);
      });
    });
    return map;
  }, [models, recomputedMap]);

  // Provider facets
  const providerList = useMemo(() => {
    const counts = new Map<string, { id: string; label: string; count: number }>();
    for (const m of models) {
      const existing = counts.get(m.provider);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(m.provider, { id: m.provider, label: m.provider_label, count: 1 });
      }
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }, [models]);

  // Live tier & v3 cohort counts
  const tierCounts = useMemo(() => {
    let mainFormal = 0;
    let mainTabTotal = 0;
    let preliminary = 0;
    let siblingEfforts = 0;
    let previewTabTotal = 0;
    let library = 0;
    for (const m of models) {
      const r = recomputedMap.get(m.eval_variant_id);
      if (!r) continue;
      const isStandalonePrelim = Boolean(r.is_preliminary) && r.estimation_method !== "sibling_anchor";
      const isSibling = r.estimation_method === "sibling_anchor";
      if (r.tier === "main") mainFormal++;
      if (isStandalonePrelim) preliminary++;
      if (isSibling) siblingEfforts++;

      if (
        r.tier === "main" ||
        (includePreliminary && isStandalonePrelim) ||
        (includeSiblingEfforts && isSibling)
      ) {
        mainTabTotal++;
      }
      if (r.tier === "preview" || (r.tier !== "main" && isStandalonePrelim)) {
        previewTabTotal++;
      }
      if (r.tier === "library") library++;
    }
    return {
      mainFormal,
      main: mainTabTotal,
      preliminary,
      siblingEfforts,
      preview: previewTabTotal,
      library,
    };
  }, [models, recomputedMap, includePreliminary, includeSiblingEfforts]);

  const activeFilterCount =
    (onlyOpen ? 1 : 0) +
    (onlyDomestic ? 1 : 0) +
    (reasoningFilter !== "all" ? 1 : 0) +
    (onlyPareto ? 1 : 0) +
    (selectedProviders.length > 0 ? 1 : 0) +
    (maxPrice !== null ? 1 : 0) +
    (minCtx !== null ? 1 : 0) +
    (searchQuery.trim() ? 1 : 0);

  // Filtered and sorted rows for current tier
  const displayedRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const matchesFilters = (m: ModelEntry, r: RecomputedModelResult) => {
      const isStandalonePrelim = Boolean(r.is_preliminary) && r.estimation_method !== "sibling_anchor";
      const isSibling = r.estimation_method === "sibling_anchor";
      if (tierTab === "main") {
        const allowed =
          r.tier === "main" ||
          (includePreliminary && isStandalonePrelim) ||
          (includeSiblingEfforts && isSibling);
        if (!allowed) return false;
      } else if (tierTab === "preview") {
        if (!(r.tier === "preview" || (r.tier !== "main" && isStandalonePrelim))) return false;
      } else {
        if (r.tier !== "library") return false;
      }
      if (onlyOpen && !m.is_open_weights) return false;
      if (onlyDomestic && !m.is_domestic) return false;
      if (reasoningFilter === "yes" && !m.is_reasoning) return false;
      if (reasoningFilter === "no" && m.is_reasoning) return false;
      if (onlyPareto && !r.is_pareto) return false;
      if (selectedProviders.length > 0 && !selectedProviders.includes(m.provider)) return false;
      if (maxPrice !== null) {
        if (costMode === "task_cost") {
          const c = m.pricing.task_cost_usd;
          if (c === null || c === undefined || c > maxPrice) return false;
        } else if (costMode === "task_tokens") {
          const t = m.pricing.out_tokens_k;
          if (t === null || t === undefined || t > maxPrice) return false;
        } else {
          const p = m.pricing.blended_3to1;
          if (p === null || p > maxPrice) return false;
        }
      }
      if (minCtx !== null) {
        if (m.context_k === null || m.context_k < minCtx) return false;
      }
      if (q) {
        const hay = `${m.display_name} ${m.family_name} ${m.provider_label} ${m.eval_variant_id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    };

    const filtered = models
      .map((m) => ({ model: m, res: recomputedMap.get(m.eval_variant_id)! }))
      .filter((x) => Boolean(x.res) && matchesFilters(x.model, x.res));

    // Family folding when expandAllVariants / includeSiblingEfforts is false
    const shouldExpand = expandAllVariants || includeSiblingEfforts;
    let folded = filtered;
    if (!shouldExpand) {
      const byFamily = new Map<string, { model: ModelEntry; res: RecomputedModelResult }>();
      for (const item of filtered) {
        const prev = byFamily.get(item.model.family_id);
        if (!prev) {
          byFamily.set(item.model.family_id, item);
          continue;
        }
        if (item.res.is_family_best && !prev.res.is_family_best) {
          byFamily.set(item.model.family_id, item);
        } else if (
          item.res.is_family_best === prev.res.is_family_best &&
          (item.res.composite_score ?? -Infinity) > (prev.res.composite_score ?? -Infinity)
        ) {
          byFamily.set(item.model.family_id, item);
        }
      }
      folded = [...byFamily.values()];
    }

    // Sort with null always at bottom
    folded.sort((a, b) => {
      const va = getSortValue(a.model, a.res, sortKey);
      const vb = getSortValue(b.model, b.res, sortKey);

      const aNull = va === null || va === undefined;
      const bNull = vb === null || vb === undefined;
      if (aNull && bNull) {
        return (b.res.composite_score ?? -Infinity) - (a.res.composite_score ?? -Infinity);
      }
      if (aNull) return 1;
      if (bNull) return -1;

      let cmp = 0;
      if (typeof va === "string" && typeof vb === "string") {
        cmp = va.localeCompare(vb);
      } else {
        cmp = Number(va) - Number(vb);
      }

      if (Math.abs(cmp) < 1e-9) {
        // Deterministic fallback tie-break
        const sa = a.res.composite_score ?? -Infinity;
        const sb = b.res.composite_score ?? -Infinity;
        if (Math.abs(sb - sa) > 1e-9) return sb - sa;
        return a.model.eval_variant_id.localeCompare(b.model.eval_variant_id);
      }

      return sortDir === "asc" ? cmp : -cmp;
    });

    return folded;
  }, [
    models,
    recomputedMap,
    tierTab,
    onlyOpen,
    onlyDomestic,
    reasoningFilter,
    onlyPareto,
    selectedProviders,
    costMode,
    maxPrice,
    minCtx,
    searchQuery,
    expandAllVariants,
    includePreliminary,
    includeSiblingEfforts,
    sortKey,
    sortDir,
  ]);

  const toggleFamilyExpand = (familyId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setExpandedFamilies((prev) => {
      const next = new Set(prev);
      if (next.has(familyId)) next.delete(familyId);
      else next.add(familyId);
      return next;
    });
  };

  const toggleProvider = (providerId: string) => {
    if (selectedProviders.includes(providerId)) {
      onProvidersChange(selectedProviders.filter((p) => p !== providerId));
    } else {
      onProvidersChange([...selectedProviders, providerId]);
    }
  };

  const renderSortIcon = (key: DynamicSortKey) => {
    if (sortKey !== key) {
      return <ArrowUpDown className="w-3 h-3 text-zinc-400/70 dark:text-zinc-600 shrink-0" />;
    }
    return sortDir === "desc" ? (
      <ArrowDown className="w-3 h-3 text-sky-500 shrink-0" />
    ) : (
      <ArrowUp className="w-3 h-3 text-sky-500 shrink-0" />
    );
  };

  const getMissingBuckets = (m: ModelEntry) =>
    scoring.bucket_order.filter(
      (b) => m.buckets[b].score === null || m.buckets[b].coverage < scoring.bucket_covered_min
    );

  const renderTierBadge = (tier: AdmissionTier) => {
    if (tier === "main") {
      return (
        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-700 dark:text-emerald-400">
          主榜
        </span>
      );
    }
    if (tier === "preview") {
      return (
        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-500/12 text-amber-700 dark:text-amber-400">
          预览
        </span>
      );
    }
    return (
      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-zinc-500/12 text-zinc-600 dark:text-zinc-400">
        归档
      </span>
    );
  };

  const renderEstimationPill = (
    model: ModelEntry,
    res: RecomputedModelResult,
    compact = false
  ) => {
    const parentName = model.sibling_anchor?.parent_id
      ? modelNameMap.get(model.sibling_anchor.parent_id)
      : undefined;
    const meta = getEstimationBadgeMeta(res, model, parentName);
    const seStr = compact ? null : formatScoreSe(res.score_se, 1);

    if (meta.kind === "preliminary") {
      return (
        <span
          title={meta.tooltip}
          className="inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-500/14 text-amber-700 dark:text-amber-300 border border-amber-500/25 shrink-0"
        >
          <span>初步</span>
          {seStr && <span className="font-mono tabular-nums opacity-85">{seStr}</span>}
        </span>
      );
    }
    if (meta.kind === "sibling_anchor") {
      return (
        <span
          title={meta.tooltip}
          className="inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-indigo-500/14 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25 shrink-0"
        >
          <span>估算</span>
          {seStr && <span className="font-mono tabular-nums opacity-85">{seStr}</span>}
        </span>
      );
    }
    return null;
  };

  const renderDesktopRow = (
    model: ModelEntry,
    res: RecomputedModelResult,
    isSiblingChild = false
  ) => {
    const siblings = siblingsByFamily.get(model.family_id) ?? [];
    const otherSiblings = siblings.filter((s) => s.eval_variant_id !== model.eval_variant_id);
    const shouldExpand = expandAllVariants || includeSiblingEfforts;
    const hasSiblings = !shouldExpand && !isSiblingChild && otherSiblings.length > 0;
    const isExpanded = expandedFamilies.has(model.family_id);
    const isCompared = compareIds.includes(model.eval_variant_id);
    const compareDisabled = !isCompared && compareIds.length >= 4;
    const missingBuckets = tierTab === "preview" ? getMissingBuckets(model) : [];
    const seStr = formatScoreSe(res.score_se, 1);
    const isPrelimRow = Boolean(res.is_preliminary) && res.estimation_method !== "sibling_anchor";
    const isSiblingRow = res.estimation_method === "sibling_anchor";

    return (
      <React.Fragment key={`${isSiblingChild ? "sib-" : ""}${model.eval_variant_id}`}>
        <tr
          onClick={() => onSelectDetail(model.eval_variant_id)}
          className={`group border-b border-zinc-200/80 dark:border-zinc-800/80 transition-colors cursor-pointer ${
            isSiblingChild
              ? "bg-zinc-50/90 dark:bg-[#141418] hover:bg-zinc-100/80 dark:hover:bg-[#1A1A20]"
              : "bg-white dark:bg-[#09090B] hover:bg-zinc-50 dark:hover:bg-[#111114]"
          }`}
        >
          {/* # Rank */}
          <td className="pl-3 pr-2 py-2.5 text-right font-mono tabular-nums text-xs whitespace-nowrap w-14">
            {tierTab === "main" && !isSiblingChild && res.rank !== null ? (
              <div className="flex flex-col items-end">
                <span
                  className={`font-semibold ${
                    isSiblingRow
                      ? "text-indigo-600 dark:text-indigo-400"
                      : isPrelimRow
                        ? "text-amber-600 dark:text-amber-400"
                        : res.rank <= 3
                          ? "text-zinc-950 dark:text-zinc-50"
                          : "text-zinc-600 dark:text-zinc-400"
                  }`}
                >
                  {res.rank}
                </span>
                {model.rank_delta_7d !== null && model.rank_delta_7d !== 0 && (
                  <span
                    className={`text-[10px] leading-none mt-0.5 ${
                      model.rank_delta_7d > 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-rose-600 dark:text-rose-400"
                    }`}
                  >
                    {model.rank_delta_7d > 0 ? `▲${model.rank_delta_7d}` : `▼${Math.abs(model.rank_delta_7d)}`}
                  </span>
                )}
              </div>
            ) : (
              <span className="text-zinc-400 dark:text-zinc-600">—</span>
            )}
          </td>

          {/* Model Name & Tags */}
          <td className={`px-3 py-2.5 min-w-[275px] max-w-[360px] ${isSiblingChild ? "pl-7" : ""}`}>
            <div className="flex items-center gap-2.5">
              {isSiblingChild && (
                <span className="text-zinc-400 dark:text-zinc-600 font-mono text-xs select-none shrink-0">
                  └
                </span>
              )}
              <ProviderIcon
                provider={model.provider}
                familyId={model.family_id}
                displayName={model.display_name}
                providerLabel={model.provider_label}
                size={isSiblingChild ? 16 : 18}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[13px] font-semibold text-zinc-950 dark:text-zinc-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors truncate">
                    {model.display_name}
                  </span>
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800/90 text-zinc-600 dark:text-zinc-400 shrink-0">
                    {EFFORT_LABELS[model.effort] ?? model.effort}
                  </span>
                  {!isSiblingChild && renderEstimationPill(model, res)}
                  {isSiblingChild && !res.is_preliminary && renderTierBadge(res.tier)}
                </div>

                <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                  <span>{model.provider_label}</span>
                  {isSiblingChild && renderEstimationPill(model, res, true)}
                  {model.is_open_weights && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-emerald-600 dark:text-emerald-400">开源</span>
                    </>
                  )}
                  {model.is_domestic && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-sky-600 dark:text-sky-400">国产</span>
                    </>
                  )}
                  {model.context_k && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{formatContext(model.context_k)}</span>
                    </>
                  )}
                  {hasSiblings && (
                    <button
                      type="button"
                      onClick={(e) => toggleFamilyExpand(model.family_id, e)}
                      title={`展开/收起同家族其他 ${otherSiblings.length} 个思考档位或快照`}
                      className={`inline-flex items-center gap-0.5 text-[10px] font-mono tabular-nums px-1.5 py-0.2 rounded border transition-colors cursor-pointer shrink-0 ${
                        isExpanded
                          ? "border-sky-500/40 bg-sky-500/12 text-sky-700 dark:text-sky-300"
                          : "border-zinc-200 dark:border-zinc-700/80 bg-zinc-50 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 hover:border-sky-500/40 hover:text-sky-600 dark:hover:text-sky-400"
                      }`}
                    >
                      {isExpanded ? (
                        <ChevronDown className="w-2.5 h-2.5" />
                      ) : (
                        <ChevronRight className="w-2.5 h-2.5" />
                      )}
                      <span>+{otherSiblings.length} 档</span>
                    </button>
                  )}
                  {tierTab === "preview" && missingBuckets.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-amber-600 dark:text-amber-400">
                        缺/低覆盖: {missingBuckets.map((b) => BUCKET_SHORT_LABELS[b]).join("、")}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>
          </td>

          {/* Composite Score + ±SE + Coverage */}
          <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap w-32">
            <div className="flex flex-col items-end">
              <div className="flex items-baseline gap-1">
                <span className="text-[13px] font-bold text-zinc-950 dark:text-zinc-50">
                  {formatScore(res.composite_score, 2)}
                </span>
                {seStr && (
                  <span
                    title={`统计不确定度 ${seStr}（基于实测覆盖率与源间方差标定）`}
                    className={`text-[10px] font-normal ${
                      isSiblingRow
                        ? "text-indigo-500 dark:text-indigo-400"
                        : isPrelimRow
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-zinc-400 dark:text-zinc-500"
                    }`}
                  >
                    {seStr}
                  </span>
                )}
              </div>
              <div className="mt-1 w-20 h-1 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                <div
                  className={`h-full rounded-full ${
                    isSiblingRow
                      ? "bg-indigo-500"
                      : isPrelimRow
                        ? "bg-amber-500"
                        : "bg-sky-500"
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, res.composite_score ?? 0))}%` }}
                />
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-zinc-500 dark:text-zinc-400">
                <span>覆盖 {formatPct(res.coverage, 0)}</span>
                {isSiblingRow && model.sibling_anchor && (
                  <span
                    title={`相对父档位 ${modelNameMap.get(model.sibling_anchor.parent_id) ?? model.sibling_anchor.parent_id} 落差`}
                    className="text-indigo-600 dark:text-indigo-400"
                  >
                    Δ{model.sibling_anchor.delta >= 0 ? "+" : ""}
                    {model.sibling_anchor.delta.toFixed(1)}
                  </span>
                )}
                {!isSiblingRow && tierTab === "preview" && res.shrinkage_delta < -0.005 && (
                  <span className="text-rose-600 dark:text-rose-400">
                    {res.shrinkage_delta.toFixed(2)}
                  </span>
                )}
              </div>
            </div>
          </td>

          {/* 5 Bucket Scores */}
          {scoring.bucket_order.map((bId) => {
            const bs = model.buckets[bId];
            return (
              <td
                key={bId}
                className="px-2 py-2.5 text-right font-mono tabular-nums text-xs whitespace-nowrap"
              >
                <span
                  className={`inline-block min-w-[46px] text-right px-1.5 py-0.5 rounded ${getScoreBandClass(
                    bs.score
                  )}`}
                  title={
                    bs.score !== null
                      ? `${BUCKET_SHORT_LABELS[bId]}: ${bs.score.toFixed(2)} (桶覆盖率 ${formatPct(
                          bs.coverage,
                          0
                        )}, ${bs.n} 项指标)`
                      : `${BUCKET_SHORT_LABELS[bId]}: 暂无数据`
                  }
                >
                  {bs.score !== null ? bs.score.toFixed(1) : "—"}
                </span>
              </td>
            );
          })}

          {/* Epoch ECI */}
          <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-xs whitespace-nowrap text-zinc-700 dark:text-zinc-300">
            {model.epoch_eci !== null ? model.epoch_eci.toFixed(1) : <span className="text-zinc-400 dark:text-zinc-600">—</span>}
          </td>

          {/* Pricing */}
          <td
            className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap"
            title={buildPricingTooltip(model.pricing) || undefined}
          >
            {(() => {
              const p = model.pricing;
              const isFree = p.is_free_tier || p.blended_3to1 === 0;
              const hasTaskCost = p.task_cost_usd !== null && p.task_cost_usd !== undefined;
              const hasTokens = p.out_tokens_k !== null && p.out_tokens_k !== undefined;
              const hasUnit = p.blended_3to1 !== null && p.blended_3to1 !== undefined;

              if (isFree) {
                return (
                  <div className="flex flex-col items-end">
                    <span className="inline-block text-[11px] font-sans font-medium px-1.5 py-0.5 rounded bg-emerald-500/14 text-emerald-700 dark:text-emerald-400">
                      免费
                    </span>
                    {hasTokens && (
                      <span className={`mt-0.5 text-[10px] ${getVerbosityColorClass(p.verbosity_rel)}`}>
                        {formatTaskTokens(p.out_tokens_k)} tok
                      </span>
                    )}
                  </div>
                );
              }

              if (costMode === "unit_price") {
                if (!hasUnit) {
                  return <span className="text-xs text-zinc-400 dark:text-zinc-600">—</span>;
                }
                return (
                  <div className="flex flex-col items-end">
                    <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                      {formatPrice(p.blended_3to1)}
                      <span className="text-[10px] font-normal text-zinc-400 dark:text-zinc-500">/M</span>
                      {p.input !== null && p.output !== null && (
                        <span className="ml-1 text-[10px] font-normal text-zinc-400 dark:text-zinc-500">
                          入${formatShortPrice(p.input)}/出${formatShortPrice(p.output)}
                        </span>
                      )}
                    </span>
                    {(hasTaskCost || hasTokens) && (
                      <span className="text-[10px] text-zinc-400 dark:text-zinc-500">
                        {hasTaskCost && <span>{formatTaskCost(p.task_cost_usd)}/任务</span>}
                        {hasTaskCost && hasTokens && <span className="mx-1">·</span>}
                        {hasTokens && (
                          <span className={getVerbosityColorClass(p.verbosity_rel)}>
                            {formatTaskTokens(p.out_tokens_k)} tok
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                );
              }

              // task_cost (default) or task_tokens mode
              if (hasTaskCost) {
                return (
                  <div className="flex flex-col items-end">
                    <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                      {formatTaskCost(p.task_cost_usd)}
                      <span className="text-[10px] font-normal text-zinc-400 dark:text-zinc-500">
                        /任务
                      </span>
                    </span>
                    <span className="text-[10px] text-zinc-400 dark:text-zinc-500">
                      {hasTokens && (
                        <span
                          className={`${getVerbosityColorClass(p.verbosity_rel)} ${
                            costMode === "task_tokens" ? "font-semibold" : ""
                          }`}
                        >
                          {formatTaskTokens(p.out_tokens_k)} tok
                        </span>
                      )}
                      {hasTokens && hasUnit && <span className="mx-1">·</span>}
                      {hasUnit && <span>${formatShortPrice(p.blended_3to1)}/M</span>}
                    </span>
                  </div>
                );
              }

              // Graceful fallback when task_cost_usd is null (older preview / archive models)
              if (hasUnit) {
                return (
                  <div className="flex flex-col items-end">
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-zinc-800 dark:text-zinc-200">
                      <span>
                        {formatPrice(p.blended_3to1)}
                        <span className="text-[10px] font-normal text-zinc-400 dark:text-zinc-500">
                          /M
                        </span>
                      </span>
                      <span className="text-[9px] font-sans font-normal px-1 py-0.2 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400">
                        单价
                      </span>
                    </span>
                    <span className="text-[10px] text-zinc-400 dark:text-zinc-500">
                      {hasTokens ? (
                        <span className={getVerbosityColorClass(p.verbosity_rel)}>
                          {formatTaskTokens(p.out_tokens_k)} tok
                        </span>
                      ) : (
                        <>
                          入${formatShortPrice(p.input)}/出${formatShortPrice(p.output)}
                        </>
                      )}
                    </span>
                  </div>
                );
              }

              return <span className="text-xs text-zinc-400 dark:text-zinc-600">—</span>;
            })()}
          </td>

          {/* Speed & TTFT */}
          <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
            {model.perf.tok_s !== null ? (
              <div className="flex flex-col items-end">
                <span className="text-xs text-zinc-800 dark:text-zinc-200">
                  {formatSpeed(model.perf.tok_s)}
                </span>
                <span className="text-[10px] text-zinc-400 dark:text-zinc-500">
                  TTFT {formatTtft(model.perf.ttft_s)}
                </span>
              </div>
            ) : (
              <span className="text-xs text-zinc-400 dark:text-zinc-600">—</span>
            )}
          </td>

          {/* Value Utility U_m + Pareto */}
          <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
            {res.value_utility !== null ? (
              <div className="inline-flex items-center justify-end gap-1">
                {res.is_pareto && (
                  <span
                    title="商业 API 帕累托前沿模型（当前权重下同价位最高分）"
                    className="inline-flex items-center justify-center w-4 h-4 rounded bg-emerald-500/14 text-emerald-600 dark:text-emerald-400"
                  >
                    <Diamond className="w-2.5 h-2.5 fill-current" />
                  </span>
                )}
                <span
                  className={`text-xs font-medium ${
                    res.is_pareto
                      ? "text-emerald-700 dark:text-emerald-400 font-semibold"
                      : "text-zinc-800 dark:text-zinc-200"
                  }`}
                >
                  {res.value_utility.toFixed(2)}
                </span>
              </div>
            ) : (
              <span className="text-xs text-zinc-400 dark:text-zinc-600">—</span>
            )}
          </td>

          {/* Compare Checkbox */}
          <td
            className="pl-2 pr-3 py-2.5 text-center whitespace-nowrap w-16"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              disabled={compareDisabled}
              onClick={() => onToggleCompare(model.eval_variant_id)}
              title={
                isCompared
                  ? "移出对比"
                  : compareDisabled
                    ? "最多同时对比 4 个模型"
                    : "加入对比"
              }
              className={`h-6 px-2 rounded text-[11px] font-medium border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                isCompared
                  ? "border-sky-500 bg-sky-500 text-white"
                  : "border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:border-sky-500/60 hover:text-sky-600 dark:hover:text-sky-400"
              }`}
            >
              {isCompared ? "已选" : "+对比"}
            </button>
          </td>
        </tr>

        {/* Indented Sibling Rows when Family Expanded */}
        {hasSiblings &&
          isExpanded &&
          otherSiblings.map((sib) => {
            const sibRes = recomputedMap.get(sib.eval_variant_id);
            if (!sibRes) return null;
            return renderDesktopRow(sib, sibRes, true);
          })}
      </React.Fragment>
    );
  };

  return (
    <div className="space-y-3">
      {/* Sub-tabs + Filter Toolbar */}
      <div className="flex flex-col gap-2.5">
        {/* Top row: Tier Sub-tabs + Search + Expand All */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Main / Preview / Library Sub-tabs */}
          <div className="inline-flex items-center p-0.5 rounded-md bg-zinc-100 dark:bg-[#18181B] border border-zinc-200/80 dark:border-zinc-800">
            {(
              [
                { id: "main", label: "主榜", count: tierCounts.main },
                { id: "preview", label: "预览区", count: tierCounts.preview },
                {
                  id: "library",
                  label: "资料库",
                  count: archiveLoaded ? tierCounts.library : archiveCount,
                },
              ] as const
            ).map((t) => {
              const active = tierTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onTierTabChange(t.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                    active
                      ? "bg-white dark:bg-[#27272A] text-zinc-950 dark:text-zinc-50 shadow-xs"
                      : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
                  }`}
                >
                  <span>{t.label}</span>
                  <span className="font-mono tabular-nums text-[11px] text-zinc-400 dark:text-zinc-500">
                    {t.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Search & Expand All */}
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto sm:flex-initial justify-between sm:justify-end">
            <div className="relative flex-1 min-w-[180px] sm:w-64 sm:flex-initial">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="搜索模型、厂商或变体 ID..."
                className="w-full h-8 pl-8 pr-7 text-xs rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-sky-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange("")}
                  aria-label="清空搜索"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={onTogglePreliminary}
              title="开启后在主榜纳入带「初步」徽章的新发早期估分模型（Empirical Bayes 跨源融合）"
              className={`h-8 px-2.5 text-xs font-medium rounded-md border transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                includePreliminary
                  ? "border-amber-500/45 bg-amber-500/12 text-amber-700 dark:text-amber-300"
                  : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100"
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>含初步评估</span>
              {tierCounts.preliminary > 0 && (
                <span className="font-mono tabular-nums text-[10px] opacity-80">
                  {tierCounts.preliminary}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={onToggleSiblingEfforts}
              title="展开所有旗舰模型的 Low/Med/High/xHigh 同族锚定思考档位并计入实时排名与帕累托"
              className={`h-8 px-2.5 text-xs font-medium rounded-md border transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                includeSiblingEfforts || expandAllVariants
                  ? "border-indigo-500/45 bg-indigo-500/12 text-indigo-700 dark:text-indigo-300"
                  : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100"
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>展开多档思考</span>
              {tierCounts.siblingEfforts > 0 && (
                <span className="font-mono tabular-nums text-[10px] opacity-80">
                  {tierCounts.siblingEfforts}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Second row: Quick Filter Toggles & Selects */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleOpen}
            className={`h-7 px-2.5 text-xs rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
              onlyOpen
                ? "border-emerald-500/50 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 font-medium"
                : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
            }`}
          >
            开源权重
          </button>

          <button
            type="button"
            onClick={onToggleDomestic}
            className={`h-7 px-2.5 text-xs rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
              onlyDomestic
                ? "border-sky-500/50 bg-sky-500/12 text-sky-700 dark:text-sky-300 font-medium"
                : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
            }`}
          >
            国产模型
          </button>

          <button
            type="button"
            onClick={onCycleReasoning}
            title="点击切换：全部 / 仅推理模型 / 仅非推理模型"
            className={`h-7 px-2.5 text-xs rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
              reasoningFilter !== "all"
                ? "border-sky-500/50 bg-sky-500/12 text-sky-700 dark:text-sky-300 font-medium"
                : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
            }`}
          >
            {reasoningFilter === "all"
              ? "推理模型"
              : reasoningFilter === "yes"
                ? "仅推理模型"
                : "仅非推理"}
          </button>

          <button
            type="button"
            onClick={onTogglePareto}
            className={`h-7 px-2.5 text-xs rounded-md border transition-colors inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
              onlyPareto
                ? "border-emerald-500/50 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 font-medium"
                : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
            }`}
          >
            <Diamond className="w-3 h-3 text-emerald-500" />
            <span>帕累托前沿</span>
          </button>

          {/* Provider Multi-Select */}
          <div className="relative" ref={providerRef}>
            <button
              type="button"
              onClick={() => setProviderDropdownOpen((v) => !v)}
              className={`h-7 px-2.5 text-xs rounded-md border transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                selectedProviders.length > 0
                  ? "border-sky-500/50 bg-sky-500/12 text-sky-700 dark:text-sky-300 font-medium"
                  : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
              }`}
            >
              {selectedProviders.length === 1 && (
                <ProviderIcon provider={selectedProviders[0]} size={13} />
              )}
              <span>
                {selectedProviders.length === 0
                  ? "全部厂商"
                  : selectedProviders.length === 1
                    ? (providerList.find((p) => p.id === selectedProviders[0])?.label ?? selectedProviders[0])
                    : `厂商 (${selectedProviders.length})`}
              </span>
              <ChevronDown className="w-3 h-3" />
            </button>

            {providerDropdownOpen && (
              <div className="absolute left-0 mt-1 w-60 max-h-64 overflow-y-auto rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] shadow-lg z-20 p-1.5 space-y-0.5">
                {selectedProviders.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onProvidersChange([])}
                    className="w-full px-2 py-1 text-left text-[11px] text-sky-600 dark:text-sky-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded cursor-pointer"
                  >
                    清空厂商筛选
                  </button>
                )}
                {providerList.map((p) => {
                  const checked = selectedProviders.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => toggleProvider(p.id)}
                      className="w-full px-2 py-1.5 text-xs rounded flex items-center justify-between gap-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-200 cursor-pointer"
                    >
                      <span className="flex items-center gap-2 truncate">
                        <span
                          className={`w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 ${
                            checked
                              ? "border-sky-500 bg-sky-500 text-white"
                              : "border-zinc-300 dark:border-zinc-600"
                          }`}
                        >
                          {checked && <Check className="w-2.5 h-2.5" />}
                        </span>
                        <ProviderIcon provider={p.id} providerLabel={p.label} size={15} />
                        <span className="truncate">{p.label}</span>
                      </span>
                      <span className="font-mono tabular-nums text-[11px] text-zinc-400">
                        {p.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Max Price / Cost / Token Select (adaptive to costMode) */}
          <select
            aria-label={
              costMode === "task_cost"
                ? "最高每任务成本筛选"
                : costMode === "task_tokens"
                  ? "最高输出 Token 筛选"
                  : "最高混合单价筛选"
            }
            value={maxPrice === null ? "" : String(maxPrice)}
            onChange={(e) => onMaxPriceChange(e.target.value ? Number(e.target.value) : null)}
            className="h-7 px-2 text-xs rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-zinc-700 dark:text-zinc-300 focus:outline-none focus:border-sky-500 cursor-pointer"
          >
            {PRICE_OPTIONS_BY_MODE[costMode].map((o) => (
              <option key={o.label} value={o.value === null ? "" : String(o.value)}>
                {o.label}
              </option>
            ))}
          </select>

          {/* Min Context Select */}
          <select
            aria-label="最小上下文长度筛选"
            value={minCtx === null ? "" : String(minCtx)}
            onChange={(e) => onMinCtxChange(e.target.value ? Number(e.target.value) : null)}
            className="h-7 px-2 text-xs rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-zinc-700 dark:text-zinc-300 focus:outline-none focus:border-sky-500 cursor-pointer"
          >
            {CTX_OPTIONS.map((o) => (
              <option key={o.label} value={o.value === null ? "" : String(o.value)}>
                {o.label}
              </option>
            ))}
          </select>

          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={onResetFilters}
              className="h-7 px-2 text-xs text-zinc-500 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 underline underline-offset-2 cursor-pointer"
            >
              重置筛选 ({activeFilterCount})
            </button>
          )}

          {/* 3-Way Cost Mode Segmented Toggle (synced with Pareto & U_m) */}
          <div
            className="sm:ml-auto inline-flex items-center p-0.5 rounded-md bg-zinc-100 dark:bg-[#18181B] border border-zinc-200/80 dark:border-zinc-800"
            role="group"
            aria-label="成本口径切换"
            title="切换定价列展示、性价比 U_m 与帕累托前沿的成本口径（综合分始终为纯能力排名）"
          >
            {(["task_cost", "task_tokens", "unit_price"] as const).map((mode) => {
              const active = costMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onCostModeChange(mode)}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? "bg-white dark:bg-[#27272A] text-sky-600 dark:text-sky-400 shadow-xs"
                      : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100"
                  }`}
                >
                  {COST_MODE_LABELS[mode].short}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Tier explanation strip for Preview / Library */}
      {tierTab === "preview" && (
        <div className="px-3 py-2 rounded-md border border-amber-500/25 bg-amber-500/6 dark:bg-amber-500/8 text-xs text-amber-800 dark:text-amber-300 flex flex-wrap items-center justify-between gap-2">
          <span>
            预览区收录尚未达主榜全量覆盖门槛（{Math.round(scoring.main_min_coverage * 100)}% / {scoring.main_min_buckets} 桶）的新发与初步评估模型；满足 Empirical Bayes 准入条件者附带「初步 ±SE」徽章，并支持在主榜一键叠加。
          </span>
        </div>
      )}

      {tierTab === "library" && archiveLoading && (
        <div className="py-12 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] flex flex-col items-center justify-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <Loader2 className="w-5 h-5 animate-spin text-sky-500" />
          <span>正在按需加载归档资料库 (./data/archive.json)...</span>
        </div>
      )}

      {/* Desktop High-Density Table (>=640px) */}
      {!(tierTab === "library" && archiveLoading) && (
        <>
          <div className="hidden sm:block rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#09090B] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/90 dark:bg-[#111114] text-[11px] font-medium text-zinc-500 dark:text-zinc-400 select-none">
                    <th className="pl-3 pr-2 py-2.5 text-right w-14">#</th>
                    <th className="px-3 py-2.5">模型 / 档位</th>
                    <th className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => onSortChange("composite_score")}
                        className="inline-flex items-center justify-end gap-1 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer ml-auto"
                      >
                        <span>综合分</span>
                        {renderSortIcon("composite_score")}
                      </button>
                    </th>

                    {scoring.bucket_order.map((bId) => {
                      const bMeta = buckets.find((b) => b.id === bId);
                      return (
                        <th key={bId} className="px-2 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            title={bMeta?.description_zh}
                            onClick={() => onSortChange(bId)}
                            className="inline-flex items-center justify-end gap-1 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer ml-auto"
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{ backgroundColor: BUCKET_COLORS[bId] }}
                            />
                            <span>{BUCKET_SHORT_LABELS[bId]}</span>
                            {renderSortIcon(bId)}
                          </button>
                        </th>
                      );
                    })}

                    <th className="px-2.5 py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        title="Epoch Capabilities Index — 跨代潜在能力标尺（原始分独立列展示）"
                        onClick={() => onSortChange("epoch_eci")}
                        className="inline-flex items-center justify-end gap-1 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer ml-auto"
                      >
                        <span>Epoch ECI</span>
                        {renderSortIcon("epoch_eci")}
                      </button>
                    </th>

                    <th className="px-3 py-2.5 text-right whitespace-nowrap">
                      {(() => {
                        const pricingSortKey: DynamicSortKey =
                          costMode === "task_cost"
                            ? "task_cost_usd"
                            : costMode === "task_tokens"
                              ? "out_tokens_k"
                              : "blended_3to1_per_1m_usd";
                        const headerLabel =
                          costMode === "task_cost"
                            ? "每任务成本"
                            : costMode === "task_tokens"
                              ? "输出 Token"
                              : "3:1 单价";
                        const headerTitle =
                          costMode === "task_cost"
                            ? "跨基准几何锚定每任务实测美元与输出 Token（悬停单元格查看分基准拆解）"
                            : costMode === "task_tokens"
                              ? "跨基准几何锚定每任务输出 Token 量（点击按输出量升序，越少越精炼）"
                              : "3:1 读写混合标称单价 (0.75×入 + 0.25×出, USD / 1M tokens)";
                        return (
                          <button
                            type="button"
                            title={headerTitle}
                            onClick={() => onSortChange(pricingSortKey)}
                            className="inline-flex items-center justify-end gap-1 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer ml-auto"
                          >
                            <span>{headerLabel}</span>
                            {renderSortIcon(pricingSortKey)}
                          </button>
                        );
                      })()}
                    </th>

                    <th className="px-3 py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        title="输出吞吐速率 (tok/s) 与首字延迟 (TTFT)"
                        onClick={() => onSortChange("output_tok_per_s")}
                        className="inline-flex items-center justify-end gap-1 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer ml-auto"
                      >
                        <span>速度</span>
                        {renderSortIcon("output_tok_per_s")}
                      </button>
                    </th>

                    <th className="px-3 py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        title={
                          costMode === "task_cost"
                            ? `对数性价比效用分 U_m = 综合分 − ${scoring.value_utility.beta}·log₁₀(每任务成本 / $${scoring.value_utility.task_cost_ref_usd ?? 2.0})（当前按每任务实测美元计算）`
                            : costMode === "task_tokens"
                              ? `对数精炼度效用分 U_m = 综合分 − ${scoring.value_utility.beta}·log₁₀(输出 Token / ${scoring.value_utility.task_tokens_ref_k ?? 80}K)（当前按输出 Token 计算）`
                              : `对数性价比效用分 U_m = 综合分 − ${scoring.value_utility.beta}·log₁₀(3:1 标称单价 / $${scoring.value_utility.price_ref_usd})（当前按 $/1M 单价计算）`
                        }
                        onClick={() => onSortChange("value_utility")}
                        className="inline-flex items-center justify-end gap-1 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer ml-auto"
                      >
                        <span>U_m · {COST_MODE_LABELS[costMode].uHint}</span>
                        {renderSortIcon("value_utility")}
                      </button>
                    </th>

                    <th className="pl-2 pr-3 py-2.5 text-center whitespace-nowrap">对比</th>
                  </tr>
                </thead>
                <tbody>
                  {displayedRows.map(({ model, res }) => renderDesktopRow(model, res, false))}
                </tbody>
              </table>
            </div>

            {displayedRows.length === 0 && (
              <div className="py-12 px-4 text-center space-y-2">
                {tierTab === "library" && archiveError ? (
                  <>
                    <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                      当前为内置演示快照模式，离线归档文件（{archiveCount} 条记录）暂不可用
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      在完整静态构建部署后，进入资料库或搜索历史模型将自动加载 ./data/archive.json。
                    </p>
                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={() => onTierTabChange("main")}
                        className="px-3 py-1.5 text-xs font-medium rounded-md bg-sky-500 text-white hover:bg-sky-600 transition-colors cursor-pointer"
                      >
                        返回主榜
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                      没有符合当前筛选条件的模型
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      可尝试放宽价格、上下文或标签限制，或切换至预览区查看。
                    </p>
                    {activeFilterCount > 0 && (
                      <div className="pt-2">
                        <button
                          type="button"
                          onClick={onResetFilters}
                          className="px-3 py-1.5 text-xs font-medium rounded-md border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
                        >
                          重置全部筛选
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          {/* Mobile 2-Line Cards (<640px) */}
          <div className="sm:hidden space-y-2">
            {displayedRows.map(({ model, res }) => {
              const siblings = siblingsByFamily.get(model.family_id) ?? [];
              const otherSiblings = siblings.filter((s) => s.eval_variant_id !== model.eval_variant_id);
              const shouldExpand = expandAllVariants || includeSiblingEfforts;
              const isExpanded = expandedFamilies.has(model.family_id);
              const isCompared = compareIds.includes(model.eval_variant_id);
              const compareDisabled = !isCompared && compareIds.length >= 4;
              const mobileSe = formatScoreSe(res.score_se, 1);

              return (
                <div
                  key={model.eval_variant_id}
                  onClick={() => onSelectDetail(model.eval_variant_id)}
                  className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] space-y-2 cursor-pointer"
                >
                  {/* Top Line: Rank + Name + Effort + Score/Cov */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 flex items-center gap-2">
                      <ProviderIcon
                        provider={model.provider}
                        familyId={model.family_id}
                        displayName={model.display_name}
                        providerLabel={model.provider_label}
                        size={18}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono tabular-nums text-xs font-bold text-zinc-500 dark:text-zinc-400">
                            {tierTab === "main" && res.rank !== null ? `#${res.rank}` : "—"}
                          </span>
                          <span className="text-sm font-semibold text-zinc-950 dark:text-zinc-50 truncate">
                            {model.display_name}
                          </span>
                          <span className="font-mono text-[10px] px-1 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400">
                            {EFFORT_LABELS[model.effort] ?? model.effort}
                          </span>
                          {renderEstimationPill(model, res)}
                        </div>
                        <div className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5 flex-wrap">
                          <span>{model.provider_label}</span>
                          {model.is_open_weights && <span className="text-emerald-500">· 开源</span>}
                          {model.is_domestic && <span className="text-sky-500">· 国产</span>}
                          {!shouldExpand && otherSiblings.length > 0 && (
                            <button
                              type="button"
                              onClick={(e) => toggleFamilyExpand(model.family_id, e)}
                              className="font-mono text-[10px] text-sky-600 dark:text-sky-400 underline underline-offset-2"
                            >
                              +{otherSiblings.length} 档
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="text-right font-mono tabular-nums shrink-0">
                      <div className="text-sm font-bold text-zinc-950 dark:text-zinc-50">
                        {formatScore(res.composite_score, 2)}
                        {mobileSe && (
                          <span className="ml-0.5 text-[10px] font-normal text-zinc-400 dark:text-zinc-500">
                            {mobileSe}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-zinc-500 dark:text-zinc-400">
                        覆盖 {formatPct(res.coverage, 0)}
                      </div>
                    </div>
                  </div>

                  {/* Bottom Line: Cost/Token/Price + Speed + U_m + Mini 5-Bucket Bars + Compare */}
                  <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800/80 flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                      {(() => {
                        const p = model.pricing;
                        const isFree = p.is_free_tier || p.blended_3to1 === 0;
                        const hasTaskCost = p.task_cost_usd !== null && p.task_cost_usd !== undefined;
                        const hasTokens = p.out_tokens_k !== null && p.out_tokens_k !== undefined;
                        const hasUnit = p.blended_3to1 !== null && p.blended_3to1 !== undefined;

                        if (isFree) {
                          return (
                            <span className="text-emerald-600 dark:text-emerald-400 font-sans font-medium">
                              免费
                            </span>
                          );
                        }
                        if (costMode === "unit_price") {
                          return (
                            <span>
                              {hasUnit ? `${formatPrice(p.blended_3to1)}/M` : "—"}
                              {hasTaskCost && (
                                <span className="text-zinc-400 dark:text-zinc-500 ml-1">
                                  · {formatTaskCost(p.task_cost_usd)}/任
                                </span>
                              )}
                            </span>
                          );
                        }
                        if (hasTaskCost) {
                          return (
                            <span>
                              <span className="font-medium text-zinc-900 dark:text-zinc-100">
                                {formatTaskCost(p.task_cost_usd)}/任
                              </span>
                              {hasTokens && (
                                <span className={`ml-1 ${getVerbosityColorClass(p.verbosity_rel)}`}>
                                  · {formatTaskTokens(p.out_tokens_k)}
                                </span>
                              )}
                            </span>
                          );
                        }
                        if (hasUnit) {
                          return (
                            <span>
                              {formatPrice(p.blended_3to1)}/M
                              <span className="ml-0.5 text-[9px] font-sans text-zinc-400">单价</span>
                            </span>
                          );
                        }
                        return <span>—</span>;
                      })()}
                      <span>{model.perf.tok_s !== null ? `${Math.round(model.perf.tok_s)} t/s` : "—"}</span>
                      <span className="inline-flex items-center gap-0.5">
                        {res.is_pareto && (
                          <Diamond className="w-2.5 h-2.5 text-emerald-500 fill-current" />
                        )}
                        <span className={res.is_pareto ? "text-emerald-600 dark:text-emerald-400 font-semibold" : ""}>
                          U {res.value_utility !== null ? res.value_utility.toFixed(1) : "—"}
                        </span>
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {/* Mini 5-Bucket Bar Sparkline */}
                      <div className="flex items-end gap-0.5 h-4" aria-hidden="true">
                        {scoring.bucket_order.map((bId) => {
                          const s = model.buckets[bId].score;
                          const h = s !== null ? Math.max(15, Math.min(100, s)) : 8;
                          return (
                            <span
                              key={bId}
                              className="w-1.5 rounded-xs"
                              style={{
                                height: `${h}%`,
                                backgroundColor: s !== null ? BUCKET_COLORS[bId] : "#52525b44",
                              }}
                            />
                          );
                        })}
                      </div>

                      <button
                        type="button"
                        disabled={compareDisabled}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleCompare(model.eval_variant_id);
                        }}
                        className={`h-7 px-2 rounded text-[11px] font-medium border ${
                          isCompared
                            ? "border-sky-500 bg-sky-500 text-white"
                            : "border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300"
                        }`}
                      >
                        {isCompared ? "已选" : "+对比"}
                      </button>
                    </div>
                  </div>

                  {/* Mobile Expanded Sibling Variants */}
                  {!shouldExpand && isExpanded && otherSiblings.length > 0 && (
                    <div
                      className="pt-2 border-t border-zinc-200/70 dark:border-zinc-800 space-y-1.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {otherSiblings.map((sib) => {
                        const sibRes = recomputedMap.get(sib.eval_variant_id);
                        if (!sibRes) return null;
                        const sibSe = formatScoreSe(sibRes.score_se, 1);
                        return (
                          <button
                            key={sib.eval_variant_id}
                            type="button"
                            onClick={() => onSelectDetail(sib.eval_variant_id)}
                            className="w-full px-2.5 py-1.5 rounded bg-zinc-50 dark:bg-[#18181B] flex items-center justify-between gap-2 text-left text-xs"
                          >
                            <span className="flex items-center gap-1.5 truncate">
                              <span className="text-zinc-400">└</span>
                              <ProviderIcon
                                provider={sib.provider}
                                familyId={sib.family_id}
                                displayName={sib.display_name}
                                providerLabel={sib.provider_label}
                                size={14}
                              />
                              <span className="font-medium text-zinc-800 dark:text-zinc-200 truncate">
                                {sib.display_name}
                              </span>
                              {renderEstimationPill(sib, sibRes) ?? renderTierBadge(sibRes.tier)}
                            </span>
                            <span className="font-mono tabular-nums font-semibold text-zinc-700 dark:text-zinc-300 shrink-0">
                              {formatScore(sibRes.composite_score, 2)}
                              {sibSe && (
                                <span className="ml-0.5 text-[10px] font-normal text-zinc-400">
                                  {sibSe}
                                </span>
                              )}
                              {sib.pricing.task_cost_usd !== null && sib.pricing.task_cost_usd !== undefined && (
                                <span className="ml-1.5 text-[10px] font-normal text-zinc-400">
                                  {formatTaskCost(sib.pricing.task_cost_usd)}
                                </span>
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}

            {displayedRows.length === 0 && (
              <div className="py-10 px-4 text-center rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-xs text-zinc-500 dark:text-zinc-400">
                {tierTab === "library" && archiveError
                  ? "演示快照模式下暂无离线归档文件，请切换回主榜或预览区。"
                  : "没有符合当前筛选条件的模型。"}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
