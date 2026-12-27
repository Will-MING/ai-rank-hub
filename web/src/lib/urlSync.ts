import type {
  AdmissionTier,
  BucketId,
  CostMode,
  DynamicSortKey,
  PresetId,
  ScoringConfig,
  SortDirection,
  SourceId,
  WeightPreset,
  WeightVector,
} from "../types/rankings";
import { normalizeDisabledSources } from "./scoring";

export type MainTab = "leaderboard" | "pareto" | "compare" | "history";

export function isAscendingDefaultSort(key: DynamicSortKey): boolean {
  return (
    key === "task_cost_usd" ||
    key === "out_tokens_k" ||
    key === "blended_3to1_per_1m_usd" ||
    key === "ttft_s"
  );
}

export interface AppRecipeState {
  presetId: PresetId | "custom";
  rawWeights: WeightVector; // integer sliders 0..100
  disabledSources: SourceId[];
  costMode: CostMode;
  tab: MainTab;
  tierTab: AdmissionTier;
  sortKey: DynamicSortKey;
  sortDir: SortDirection;
  onlyOpen: boolean;
  onlyDomestic: boolean;
  reasoningFilter: "all" | "yes" | "no";
  onlyPareto: boolean;
  includePreliminary: boolean;
  includeSiblingEfforts: boolean;
  expandAllVariants: boolean;
  maxPrice: number | null;
  minCtx: number | null;
  searchQuery: string;
  compareIds: string[];
  detailId: string | null;
}

export function weightsToSliderValues(w: WeightVector, order: readonly BucketId[]): WeightVector {
  const out = {} as WeightVector;
  for (const b of order) {
    out[b] = Math.round((w[b] ?? 0) * 100);
  }
  return out;
}

export function detectMatchingPreset(
  rawWeights: WeightVector,
  presets: WeightPreset[],
  order: readonly BucketId[]
): PresetId | "custom" {
  const sum = order.reduce((acc, b) => acc + Math.max(0, rawWeights[b] ?? 0), 0);
  if (sum <= 0) return "balanced";
  for (const preset of presets) {
    const matches = order.every((b) => {
      const norm = Math.max(0, rawWeights[b] ?? 0) / sum;
      return Math.abs(norm - preset.weights[b]) < 0.005;
    });
    if (matches) return preset.id;
  }
  return "custom";
}

export function parseUrlState(
  search: string,
  scoring: ScoringConfig,
  presets: WeightPreset[]
): AppRecipeState {
  const params = new URLSearchParams(search);
  const order = scoring.bucket_order;

  let presetId: PresetId | "custom" = "balanced";
  let rawWeights = weightsToSliderValues(scoring.default_weights, order);

  const pParam = params.get("p");
  if (pParam) {
    const found = presets.find((p) => p.id === pParam);
    if (found) {
      presetId = found.id;
      rawWeights = weightsToSliderValues(found.weights, order);
    }
  }

  const wParam = params.get("w");
  if (wParam) {
    const parts = wParam.split(",").map((x) => Number(x));
    if (parts.length === order.length && parts.every((n) => Number.isFinite(n) && n >= 0)) {
      const parsed = {} as WeightVector;
      order.forEach((b, idx) => {
        parsed[b] = Math.min(100, Math.max(0, Math.round(parts[idx])));
      });
      rawWeights = parsed;
      const matched = detectMatchingPreset(parsed, presets, order);
      presetId = pParam && presets.some((p) => p.id === pParam) && matched === pParam ? (pParam as PresetId) : matched;
    }
  }

  const cmRaw = params.get("cm");
  const costMode: CostMode =
    cmRaw === "unit" ? "unit_price" : cmRaw === "tok" ? "task_tokens" : "task_cost";

  const tabRaw = params.get("tab");
  const tab: MainTab =
    tabRaw === "pareto" || tabRaw === "compare" || tabRaw === "history" || tabRaw === "leaderboard"
      ? tabRaw
      : "leaderboard";

  const tierRaw = params.get("tier");
  const tierTab: AdmissionTier =
    tierRaw === "preview" || tierRaw === "library" || tierRaw === "main" ? tierRaw : "main";

  const presetObj = presets.find((p) => p.id === presetId);
  const defaultSort: DynamicSortKey = presetObj?.default_sort ?? "composite_score";
  const sortKey = (params.get("sort") as DynamicSortKey) || defaultSort;

  const dirRaw = params.get("dir");
  const defaultDir: SortDirection = isAscendingDefaultSort(sortKey) ? "asc" : "desc";
  const sortDir: SortDirection = dirRaw === "asc" || dirRaw === "desc" ? dirRaw : defaultDir;

  const onlyOpen = params.get("open") === "1";
  const onlyDomestic = params.get("cn") === "1";
  const reasonRaw = params.get("reason");
  const reasoningFilter: "all" | "yes" | "no" =
    reasonRaw === "1" ? "yes" : reasonRaw === "0" ? "no" : "all";
  const onlyPareto = params.get("pareto") === "1";
  const includePreliminary = params.get("prelim") !== "0";
  const includeSiblingEfforts =
    params.get("efforts") === "1" || params.get("expand") === "1";
  const expandAllVariants = includeSiblingEfforts;

  const maxpRaw = params.get("maxp");
  const maxPrice =
    maxpRaw !== null && maxpRaw !== "" && Number.isFinite(Number(maxpRaw)) && Number(maxpRaw) > 0
      ? Number(maxpRaw)
      : null;

  const minctxRaw = params.get("minctx");
  const minCtx =
    minctxRaw !== null && minctxRaw !== "" && Number.isFinite(Number(minctxRaw)) && Number(minctxRaw) > 0
      ? Number(minctxRaw)
      : null;

  const searchQuery = params.get("q") || "";

  const compareRaw = params.get("compare");
  const compareIds = compareRaw
    ? Array.from(
        new Set(
          compareRaw
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        )
      ).slice(0, 4)
    : [];

  const hideSrcRaw = params.get("hide_src");
  const disabledSources: SourceId[] = hideSrcRaw
    ? normalizeDisabledSources(
        hideSrcRaw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean) as SourceId[]
      )
    : [];

  const detailId = params.get("detail") || null;

  return {
    presetId,
    rawWeights,
    disabledSources,
    costMode,
    tab,
    tierTab,
    sortKey,
    sortDir,
    onlyOpen,
    onlyDomestic,
    reasoningFilter,
    onlyPareto,
    includePreliminary,
    includeSiblingEfforts,
    expandAllVariants,
    maxPrice,
    minCtx,
    searchQuery,
    compareIds,
    detailId,
  };
}

