import React, { useState } from "react";
import { ChevronDown, ChevronUp, Info, RotateCcw, SlidersHorizontal } from "lucide-react";
import type {
  BucketMeta,
  PresetId,
  ScoringConfig,
  WeightPreset,
  WeightVector,
} from "../types/rankings";
import { normalizeWeights } from "../lib/scoring";
import { BUCKET_COLORS, BUCKET_SHORT_LABELS } from "../lib/formatters";

interface WeightConsoleProps {
  presets: WeightPreset[];
  buckets: BucketMeta[];
  scoring: ScoringConfig;
  activePresetId: PresetId | "custom";
  rawWeights: WeightVector;
  shiftedCount: number;
  onSelectPreset: (preset: WeightPreset) => void;
  onSliderChange: (bucketId: keyof WeightVector, value: number) => void;
  onResetWeights: () => void;
}

export const WeightConsole: React.FC<WeightConsoleProps> = ({
  presets,
  buckets,
  scoring,
  activePresetId,
  rawWeights,
  shiftedCount,
  onSelectPreset,
  onSliderChange,
  onResetWeights,
}) => {
  const [desktopExpanded, setDesktopExpanded] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const rawSum = scoring.bucket_order.reduce((acc, b) => acc + Math.max(0, rawWeights[b] ?? 0), 0);
  const normalized = normalizeWeights(rawWeights, scoring);
  const activeBuckets = scoring.bucket_order.filter((b) => normalized[b] > 1e-9);
  const isCustomOrModified =
    activePresetId === "custom" ||
    scoring.bucket_order.some(
      (b) => Math.abs((rawWeights[b] ?? 0) - Math.round(scoring.default_weights[b] * 100)) > 0
    );

  const activePresetLabel =
    activePresetId === "custom"
      ? "自定义配方"
      : presets.find((p) => p.id === activePresetId)?.label_zh ?? "均衡全能";

  const bucketMetaMap = new Map(buckets.map((b) => [b.id, b]));

  return (
    <section
      aria-label="权重控制台"
      className="border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#09090B]"
    >
      <div className="max-w-[1440px] mx-auto px-3 sm:px-5 py-2.5">
        {/* Mobile Trigger Row (<640px) */}
        <div className="flex sm:hidden items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            className="h-9 px-3 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#111114] text-xs font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2 cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-sky-500" />
            <span>权重配方 · {activePresetLabel}</span>
            {mobileOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          {isCustomOrModified && (
            <button
              type="button"
              onClick={onResetWeights}
              className="h-9 px-2.5 text-xs text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 inline-flex items-center gap-1 cursor-pointer"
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

          <div className="flex items-center gap-3">
            {/* Compact inline weight readout when collapsed */}
            {!desktopExpanded && (
              <div className="hidden xl:flex items-center gap-2.5 text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                {scoring.bucket_order.map((b) => (
                  <span key={b} className="inline-flex items-center gap-1">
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
                ))}
              </div>
            )}

            {isCustomOrModified && (
              <button
                type="button"
                onClick={onResetWeights}
                className="h-7 px-2 text-xs text-zinc-500 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 inline-flex items-center gap-1 rounded hover:bg-zinc-100 dark:hover:bg-zinc-800/80 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>恢复默认</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setDesktopExpanded((v) => !v)}
              className={`h-7 px-2.5 text-xs font-medium rounded border transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                desktopExpanded
                  ? "border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                  : "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#111114] text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-50"
              }`}
            >
              <SlidersHorizontal className="w-3 h-3" />
              <span>微调 5 桶权重</span>
              {desktopExpanded ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Collapsible Panel (Desktop expanded OR Mobile open) */}
        <div className={`${desktopExpanded ? "sm:block" : "sm:hidden"} ${mobileOpen ? "block" : "hidden"} mt-3 pt-3 border-t border-zinc-200/80 dark:border-zinc-800/80`}>
          {/* Mobile Presets */}
          <div className="sm:hidden flex flex-wrap gap-1.5 mb-3">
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
              const rawVal = Math.round(rawWeights[b] ?? 0);
              const normPct = (normalized[b] * 100).toFixed(1);
              return (
                <div
                  key={b}
                  className="p-2.5 rounded-md border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/60 dark:bg-[#111114]"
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
                    <span className="font-mono tabular-nums text-xs font-semibold text-sky-600 dark:text-sky-400 shrink-0">
                      {normPct}%
                    </span>
                  </div>

                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={rawVal}
                    aria-label={`${meta?.label_zh ?? b} 权重滑块`}
                    onChange={(e) => onSliderChange(b, Number(e.target.value))}
                    className="w-full prism-slider"
                  />

                  <div className="mt-1 flex items-center justify-between text-[11px] font-mono tabular-nums text-zinc-400 dark:text-zinc-500">
                    <span>滑块 {rawVal}</span>
                    <span>默认 {Math.round(scoring.default_weights[b] * 100)}%</span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Status & Guardrail Notices */}
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              {rawSum !== 100 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500/10 text-sky-700 dark:text-sky-300 font-mono tabular-nums text-[11px]">
                  总和 {rawSum} · 自动归一化至 100%
                </span>
              )}

              {shiftedCount > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-amber-300 font-mono tabular-nums text-[11px]">
                  当前权重导致 {shiftedCount} 个模型在主榜/预览区之间切换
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
              <span>恢复默认</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
