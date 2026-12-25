import React, { useEffect } from "react";
import { ExternalLink, X } from "lucide-react";
import type { SourceHealth } from "../types/rankings";
import {
  formatIsoDateTime,
  getSourceStatusMeta,
  getSourceTierLabel,
} from "../lib/formatters";

interface SourceHealthModalProps {
  open: boolean;
  onClose: () => void;
  sources: SourceHealth[];
  snapshotDate: string;
  generatedAt: string;
  scoringVersion: string;
  anchorsVersion: string;
  isLiveData: boolean;
}

export const SourceHealthModal: React.FC<SourceHealthModalProps> = ({
  open,
  onClose,
  sources,
  snapshotDate,
  generatedAt,
  scoringVersion,
  anchorsVersion,
  isLiveData,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/60 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="source-health-modal-title"
    >
      <div
        className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-start justify-between gap-4">
          <div>
            <h2
              id="source-health-modal-title"
              className="text-base font-semibold text-zinc-950 dark:text-zinc-50"
            >
              数据源健康与归因清单
            </h2>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
              {isLiveData ? "实时静态构建数据" : "内置演示快照"} · 快照日期 {snapshotDate} · 生成于{" "}
              {formatIsoDateTime(generatedAt)} · 评分引擎 {scoringVersion} · 锚点 {anchorsVersion}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭弹窗"
            className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Source Table / Cards */}
        <div className="overflow-y-auto p-4 sm:p-5 space-y-3">
          {sources.map((src) => {
            const statusMeta = getSourceStatusMeta(src.status);
            return (
              <div
                key={src.id}
                className="p-3.5 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-[#18181B]/60"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${statusMeta.dotClass}`} />
                    <a
                      href={src.homepage_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm font-semibold text-zinc-950 dark:text-zinc-50 hover:text-sky-600 dark:hover:text-sky-400 inline-flex items-center gap-1 transition-colors"
                    >
                      <span>{src.name}</span>
                      <ExternalLink className="w-3 h-3 text-zinc-400" />
                    </a>
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {getSourceTierLabel(src.tier)}
                    </span>
                    <span className="text-zinc-300 dark:text-zinc-700" aria-hidden="true">
                      ·
                    </span>
                    <span className={`text-[11px] font-medium ${statusMeta.textClass}`}>
                      {statusMeta.label}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                    <span>
                      记录 <strong className="text-zinc-900 dark:text-zinc-100">{src.record_count.toLocaleString()}</strong>
                    </span>
                    <span>过期阈值 {src.stale_after_hours}h</span>
                  </div>
                </div>

                <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-xs text-zinc-600 dark:text-zinc-400">
                  <div>
                    <span className="text-zinc-400 dark:text-zinc-500">归因声明：</span>
                    <span>{src.attribution}</span>
                  </div>
                  <div>
                    <span className="text-zinc-400 dark:text-zinc-500">许可协议：</span>
                    <span>{src.license}</span>
                  </div>
                  <div className="font-mono tabular-nums text-[11px]">
                    <span className="font-sans text-zinc-400 dark:text-zinc-500">源端更新：</span>
                    <span>{src.source_updated_at || "—"}</span>
                  </div>
                  <div className="font-mono tabular-nums text-[11px]">
                    <span className="font-sans text-zinc-400 dark:text-zinc-500">最近抓取：</span>
                    <span>{formatIsoDateTime(src.last_fetched_at)}</span>
                  </div>
                </div>

                {src.last_error && (
                  <div className="mt-2 px-2.5 py-1.5 rounded bg-amber-500/8 dark:bg-amber-500/10 border border-amber-500/20 text-[11px] font-mono text-amber-800 dark:text-amber-300">
                    注记：{src.last_error}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