export function buildUrlSearch(
  state: AppRecipeState,
  scoring: ScoringConfig
): string {
  const params = new URLSearchParams();
  const order = scoring.bucket_order;

  if (state.presetId !== "balanced") {
    params.set("p", state.presetId);
  }

  const defaultSliders = weightsToSliderValues(scoring.default_weights, order);
  const weightsDifferFromDefault = order.some((b) => state.rawWeights[b] !== defaultSliders[b]);
  if (state.presetId === "custom" || weightsDifferFromDefault) {
    params.set("w", order.map((b) => Math.round(state.rawWeights[b] ?? 0)).join(","));
  }
  if (state.disabledSources.length > 0) {
    params.set("hide_src", state.disabledSources.join(","));
  }

  if (state.costMode === "unit_price") params.set("cm", "unit");
  else if (state.costMode === "task_tokens") params.set("cm", "tok");

  if (state.tab !== "leaderboard") params.set("tab", state.tab);
  if (state.tierTab !== "main") params.set("tier", state.tierTab);
  if (state.sortKey !== "composite_score") params.set("sort", state.sortKey);

  const expectedDir: SortDirection = isAscendingDefaultSort(state.sortKey) ? "asc" : "desc";
  if (state.sortDir !== expectedDir) params.set("dir", state.sortDir);

  if (state.onlyOpen) params.set("open", "1");
  if (state.onlyDomestic) params.set("cn", "1");
  if (state.reasoningFilter === "yes") params.set("reason", "1");
  if (state.reasoningFilter === "no") params.set("reason", "0");
  if (state.onlyPareto) params.set("pareto", "1");
  if (!state.includePreliminary) params.set("prelim", "0");
  if (state.includeSiblingEfforts || state.expandAllVariants) params.set("efforts", "1");
  if (state.maxPrice !== null) params.set("maxp", String(state.maxPrice));
  if (state.minCtx !== null) params.set("minctx", String(state.minCtx));
  if (state.searchQuery.trim()) params.set("q", state.searchQuery.trim());
  if (state.compareIds.length > 0) params.set("compare", state.compareIds.join(","));
  if (state.detailId) params.set("detail", state.detailId);

  const str = params.toString();
  return str ? `?${str}` : "";
}

export function syncUrlSafely(searchStr: string): void {
  try {
    const url = `${window.location.pathname}${searchStr}${window.location.hash}`;
    window.history.replaceState(null, "", url);
  } catch {
    // Gracefully ignore in sandboxed iframes or opaque origins
  }
}
