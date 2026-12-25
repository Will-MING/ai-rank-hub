import React, { useEffect } from "react";
import { X } from "lucide-react";
import type { BucketMeta, ScoringConfig } from "../types/rankings";

interface MethodologyModalProps {
  open: boolean;
  onClose: () => void;
  buckets: BucketMeta[];
  scoring: ScoringConfig;
  scoringVersion: string;
  anchorsVersion: string;
}

export const MethodologyModal: React.FC<MethodologyModalProps> = ({
  open,
  onClose,
  buckets,
  scoring,
  scoringVersion,
  anchorsVersion,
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
      aria-labelledby="methodology-modal-title"
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-start justify-between gap-4">
          <div>
            <h2
              id="methodology-modal-title"
              className="text-base font-semibold text-zinc-950 dark:text-zinc-50"
            >
              AI 智榜 · PrismRank 评分方法论
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
              评分规范 {scoringVersion} · 固定双锚点 {anchorsVersion} · 前端同构零后端重算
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

        <div className="overflow-y-auto p-5 space-y-6 text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed">
          {/* Section 1: 5-Bucket Architecture */}
          <section>
            <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50 mb-2">
              1. 五能力桶体系与同构自定义权重
            </h3>
            <p className="text-xs text-zinc-600 dark:text-zinc-400 mb-3">
              PrismRank 将 10 个公开权威数据源的 21 项原子指标归入 5 个正交能力桶。同源或高度相关指标通过相关组上限（
              <span className="font-mono">group_cap</span>）约束权重，避免单一厂商刷榜或重复计分；不同思考档位（
              <span className="font-mono">effort</span>）与日期快照（
              <span className="font-mono">checkpoint_id</span>）严禁合并，仅按{" "}
              <span className="font-mono">family_id</span> 视觉折叠。
            </p>
            <div className="overflow-x-auto border border-zinc-200 dark:border-zinc-800 rounded-md">
              <table className="w-full text-xs text-left">
                <thead className="bg-zinc-50 dark:bg-[#18181B] text-zinc-500 dark:text-zinc-400 border-b border-zinc-200 dark:border-zinc-800">
                  <tr>
                    <th className="px-3 py-2 font-medium">能力桶</th>
                    <th className="px-3 py-2 font-medium text-right">默认权重</th>
                    <th className="px-3 py-2 font-medium">覆盖范围说明</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                  {buckets.map((b) => (
                    <tr key={b.id}>
                      <td className="px-3 py-2 whitespace-nowrap font-medium text-zinc-900 dark:text-zinc-100">
                        {b.label_zh}
                        <span className="ml-1.5 text-[11px] font-normal text-zinc-400 dark:text-zinc-500">
                          {b.label_en}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-sky-600 dark:text-sky-400 font-medium">
                        {Math.round(b.default_weight * 100)}%
                      </td>
                      <td className="px-3 py-2 text-zinc-600 dark:text-zinc-400">
                        {b.description_zh}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Section 2: 40/85 Dual Anchor */}
          <section>
            <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50 mb-2">
              2. 40 / 85 冻结双锚点线性缩放（杜绝动态 Min-Max 漂移）
            </h3>
            <p className="text-xs text-zinc-600 dark:text-zinc-400">
              传统排行榜采用动态 Min-Max 归一化，新模型发布或旧模型下架会导致全榜历史分数漂移。PrismRank 为每项指标冻结{" "}
              <span className="font-mono text-zinc-900 dark:text-zinc-100">anchor_40</span>（代表 40 分基准线）与{" "}
              <span className="font-mono text-zinc-900 dark:text-zinc-100">anchor_85</span>（代表 85 分前沿标尺），允许突破新高的模型自然超出 85 分乃至 100 分，同时缺失指标绝不以 0 分填补，而是进入覆盖率计算。
            </p>
          </section>

          {/* Section 3: Conservative P35 Shrinkage */}
          <section>
            <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50 mb-2">
              3. 自适应双侧保守 P35 收缩（防偏科与缺测套利）
            </h3>
            <div className="p-3 rounded-md bg-zinc-50 dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 font-mono text-xs text-zinc-800 dark:text-zinc-200 space-y-1">
              <div>
                α = clip(1 − coverage, {scoring.alpha_min}, {scoring.alpha_max})
              </div>
              <div>
                μ₀ = min(P{Math.round(scoring.prior_quantile * 100)}_main, obs_weighted_mean)
              </div>
              <div>
                composite_score = (1 − α) · obs_weighted_mean + α · μ₀
              </div>
            </div>
            <p className="mt-2 text-xs text-zinc-600 dark:text-zinc-400">
              主榜准入门槛为加权覆盖率{" "}
              <span className="font-mono">≥ {Math.round(scoring.main_min_coverage * 100)}%</span> 且至少覆盖{" "}
              <span className="font-mono">{scoring.main_min_buckets}</span> 个激活能力桶（当用户聚焦至 1–2 个桶时自动放宽至全部激活桶）；预览区门槛为{" "}
              <span className="font-mono">≥ {Math.round(scoring.preview_min_coverage * 100)}%</span>。由于{" "}
              <span className="font-mono">μ₀ = min(P35, obs_mean)</span>，高分模型若缺测较多会被向当前主榜第 35 百分位（默认{" "}
              <span className="font-mono">{scoring.default_prior_p35.toFixed(2)}</span>）保守下拉；低分模型则不会因缺测而“沾光”拉高。
            </p>
          </section>

          {/* Section 4: Value Utility & Pareto */}
          <section>
            <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50 mb-2">
              4. 对数性价比效用分 U_m 与商业帕累托前沿
            </h3>
            <div className="p-3 rounded-md bg-zinc-50 dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 font-mono text-xs text-zinc-800 dark:text-zinc-200">
              U_m = composite_score − {scoring.value_utility.beta} · log₁₀(max(blended_3to1, $
              {scoring.value_utility.price_floor_usd}) / ${scoring.value_utility.price_ref_usd})
            </div>
            <p className="mt-2 text-xs text-zinc-600 dark:text-zinc-400">
              综合单价采用 <span className="font-mono">3:1</span> 读写混合价（<span className="font-mono">0.75×入 + 0.25×出</span>，USD / 1M tokens）。商业 API 帕累托前沿在主榜有价模型中以{" "}
              <span className="font-mono">O(N log N)</span> 实时求解：若不存在更便宜且综合分更高的商业模型，则该模型位于帕累托前沿（免费层模型单独标记，不计入商业前沿折线）。
            </p>
          </section>
        </div>
      </div>
    </div>
  );
};
