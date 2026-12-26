import React, { useEffect } from "react";
import { X } from "lucide-react";
import type { BucketMeta, ScoringConfig } from "../types/rankings";
import {
  TASK_COST_SOURCE_LABELS,
  TASK_COST_SOURCE_ORDER,
  TASK_TOKEN_SOURCE_LABELS,
  TASK_TOKEN_SOURCE_ORDER,
  formatTaskCost,
  formatTaskTokens,
} from "../lib/formatters";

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

          {/* Section 2: Shared-Cohort Equated 40/85 Dual Anchors */}
          <section>
            <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50 mb-2">
              2. 共测队列线性等值 · 40 / 85 冻结双锚点（消除前沿池与全量池尺度偏差）
            </h3>
            <p className="text-xs text-zinc-600 dark:text-zinc-400">
              传统动态 Min-Max 归一化会因模型上下架引发历史分数漂移；而不同基准的参评队列深浅不一（例如 ARC-AGI、Terminal-Bench 仅含前沿模型，LMArena / ECI 覆盖数百个历史模型），直接按各自百分位定标会产生严重的跨基准尺度偏差。PrismRank v2 先基于共同参评模型队列（Shared-Cohort）执行线性等值校准，再为每项指标冻结{" "}
              <span className="font-mono text-zinc-900 dark:text-zinc-100">anchor_40</span> 与{" "}
              <span className="font-mono text-zinc-900 dark:text-zinc-100">anchor_85</span> 双锚点，使 21 项基准对齐至同一能力标尺；突破新高的旗舰模型可自然超出 85 分乃至 100 分，缺失指标绝不以 0 分填补，而是严格进入覆盖率计算。
            </p>
          </section>

          {/* Section 3: Smooth Quadratic Conservative P35 Shrinkage */}
          <section>
            <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50 mb-2">
              3. 平滑二次保守 P35 收缩（高覆盖免误伤 · 缺测严防套利）
            </h3>
            <div className="p-3 rounded-md bg-zinc-50 dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 font-mono text-xs text-zinc-800 dark:text-zinc-200 space-y-1">
              {scoring.shrinkage_curve === "quadratic" ? (
                <div>
                  α = clip((1 − C)² / (C + {scoring.shrinkage_denom_bias ?? 0.15}),{" "}
                  {scoring.alpha_min}, {scoring.alpha_max})
                </div>
              ) : (
                <div>
                  α = clip(1 − C, {scoring.alpha_min}, {scoring.alpha_max})
                </div>
              )}
              <div>
                μ₀ = min(P{Math.round(scoring.prior_quantile * 100)}_main, obs_weighted_mean)
              </div>
              <div>
                composite_score = (1 − α) · obs_weighted_mean + α · μ₀
              </div>
            </div>
            <p className="mt-2 text-xs text-zinc-600 dark:text-zinc-400">
              相比固定底薪式线性罚分，PrismRank v2 采用平滑二次收缩曲线：当覆盖率 <span className="font-mono">C → 100%</span> 时收缩系数{" "}
              <span className="font-mono">α → 0</span>，完整参评的旗舰不再被平白扣分；而对仅覆盖少数基准的偏科/新发模型，<span className="font-mono">α</span> 随缺测率平方陡增，并将其向当前主榜第 35 百分位（默认{" "}
              <span className="font-mono">{scoring.default_prior_p35.toFixed(2)}</span>）保守下拉。由于{" "}
              <span className="font-mono">μ₀ = min(P35, obs_mean)</span>，低分模型绝不会因缺测而“沾光”拉高。主榜准入门槛为加权覆盖率{" "}
              <span className="font-mono">≥ {Math.round(scoring.main_min_coverage * 100)}%</span> 且覆盖至少{" "}
              <span className="font-mono">{scoring.main_min_buckets}</span> 个激活能力桶（聚焦 1–2 桶时自动放宽至全部激活桶）；预览区门槛为{" "}
              <span className="font-mono">≥ {Math.round(scoring.preview_min_coverage * 100)}%</span>。
            </p>
          </section>

          {/* Section 4: Per-Task Real Cost, Verbosity & Value Utility / Pareto */}
          <section>
            <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50 mb-2">
              4. 跨基准每任务实测成本、输出 Token 精炼度与帕累托前沿
            </h3>
            <div className="p-3 rounded-md bg-zinc-50 dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 font-mono text-xs text-zinc-800 dark:text-zinc-200 space-y-1">
              <div>
                U_m (默认 · 每任务成本) = composite_score − {scoring.value_utility.beta} · log₁₀(max(task_cost_usd, $
                {scoring.value_utility.task_cost_floor_usd ?? 0.05}) / $
                {(scoring.value_utility.task_cost_ref_usd ?? 2.0).toFixed(2)})
              </div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                可实时切换：输出 Token 口径（中位 {(scoring.value_utility.task_tokens_ref_k ?? 80).toFixed(1)}K） / 3:1 标称单价口径（参考 $
                {scoring.value_utility.price_ref_usd}/M）
              </div>
            </div>
            <p className="mt-2 text-xs text-zinc-600 dark:text-zinc-400">
              <strong className="text-zinc-900 dark:text-zinc-100">默认总榜综合分（composite_score）保持纯能力排名，不受价格影响。</strong>
              针对推理模型“标称单价低、但单题狂吐数倍思考 Token 导致账单反超”的痛点，PrismRank v2 汇聚 AA、LiveBench、Terminal-Bench 4.1、LMArena Agent、OpenCompass、ARC-AGI-2 与 DesignArena 的真实单任务美元花费与输出 Token 量，经跨基准几何中位数锚定聚合为{" "}
              <span className="font-mono">task_cost_usd</span> 与{" "}
              <span className="font-mono">out_tokens_k</span>，并默认驱动对数性价比效用分{" "}
              <span className="font-mono">U_m</span> 与 <span className="font-mono">O(N log N)</span>{" "}
              商业帕累托前沿；同时支持在总榜、帕累托图与对比页一键切换至「每任务输出 Token」或「3:1 标称单价」口径（免费层模型单独标记，不计入商业前沿折线）。
            </p>
            {(scoring.value_utility.task_cost_medians || scoring.value_utility.task_tokens_medians_k) && (
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {scoring.value_utility.task_cost_medians && (
                  <div className="p-2.5 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#18181B]/70">
                    <div className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1.5">
                      当前主榜各源每任务成本中位数（1.0× 锚点）
                    </div>
                    <div className="flex flex-wrap gap-1.5 font-mono tabular-nums text-[11px]">
                      {TASK_COST_SOURCE_ORDER.filter(
                        (k) => scoring.value_utility.task_cost_medians?.[k] !== undefined
                      ).map((k) => (
                        <span
                          key={k}
                          className="px-1.5 py-0.5 rounded bg-white dark:bg-[#111114] border border-zinc-200/80 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300"
                        >
                          {TASK_COST_SOURCE_LABELS[k]}{" "}
                          <strong className="text-zinc-950 dark:text-zinc-100">
                            {formatTaskCost(scoring.value_utility.task_cost_medians?.[k])}
                          </strong>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {scoring.value_utility.task_tokens_medians_k && (
                  <div className="p-2.5 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#18181B]/70">
                    <div className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1.5">
                      当前主榜各源输出 Token 中位数（1.0× 锚点）
                    </div>
                    <div className="flex flex-wrap gap-1.5 font-mono tabular-nums text-[11px]">
                      {TASK_TOKEN_SOURCE_ORDER.filter(
                        (k) => scoring.value_utility.task_tokens_medians_k?.[k] !== undefined
                      ).map((k) => (
                        <span
                          key={k}
                          className="px-1.5 py-0.5 rounded bg-white dark:bg-[#111114] border border-zinc-200/80 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300"
                        >
                          {TASK_TOKEN_SOURCE_LABELS[k]}{" "}
                          <strong className="text-zinc-950 dark:text-zinc-100">
                            {formatTaskTokens(scoring.value_utility.task_tokens_medians_k?.[k])}
                          </strong>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
