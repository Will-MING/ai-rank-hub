import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Legend,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from "recharts";
import { ChevronDown, Plus, Search, Trash2, X } from "lucide-react";
import type {
  CatalogMeta,
  CostMode,
  ModelEntry,
  RecomputedModelResult,
  ScoringConfig,
  SourceId,
} from "../types/rankings";
import {
  BUCKET_SHORT_LABELS,
  COST_MODE_LABELS,
  EFFORT_LABELS,
  formatContext,
  formatMetricRaw,
  formatPct,
  formatPrice,
  formatRelMult,
  formatScore,
  formatScoreSe,
  formatSpeed,
  formatTaskCost,
  formatTaskTokens,
  formatTtft,
} from "../lib/formatters";
import { ProviderIcon } from "./ProviderIcon";

interface CompareViewProps {
  allModels: ModelEntry[];
  compareIds: string[];
  recomputedMap: Map<string, RecomputedModelResult>;
  catalog: CatalogMeta;
  scoring: ScoringConfig;
  disabledSources?: SourceId[];
  costMode: CostMode;
  onCostModeChange: (mode: CostMode) => void;
  theme: "dark" | "light";
  onAddCompare: (id: string) => void;
  onRemoveCompare: (id: string) => void;
  onSetCompareIds: (ids: string[]) => void;
  onSelectDetail: (id: string) => void;
}

const COMPARE_COLORS = ["#0EA5E9", "#10B981", "#F59E0B", "#F43F5E"];

