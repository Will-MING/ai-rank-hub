import React, { useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Database,
  FlaskConical,
  Info,
  RotateCcw,
  SlidersHorizontal,
} from "lucide-react";
import type {
  BucketId,
  BucketMeta,
  MetricId,
  MetricMeta,
  PresetId,
  ScoringConfig,
  SourceHealth,
  SourceId,
  WeightPreset,
  WeightVector,
} from "../types/rankings";
import {
  BENCHMARK_SOURCE_IDS,
  CORE_BENCHMARK_SOURCE_IDS,
  SUBJECTIVE_BENCHMARK_SOURCE_IDS,
  normalizeWeights,
} from "../lib/scoring";
import { BUCKET_COLORS, BUCKET_SHORT_LABELS } from "../lib/formatters";

const SOURCE_SHORT_LABELS: Partial<Record<SourceId, string>> = {
  artificial_analysis: "Artificial Analysis",
  livebench: "LiveBench 2.0",
  terminal_bench: "Terminal-Bench",
  epoch_ai: "Epoch AI",
  arc_prize: "ARC Prize",
  opencompass: "OpenCompass 司南",
  lmarena: "LMArena",
  design_arena: "DesignArena",
};

interface WeightConsoleProps {
  presets: WeightPreset[];
  buckets: BucketMeta[];
  scoring: ScoringConfig;
  sources: SourceHealth[];
  catalogMetrics: Partial<Record<MetricId, MetricMeta>>;
  activePresetId: PresetId | "custom";
  rawWeights: WeightVector;
  effectiveRawWeights: WeightVector;
  disabledSources: SourceId[];
  activeBucketMask: Record<BucketId, boolean>;
  shiftedCount: number;
  onSelectPreset: (preset: WeightPreset) => void;
  onSliderChange: (bucketId: keyof WeightVector, value: number) => void;
  onToggleSource: (sourceId: SourceId) => void;
  onSetDisabledSources: (next: SourceId[]) => void;
  onResetSources: () => void;
  onResetWeights: () => void;
}

