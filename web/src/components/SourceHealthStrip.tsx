import React from "react";
import { AlertTriangle, ChevronRight, Database } from "lucide-react";
import type { SourceHealth } from "../types/rankings";
import { getSourceStatusMeta } from "../lib/formatters";

interface SourceHealthStripProps {
  snapshotDate: string;
  isLiveData: boolean;
  mainCount: number;
  preliminaryCount?: number;
  siblingEffortCount?: number;
  previewCount: number;
  archiveCount: number;
  sources: SourceHealth[];
  onOpenModal: () => void;
}

export const SourceHealthStrip: React.FC<SourceHealthStripProps> = ({
  snapshotDate,
  isLiveData,
  mainCount,
  preliminaryCount,
  siblingEffortCount,
  previewCount,
  archiveCount,
  sources,
  onOpenModal,
}) => {
  const affectedCoreSources = sources.filter(
    (s) =>
      s.tier === "core" &&
      (s.status === "stale" || s.status === "degraded" || s.status === "error")
  );

  const hasErrorCore = affectedCoreSources.some((s) => s.status === "error");

  return (
    <div className="border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#111114]">
      <div className="max-w-[1440px] mx-auto px-3 sm:px-5">
        {/* Primary slim bar */}
        <button
          type="button"
          onClick={onOpenModal}
          className="w-full py-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-left group cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 rounded"
        >
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-zinc-600 dark:text-zinc-400">
            <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-zinc-800 dark:text-zinc-200 font-medium">
              <Database className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500" />
              <span>快照 {snapshotDate}</span>
            </span>

            <span className="text-zinc-300 dark:text-zinc-700" aria-hidden="true">
              ·
            </span>

            {isLiveData ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded">
                实时数据
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-400 bg-amber-500/10 px-1.5 py-0.5 rounded">
                演示快照
              </span>
            )}

            <span className="text-zinc-300 dark:text-zinc-700" aria-hidden="true">
              ·
            </span>

            <span className="font-mono tabular-nums text-[11px] sm:text-xs text-zinc-600 dark:text-zinc-400">
              主榜 <strong className="text-zinc-900 dark:text-zinc-100 font-semibold">{mainCount}</strong>
              {typeof preliminaryCount === "number" && preliminaryCount > 0 ? (
                <>
                  {" · "}
                  初步 <strong className="text-amber-700 dark:text-amber-400 font-semibold">{preliminaryCount}</strong>
                </>
              ) : (
                <>
                  {" · "}
                  预览 <strong className="text-zinc-900 dark:text-zinc-100 font-semibold">{previewCount}</strong>
                </>
              )}
              {typeof siblingEffortCount === "number" && siblingEffortCount > 0 && (
                <>
                  {" · "}
                  多档 <strong className="text-sky-700 dark:text-sky-400 font-semibold">{siblingEffortCount}</strong>
                </>
              )}
              {" · "}
              归档 <strong className="text-zinc-900 dark:text-zinc-100 font-semibold">{archiveCount}</strong>
            </span>
          </div>

          {/* 10 Source Health Dots */}
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400 hidden md:inline">
              {sources.length} 个数据源
            </span>
            <div className="flex items-center gap-1.5" aria-label="10 个数据源健康状态">
              {sources.map((src) => {
                const meta = getSourceStatusMeta(src.status);
                return (
                  <span
                    key={src.id}
                    title={`${src.name} — ${meta.label} (${src.record_count} 条)`}
                    className={`w-2 h-2 rounded-full ${meta.dotClass} ring-1 ring-black/5 dark:ring-white/10`}
                  />
                );
              })}
            </div>
            <span className="inline-flex items-center gap-0.5 text-[11px] text-zinc-500 dark:text-zinc-400 group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors">
              <span className="hidden sm:inline">健康与归因</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </span>
          </div>
        </button>

        {/* Non-blocking Core Source Warning Line */}
        {affectedCoreSources.length > 0 && (
          <div
            className={`pb-2 pt-0.5 flex items-center justify-between gap-2 text-[11px] ${
              hasErrorCore
                ? "text-rose-700 dark:text-rose-400"
                : "text-amber-700 dark:text-amber-400"
            }`}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                核心源状态提示：
                {affectedCoreSources.map((s) => s.name).join("、")}
                （{affectedCoreSources.length}/{sources.filter((s) => s.tier === "core").length} 个核心源当前使用缓存快照或部分降级）
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenModal}
              className="shrink-0 underline underline-offset-2 hover:opacity-80 cursor-pointer"
            >
              查看详情
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
