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

          {/* Section 2: LMArena Style Control & Shared-Cohort 40/85 Dual Anchors */}
          <section>
            <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50 mb-2">
              2. LMArena Style Control 去风格偏置 · 共测队列 40 / 85 冻结双锚点
            </h3>
            <p className="text-xs text-zinc-600 dark:text-zinc-400 space-y-1.5">
              <span className="block">
                <strong className="text-zinc-900 dark:text-zinc-100">LMArena Style Control（v3 升级）：</strong>
                原始盲测 Elo 存在显著的回复长度与排版格式偏置（精炼模型常被低估 25–55 Elo）。PrismRank v3 将 LMArena 全部 4 条文本盲测赛道（综合 / 编程 / 数学 / 中文）切换至官方{" "}
                <span className="font-mono text-zinc-900 dark:text-zinc-100">text_style_control</span>{" "}
                去风格控制评分，与所有客观基准的相关性全面提升（24/24 项零回退）。
              </span>
              <span className="block">
                <strong className="text-zinc-900 dark:text-zinc-100">共测队列等值双锚点：</strong>
                基于共同参评队列（Shared-Cohort）执行线性等值校准后，为每项原子指标冻结{" "}
                <span className="font-mono text-zinc-900 dark:text-zinc-100">anchor_40</span> 与{" "}
                <span className="font-mono text-zinc-900 dark:text-zinc-100">anchor_85</span> 双锚点，使 21 项基准对齐至同一能力标尺；突破新高的旗舰可自然超出 85 分乃至 100 分，缺失指标绝不补 0。
              </span>
            </p>
          </section>

          {/* Section 3: B4 Clean Blend Empirical Bayes Early-Scoring & Calibrated ±SE */}
          <section>
            <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50 mb-2">
              3. Empirical Bayes 早期估分（B4 Clean Blend）、±SE 不确定度与初步评估准入
            </h3>
            <div className="p-3 rounded-md bg-zinc-50 dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 font-mono text-xs text-zinc-800 dark:text-zinc-200 space-y-1">
              <div>
                composite_score (主榜 / 初步评估) = C · obs_weighted_mean + (1 − C) · θ_EB
              </div>
              <div>
                SE (Formula F2) = √[(1 − C)² · SE(θ_EB)² + (1 − r) Σ(w_b(1−c_b)σ_b)² + r (Σ w_b(1−c_b)σ_b)²]
              </div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                EB 先验 μ₀={scoring.eb_prior?.mu0 ?? 69.0}, τ²={scoring.eb_prior?.tau2 ?? 165.0}, 桶间相关 r={scoring.bucket_corr_r ?? 0.4} · 低覆盖归档模型保留双侧保守 P{Math.round(scoring.prior_quantile * 100)} 防刷榜收缩
              </div>
            </div>
            <p className="mt-2 text-xs text-zinc-600 dark:text-zinc-400">
              针对新发前沿模型刚上线时部分基准尚未测齐的痛点，PrismRank v3 对主榜（加权覆盖率{" "}
              <span className="font-mono">≥ {Math.round(scoring.main_min_coverage * 100)}%</span> 且覆盖{" "}
              <span className="font-mono">≥ {scoring.main_min_buckets}</span> 桶）与合格新发模型采用{" "}
              <strong className="text-zinc-900 dark:text-zinc-100">B4 Clean Blend 经验贝叶斯融合</strong>：根据各数据源历史预测方差（
              <span className="font-mono">1/σ²_s</span>）拟合潜变量能力后验 <span className="font-mono">θ_EB</span> 补齐未测桶，不再把缺测 1–2 个基准的顶级模型错误拉向 P35 低分，同时以{" "}
              <span className="font-mono">±SE</span> 透明标示统计不确定度（全量实测模型 <span className="font-mono">±0.0</span>）。满足{" "}
              <span className="font-mono">≥ {scoring.preliminary?.min_core_sources ?? 2}</span> 个核心源或单高信噪源（AA / LiveBench / OpenCompass / Epoch）且{" "}
              <span className="font-mono">SE ≤ {scoring.preliminary?.max_score_se ?? 6.5}</span> 的新发模型自动获得{" "}
              <strong className="text-amber-600 dark:text-amber-400">「初步」</strong> 徽章，支持在主榜与帕累托图一键开关展示；低覆盖归档模型则继续施加保守 P35 收缩以严防偏科套利。
            </p>
            <p className="mt-2 text-xs text-zinc-600 dark:text-zinc-400">
              <strong className="text-zinc-900 dark:text-zinc-100">动态数据源筛选与「纯客观模式」：</strong>
              默认启用全部 8 个评测源；你也可以在控制台临时排除任意数据源（或一键开启「纯客观模式」屏蔽 LMArena 与 DesignArena 主观盲测）。浏览器会直接基于已落盘的原子缩放分与桶内相关系数，在前端同构重算 5 桶得分（剩余核心权重自动重归一化）、<span className="font-mono">θ_EB</span>、同族锚定与帕累托前沿，确保被排除源零残留且支持 URL（<span className="font-mono">?hide_src=</span>）分享复现。
            </p>
          </section>

          {/* Section 4: Within-Checkpoint Sibling-Anchored Multi-Effort */}
          <section>
            <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50 mb-2">
              4. 同族多档思考锚定估分（Sibling-Anchored Multi-Effort）
            </h3>
            <div className="p-3 rounded-md bg-zinc-50 dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 font-mono text-xs text-zinc-800 dark:text-zinc-200 space-y-1">
              <div>
                S_sib(v) = max(0, S_live(parent) + Δ_(v←p)) &nbsp;·&nbsp; SE_sib(v) = (1 − C_v) · se_base
              </div>
            </div>
            <p className="mt-2 text-xs text-zinc-600 dark:text-zinc-400">
              同一旗舰检查点（<span className="font-mono">checkpoint_id</span>）的{" "}
              <span className="font-mono">Low / Medium / High / xHigh</span> 思考档位常只测了 AA 或 ARC 等少量基准，直接单独估分易出现跨档倒挂。PrismRank v3 以同检查点主榜父档位（通常为{" "}
              <span className="font-mono">Max</span>）为锚，按共测源逆方差加权计算档位相对落差 <span className="font-mono">Δ</span>，既消除档位倒挂并保持拖动 5 桶滑块时的零漂移实时联动，又能在帕累托前沿直观揭示「降一档思考省 60–85% 实测费用、能力仅小降」的高性价比甜点。
            </p>
          </section>

          {/* Section 5: Per-Task Real Cost, Verbosity & Value Utility / Pareto */}
          <section>
            <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50 mb-2">
              5. 跨基准每任务实测成本、输出 Token 精炼度与帕累托前沿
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