export const WeightConsole: React.FC<WeightConsoleProps> = ({
  presets,
  buckets,
  scoring,
  sources,
  catalogMetrics,
  activePresetId,
  rawWeights,
  effectiveRawWeights,
  disabledSources,
  activeBucketMask,
  shiftedCount,
  onSelectPreset,
  onSliderChange,
  onToggleSource,
  onSetDisabledSources,
  onResetSources,
  onResetWeights,
}) => {
  const [expanded, setExpanded] = useState(false);

  const disabledSet = useMemo(() => new Set<SourceId>(disabledSources), [disabledSources]);
  const totalBenchmarkSources = BENCHMARK_SOURCE_IDS.length;
  const enabledSourceCount = totalBenchmarkSources - disabledSources.length;
  const isSourceFiltered = disabledSources.length > 0;

  const isObjectiveOnly = useMemo(() => {
    if (disabledSources.length !== SUBJECTIVE_BENCHMARK_SOURCE_IDS.length) return false;
    return SUBJECTIVE_BENCHMARK_SOURCE_IDS.every((s) => disabledSet.has(s));
  }, [disabledSources.length, disabledSet]);

  const isOnlyLmarenaDisabled = disabledSources.length === 1 && disabledSet.has("lmarena");

  const enabledCoreSourceCount = useMemo(
    () => CORE_BENCHMARK_SOURCE_IDS.filter((sid) => !disabledSet.has(sid)).length,
    [disabledSet]
  );

  const sourceHealthMap = useMemo(
    () => new Map(sources.map((s) => [s.id, s])),
    [sources]
  );

  const metricCountBySource = useMemo(() => {
    const counts = new Map<SourceId, { total: number; core: number }>();
    for (const meta of Object.values(catalogMetrics)) {
      if (!meta) continue;
      const prev = counts.get(meta.source_id) ?? { total: 0, core: 0 };
      prev.total += 1;
      if (meta.counts_toward_coverage ?? meta.role === "core") prev.core += 1;
      counts.set(meta.source_id, prev);
    }
    return counts;
  }, [catalogMetrics]);

  const rawSum = scoring.bucket_order.reduce(
    (acc, b) => acc + Math.max(0, effectiveRawWeights[b] ?? 0),
    0
  );
  const normalized = normalizeWeights(effectiveRawWeights, scoring);
  const activeBuckets = scoring.bucket_order.filter(
    (b) => activeBucketMask[b] !== false && normalized[b] > 1e-9
  );
  const emptiedBuckets = scoring.bucket_order.filter((b) => activeBucketMask[b] === false);

  const isWeightsModified =
    activePresetId === "custom" ||
    scoring.bucket_order.some(
      (b) => Math.abs((rawWeights[b] ?? 0) - Math.round(scoring.default_weights[b] * 100)) > 0
    );
  const isCustomOrModified = isWeightsModified || isSourceFiltered;

  const activePresetLabel =
    activePresetId === "custom"
      ? "自定义配方"
      : presets.find((p) => p.id === activePresetId)?.label_zh ?? "均衡全能";

  const bucketMetaMap = new Map(buckets.map((b) => [b.id, b]));

  const disabledLabels = disabledSources.map(
    (sid) => SOURCE_SHORT_LABELS[sid] ?? sourceHealthMap.get(sid)?.name ?? sid
  );

  const lmarenaHumanPrefHint = disabledSet.has("design_arena")
    ? "人类偏好桶现仅含 LiveBench 设计 1 项"
    : "人类偏好桶核心仅含 LiveBench 设计 1 项（另含可选 DesignArena）";

  const handleToggleObjectiveOnly = () => {
    if (isObjectiveOnly) {
      onResetSources();
    } else {
      onSetDisabledSources([...SUBJECTIVE_BENCHMARK_SOURCE_IDS]);
    }
  };

  return (
    <section
      aria-label="权重与数据源控制台"
      className="border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#09090B]"
    >
      <div className="max-w-[1440px] mx-auto px-3 sm:px-5 py-2.5">
        {/* Mobile Trigger Row (<640px) */}
        <div className="flex sm:hidden items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="h-9 px-3 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#111114] text-xs font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5 cursor-pointer truncate"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-sky-500 shrink-0" />
              <span className="truncate">{activePresetLabel}</span>
              {isSourceFiltered && (
                <span className="px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-mono tabular-nums text-[10px] shrink-0">
                  {enabledSourceCount}/{totalBenchmarkSources}源
                </span>
              )}
              {expanded ? (
                <ChevronUp className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 shrink-0" />
              )}
            </button>

            <button
              type="button"
              onClick={handleToggleObjectiveOnly}
              title="屏蔽 LMArena 与 DesignArena 主观盲测源，仅以 6 个客观基准实时重算"
              className={`h-9 px-2.5 rounded-md border text-xs font-medium inline-flex items-center gap-1 shrink-0 transition-colors cursor-pointer ${
                isObjectiveOnly
                  ? "border-amber-500/50 bg-amber-500/12 text-amber-700 dark:text-amber-300"
                  : "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#111114] text-zinc-600 dark:text-zinc-300"
              }`}
            >
              <FlaskConical className="w-3.5 h-3.5" />
              <span>纯客观</span>
            </button>
          </div>

          {isCustomOrModified && (
            <button
              type="button"
              onClick={onResetWeights}
              className="h-9 px-2 text-xs text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 inline-flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>重置</span>
            </button>
          )}
        </div>

        {/* Desktop Compact Top Bar (>=640px) */}
        <div className="hidden sm:flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400 mr-1 whitespace-nowrap">
              权重配方
            </span>
            <div className="inline-flex flex-wrap items-center gap-1 p-0.5 rounded-md bg-zinc-100 dark:bg-[#18181B] border border-zinc-200/80 dark:border-zinc-800">
              {presets.map((preset) => {
                const isActive = activePresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    title={preset.description_zh}
                    onClick={() => onSelectPreset(preset)}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                      isActive
                        ? "bg-white dark:bg-[#27272A] text-sky-600 dark:text-sky-400 shadow-xs"
                        : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100"
                    }`}
                  >
                    {preset.label_zh}
                  </button>
                );
              })}
              {activePresetId === "custom" && (
                <span className="px-2.5 py-1 text-xs font-medium rounded bg-sky-500/12 text-sky-700 dark:text-sky-300 whitespace-nowrap">
                  自定义
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Compact inline weight readout when collapsed */}
            {!expanded && (
              <div className="hidden xl:flex items-center gap-2.5 text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400 mr-1">
                {scoring.bucket_order.map((b) => {
                  const isEmpty = activeBucketMask[b] === false;
                  return (
                    <span
                      key={b}
                      className={`inline-flex items-center gap-1 ${isEmpty ? "opacity-45 line-through" : ""}`}
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full"
                        style={{ backgroundColor: BUCKET_COLORS[b] }}
                      />
                      <span className="font-sans text-zinc-500 dark:text-zinc-400">
                        {BUCKET_SHORT_LABELS[b]}
                      </span>
                      <span className="text-zinc-800 dark:text-zinc-200 font-medium">
                        {Math.round(normalized[b] * 100)}%
                      </span>
                    </span>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              onClick={handleToggleObjectiveOnly}
              title="屏蔽 LMArena 与 DesignArena 主观盲测源，仅以 6 个客观基准实时重算（含 5 桶与 EB 估分）"
              className={`h-7 px-2.5 text-xs font-medium rounded border transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                isObjectiveOnly
                  ? "border-amber-500/50 bg-amber-500/12 text-amber-700 dark:text-amber-300"
                  : "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#111114] text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-50"
              }`}
            >
              <FlaskConical className="w-3 h-3" />
              <span>纯客观模式</span>
            </button>

            {isCustomOrModified && (
              <button
                type="button"
                onClick={onResetWeights}
                className="h-7 px-2 text-xs text-zinc-500 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 inline-flex items-center gap-1 rounded hover:bg-zinc-100 dark:hover:bg-zinc-800/80 transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                <span>恢复默认</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className={`h-7 px-2.5 text-xs font-medium rounded border transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                expanded
                  ? "border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                  : isSourceFiltered
                    ? "border-amber-500/40 bg-amber-500/8 text-amber-700 dark:text-amber-300"
                    : "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#111114] text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-50"
              }`}
            >
              <SlidersHorizontal className="w-3 h-3" />
              <span>权重与来源</span>
              {isSourceFiltered && (
                <span className="px-1 py-0.2 rounded bg-amber-500/20 text-amber-800 dark:text-amber-200 font-mono tabular-nums text-[10px]">
                  {enabledSourceCount}/{totalBenchmarkSources}
                </span>
              )}
              {expanded ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Active Source-Exclusion Banner when panel is collapsed */}
        {isSourceFiltered && !expanded && (
          <div className="mt-2 px-2.5 py-1.5 rounded-md border border-amber-500/30 bg-amber-500/8 text-amber-800 dark:text-amber-300 text-[11px] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Database className="w-3.5 h-3.5 shrink-0" />
              <span>
                自定义数据源视角 · 已排除{" "}
                <strong className="font-semibold">{disabledLabels.join("、")}</strong>
                （已同步重算 5 桶、EB 估分与排名）
              </span>
              {disabledSet.has("lmarena") && normalized.human_pref > 1e-6 && (
                <span className="text-amber-700/85 dark:text-amber-300/85">
                  · {lmarenaHumanPrefHint}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setExpanded(true)}
                className="underline decoration-dotted hover:text-amber-950 dark:hover:text-amber-100 cursor-pointer"
              >
                调整来源
              </button>
              <button
                type="button"
                onClick={onResetSources}
                className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-900 dark:text-amber-100 font-medium transition-colors cursor-pointer"
              >
                恢复全部 {totalBenchmarkSources} 源
              </button>
            </div>
          </div>
        )}

        {/* Collapsible Panel */}
        <div
          className={`${
            expanded ? "block" : "hidden"
          } mt-3 pt-3 border-t border-zinc-200/80 dark:border-zinc-800/80 space-y-3`}
        >
          {/* Mobile Presets */}
          <div className="sm:hidden flex flex-wrap gap-1.5">
            {presets.map((preset) => {
              const isActive = activePresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onSelectPreset(preset)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                    isActive
                      ? "border-sky-500 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                      : "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#111114] text-zinc-600 dark:text-zinc-400"
                  }`}
                >
                  {preset.label_zh}
                </button>
              );
            })}
          </div>

          {/* 5 Bucket Sliders */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {scoring.bucket_order.map((b) => {
              const meta = bucketMetaMap.get(b);
              const isBucketEmpty = activeBucketMask[b] === false;
              const rawVal = Math.round(rawWeights[b] ?? 0);
              const normPct = isBucketEmpty ? "0.0" : (normalized[b] * 100).toFixed(1);
              return (
                <div
                  key={b}
                  className={`p-2.5 rounded-md border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/60 dark:bg-[#111114] ${
                    isBucketEmpty ? "opacity-55" : ""
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: BUCKET_COLORS[b] }}
                      />
                      <span
                        className="text-xs font-medium text-zinc-800 dark:text-zinc-200 truncate"
                        title={meta?.description_zh}
                      >
                        {meta?.label_zh ?? BUCKET_SHORT_LABELS[b]}
                      </span>
                    </div>
                    <span
                      className={`font-mono tabular-nums text-xs font-semibold shrink-0 ${
                        isBucketEmpty
                          ? "text-zinc-400 dark:text-zinc-500"
                          : "text-sky-600 dark:text-sky-400"
                      }`}
                    >
                      {normPct}%
                    </span>
                  </div>

                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={isBucketEmpty ? 0 : rawVal}
                    disabled={isBucketEmpty}
                    aria-label={`${meta?.label_zh ?? b} 权重滑块`}
                    onChange={(e) => onSliderChange(b, Number(e.target.value))}
                    className="w-full prism-slider disabled:cursor-not-allowed"
                  />

                  <div className="mt-1 flex items-center justify-between text-[11px] font-mono tabular-nums text-zinc-400 dark:text-zinc-500">
                    {isBucketEmpty ? (
                      <span className="font-sans text-amber-600 dark:text-amber-400">
                        核心源已全部排除
                      </span>
                    ) : (
                      <span>滑块 {rawVal}</span>
                    )}
                    <span>默认 {Math.round(scoring.default_weights[b] * 100)}%</span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Benchmark Source Ablation Panel */}
          <div className="p-3 rounded-md border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/50 dark:bg-[#111114]">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-1.5 text-xs">
                <Database className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                <span className="font-medium text-zinc-800 dark:text-zinc-200">
                  参与评分的评测数据源
                </span>
                <span className="font-mono tabular-nums text-[11px] text-zinc-500 dark:text-zinc-400">
                  ({enabledSourceCount}/{totalBenchmarkSources} 启用)
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={onResetSources}
                  className={`px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                    !isSourceFiltered
                      ? "border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300 font-medium"
                      : "border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  }`}
                >
                  全部启用
                </button>
                <button
                  type="button"
                  onClick={() => onSetDisabledSources([...SUBJECTIVE_BENCHMARK_SOURCE_IDS])}
                  className={`px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                    isObjectiveOnly
                      ? "border-amber-500/50 bg-amber-500/12 text-amber-700 dark:text-amber-300 font-medium"
                      : "border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  }`}
                >
                  纯客观（去盲测）
                </button>
                <button
                  type="button"
                  onClick={() => onSetDisabledSources(["lmarena"])}
                  className={`px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                    isOnlyLmarenaDisabled
                      ? "border-amber-500/50 bg-amber-500/12 text-amber-700 dark:text-amber-300 font-medium"
                      : "border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  }`}
                >
                  仅去 LMArena
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {BENCHMARK_SOURCE_IDS.map((sid) => {
                const isDisabled = disabledSet.has(sid);
                const isCore = CORE_BENCHMARK_SOURCE_IDS.includes(sid);
                const isLastCoreLocked = isCore && !isDisabled && enabledCoreSourceCount <= 1;
                const sh = sourceHealthMap.get(sid);
                const mc = metricCountBySource.get(sid);
                const label = SOURCE_SHORT_LABELS[sid] ?? sh?.name ?? sid;
                const tip = isLastCoreLocked
                  ? "至少需保留 1 个核心评测数据源"
                  : `${sh?.name ?? label} · ${isCore ? "核心源" : "可选源"}（含 ${
                      mc?.total ?? 0
                    } 项指标）· 点击${isDisabled ? "恢复参与评分" : "临时排除并实时重算"}`;

                return (
                  <button
                    key={sid}
                    type="button"
                    disabled={isLastCoreLocked}
                    title={tip}
                    onClick={() => onToggleSource(sid)}
                    className={`h-7 px-2.5 rounded-md border text-xs inline-flex items-center gap-1.5 transition-colors ${
                      isLastCoreLocked ? "cursor-not-allowed opacity-75" : "cursor-pointer"
                    } ${
                      isDisabled
                        ? "border-dashed border-zinc-300 dark:border-zinc-700 bg-zinc-100/60 dark:bg-zinc-900/40 text-zinc-400 dark:text-zinc-500"
                        : "border-zinc-200 dark:border-zinc-700/90 bg-white dark:bg-[#18181B] text-zinc-800 dark:text-zinc-100 hover:border-sky-400/70"
                    }`}
                  >
                    <span
                      className={`w-3.5 h-3.5 rounded-xs flex items-center justify-center border ${
                        isDisabled
                          ? "border-zinc-300 dark:border-zinc-700"
                          : "border-sky-500 bg-sky-500 text-white"
                      }`}
                    >
                      {!isDisabled && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                    </span>
                    <span className={isDisabled ? "line-through" : "font-medium"}>{label}</span>
                    {!isCore ? (
                      <span className="text-[10px] px-1 py-0.2 rounded bg-zinc-200/70 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400">
                        可选
                      </span>
                    ) : mc ? (
                      <span className="text-[10px] font-mono tabular-nums text-zinc-400 dark:text-zinc-500">
                        {mc.total}项
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            {isSourceFiltered && (
              <p className="mt-2 text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
                排除数据源后，浏览器会基于 21 项原子缩放分实时重算 5 桶得分（桶内剩余核心指标自动重归一化）、Empirical Bayes 跨源估分（θ_EB）与同族多档锚定，确保被排除源零残留。
                {disabledSet.has("lmarena") && normalized.human_pref > 1e-6 && (
                  <span className="text-amber-700 dark:text-amber-300 ml-1">
                    提示：排除 LMArena 后，{lmarenaHumanPrefHint}，可按需调低上方滑块权重。
                  </span>
                )}
              </p>
            )}
          </div>

          {/* Status & Guardrail Notices */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              {rawSum <= 0 ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/12 text-amber-800 dark:text-amber-300 text-[11px]">
                  有效权重总和为 0 · 已回退至启用桶默认比例
                </span>
              ) : rawSum !== 100 ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500/10 text-sky-700 dark:text-sky-300 font-mono tabular-nums text-[11px]">
                  有效总和 {rawSum} · 自动归一化至 100%
                </span>
              ) : null}

              {shiftedCount > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-amber-300 font-mono tabular-nums text-[11px]">
                  当前配方导致 {shiftedCount} 个模型在主榜/预览区之间切换
                </span>
              )}

              {emptiedBuckets.length > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/12 text-amber-800 dark:text-amber-300 text-[11px]">
                  <Info className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {emptiedBuckets.map((b) => BUCKET_SHORT_LABELS[b]).join("、")}
                    无启用核心源，权重已自动分配给其余桶
                  </span>
                </span>
              )}

              {activeBuckets.length < scoring.main_min_buckets && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/12 text-amber-800 dark:text-amber-300 text-[11px]">
                  <Info className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    聚焦模式：主榜门槛放宽至需覆盖 {activeBuckets.length} 个激活桶
                  </span>
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={onResetWeights}
              className="text-xs text-zinc-500 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>恢复默认权重与全部数据源</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