export const CompareView: React.FC<CompareViewProps> = ({
  allModels,
  compareIds,
  recomputedMap,
  catalog,
  scoring,
  disabledSources = [],
  costMode,
  onCostModeChange,
  theme,
  onAddCompare,
  onRemoveCompare,
  onSetCompareIds,
  onSelectDetail,
}) => {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [optionQuery, setOptionQuery] = useState("");
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!dropdownOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDropdownOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("keydown", handleKey);
    };
  }, [dropdownOpen]);

  const modelMap = useMemo(
    () => new Map(allModels.map((m) => [m.eval_variant_id, m])),
    [allModels]
  );

  const selectedItems = useMemo(
    () =>
      compareIds
        .map((id) => {
          const model = modelMap.get(id);
          const res = recomputedMap.get(id);
          return model && res ? { model, res } : null;
        })
        .filter((x): x is { model: ModelEntry; res: RecomputedModelResult } => x !== null),
    [compareIds, modelMap, recomputedMap]
  );

  // Sorted options for quick-add dropdown
  const availableOptions = useMemo(() => {
    const q = optionQuery.trim().toLowerCase();
    return [...allModels]
      .filter((m) => !compareIds.includes(m.eval_variant_id))
      .filter((m) => {
        if (!q) return true;
        return `${m.display_name} ${m.provider_label} ${m.family_name} ${m.eval_variant_id}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => {
        const ra = recomputedMap.get(a.eval_variant_id);
        const rb = recomputedMap.get(b.eval_variant_id);
        return (rb?.composite_score ?? -Infinity) - (ra?.composite_score ?? -Infinity);
      });
  }, [allModels, compareIds, optionQuery, recomputedMap]);

  // Quick comparison presets
  const quickPresets = useMemo(() => {
    const mainSorted = allModels
      .map((m) => ({ m, r: recomputedMap.get(m.eval_variant_id) }))
      .filter((x) => x.r && x.r.tier === "main")
      .sort((a, b) => (a.r!.rank ?? 999) - (b.r!.rank ?? 999));

    const top3 = mainSorted.slice(0, 3).map((x) => x.m.eval_variant_id);
    const opusPair = allModels
      .filter((m) => m.family_id === "claude-opus-5-6")
      .sort((a, b) => {
        const ra = recomputedMap.get(a.eval_variant_id);
        const rb = recomputedMap.get(b.eval_variant_id);
        return (rb?.composite_score ?? -Infinity) - (ra?.composite_score ?? -Infinity);
      })
      .slice(0, 4)
      .map((m) => m.eval_variant_id);

    const list: { label: string; ids: string[] }[] = [];
    if (top3.length >= 2) list.push({ label: "对比 Top 3 主榜旗舰", ids: top3 });
    if (opusPair.length >= 2)
      list.push({ label: `同家族多档位：Claude Opus 5.6 (${opusPair.length} 档)`, ids: opusPair });
    return list;
  }, [allModels, recomputedMap]);

  // 5-Bucket Radar Data
  const radarData = useMemo(() => {
    return scoring.bucket_order.map((bId) => {
      const row: Record<string, string | number> = {
        bucket: BUCKET_SHORT_LABELS[bId],
      };
      selectedItems.forEach(({ model }, idx) => {
        row[`m${idx}`] = Number((model.buckets[bId].score ?? 0).toFixed(2));
      });
      return row;
    });
  }, [scoring.bucket_order, selectedItems]);

  // Key Metrics comparison rows
  const keyMetricRows = useMemo(() => {
    const pickBestIndex = (vals: (number | null)[], higherIsBetter: boolean): number | null => {
      let bestIdx: number | null = null;
      let bestVal = higherIsBetter ? -Infinity : Infinity;
      vals.forEach((v, i) => {
        if (v === null || Number.isNaN(v)) return;
        if ((higherIsBetter && v > bestVal) || (!higherIsBetter && v < bestVal)) {
          bestVal = v;
          bestIdx = i;
        }
      });
      return bestIdx;
    };

    const defs: {
      label: string;
      higherIsBetter: boolean;
      rawVal: (item: { model: ModelEntry; res: RecomputedModelResult }) => number | null;
      format: (item: { model: ModelEntry; res: RecomputedModelResult }) => string;
    }[] = [
      {
        label: "综合分 (composite_score ±SE)",
        higherIsBetter: true,
        rawVal: (x) => x.res.composite_score,
        format: (x) => {
          const base = formatScore(x.res.composite_score, 2);
          const se = formatScoreSe(x.res.score_se, 1);
          return se ? `${base} (${se})` : base;
        },
      },
      {
        label: "观测均分 (obs_weighted_mean)",
        higherIsBetter: true,
        rawVal: (x) => x.res.obs_weighted_mean,
        format: (x) => formatScore(x.res.obs_weighted_mean, 2),
      },
      {
        label: "加权覆盖率",
        higherIsBetter: true,
        rawVal: (x) => x.res.coverage,
        format: (x) => `${formatPct(x.res.coverage, 1)} (${x.res.covered_buckets}/5桶)`,
      },
      {
        label: "EB 补齐 / 锚定校准 (Δ)",
        higherIsBetter: true,
        rawVal: (x) => x.res.shrinkage_delta,
        format: (x) =>
          x.res.shrinkage_delta > 1e-6
            ? `+${x.res.shrinkage_delta.toFixed(2)}`
            : x.res.shrinkage_delta < -1e-6
              ? x.res.shrinkage_delta.toFixed(2)
              : "0.00",
      },
      {
        label: `性价比效用分 (U_m · ${COST_MODE_LABELS[costMode].uHint})`,
        higherIsBetter: true,
        rawVal: (x) => x.res.value_utility,
        format: (x) => formatScore(x.res.value_utility, 2),
      },
      {
        label: "每任务实测成本 (越低越优)",
        higherIsBetter: false,
        rawVal: (x) => x.model.pricing.task_cost_usd ?? null,
        format: (x) => {
          const c = x.model.pricing.task_cost_usd;
          if (c === null || c === undefined) return "—";
          const rel = x.model.pricing.task_cost_rel;
          return `${formatTaskCost(c)}/任务${rel !== null && rel !== undefined ? ` (${formatRelMult(rel)})` : ""}`;
        },
      },
      {
        label: "每任务输出 Token (越低越精炼)",
        higherIsBetter: false,
        rawVal: (x) => x.model.pricing.out_tokens_k ?? null,
        format: (x) => {
          const t = x.model.pricing.out_tokens_k;
          if (t === null || t === undefined) return "—";
          const rel = x.model.pricing.verbosity_rel;
          return `${formatTaskTokens(t)} tok${rel !== null && rel !== undefined ? ` (${formatRelMult(rel)})` : ""}`;
        },
      },
      {
        label: "3:1 混合单价 (越低越优)",
        higherIsBetter: false,
        rawVal: (x) => x.model.pricing.blended_3to1,
        format: (x) =>
          x.model.pricing.is_free_tier || x.model.pricing.blended_3to1 === 0
            ? "免费"
            : x.model.pricing.blended_3to1 !== null
              ? `${formatPrice(x.model.pricing.blended_3to1)}/M`
              : "—",
      },
      {
        label: "输出速率 (tok/s)",
        higherIsBetter: true,
        rawVal: (x) => x.model.perf.tok_s,
        format: (x) => formatSpeed(x.model.perf.tok_s),
      },
      {
        label: "首字延迟 TTFT (越低越优)",
        higherIsBetter: false,
        rawVal: (x) => x.model.perf.ttft_s,
        format: (x) => formatTtft(x.model.perf.ttft_s),
      },
      {
        label: "Epoch ECI 指数",
        higherIsBetter: true,
        rawVal: (x) => x.model.epoch_eci,
        format: (x) => (x.model.epoch_eci !== null ? x.model.epoch_eci.toFixed(1) : "—"),
      },
      {
        label: "上下文窗口",
        higherIsBetter: true,
        rawVal: (x) => x.model.context_k,
        format: (x) => formatContext(x.model.context_k),
      },
    ];

    return defs.map((def) => {
      const vals = selectedItems.map((it) => def.rawVal(it));
      const bestIdx = selectedItems.length >= 2 ? pickBestIndex(vals, def.higherIsBetter) : null;
      return {
        label: def.label,
        cells: selectedItems.map((it, idx) => ({
          text: def.format(it),
          isBest: bestIdx === idx,
        })),
      };
    });
  }, [selectedItems, costMode]);

  const handlePickModel = (id: string) => {
    if (compareIds.length >= 4) return;
    onAddCompare(id);
    setOptionQuery("");
    if (compareIds.length + 1 >= 4) {
      setDropdownOpen(false);
    }
  };

  const gridStroke = theme === "dark" ? "#27272A" : "#E4E4E7";
  const labelColor = theme === "dark" ? "#A1A1AA" : "#52525B";

  return (
    <div className="space-y-5">
      {/* Top Selector Bar */}
      <div className="p-4 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
              多模型横向对比（2–4 个模型 · 支持同家族多档位）
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              已选 <span className="font-mono font-semibold">{selectedItems.length}/4</span> 个评测变体，所有分值随权重滑块实时联动
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative" ref={dropdownRef}>
              <button
                type="button"
                aria-label="选择要添加对比的模型"
                aria-expanded={dropdownOpen}
                disabled={compareIds.length >= 4}
                onClick={() => setDropdownOpen((v) => !v)}
                className="h-8 min-w-[230px] max-w-[280px] px-2.5 text-xs rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#18181B] text-zinc-800 dark:text-zinc-200 hover:border-sky-500/60 focus:outline-none focus:border-sky-500 inline-flex items-center justify-between gap-2 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5 text-zinc-500 dark:text-zinc-400 truncate">
                  <Plus className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                  <span>{compareIds.length >= 4 ? "已满 4 个模型" : "选择模型加入对比..."}</span>
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              </button>

              {dropdownOpen && compareIds.length < 4 && (
                <div className="absolute right-0 sm:left-0 mt-1 w-80 max-w-[90vw] rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] shadow-xl z-30 overflow-hidden">
                  <div className="p-2 border-b border-zinc-200 dark:border-zinc-800">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={optionQuery}
                        onChange={(e) => setOptionQuery(e.target.value)}
                        placeholder="筛选模型或厂商..."
                        autoFocus
                        className="w-full h-7 pl-7 pr-2 text-xs rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-sky-500"
                      />
                    </div>
                  </div>
                  <div className="max-h-64 overflow-y-auto p-1 space-y-0.5">
                    {availableOptions.slice(0, 60).map((m) => {
                      const r = recomputedMap.get(m.eval_variant_id);
                      return (
                        <button
                          key={m.eval_variant_id}
                          type="button"
                          onClick={() => handlePickModel(m.eval_variant_id)}
                          className="w-full px-2 py-1.5 rounded text-left text-xs flex items-center justify-between gap-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <ProviderIcon
                              provider={m.provider}
                              familyId={m.family_id}
                              displayName={m.display_name}
                              providerLabel={m.provider_label}
                              size={16}
                            />
                            <span className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                              {m.display_name}
                            </span>
                          </span>
                          <span className="font-mono tabular-nums text-[11px] text-zinc-400 shrink-0">
                            {r?.estimation_method === "sibling_anchor"
                              ? "估算"
                              : r?.is_preliminary
                                ? "初步"
                                : r?.rank !== null && r?.rank !== undefined
                                  ? `#${r.rank}`
                                  : "归档"}{" "}
                            · {formatScore(r?.composite_score, 1)}
                          </span>
                        </button>
                      );
                    })}
                    {availableOptions.length === 0 && (
                      <div className="px-2 py-4 text-center text-xs text-zinc-400">
                        无匹配模型
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
            {compareIds.length > 0 && (
              <button
                type="button"
                onClick={() => onSetCompareIds([])}
                className="h-8 px-2.5 text-xs text-zinc-500 dark:text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 inline-flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>清空</span>
              </button>
            )}
          </div>
        </div>

        {/* Selected Chips */}
        {selectedItems.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {selectedItems.map(({ model, res }, idx) => (
              <div
                key={model.eval_variant_id}
                className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-md border border-zinc-200 dark:border-zinc-700/80 bg-zinc-50 dark:bg-[#18181B] text-xs"
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: COMPARE_COLORS[idx % COMPARE_COLORS.length] }}
                />
                <ProviderIcon
                  provider={model.provider}
                  familyId={model.family_id}
                  displayName={model.display_name}
                  providerLabel={model.provider_label}
                  size={15}
                />
                <button
                  type="button"
                  onClick={() => onSelectDetail(model.eval_variant_id)}
                  className="font-medium text-zinc-900 dark:text-zinc-100 hover:text-sky-600 dark:hover:text-sky-400 cursor-pointer"
                >
                  {model.display_name}
                </button>
                <span className="font-mono text-[10px] text-zinc-400">
                  {EFFORT_LABELS[model.effort] ?? model.effort}
                </span>
                {res.estimation_method === "sibling_anchor" ? (
                  <span className="text-[10px] px-1 py-0.2 rounded bg-indigo-500/14 text-indigo-700 dark:text-indigo-300">
                    估算
                  </span>
                ) : res.is_preliminary ? (
                  <span className="text-[10px] px-1 py-0.2 rounded bg-amber-500/14 text-amber-700 dark:text-amber-300">
                    初步
                  </span>
                ) : null}
                <button
                  type="button"
                  onClick={() => onRemoveCompare(model.eval_variant_id)}
                  aria-label={`移除 ${model.display_name}`}
                  className="p-0.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Empty / Under-minimum state */}
      {selectedItems.length < 2 ? (
        <div className="py-12 px-4 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-center space-y-3">
          <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
            请至少选择 2 个模型开启五维雷达图与 21 项原子指标对照
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            你可以在总榜点击「+对比」，使用上方下拉框添加，或直接一键加载以下推荐组合：
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            {quickPresets.map((p) => {
              const presetModels = p.ids
                .map((id) => modelMap.get(id))
                .filter((m): m is ModelEntry => Boolean(m));
              return (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => onSetCompareIds(p.ids)}
                  className="px-3 py-1.5 text-xs font-medium rounded-md border border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 transition-colors inline-flex items-center gap-2 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1">
                    {presetModels.slice(0, 3).map((pm) => (
                      <ProviderIcon
                        key={pm.eval_variant_id}
                        provider={pm.provider}
                        familyId={pm.family_id}
                        displayName={pm.display_name}
                        providerLabel={pm.provider_label}
                        size={14}
                      />
                    ))}
                  </span>
                  <span>{p.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <>
          {/* Radar Chart + Key Metrics Split */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            {/* 5-Bucket Radar */}
            <div className="lg:col-span-5 p-4 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] flex flex-col">
              <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 mb-2">
                5 能力桶雷达轮廓
              </h3>
              <div className="flex-1 min-h-[300px]">
                <ResponsiveContainer width="100%" height="100%">
                  <RadarChart cx="50%" cy="50%" outerRadius="72%" data={radarData}>
                    <PolarGrid stroke={gridStroke} />
                    <PolarAngleAxis
                      dataKey="bucket"
                      tick={{ fill: labelColor, fontSize: 11 }}
                    />
                    <PolarRadiusAxis
                      angle={90}
                      domain={[40, 100]}
                      tick={{ fill: labelColor, fontSize: 10, fontFamily: "JetBrains Mono, monospace" }}
                    />
                    {selectedItems.map(({ model }, idx) => (
                      <Radar
                        key={model.eval_variant_id}
                        name={model.display_name}
                        dataKey={`m${idx}`}
                        stroke={COMPARE_COLORS[idx % COMPARE_COLORS.length]}
                        fill={COMPARE_COLORS[idx % COMPARE_COLORS.length]}
                        fillOpacity={0.14}
                        strokeWidth={2}
                        isAnimationActive={false}
                      />
                    ))}
                    <Tooltip
                      contentStyle={{
                        backgroundColor: theme === "dark" ? "#18181B" : "#FFFFFF",
                        borderColor: gridStroke,
                        borderRadius: "6px",
                        fontSize: "12px",
                        fontFamily: "JetBrains Mono, monospace",
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: "11px" }} />
                  </RadarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Key Metrics Table */}
            <div className="lg:col-span-7 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  核心指标对比（绿色高亮每行最优）
                </h3>
                <div
                  className="inline-flex items-center p-0.5 rounded bg-zinc-100 dark:bg-[#18181B] border border-zinc-200/80 dark:border-zinc-800"
                  role="group"
                  aria-label="性价比成本口径"
                >
                  {(["task_cost", "task_tokens", "unit_price"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => onCostModeChange(m)}
                      className={`px-2 py-0.5 text-[10px] font-medium rounded transition-colors cursor-pointer ${
                        costMode === m
                          ? "bg-white dark:bg-[#27272A] text-sky-600 dark:text-sky-400 shadow-xs"
                          : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
                      }`}
                    >
                      {COST_MODE_LABELS[m].short}
                    </button>
                  ))}
                </div>
              </div>
              <div className="overflow-x-auto flex-1">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-[#18181B] text-zinc-500 dark:text-zinc-400">
                      <th className="px-3.5 py-2 text-left font-medium">维度</th>
                      {selectedItems.map(({ model, res }, idx) => (
                        <th key={model.eval_variant_id} className="px-3 py-2 text-right font-medium">
                          <button
                            type="button"
                            onClick={() => onSelectDetail(model.eval_variant_id)}
                            className="inline-flex items-center gap-1.5 hover:text-sky-500 cursor-pointer"
                          >
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: COMPARE_COLORS[idx % COMPARE_COLORS.length] }}
                            />
                            <ProviderIcon
                              provider={model.provider}
                              familyId={model.family_id}
                              displayName={model.display_name}
                              providerLabel={model.provider_label}
                              size={15}
                            />
                            <span className="truncate max-w-[140px]">{model.display_name}</span>
                            {res.estimation_method === "sibling_anchor" ? (
                              <span className="text-[9px] px-1 rounded bg-indigo-500/14 text-indigo-700 dark:text-indigo-300 shrink-0">
                                估算
                              </span>
                            ) : res.is_preliminary ? (
                              <span className="text-[9px] px-1 rounded bg-amber-500/14 text-amber-700 dark:text-amber-300 shrink-0">
                                初步
                              </span>
                            ) : null}
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200/70 dark:divide-zinc-800/70">
                    {keyMetricRows.map((row) => (
                      <tr key={row.label}>
                        <td className="px-3.5 py-2 text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                          {row.label}
                        </td>
                        {row.cells.map((cell, i) => (
                          <td
                            key={i}
                            className={`px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap ${
                              cell.isBest
                                ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-semibold"
                                : "text-zinc-800 dark:text-zinc-200"
                            }`}
                          >
                            {cell.text}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* 21 Atomic Metrics Side-by-Side Diff (Grouped by 5 Buckets, hiding all-missing rows) */}
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                21 项原子指标逐项对照（按 5 桶分组 · 自动隐藏全缺测行）
              </h3>
              <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
                格式：标准化分 (原始值)
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-[#18181B] text-zinc-500 dark:text-zinc-400">
                    <th className="px-3.5 py-2 text-left font-medium min-w-[200px]">原子指标</th>
                    {selectedItems.map(({ model }, idx) => (
                      <th key={model.eval_variant_id} className="px-3 py-2 text-right font-medium whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: COMPARE_COLORS[idx % COMPARE_COLORS.length] }}
                          />
                          <ProviderIcon
                            provider={model.provider}
                            familyId={model.family_id}
                            displayName={model.display_name}
                            providerLabel={model.provider_label}
                            size={15}
                          />
                          <span>{model.display_name}</span>
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {scoring.bucket_order.map((bId) => {
                    const bucketMetrics = Object.values(catalog.metrics).filter(
                      (m) => m.bucket_id === bId
                    );
                    const nonEmptyMetrics = bucketMetrics.filter((mMeta) =>
                      selectedItems.some(({ model }) => Boolean(model.metrics[mMeta.id]))
                    );
                    if (nonEmptyMetrics.length === 0) return null;

                    return (
                      <React.Fragment key={bId}>
                        <tr className="bg-zinc-50/90 dark:bg-[#18181B]/70 border-y border-zinc-200 dark:border-zinc-800">
                          <td
                            colSpan={selectedItems.length + 1}
                            className="px-3.5 py-1.5 text-[11px] font-semibold text-zinc-700 dark:text-zinc-300"
                          >
                            {BUCKET_SHORT_LABELS[bId]}
                          </td>
                        </tr>
                        {nonEmptyMetrics.map((mMeta) => {
                          const isSourceDisabled = disabledSources.includes(mMeta.source_id);
                          let bestIdx: number | null = null;
                          let bestScaled = -Infinity;
                          if (!isSourceDisabled) {
                            selectedItems.forEach(({ model }, idx) => {
                              const obs = model.metrics[mMeta.id];
                              if (obs && obs.scaled > bestScaled) {
                                bestScaled = obs.scaled;
                                bestIdx = idx;
                              }
                            });
                          }

                          return (
                            <tr
                              key={mMeta.id}
                              className={`border-b border-zinc-200/60 dark:border-zinc-800/60 ${
                                isSourceDisabled ? "opacity-50 bg-amber-500/4 dark:bg-amber-500/5" : ""
                              }`}
                            >
                              <td className="px-3.5 py-2">
                                <div className="flex items-center gap-1.5 font-medium text-zinc-800 dark:text-zinc-200">
                                  <span className={isSourceDisabled ? "line-through" : ""}>
                                    {mMeta.label_zh}
                                  </span>
                                  {isSourceDisabled && (
                                    <span className="text-[10px] px-1 py-0.2 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-medium">
                                      已排除
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] text-zinc-400 dark:text-zinc-500">
                                  {mMeta.label_en}
                                </div>
                              </td>
                              {selectedItems.map(({ model }, idx) => {
                                const obs = model.metrics[mMeta.id];
                                const isBest = !isSourceDisabled && obs && bestIdx === idx;
                                return (
                                  <td
                                    key={model.eval_variant_id}
                                    className={`px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap ${
                                      isBest
                                        ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-semibold"
                                        : obs
                                          ? "text-zinc-800 dark:text-zinc-200"
                                          : "text-zinc-400 dark:text-zinc-600"
                                    }`}
                                  >
                                    {obs ? (
                                      <>
                                        <span className={isSourceDisabled ? "line-through" : ""}>
                                          {obs.scaled.toFixed(1)}
                                        </span>
                                        <span className="ml-1.5 text-[10px] text-zinc-400 dark:text-zinc-500 font-normal">
                                          ({formatMetricRaw(obs.raw, mMeta.unit)})
                                        </span>
                                      </>
                                    ) : (
                                      "—"
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                          );
                        })}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
