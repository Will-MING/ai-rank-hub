import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Loader2, RefreshCw, WifiOff } from "lucide-react";
import type {
  AdmissionTier,
  ArchivePayload,
  BucketId,
  CostMode,
  DynamicSortKey,
  LatestRankingsPayload,
  ModelEntry,
  SourceId,
  WeightPreset,
} from "./types/rankings";
import {
  applySourceFilter,
  maskWeightsByActiveBuckets,
  normalizeDisabledSources,
  recomputeAll,
} from "./lib/scoring";
import { FALLBACK_PAYLOAD } from "./data/fallbackData";
import {
  buildUrlSearch,
  detectMatchingPreset,
  isAscendingDefaultSort,
  parseUrlState,
  syncUrlSafely,
  weightsToSliderValues,
  type AppRecipeState,
  type MainTab,
} from "./lib/urlSync";
import { Header } from "./components/Header";
import { SourceHealthStrip } from "./components/SourceHealthStrip";
import { SourceHealthModal } from "./components/SourceHealthModal";
import { MethodologyModal } from "./components/MethodologyModal";
import { WeightConsole } from "./components/WeightConsole";
import { LeaderboardView } from "./components/LeaderboardView";
import { CompareFloatingBar } from "./components/CompareFloatingBar";
import { DetailDrawer } from "./components/DetailDrawer";

const ParetoView = lazy(() =>
  import("./components/ParetoView").then((m) => ({ default: m.ParetoView }))
);
const CompareView = lazy(() =>
  import("./components/CompareView").then((m) => ({ default: m.CompareView }))
);
const HistoryView = lazy(() =>
  import("./components/HistoryView").then((m) => ({ default: m.HistoryView }))
);

function getInitialTheme(): "dark" | "light" {
  try {
    const saved = localStorage.getItem("prismrank-theme");
    if (saved === "light") return "light";
  } catch {
    // ignore storage errors
  }
  return "dark";
}

