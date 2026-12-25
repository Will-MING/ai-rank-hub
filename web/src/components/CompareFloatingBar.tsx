import React from "react";
import { GitCompareArrows, X } from "lucide-react";
import type { ModelEntry } from "../types/rankings";

interface CompareFloatingBarProps {
  compareIds: string[];
  models: ModelEntry[];
  onRemove: (id: string) => void;
  onClear: () => void;
  onEnterCompare: () => void;
}

export const CompareFloatingBar: React.FC<CompareFloatingBarProps> = ({
  compareIds,
  models,
  onRemove,
  onClear,
  onEnterCompare,
}) => {
  if (compareIds.length === 0) return null;

  const modelMap = new Map(models.map((m) => [m.eval_variant_id, m]));

  return (
    <div className="fixed bottom-16 sm:bottom-4 inset-x-0 z-30 pointer-events-none px-3 sm:px-5">
      <div className="max-w-4xl mx-auto pointer-events-auto rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white/95 dark:bg-[#18181B]/95 backdrop-blur-md shadow-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="font-mono tabular-nums text-xs font-semibold text-zinc-900 dark:text-zinc-100 mr-1 whitespace-nowrap">
            已选 {compareIds.length}/4
          </span>
          {compareIds.map((id) => {
            const m = modelMap.get(id);
            return (
              <span
                key={id}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-xs text-zinc-800 dark:text-zinc-200 max-w-[160px]"
              >
                <span className="truncate">{m?.display_name ?? id}</span>
                <button
                  type="button"
                  onClick={() => onRemove(id)}
                  aria-label={`移出 ${m?.display_name ?? id}`}
                  className="text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onClear}
            className="h-7 px-2 text-xs text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
          >
            清空
          </button>
          <button
            type="button"
            onClick={onEnterCompare}
            className="h-8 px-3 text-xs font-medium rounded-md bg-sky-500 text-white hover:bg-sky-600 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
          >
            <GitCompareArrows className="w-3.5 h-3.5" />
            <span>进入对比</span>
          </button>
        </div>
      </div>
    </div>
  );
};