export default function App() {
  // Theme state persisted in localStorage ('prismrank-theme'), dark-first
  const [theme, setTheme] = useState<"dark" | "light">(getInitialTheme);

  // Payload & live/fallback data state
  const [payload, setPayload] = useState<LatestRankingsPayload>(FALLBACK_PAYLOAD);
  const [isLiveData, setIsLiveData] = useState(false);

  // Archive on-demand state
  const [archiveModels, setArchiveModels] = useState<ModelEntry[]>([]);
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [archiveLoaded, setArchiveLoaded] = useState(false);
  const [archiveError, setArchiveError] = useState(false);
  const archiveAttemptedRef = useRef(false);

  // Modals & Toast
  const [healthModalOpen, setHealthModalOpen] = useState(false);
  const [methodologyOpen, setMethodologyOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Offline & Service Worker update state
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? !navigator.onLine : false
  );
  const [swUpdateAvailable, setSwUpdateAvailable] = useState(false);

  // Provider multi-select (UI filter state)
  const [selectedProviders, setSelectedProviders] = useState<string[]>([]);

  // URL-synced recipe state
  const [recipe, setRecipe] = useState<AppRecipeState>(() =>
    parseUrlState(
      typeof window !== "undefined" ? window.location.search : "",
      FALLBACK_PAYLOAD.scoring,
      FALLBACK_PAYLOAD.presets
    )
  );

  // Sync theme to documentElement, theme-color meta & localStorage
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") root.classList.add("dark");
    else root.classList.remove("dark");
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute("content", theme === "dark" ? "#09090b" : "#fafafa");
    }
    try {
      localStorage.setItem("prismrank-theme", theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  // Track online/offline status & Service Worker background data updates
  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    const handleSwMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === "PRISMRANK_DATA_UPDATED") {
        setSwUpdateAvailable(true);
      }
    };
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("message", handleSwMessage);
    }

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("message", handleSwMessage);
      }
    };
  }, []);

  const loadLatestData = useCallback(async (signal?: { cancelled: boolean }) => {
    try {
      const res = await fetch("./data/latest.json", { cache: "no-cache" });
      if (!res.ok) return false;
      const data = (await res.json()) as LatestRankingsPayload;
      if (
        !signal?.cancelled &&
        data &&
        Array.isArray(data.models) &&
        data.models.length > 0 &&
        data.scoring?.bucket_order
      ) {
        setPayload(data);
        setIsLiveData(true);
        return true;
      }
    } catch {
      // Seamless fallback to FALLBACK_PAYLOAD or cached state
    }
    return false;
  }, []);

  // Fetch live ./data/latest.json on mount; seamless fallback on error
  useEffect(() => {
    const signal = { cancelled: false };
    loadLatestData(signal);
    return () => {
      signal.cancelled = true;
    };
  }, [loadLatestData]);

  // On-demand archive loader (deduped by eval_variant_id)
  const ensureArchiveLoaded = useCallback(async () => {
    if (archiveAttemptedRef.current || !payload.archive_available) return;
    archiveAttemptedRef.current = true;
    setArchiveLoading(true);
    try {
      const res = await fetch("./data/archive.json", { cache: "no-cache" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as ArchivePayload;
      if (data && Array.isArray(data.models)) {
        setArchiveModels(data.models);
        setArchiveLoaded(true);
        setArchiveError(false);
      } else {
        setArchiveError(true);
      }
    } catch {
      setArchiveError(true);
    } finally {
      setArchiveLoading(false);
    }
  }, [payload.archive_available]);

  // Trigger archive load only when entering Library tab or searching archived models
  useEffect(() => {
    if (recipe.tierTab === "library" || recipe.searchQuery.trim().length >= 2) {
      ensureArchiveLoaded();
    }
  }, [recipe.tierTab, recipe.searchQuery, ensureArchiveLoaded]);

  // Debounced URL Recipe Sync (200ms)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const searchStr = buildUrlSearch(recipe, payload.scoring);
      syncUrlSafely(searchStr);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [recipe, payload.scoring]);

  // Merge latest + archive deduplicating by eval_variant_id
  const allModels = useMemo(() => {
    if (archiveModels.length === 0) return payload.models;
    const seen = new Set(payload.models.map((m) => m.eval_variant_id));
    const merged = [...payload.models];
    for (const am of archiveModels) {
      if (!seen.has(am.eval_variant_id)) {
        seen.add(am.eval_variant_id);
        merged.push(am);
      }
    }
    return merged;
  }, [payload.models, archiveModels]);

  // Dynamic benchmark-source projection (O(1) pass-through when all sources enabled)
  const sourceFiltered = useMemo(
    () =>
      applySourceFilter(
        allModels,
        recipe.disabledSources,
        payload.catalog.metrics,
        payload.scoring
      ),
    [allModels, recipe.disabledSources, payload.catalog.metrics, payload.scoring]
  );

  const effectiveModels = sourceFiltered.models;
  const effectiveScoring = sourceFiltered.effectiveScoring;
  const effectiveRawWeights = useMemo(
    () =>
      maskWeightsByActiveBuckets(
        recipe.rawWeights,
        sourceFiltered.activeBucketMask,
        payload.scoring.bucket_order
      ),
    [recipe.rawWeights, sourceFiltered.activeBucketMask, payload.scoring.bucket_order]
  );

  // Single isomorphic scoring engine driving ALL views (<2ms)
  const recomputedMap = useMemo(
    () =>
      recomputeAll(
        effectiveModels,
        effectiveRawWeights,
        effectiveScoring,
        recipe.costMode,
        {
          includePreliminary: recipe.includePreliminary,
          includeSiblingEfforts: recipe.includeSiblingEfforts,
        }
      ),
    [
      effectiveModels,
      effectiveRawWeights,
      effectiveScoring,
      recipe.costMode,
      recipe.includePreliminary,
      recipe.includeSiblingEfforts,
    ]
  );

  // Baseline default weights + full sources recomputation to compute tier-shifted count
  const defaultRecomputedMap = useMemo(
    () =>
      recomputeAll(
        allModels,
        payload.scoring.default_weights,
        payload.scoring,
        recipe.costMode,
        {
          includePreliminary: recipe.includePreliminary,
          includeSiblingEfforts: recipe.includeSiblingEfforts,
        }
      ),
    [
      allModels,
      payload.scoring,
      recipe.costMode,
      recipe.includePreliminary,
      recipe.includeSiblingEfforts,
    ]
  );

  const shiftedCount = useMemo(() => {
    let count = 0;
    for (const m of allModels) {
      const cur = recomputedMap.get(m.eval_variant_id);
      const base = defaultRecomputedMap.get(m.eval_variant_id);
      if (cur && base && cur.tier !== base.tier) {
        count += 1;
      }
    }
    return count;
  }, [allModels, recomputedMap, defaultRecomputedMap]);

  // Live counts for header health strip
  const liveCounts = useMemo(() => {
    let main = 0;
    let preliminary = 0;
    let siblingEfforts = 0;
    let preview = 0;
    let library = 0;
    recomputedMap.forEach((r) => {
      if (r.tier === "main") main++;
      else if (r.estimation_method === "sibling_anchor") siblingEfforts++;
      else if (r.is_preliminary) preliminary++;
      if (r.tier === "preview") preview++;
      else if (r.tier === "library") library++;
    });
    return {
      main,
      preliminary,
      siblingEfforts,
      preview,
      archive: archiveLoaded ? library : payload.stats.archive_count,
    };
  }, [recomputedMap, archiveLoaded, payload.stats.archive_count]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 2400);
  }, []);

  const handleCopyShareUrl = useCallback(async () => {
    const searchStr = buildUrlSearch(recipe, payload.scoring);
    syncUrlSafely(searchStr);
    const fullUrl = `${window.location.origin}${window.location.pathname}${searchStr}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      showToast("已复制当前权重配方与筛选链接");
    } catch {
      showToast("已同步至地址栏，可直接复制浏览器 URL");
    }
  }, [recipe, payload.scoring, showToast]);

  // Handlers
  const handleCostModeChange = useCallback((mode: CostMode) => {
    setRecipe((prev) => {
      if (prev.costMode === mode) return prev;
      const isCostSort =
        prev.sortKey === "task_cost_usd" ||
        prev.sortKey === "out_tokens_k" ||
        prev.sortKey === "blended_3to1_per_1m_usd";
      const nextSortKey: DynamicSortKey = isCostSort
        ? mode === "task_cost"
          ? "task_cost_usd"
          : mode === "task_tokens"
            ? "out_tokens_k"
            : "blended_3to1_per_1m_usd"
        : prev.sortKey;
      return {
        ...prev,
        costMode: mode,
        maxPrice: null,
        sortKey: nextSortKey,
      };
    });
  }, []);

  const handleSelectPreset = useCallback(
    (preset: WeightPreset) => {
      const sliders = weightsToSliderValues(preset.weights, payload.scoring.bucket_order);
      const nextDir = isAscendingDefaultSort(preset.default_sort) ? "asc" : "desc";
      setRecipe((prev) => ({
        ...prev,
        presetId: preset.id,
        rawWeights: sliders,
        sortKey: preset.default_sort,
        sortDir: nextDir,
      }));
    },
    [payload.scoring.bucket_order]
  );

  const handleSliderChange = useCallback(
    (bucketId: BucketId, value: number) => {
      setRecipe((prev) => {
        const nextWeights = { ...prev.rawWeights, [bucketId]: value };
        const matched = detectMatchingPreset(
          nextWeights,
          payload.presets,
          payload.scoring.bucket_order
        );
        return {
          ...prev,
          presetId: matched,
          rawWeights: nextWeights,
        };
      });
    },
    [payload.presets, payload.scoring.bucket_order]
  );

  const handleToggleSource = useCallback(
    (sourceId: SourceId) => {
      const exists = recipe.disabledSources.includes(sourceId);
      if (exists) {
        setRecipe((prev) => ({
          ...prev,
          disabledSources: prev.disabledSources.filter((s) => s !== sourceId),
        }));
        return;
      }
      const candidate = [...recipe.disabledSources, sourceId];
      const normalized = normalizeDisabledSources(candidate, payload.catalog.metrics);
      if (normalized.length === 0) {
        showToast("至少需要保留 1 个核心评测数据源");
        return;
      }
      setRecipe((prev) => ({
        ...prev,
        disabledSources: normalizeDisabledSources(
          [...prev.disabledSources, sourceId],
          payload.catalog.metrics
        ),
      }));
    },
    [recipe.disabledSources, payload.catalog.metrics, showToast]
  );

  const handleSetDisabledSources = useCallback(
    (next: SourceId[]) => {
      const normalized = normalizeDisabledSources(next, payload.catalog.metrics);
      setRecipe((prev) => ({
        ...prev,
        disabledSources: normalized,
      }));
    },
    [payload.catalog.metrics]
  );

  const handleResetSources = useCallback(() => {
    setRecipe((prev) =>
      prev.disabledSources.length === 0 ? prev : { ...prev, disabledSources: [] }
    );
  }, []);

  const handleResetWeights = useCallback(() => {
    const defaultSliders = weightsToSliderValues(
      payload.scoring.default_weights,
      payload.scoring.bucket_order
    );
    setRecipe((prev) => ({
      ...prev,
      presetId: "balanced",
      rawWeights: defaultSliders,
      disabledSources: [],
      sortKey: "composite_score",
      sortDir: "desc",
    }));
  }, [payload.scoring]);

  const handleSortChange = useCallback((key: DynamicSortKey) => {
    setRecipe((prev) => {
      if (prev.sortKey === key) {
        return { ...prev, sortDir: prev.sortDir === "desc" ? "asc" : "desc" };
      }
      const defaultDir = isAscendingDefaultSort(key) ? "asc" : "desc";
      return { ...prev, sortKey: key, sortDir: defaultDir };
    });
  }, []);

  const handleToggleCompare = useCallback(
    (id: string) => {
      setRecipe((prev) => {
        if (prev.compareIds.includes(id)) {
          return { ...prev, compareIds: prev.compareIds.filter((x) => x !== id) };
        }
        if (prev.compareIds.length >= 4) {
          showToast("最多支持同时对比 4 个模型");
          return prev;
        }
        return { ...prev, compareIds: [...prev.compareIds, id] };
      });
    },
    [showToast]
  );

  const handleAddCompare = useCallback((id: string) => {
    setRecipe((prev) => {
      if (prev.compareIds.includes(id) || prev.compareIds.length >= 4) return prev;
      return { ...prev, compareIds: [...prev.compareIds, id] };
    });
  }, []);

  const handleRemoveCompare = useCallback((id: string) => {
    setRecipe((prev) => ({
      ...prev,
      compareIds: prev.compareIds.filter((x) => x !== id),
    }));
  }, []);

  const handleResetFilters = useCallback(() => {
    setSelectedProviders([]);
    setRecipe((prev) => ({
      ...prev,
      onlyOpen: false,
      onlyDomestic: false,
      reasoningFilter: "all",
      onlyPareto: false,
      maxPrice: null,
      minCtx: null,
      searchQuery: "",
    }));
  }, []);

  // Detail Drawer resolved model + same-family siblings (uses source-filtered projections)
  const detailModel = useMemo(
    () =>
      recipe.detailId
        ? effectiveModels.find((m) => m.eval_variant_id === recipe.detailId) ?? null
        : null,
    [effectiveModels, recipe.detailId]
  );

  const detailResult = detailModel
    ? recomputedMap.get(detailModel.eval_variant_id) ?? null
    : null;

  const detailFamilyVariants = useMemo(() => {
    if (!detailModel) return [];
    const tierOrder = (r: ReturnType<typeof recomputedMap.get>) => {
      if (!r) return 0;
      if (r.tier === "main") return 4;
      if (r.is_preliminary && r.estimation_method !== "sibling_anchor") return 3;
      if (r.estimation_method === "sibling_anchor") return 2;
      return r.tier === "preview" ? 1 : 0;
    };
    return effectiveModels
      .filter((m) => m.family_id === detailModel.family_id)
      .sort((a, b) => {
        const ra = recomputedMap.get(a.eval_variant_id);
        const rb = recomputedMap.get(b.eval_variant_id);
        const ta = tierOrder(ra);
        const tb = tierOrder(rb);
        if (tb !== ta) return tb - ta;
        return (rb?.composite_score ?? -Infinity) - (ra?.composite_score ?? -Infinity);
      });
  }, [effectiveModels, detailModel, recomputedMap]);

  return (
    <div className="min-h-screen flex flex-col bg-[#FAFAFA] text-[#09090B] dark:bg-[#09090B] dark:text-[#FAFAFA] pb-20 sm:pb-12">
      {/* Header + Mobile Bottom Tabs */}
      <Header
        activeTab={recipe.tab}
        onTabChange={(tab: MainTab) => setRecipe((prev) => ({ ...prev, tab }))}
        compareCount={recipe.compareIds.length}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
        onCopyShareUrl={handleCopyShareUrl}
        onOpenMethodology={() => setMethodologyOpen(true)}
      />

      {/* Slim Offline Banner (PRD §2.7) */}
      {isOffline && (
        <div
          role="status"
          className="border-b border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-xs"
        >
          <div className="max-w-[1440px] mx-auto px-3 sm:px-5 py-1.5 flex items-center justify-center gap-2">
            <WifiOff className="w-3.5 h-3.5 shrink-0" />
            <span>
              当前为离线缓存视图 · 数据日期{" "}
              <span className="font-mono tabular-nums font-medium">{payload.snapshot_date}</span>
              （滑块重算、筛选与帕累托图均支持离线使用）
            </span>
          </div>
        </div>
      )}

      {/* Slim Source Health Strip */}
      <SourceHealthStrip
        snapshotDate={payload.snapshot_date}
        isLiveData={isLiveData}
        mainCount={liveCounts.main}
        preliminaryCount={liveCounts.preliminary}
        siblingEffortCount={liveCounts.siblingEfforts}
        previewCount={liveCounts.preview}
        archiveCount={liveCounts.archive}
        sources={payload.sources}
        onOpenModal={() => setHealthModalOpen(true)}
      />

      {/* Collapsible Weight & Source Console (visible across Leaderboard / Pareto / Compare) */}
      {recipe.tab !== "history" && (
        <WeightConsole
          presets={payload.presets}
          buckets={payload.catalog.buckets}
          scoring={payload.scoring}
          sources={payload.sources}
          catalogMetrics={payload.catalog.metrics}
          activePresetId={recipe.presetId}
          rawWeights={recipe.rawWeights}
          effectiveRawWeights={effectiveRawWeights}
          disabledSources={sourceFiltered.disabledSources}
          activeBucketMask={sourceFiltered.activeBucketMask}
          shiftedCount={shiftedCount}
          onSelectPreset={handleSelectPreset}
          onSliderChange={handleSliderChange}
          onToggleSource={handleToggleSource}
          onSetDisabledSources={handleSetDisabledSources}
          onResetSources={handleResetSources}
          onResetWeights={handleResetWeights}
        />
      )}

      {/* Main Content Container */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-3 sm:px-5 py-4">
        {recipe.tab === "leaderboard" && (
          <LeaderboardView
            models={effectiveModels}
            recomputedMap={recomputedMap}
            scoring={effectiveScoring}
            buckets={payload.catalog.buckets}
            costMode={recipe.costMode}
            onCostModeChange={handleCostModeChange}
            tierTab={recipe.tierTab}
            onTierTabChange={(tierTab: AdmissionTier) =>
              setRecipe((prev) => ({ ...prev, tierTab }))
            }
            sortKey={recipe.sortKey}
            sortDir={recipe.sortDir}
            onSortChange={handleSortChange}
            searchQuery={recipe.searchQuery}
            onSearchChange={(q) => setRecipe((prev) => ({ ...prev, searchQuery: q }))}
            onlyOpen={recipe.onlyOpen}
            onToggleOpen={() => setRecipe((prev) => ({ ...prev, onlyOpen: !prev.onlyOpen }))}
            onlyDomestic={recipe.onlyDomestic}
            onToggleDomestic={() =>
              setRecipe((prev) => ({ ...prev, onlyDomestic: !prev.onlyDomestic }))
            }
            reasoningFilter={recipe.reasoningFilter}
            onCycleReasoning={() =>
              setRecipe((prev) => ({
                ...prev,
                reasoningFilter:
                  prev.reasoningFilter === "all"
                    ? "yes"
                    : prev.reasoningFilter === "yes"
                      ? "no"
                      : "all",
              }))
            }
            onlyPareto={recipe.onlyPareto}
            onTogglePareto={() =>
              setRecipe((prev) => ({ ...prev, onlyPareto: !prev.onlyPareto }))
            }
            includePreliminary={recipe.includePreliminary}
            onTogglePreliminary={() =>
              setRecipe((prev) => ({ ...prev, includePreliminary: !prev.includePreliminary }))
            }
            includeSiblingEfforts={recipe.includeSiblingEfforts}
            onToggleSiblingEfforts={() =>
              setRecipe((prev) => {
                const next = !prev.includeSiblingEfforts;
                return {
                  ...prev,
                  includeSiblingEfforts: next,
                  expandAllVariants: next,
                };
              })
            }
            selectedProviders={selectedProviders}
            onProvidersChange={setSelectedProviders}
            maxPrice={recipe.maxPrice}
            onMaxPriceChange={(maxPrice) => setRecipe((prev) => ({ ...prev, maxPrice }))}
            minCtx={recipe.minCtx}
            onMinCtxChange={(minCtx) => setRecipe((prev) => ({ ...prev, minCtx }))}
            expandAllVariants={recipe.expandAllVariants}
            onToggleExpandAll={() =>
              setRecipe((prev) => {
                const next = !prev.includeSiblingEfforts;
                return {
                  ...prev,
                  includeSiblingEfforts: next,
                  expandAllVariants: next,
                };
              })
            }
            compareIds={recipe.compareIds}
            onToggleCompare={handleToggleCompare}
            onSelectDetail={(id) => setRecipe((prev) => ({ ...prev, detailId: id }))}
            archiveLoading={archiveLoading}
            archiveLoaded={archiveLoaded}
            archiveError={archiveError}
            archiveCount={payload.stats.archive_count}
            onResetFilters={handleResetFilters}
          />
        )}

        {recipe.tab === "pareto" && (
          <Suspense
            fallback={
              <div className="py-16 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] flex items-center justify-center gap-2 text-xs text-zinc-500">
                <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
                <span>加载帕累托性价比图表...</span>
              </div>
            }
          >
            <ParetoView
              models={effectiveModels}
              recomputedMap={recomputedMap}
              rawWeights={effectiveRawWeights}
              scoring={effectiveScoring}
              costMode={recipe.costMode}
              onCostModeChange={handleCostModeChange}
              includePreliminary={recipe.includePreliminary}
              onTogglePreliminary={() =>
                setRecipe((prev) => ({ ...prev, includePreliminary: !prev.includePreliminary }))
              }
              theme={theme}
              onSelectDetail={(id) => setRecipe((prev) => ({ ...prev, detailId: id }))}
            />
          </Suspense>
        )}

        {recipe.tab === "compare" && (
          <Suspense
            fallback={
              <div className="py-16 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] flex items-center justify-center gap-2 text-xs text-zinc-500">
                <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
                <span>加载多模型雷达对比...</span>
              </div>
            }
          >
            <CompareView
              allModels={effectiveModels}
              compareIds={recipe.compareIds}
              recomputedMap={recomputedMap}
              catalog={payload.catalog}
              scoring={effectiveScoring}
              disabledSources={sourceFiltered.disabledSources}
              costMode={recipe.costMode}
              onCostModeChange={handleCostModeChange}
              theme={theme}
              onAddCompare={handleAddCompare}
              onRemoveCompare={handleRemoveCompare}
              onSetCompareIds={(ids) => setRecipe((prev) => ({ ...prev, compareIds: ids }))}
              onSelectDetail={(id) => setRecipe((prev) => ({ ...prev, detailId: id }))}
            />
          </Suspense>
        )}

        {recipe.tab === "history" && (
          <Suspense
            fallback={
              <div className="py-16 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] flex items-center justify-center gap-2 text-xs text-zinc-500">
                <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
                <span>加载历史演进视图...</span>
              </div>
            }
          >
            <HistoryView
              snapshotDate={payload.snapshot_date}
              scoringVersion={payload.scoring_version}
              anchorsVersion={payload.anchors_version}
              models={allModels}
              theme={theme}
            />
          </Suspense>
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-zinc-200 dark:border-zinc-800 mt-auto">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500 dark:text-zinc-500">
          <span>
            AI 智榜 · PrismRank — 多维可溯源 AI 大模型榜单 · 纯静态同构重算
          </span>
          <span className="font-mono tabular-nums">
            schema v{payload.schema_version} · scoring {payload.scoring_version} · anchors{" "}
            {payload.anchors_version}
          </span>
        </div>
      </footer>

      {/* Floating Compare Bar (visible across non-compare views when models selected) */}
      {recipe.tab !== "compare" && (
        <CompareFloatingBar
          compareIds={recipe.compareIds}
          models={effectiveModels}
          onRemove={handleRemoveCompare}
          onClear={() => setRecipe((prev) => ({ ...prev, compareIds: [] }))}
          onEnterCompare={() => setRecipe((prev) => ({ ...prev, tab: "compare" }))}
        />
      )}

      {/* Detail Waterfall Drawer */}
      <DetailDrawer
        model={detailModel}
        result={detailResult}
        familyVariants={detailFamilyVariants}
        recomputedMap={recomputedMap}
        catalog={payload.catalog}
        sources={payload.sources}
        scoring={effectiveScoring}
        disabledSources={sourceFiltered.disabledSources}
        costMode={recipe.costMode}
        onCostModeChange={handleCostModeChange}
        isCompared={detailModel ? recipe.compareIds.includes(detailModel.eval_variant_id) : false}
        canCompareMore={recipe.compareIds.length < 4}
        onToggleCompare={handleToggleCompare}
        onSelectVariant={(id) => setRecipe((prev) => ({ ...prev, detailId: id }))}
        onClose={() => setRecipe((prev) => ({ ...prev, detailId: null }))}
      />

      {/* Source Health & Attribution Modal */}
      <SourceHealthModal
        open={healthModalOpen}
        onClose={() => setHealthModalOpen(false)}
        sources={payload.sources}
        snapshotDate={payload.snapshot_date}
        generatedAt={payload.generated_at}
        scoringVersion={payload.scoring_version}
        anchorsVersion={payload.anchors_version}
        isLiveData={isLiveData}
      />

      {/* Methodology Modal */}
      <MethodologyModal
        open={methodologyOpen}
        onClose={() => setMethodologyOpen(false)}
        buckets={payload.catalog.buckets}
        scoring={payload.scoring}
        scoringVersion={payload.scoring_version}
        anchorsVersion={payload.anchors_version}
      />

      {/* Service Worker Data Update Toast */}
      {swUpdateAvailable && (
        <div
          role="status"
          className="fixed bottom-18 sm:bottom-5 right-4 z-50 px-3.5 py-2 rounded-md border border-sky-500/40 bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 text-xs font-medium shadow-lg flex items-center gap-2.5"
        >
          <span>已同步最新榜单数据</span>
          <button
            type="button"
            onClick={async () => {
              setSwUpdateAvailable(false);
              const ok = await loadLatestData();
              showToast(ok ? "已刷新至最新榜单快照" : "当前已是最新缓存快照");
            }}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500 text-white hover:bg-sky-400 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            <span>点击刷新</span>
          </button>
        </div>
      )}

      {/* Toast Notification */}
      {toastMsg && (
        <div
          role="status"
          className="fixed top-16 left-1/2 -translate-x-1/2 z-50 px-3.5 py-2 rounded-md border border-zinc-200 dark:border-zinc-700 bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 text-xs font-medium shadow-lg flex items-center gap-1.5"
        >
          <Check className="w-3.5 h-3.5 text-emerald-400 dark:text-emerald-600" />
          <span>{toastMsg}</span>
        </div>
      )}
    </div>
  );
}
