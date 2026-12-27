import React, { useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Diamond,
  ExternalLink,
  Info,
  X,
} from "lucide-react";
import type {
  BucketId,
  CatalogMeta,
  CostMode,
  MetricMeta,
  ModelEntry,
  RecomputedModelResult,
  ScoringConfig,
  SourceHealth,
  SourceId,
} from "../types/rankings";
import {
  BUCKET_COLORS,
  BUCKET_SHORT_LABELS,
  COST_MODE_LABELS,
  EFFORT_LABELS,
  TASK_COST_SOURCE_LABELS,
  TASK_COST_SOURCE_ORDER,
  TASK_TOKEN_SOURCE_LABELS,
  TASK_TOKEN_SOURCE_ORDER,
  formatContext,
  formatMetricCI,
  formatMetricRaw,
  formatPct,
  formatPrice,
  formatRelMult,
  formatScore,
  formatScoreSe,
  formatShortPrice,
  formatTaskCost,
  formatTaskTokens,
  formatTtft,
  getEstimationBadgeMeta,
  getVerbosityColorClass,
  resolveSafeMetricUrl,
} from "../lib/formatters";
import { ProviderIcon } from "./ProviderIcon";

interface DetailDrawerProps {
  model: ModelEntry | null;
  result: RecomputedModelResult | null;
  familyVariants: ModelEntry[];
  recomputedMap: Map<string, RecomputedModelResult>;
  catalog: CatalogMeta;
  sources: SourceHealth[];
  scoring: ScoringConfig;
  disabledSources?: SourceId[];
  costMode: CostMode;
  onCostModeChange?: (mode: CostMode) => void;
  isCompared: boolean;
  canCompareMore: boolean;
  onToggleCompare: (id: string) => void;
  onSelectVariant: (id: string) => void;
  onClose: () => void;
}

export const DetailDrawer: React.FC<DetailDrawerProps> = ({
  model,
  result,
  familyVariants,
  recomputedMap,
  catalog,
  sources,
  scoring,
  disabledSources = [],
  costMode,
  isCompared,
  canCompareMore,
  onToggleCompare,
  onSelectVariant,
  onClose,
}) => {
  const [idsOpen, setIdsOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [openBuckets, setOpenBuckets] = useState<Set<BucketId>>(
    () => new Set(scoring.bucket_order)
  );

  useEffect(() => {
    if (!model) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [model, onClose]);

  if (!model || !result) return null;

  const sourceMap = new Map(sources.map((s) => [s.id, s]));
  const bucketMetaMap = new Map(catalog.buckets.map((b) => [b.id, b]));

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // Ignore clipboard failures in restricted frames
    }
  };

  const toggleBucketAccordion = (bId: BucketId) => {
    setOpenBuckets((prev) => {
      const next = new Set(prev);
      if (next.has(bId)) next.delete(bId);
      else next.add(bId);
      return next;
    });
  };

  // Group all 21 catalog metrics by bucket_id
  const metricsByBucket = scoring.bucket_order.reduce((acc, bId) => {
    acc[bId] = Object.values(catalog.metrics).filter((m) => m.bucket_id === bId);
    return acc;
  }, {} as Record<BucketId, MetricMeta[]>);

  const obsMean = result.obs_weighted_mean ?? 0;
  const composite = result.composite_score ?? 0;
  const shrinkage = result.shrinkage_delta;
  const waterfallScaleMax = Math.max(100, obsMean * 1.05, composite * 1.05);
  const seStr = formatScoreSe(result.score_se, 2);
  const siblingAnchor = model.sibling_anchor;
  const parentVariant = siblingAnchor?.parent_id
    ? familyVariants.find((v) => v.eval_variant_id === siblingAnchor.parent_id) ?? null
    : null;
  const parentDisplayName = parentVariant?.display_name ?? siblingAnchor?.parent_id ?? null;
  const estBadge = getEstimationBadgeMeta(result, model, parentDisplayName ?? undefined);

  const tierLabel =
    result.tier === "main"
      ? `主榜 #${result.rank ?? "—"}`
      : result.estimation_method === "sibling_anchor"
        ? result.rank !== null
          ? `同族估算 #${result.rank}`
          : "同族估算档位"
        : result.is_preliminary
          ? result.rank !== null
            ? `初步评估 #${result.rank}`
            : "初步评估（预览）"
          : result.tier === "preview"
            ? "预览区（无排名）"
            : "归档资料库";

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end items-end sm:items-stretch bg-black/60 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="detail-drawer-title"
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-2xl h-[92vh] sm:h-full flex flex-col rounded-t-xl sm:rounded-none border-t sm:border-t-0 sm:border-l border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#09090B] shadow-2xl overflow-hidden"
      >
        {/* Top Sticky Drawer Header */}
        <div className="px-4 sm:px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#111114] shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <ProviderIcon
                  provider={model.provider}
                  familyId={model.family_id}
                  displayName={model.display_name}
                  providerLabel={model.provider_label}
                  size={22}
                />
                <h2
                  id="detail-drawer-title"
                  className="text-base sm:text-lg font-bold tracking-tight text-zinc-950 dark:text-zinc-50"
                >
                  {model.display_name}
                </h2>
                <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-zinc-200/80 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300">
                  {EFFORT_LABELS[model.effort] ?? model.effort}
                </span>
                {estBadge.kind === "preliminary" && (
                  <span
                    title={estBadge.tooltip}
                    className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-amber-500/14 text-amber-700 dark:text-amber-300 border border-amber-500/25"
                  >
                    初步评估 {seStr ?? ""}
                  </span>
                )}
                {estBadge.kind === "sibling_anchor" && (
                  <span
                    title={estBadge.tooltip}
                    className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-indigo-500/14 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25"
                  >
                    同族估算 {seStr ?? ""}
                  </span>
                )}
                {result.is_pareto && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium px-1.5 py-0.5 rounded bg-emerald-500/14 text-emerald-700 dark:text-emerald-400">
                    <Diamond className="w-2.5 h-2.5 fill-current" />
                    <span>帕累托前沿</span>
                  </span>
                )}
              </div>

              {/* Metadata line */}
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                <span className="font-medium text-zinc-700 dark:text-zinc-300">
                  {model.provider_label}
                </span>
                {model.is_reasoning && <span>· 推理模型</span>}
                {model.is_open_weights && <span className="text-emerald-600 dark:text-emerald-400">· 开源权重</span>}
                {model.is_domestic && <span className="text-sky-600 dark:text-sky-400">· 国产模型</span>}
                {model.release_date && (
                  <span className="font-mono tabular-nums">· 发布 {model.release_date}</span>
                )}
                {model.context_k && (
                  <span className="font-mono tabular-nums">· 上下文 {formatContext(model.context_k)}</span>
                )}
                {model.params_b && (
                  <span className="font-mono tabular-nums">
                    · 参数 {model.params_b}B
                    {model.active_params_b ? ` (激活 ${model.active_params_b}B)` : ""}
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={!isCompared && !canCompareMore}
                onClick={() => onToggleCompare(model.eval_variant_id)}
                className={`h-8 px-2.5 text-xs font-medium rounded-md border transition-colors cursor-pointer disabled:opacity-40 ${
                  isCompared
                    ? "border-sky-500 bg-sky-500 text-white"
                    : "border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#18181B] text-zinc-700 dark:text-zinc-300 hover:border-sky-500"
                }`}
              >
                {isCompared ? "已加入对比" : "+加入对比"}
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭详情抽屉"
                className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Collapsible 3-Tier Canonical IDs */}
          <div className="mt-2.5">
            <button
              type="button"
              onClick={() => setIdsOpen((v) => !v)}
              className="text-[11px] text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
            >
              {idsOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
              <span>三层溯源标识（family / checkpoint / eval_variant）</span>
            </button>

            {idsOpen && (
              <div className="mt-1.5 grid grid-cols-1 gap-1 p-2 rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-[11px] font-mono">
                {(
                  [
                    { label: "family_id", value: model.family_id },
                    { label: "checkpoint_id", value: model.checkpoint_id },
                    { label: "eval_variant_id", value: model.eval_variant_id },
                  ] as const
                ).map((item) => (
                  <div key={item.label} className="flex items-center justify-between gap-2">
                    <span className="text-zinc-400 dark:text-zinc-500 shrink-0">{item.label}:</span>
                    <span className="text-zinc-800 dark:text-zinc-200 truncate flex-1 text-right">
                      {item.value}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy(item.label, item.value)}
                      title={`复制 ${item.label}`}
                      className="p-1 rounded hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-500 cursor-pointer shrink-0"
                    >
                      {copiedKey === item.label ? (
                        <Check className="w-3 h-3 text-emerald-500" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Same-Family Variant Switcher */}
          {familyVariants.length > 1 && (
            <div className="mt-3 pt-2.5 border-t border-zinc-200/80 dark:border-zinc-800/80 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400 mr-1">
                同家族档位切换:
              </span>
              {familyVariants.map((v) => {
                const active = v.eval_variant_id === model.eval_variant_id;
                const vRes = recomputedMap.get(v.eval_variant_id);
                const isParentAnchor = siblingAnchor?.parent_id === v.eval_variant_id;
                const vCost = v.pricing.task_cost_usd;
                return (
                  <button
                    key={v.eval_variant_id}
                    type="button"
                    onClick={() => onSelectVariant(v.eval_variant_id)}
                    className={`px-2 py-1 rounded text-[11px] font-mono transition-colors cursor-pointer flex items-center gap-1.5 ${
                      active
                        ? "bg-sky-500 text-white font-semibold"
                        : "bg-zinc-200/70 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-300/70 dark:hover:bg-zinc-700"
                    }`}
                  >
                    <span>{EFFORT_LABELS[v.effort] ?? v.effort}</span>
                    {vRes && (
                      <span className={active ? "text-sky-100" : "text-zinc-400"}>
                        {formatScore(vRes.composite_score, 1)}
                      </span>
                    )}
                    {vCost !== null && vCost !== undefined && (
                      <span className={`text-[10px] ${active ? "text-sky-100/90" : "text-zinc-500"}`}>
                        {formatTaskCost(vCost)}
                      </span>
                    )}
                    {isParentAnchor && !active && (
                      <span className="font-sans text-[10px] text-emerald-600 dark:text-emerald-400">
                        锚点
                      </span>
                    )}
                    {!isParentAnchor && vRes?.estimation_method === "sibling_anchor" && !active && (
                      <span className="font-sans text-[10px] text-indigo-600 dark:text-indigo-400">
                        估算
                      </span>
                    )}
                    {vRes?.tier === "preview" &&
                      vRes?.estimation_method !== "sibling_anchor" &&
                      !active && (
                        <span className="font-sans text-[10px] text-amber-600 dark:text-amber-400">
                          初步
                        </span>
                      )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Scrollable Body */}
        <div className="overflow-y-auto flex-1 p-4 sm:p-5 space-y-6">
          {/* Sibling-Anchored Multi-Effort Banner */}
          {result.estimation_method === "sibling_anchor" && siblingAnchor && (
            <div className="px-3.5 py-2.5 rounded-lg border border-indigo-500/30 bg-indigo-500/8 text-xs text-indigo-800 dark:text-indigo-200 flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="font-medium">
                  同族锚定推算 · 基于{" "}
                  <button
                    type="button"
                    onClick={() => onSelectVariant(siblingAnchor.parent_id)}
                    className="underline decoration-indigo-400/70 underline-offset-2 font-semibold hover:text-indigo-600 dark:hover:text-white cursor-pointer"
                  >
                    {parentDisplayName}
                  </button>{" "}
                  锚定计算
                </div>
                <div className="font-mono text-[11px] text-indigo-700/90 dark:text-indigo-300/90">
                  Δ {siblingAnchor.delta >= 0 ? "+" : ""}
                  {siblingAnchor.delta.toFixed(2)} 分 · {siblingAnchor.n_sources} 个共测源
                  {seStr ? ` · 不确定度 ${seStr}` : ""}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onSelectVariant(siblingAnchor.parent_id)}
                className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-indigo-500/40 bg-indigo-500/12 hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 transition-colors cursor-pointer shrink-0"
              >
                跳转父档位 →
              </button>
            </div>
          )}

          {/* 4-Card KPI Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {/* KPI 1: Score / ±SE / Method / Tier */}
            <div className="p-3 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-[#111114]">
              <div className="flex items-center justify-between gap-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                <span>综合分</span>
                <span
                  title={estBadge.tooltip}
                  className={`text-[10px] font-medium px-1 py-0.2 rounded ${
                    estBadge.kind === "preliminary"
                      ? "bg-amber-500/14 text-amber-700 dark:text-amber-300"
                      : estBadge.kind === "sibling_anchor"
                        ? "bg-indigo-500/14 text-indigo-700 dark:text-indigo-300"
                        : estBadge.kind === "main_eb"
                          ? "bg-sky-500/12 text-sky-700 dark:text-sky-300"
                          : "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                  }`}
                >
                  {estBadge.shortLabel}
                </span>
              </div>
              <div className="mt-1 flex items-baseline gap-1.5 font-mono tabular-nums">
                <span className="text-xl font-bold text-zinc-950 dark:text-zinc-50">
                  {formatScore(result.composite_score, 2)}
                </span>
                {seStr && (
                  <span className="text-xs font-normal text-zinc-500 dark:text-zinc-400">
                    {seStr}
                  </span>
                )}
              </div>
              <div className="mt-1 text-[11px] font-mono tabular-nums text-sky-600 dark:text-sky-400">
                {tierLabel}
              </div>
              {result.composite_score !== null &&
                typeof result.score_se === "number" &&
                Number.isFinite(result.score_se) &&
                result.score_se > 0.05 && (
                  <div
                    title="基于 Formula F2 校准标准误计算的约 90% 置信区间（±1.645·SE）"
                    className="mt-0.5 text-[10px] font-mono tabular-nums text-zinc-400 dark:text-zinc-500"
                  >
                    90%区间 {Math.max(0, result.composite_score - 1.645 * result.score_se).toFixed(1)}–
                    {(result.composite_score + 1.645 * result.score_se).toFixed(1)}
                  </div>
                )}
            </div>

            {/* KPI 2: Coverage / Buckets / Alpha */}
            <div className="p-3 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-[#111114]">
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">加权覆盖率</div>
              <div className="mt-1 font-mono tabular-nums text-xl font-bold text-zinc-950 dark:text-zinc-50">
                {formatPct(result.coverage, 1)}
              </div>
              <div className="mt-1 text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                {result.covered_buckets}/5 桶 · α={result.shrinkage_alpha.toFixed(2)}
              </div>
            </div>

            {/* KPI 3: Per-Task Real Cost & Output Tokens (with unit price fallback) */}
            <div className="p-3 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-[#111114]">
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                每任务实测成本 &amp; Token
              </div>
              {(() => {
                const p = model.pricing;
                const isFree = p.is_free_tier || p.blended_3to1 === 0;
                const hasTaskCost = p.task_cost_usd !== null && p.task_cost_usd !== undefined;
                const hasTokens = p.out_tokens_k !== null && p.out_tokens_k !== undefined;
                const hasUnit = p.blended_3to1 !== null && p.blended_3to1 !== undefined;

                if (hasTaskCost) {
                  return (
                    <>
                      <div className="mt-1 font-mono tabular-nums text-xl font-bold text-zinc-950 dark:text-zinc-50">
                        {formatTaskCost(p.task_cost_usd)}
                        <span className="text-[11px] font-normal text-zinc-400 ml-0.5">/任务</span>
                      </div>
                      <div className="mt-1 text-[10px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400 space-y-0.5">
                        {hasTokens ? (
                          <div className={getVerbosityColorClass(p.verbosity_rel)}>
                            {formatTaskTokens(p.out_tokens_k)} tok
                            {p.verbosity_rel !== null && p.verbosity_rel !== undefined && (
                              <span className="ml-1 opacity-85">
                                ({formatRelMult(p.verbosity_rel)} 中位)
                              </span>
                            )}
                          </div>
                        ) : p.task_cost_rel !== null && p.task_cost_rel !== undefined ? (
                          <div>相对中位 {formatRelMult(p.task_cost_rel)}</div>
                        ) : null}
                        {isFree ? (
                          <div className="text-emerald-600 dark:text-emerald-400">3:1 单价 免费</div>
                        ) : hasUnit ? (
                          <div className="text-zinc-400 dark:text-zinc-500">
                            3:1 单价 ${formatShortPrice(p.blended_3to1)}/M
                            {p.input !== null && p.output !== null && (
                              <> (入${formatShortPrice(p.input)}/出${formatShortPrice(p.output)})</>
                            )}
                          </div>
                        ) : null}
                      </div>
                    </>
                  );
                }

                // Fallback when task_cost_usd is null
                return (
                  <>
                    <div className="mt-1 font-mono tabular-nums text-xl font-bold text-zinc-950 dark:text-zinc-50">
                      {isFree ? (
                        <span className="text-emerald-600 dark:text-emerald-400 font-sans text-lg">
                          免费
                        </span>
                      ) : hasUnit ? (
                        <>
                          {formatPrice(p.blended_3to1)}
                          <span className="text-[11px] font-normal text-zinc-400 ml-0.5">/M</span>
                        </>
                      ) : (
                        "—"
                      )}
                    </div>
                    <div className="mt-1 text-[10px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400 space-y-0.5">
                      {p.input !== null && p.output !== null && (
                        <div>
                          入 {formatPrice(p.input)} · 出 {formatPrice(p.output)}
                        </div>
                      )}
                      {hasTokens ? (
                        <div className={getVerbosityColorClass(p.verbosity_rel)}>
                          {formatTaskTokens(p.out_tokens_k)} tok
                        </div>
                      ) : (
                        <div className="text-zinc-400 dark:text-zinc-500">暂无实测任务成本</div>
                      )}
                    </div>
                  </>
                );
              })()}
            </div>

            {/* KPI 4: Speed & TTFT */}
            <div className="p-3 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-[#111114]">
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">吞吐与首字延迟</div>
              <div className="mt-1 font-mono tabular-nums text-lg font-bold text-zinc-950 dark:text-zinc-50">
                {model.perf.tok_s !== null ? `${model.perf.tok_s.toFixed(1)}` : "—"}
                {model.perf.tok_s !== null && (
                  <span className="text-[11px] font-normal text-zinc-400 ml-1">tok/s</span>
                )}
              </div>
              <div
                className="mt-1 text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400"
                title={`当前性价比口径：${COST_MODE_LABELS[costMode].label}`}
              >
                TTFT {formatTtft(model.perf.ttft_s)}
                {result.value_utility !== null && ` · U ${result.value_utility.toFixed(1)}`}
              </div>
            </div>
          </div>

          {/* Mathematically Closed Waterfall Chart */}
          <section className="p-4 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/40 dark:bg-[#111114]">
            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
              <div>
                <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  数学闭合得分瀑布图
                </h3>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  {result.estimation_method === "sibling_anchor"
                    ? "5 桶观测参考 → 同族父档位锚定 Δ 校准 → 最终估分"
                    : result.estimation_method === "eb_blend"
                      ? "5 桶观测加权贡献 → Empirical Bayes 跨源补齐 → 最终综合分"
                      : "5 桶观测加权贡献 → 缺测保守 P35 收缩（全覆盖为 0） → 最终综合分"}
                </p>
              </div>
              <div className="font-mono tabular-nums text-xs text-zinc-600 dark:text-zinc-300">
                {formatScore(obsMean, 2)}{" "}
                <span
                  className={
                    shrinkage < -1e-6
                      ? "text-rose-500"
                      : shrinkage > 1e-6
                        ? "text-sky-500"
                        : "text-emerald-500"
                  }
                >
                  {shrinkage < -1e-6
                    ? `− ${Math.abs(shrinkage).toFixed(2)}`
                    : `+ ${shrinkage.toFixed(2)}`}
                </span>{" "}
                ={" "}
                <strong className="text-zinc-950 dark:text-zinc-50">
                  {formatScore(composite, 2)}
                </strong>
              </div>
            </div>

            {/* Visual Stacked Bar for obs_weighted_mean */}
            <div className="space-y-3">
              {/* Row 1: Stacked 5-bucket observed mean */}
              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="text-zinc-600 dark:text-zinc-400 font-medium">
                    1. 观测加权均分（obs_weighted_mean）
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-zinc-900 dark:text-zinc-100">
                    {formatScore(obsMean, 2)}
                  </span>
                </div>
                <div className="w-full h-5 rounded bg-zinc-200/70 dark:bg-zinc-800/80 overflow-hidden flex">
                  {result.waterfall.map((w) => {
                    const widthPct = (w.obs_contribution / waterfallScaleMax) * 100;
                    if (widthPct <= 0) return null;
                    return (
                      <div
                        key={w.bucket_id}
                        style={{
                          width: `${widthPct}%`,
                          backgroundColor: BUCKET_COLORS[w.bucket_id],
                        }}
                        title={`${BUCKET_SHORT_LABELS[w.bucket_id]}: 桶分 ${formatScore(
                          w.bucket_score,
                          2
                        )} × 有效权重 ${formatPct(w.effective_weight, 1)} = +${w.obs_contribution.toFixed(
                          2
                        )}`}
                        className="h-full border-r border-white/20 dark:border-black/20 last:border-r-0 flex items-center justify-center text-[10px] font-mono text-white font-medium overflow-hidden"
                      >
                        {widthPct > 8 ? w.obs_contribution.toFixed(1) : ""}
                      </div>
                    );
                  })}
                </div>

                {/* Bucket breakdown legend grid */}
                <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {result.waterfall.map((w) => (
                    <div
                      key={w.bucket_id}
                      className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-white dark:bg-[#18181B] border border-zinc-200/70 dark:border-zinc-800 text-[11px]"
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: BUCKET_COLORS[w.bucket_id] }}
                        />
                        <span className="text-zinc-700 dark:text-zinc-300 truncate">
                          {BUCKET_SHORT_LABELS[w.bucket_id]}
                        </span>
                        <span className="font-mono tabular-nums text-[10px] text-zinc-400">
                          ({formatPct(w.effective_weight, 1)})
                        </span>
                      </span>
                      <span className="font-mono tabular-nums shrink-0 text-zinc-900 dark:text-zinc-100">
                        {w.bucket_score !== null ? (
                          <>
                            <span className="text-zinc-400 mr-1">{w.bucket_score.toFixed(1)} →</span>
                            <span className="font-semibold">+{w.obs_contribution.toFixed(2)}</span>
                          </>
                        ) : (
                          <span className="text-zinc-400">缺测</span>
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Row 2: EB Blend / Sibling Anchor / Conservative P35 Adjustment */}
              <div className="pt-2 border-t border-zinc-200/70 dark:border-zinc-800/80">
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="text-zinc-600 dark:text-zinc-400 font-medium">
                    {result.estimation_method === "sibling_anchor" && siblingAnchor ? (
                      <>
                        2. 同族锚定校准项（父档位 + Δ{" "}
                        <span className="font-mono">
                          {siblingAnchor.delta >= 0 ? "+" : ""}
                          {siblingAnchor.delta.toFixed(2)}
                        </span>
                        ）
                      </>
                    ) : result.estimation_method === "eb_blend" ? (
                      <>
                        2. Empirical Bayes 跨源补齐项（θ_EB ={" "}
                        <span className="font-mono">
                          {model.eb_theta !== null && model.eb_theta !== undefined
                            ? model.eb_theta.toFixed(2)
                            : "—"}
                        </span>
                        , 缺测权重 α ={" "}
                        <span className="font-mono">{result.shrinkage_alpha.toFixed(2)}</span>）
                      </>
                    ) : (
                      <>
                        2. 保守 P35 收缩项（P35 ={" "}
                        <span className="font-mono">{result.prior_p35.toFixed(2)}</span>, α ={" "}
                        <span className="font-mono">{result.shrinkage_alpha.toFixed(2)}</span>）
                      </>
                    )}
                  </span>
                  <span
                    className={`font-mono tabular-nums font-semibold ${
                      shrinkage < -1e-6
                        ? "text-rose-600 dark:text-rose-400"
                        : shrinkage > 1e-6
                          ? "text-sky-600 dark:text-sky-400"
                          : "text-emerald-600 dark:text-emerald-400"
                    }`}
                  >
                    {shrinkage > 1e-6 ? `+${shrinkage.toFixed(2)}` : shrinkage < -1e-6 ? shrinkage.toFixed(2) : "0.00"}
                  </span>
                </div>

                {Math.abs(shrinkage) < 1e-6 ? (
                  <div className="px-2.5 py-1.5 rounded bg-emerald-500/8 border border-emerald-500/20 text-[11px] text-emerald-700 dark:text-emerald-400">
                    {result.coverage >= 0.999
                      ? "全量核心基准已实测覆盖（C = 100%），无需跨源补齐或收缩（不确定度 ±0.00）"
                      : result.estimation_method === "eb_blend"
                        ? "观测均分与 Empirical Bayes 跨源后验 θ_EB 基本一致（Δ = 0.00）"
                        : result.estimation_method === "sibling_anchor"
                          ? "观测均分与同族父档位锚定估分基本一致（Δ = 0.00）"
                          : "低于 P35 · 保守收缩未沾光（μ₀ = min(P35, 观测均分) = 观测均分，缺失基准不会拉高分数）"}
                  </div>
                ) : (
                  <div className="relative w-full h-4 rounded bg-zinc-200/70 dark:bg-zinc-800/80 overflow-hidden">
                    <div
                      className={`absolute top-0 bottom-0 rounded ${
                        shrinkage < 0 ? "bg-rose-500/85" : "bg-sky-500/85"
                      }`}
                      style={{
                        left: `${(Math.min(obsMean, composite) / waterfallScaleMax) * 100}%`,
                        width: `${Math.max(0.8, (Math.abs(shrinkage) / waterfallScaleMax) * 100)}%`,
                      }}
                    />
                  </div>
                )}
              </div>

              {/* Row 3: Final Composite Score */}
              <div className="pt-2 border-t border-zinc-200/70 dark:border-zinc-800/80">
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="text-zinc-900 dark:text-zinc-100 font-semibold">
                    3. 最终综合分（composite_score）
                  </span>
                  <span className="font-mono tabular-nums font-bold text-sm text-sky-600 dark:text-sky-400">
                    {formatScore(composite, 2)}
                  </span>
                </div>
                <div className="w-full h-4 rounded bg-zinc-200/70 dark:bg-zinc-800/80 overflow-hidden">
                  <div
                    className="h-full rounded bg-sky-500"
                    style={{ width: `${(composite / waterfallScaleMax) * 100}%` }}
                  />
                </div>
              </div>
            </div>
          </section>

          {/* Real Per-Task Cost & Output Token Breakdown */}
          {(() => {
            const p = model.pricing;
            const costEntries = TASK_COST_SOURCE_ORDER.map((k) => {
              const val = p.task_costs?.[k];
              if (typeof val !== "number" || !Number.isFinite(val)) return null;
              const med = scoring.value_utility.task_cost_medians?.[k];
              const rel = med && med > 0 ? val / med : null;
              return { key: k, label: TASK_COST_SOURCE_LABELS[k], val, rel };
            }).filter(
              (x): x is { key: (typeof TASK_COST_SOURCE_ORDER)[number]; label: string; val: number; rel: number | null } =>
                x !== null
            );

            const tokenEntries = TASK_TOKEN_SOURCE_ORDER.map((k) => {
              const val = p.task_tokens_k?.[k];
              if (typeof val !== "number" || !Number.isFinite(val)) return null;
              const med = scoring.value_utility.task_tokens_medians_k?.[k];
              const rel = med && med > 0 ? val / med : null;
              return { key: k, label: TASK_TOKEN_SOURCE_LABELS[k], val, rel };
            }).filter(
              (x): x is { key: (typeof TASK_TOKEN_SOURCE_ORDER)[number]; label: string; val: number; rel: number | null } =>
                x !== null
            );

            if (costEntries.length === 0 && tokenEntries.length === 0) return null;

            return (
              <section className="p-4 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/40 dark:bg-[#111114] space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                      真实任务成本与 Token 消耗拆解
                    </h3>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      各公开基准实测单题/单任务花费与输出量，右侧倍率相对主榜中位数计算
                    </p>
                  </div>
                  {p.task_cost_basis === "secondary" && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/12 text-amber-700 dark:text-amber-300 font-medium">
                      次级基准估算
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Column 1: Per-Task USD */}
                  <div className="p-3 rounded-md border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-[#18181B] space-y-2">
                    <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-zinc-200/70 dark:border-zinc-800/80">
                      <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                        分基准实测美元成本
                      </span>
                      {p.task_cost_usd !== null && p.task_cost_usd !== undefined && (
                        <span className="font-mono tabular-nums text-xs font-semibold text-sky-600 dark:text-sky-400">
                          {formatTaskCost(p.task_cost_usd)}/任务
                          {p.task_cost_rel !== null && p.task_cost_rel !== undefined && (
                            <span className="ml-1 text-[10px] font-normal text-zinc-400">
                              ({formatRelMult(p.task_cost_rel)})
                            </span>
                          )}
                        </span>
                      )}
                    </div>
                    {costEntries.length > 0 ? (
                      <div className="space-y-1.5">
                        {costEntries.map((item) => {
                          const relClass =
                            item.rel !== null && item.rel <= 0.65
                              ? "text-emerald-600 dark:text-emerald-400"
                              : item.rel !== null && item.rel >= 2.0
                                ? "text-amber-600 dark:text-amber-400"
                                : "text-zinc-400 dark:text-zinc-500";
                          return (
                            <div
                              key={item.key}
                              className="flex items-center justify-between gap-2 text-[11px]"
                            >
                              <span className="text-zinc-600 dark:text-zinc-400 truncate">
                                {item.label}
                              </span>
                              <span className="font-mono tabular-nums shrink-0 flex items-baseline gap-2">
                                <span className="font-medium text-zinc-900 dark:text-zinc-100">
                                  {formatTaskCost(item.val)}
                                </span>
                                {item.rel !== null && (
                                  <span className={`text-[10px] w-10 text-right ${relClass}`}>
                                    {formatRelMult(item.rel)}
                                  </span>
                                )}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="text-[11px] text-zinc-400 dark:text-zinc-500 py-1">
                        暂无分基准实测美元记录
                      </div>
                    )}
                  </div>

                  {/* Column 2: Output Tokens */}
                  <div className="p-3 rounded-md border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-[#18181B] space-y-2">
                    <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-zinc-200/70 dark:border-zinc-800/80">
                      <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                        分基准输出 Token 消耗
                      </span>
                      {p.out_tokens_k !== null && p.out_tokens_k !== undefined && (
                        <span
                          className={`font-mono tabular-nums text-xs font-semibold ${getVerbosityColorClass(
                            p.verbosity_rel
                          )}`}
                        >
                          {formatTaskTokens(p.out_tokens_k)} tok
                          {p.verbosity_rel !== null && p.verbosity_rel !== undefined && (
                            <span className="ml-1 text-[10px] font-normal opacity-85">
                              ({formatRelMult(p.verbosity_rel)})
                            </span>
                          )}
                        </span>
                      )}
                    </div>
                    {tokenEntries.length > 0 ? (
                      <div className="space-y-1.5">
                        {tokenEntries.map((item) => (
                          <div
                            key={item.key}
                            className="flex items-center justify-between gap-2 text-[11px]"
                          >
                            <span className="text-zinc-600 dark:text-zinc-400 truncate">
                              {item.label}
                            </span>
                            <span className="font-mono tabular-nums shrink-0 flex items-baseline gap-2">
                              <span className="font-medium text-zinc-900 dark:text-zinc-100">
                                {formatTaskTokens(item.val)}
                              </span>
                              {item.rel !== null && (
                                <span
                                  className={`text-[10px] w-10 text-right ${getVerbosityColorClass(
                                    item.rel
                                  )}`}
                                >
                                  {formatRelMult(item.rel)}
                                </span>
                              )}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-[11px] text-zinc-400 dark:text-zinc-500 py-1">
                        暂无分基准实测 Token 记录
                      </div>
                    )}
                  </div>
                </div>
              </section>
            );
          })()}

          {/* 21 Atomic Metrics Provenance Accordion */}
          {(() => {
            const disabledSourceSet = new Set<SourceId>(disabledSources);
            const activeMetricCount = Object.values(catalog.metrics).filter(
              (mMeta) => !disabledSourceSet.has(mMeta.source_id)
            ).length;
            const activeObservedCount = (Object.keys(model.metrics) as Array<keyof typeof model.metrics>).filter(
              (mid) => {
                const mMeta = catalog.metrics[mid];
                return mMeta && !disabledSourceSet.has(mMeta.source_id);
              }
            ).length;

            return (
              <section className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                      21 项原子指标完整溯源
                    </h3>
                    {disabledSources.length > 0 && (
                      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-500/12 text-amber-700 dark:text-amber-300 border border-amber-500/25">
                        已排除 {disabledSources.length} 个数据源
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                    {disabledSources.length > 0
                      ? `启用收录 ${activeObservedCount} / ${activeMetricCount}（总 ${Object.keys(model.metrics).length}/${Object.keys(catalog.metrics).length}）`
                      : `已收录 ${Object.keys(model.metrics).length} / ${Object.keys(catalog.metrics).length}`}
                  </span>
                </div>

                {scoring.bucket_order.map((bId) => {
                  const bMeta = bucketMetaMap.get(bId);
                  const bScore = model.buckets[bId];
                  const list = metricsByBucket[bId] ?? [];
                  const enabledListCount = list.filter(
                    (mMeta) => !disabledSourceSet.has(mMeta.source_id)
                  ).length;
                  const isOpen = openBuckets.has(bId);

                  return (
                    <div
                      key={bId}
                      className="rounded-lg border border-zinc-200 dark:border-zinc-800 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => toggleBucketAccordion(bId)}
                        className="w-full px-3.5 py-2.5 bg-zinc-50/80 dark:bg-[#111114] flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-zinc-100/70 dark:hover:bg-[#18181B] transition-colors"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {isOpen ? (
                            <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                          )}
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: BUCKET_COLORS[bId] }}
                          />
                          <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                            {bMeta?.label_zh ?? BUCKET_SHORT_LABELS[bId]}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-zinc-400">
                            ({bScore.n}/{enabledListCount} 项 · 桶覆盖 {formatPct(bScore.coverage, 0)})
                          </span>
                        </div>
                        <span className="font-mono tabular-nums text-xs font-bold text-zinc-900 dark:text-zinc-100 shrink-0">
                          {bScore.score !== null ? bScore.score.toFixed(2) : "—"}
                        </span>
                      </button>

                      {isOpen && (
                        <div className="divide-y divide-zinc-200/70 dark:divide-zinc-800/70 bg-white dark:bg-[#09090B]">
                          {list.map((mMeta) => {
                            const obs = model.metrics[mMeta.id];
                            const isSourceDisabled = disabledSourceSet.has(mMeta.source_id);
                            const src = sourceMap.get(mMeta.source_id);
                            const linkUrl = resolveSafeMetricUrl(obs?.ref, src);
                            const ciStr = obs ? formatMetricCI(obs.ci, obs.raw, mMeta.unit) : null;
                            const anchorTip =
                              mMeta.scaling_mode === "dual_anchor" &&
                              mMeta.anchor_40 !== null &&
                              mMeta.anchor_85 !== null
                                ? `40/85 双锚点线性缩放：anchor_40=${mMeta.anchor_40}, anchor_85=${mMeta.anchor_85}`
                                : "Robust Z 稳健标准化回退";

                            return (
                              <div
                                key={mMeta.id}
                                className={`px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs ${
                                  isSourceDisabled
                                    ? "opacity-50 bg-amber-500/4 dark:bg-amber-500/5"
                                    : obs
                                      ? ""
                                      : "opacity-55 bg-zinc-50/40 dark:bg-zinc-950/30"
                                }`}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span
                                      className={`font-medium text-zinc-900 dark:text-zinc-100 ${
                                        isSourceDisabled ? "line-through" : ""
                                      }`}
                                    >
                                      {mMeta.label_zh}
                                    </span>
                                    <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
                                      {mMeta.label_en}
                                    </span>
                                    {isSourceDisabled && (
                                      <span className="text-[10px] px-1 py-0.2 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-medium">
                                        已排除
                                      </span>
                                    )}
                                    {mMeta.role === "core" ? (
                                      <span className="text-[10px] px-1 py-0.2 rounded bg-sky-500/10 text-sky-700 dark:text-sky-400">
                                        core
                                      </span>
                                    ) : (
                                      <span className="text-[10px] px-1 py-0.2 rounded bg-zinc-200/70 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400">
                                        optional
                                      </span>
                                    )}
                                    {mMeta.is_composite_source && (
                                      <span
                                        title={mMeta.overlap_note || "复合来源指标，受权重上限约束防重计"}
                                        className="inline-flex items-center gap-0.5 text-[10px] px-1 py-0.2 rounded bg-amber-500/10 text-amber-700 dark:text-amber-400 cursor-help"
                                      >
                                        <span>复合源</span>
                                        <Info className="w-2.5 h-2.5" />
                                      </span>
                                    )}
                                  </div>
                                  <div className="mt-0.5 flex items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                                    <span>{src?.name ?? mMeta.source_id}</span>
                                    {!obs && mMeta.role === "optional" && !isSourceDisabled && (
                                      <span className="text-zinc-400 dark:text-zinc-500">
                                        · 不扣覆盖率
                                      </span>
                                    )}
                                    {linkUrl && (
                                      <a
                                        href={linkUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-0.5 text-sky-600 dark:text-sky-400 hover:underline"
                                      >
                                        <span>来源</span>
                                        <ExternalLink className="w-2.5 h-2.5" />
                                      </a>
                                    )}
                                  </div>
                                </div>

                                {obs ? (
                                  <div className="text-right font-mono tabular-nums shrink-0">
                                    <div className="flex items-baseline justify-end gap-2">
                                      <span className="text-zinc-600 dark:text-zinc-300">
                                        {formatMetricRaw(obs.raw, mMeta.unit)}
                                        {ciStr && (
                                          <span className="text-[10px] text-zinc-400 ml-0.5">
                                            {ciStr}
                                          </span>
                                        )}
                                      </span>
                                      <span
                                        title={anchorTip}
                                        className={`font-semibold text-zinc-950 dark:text-zinc-50 underline decoration-dotted decoration-zinc-400 cursor-help ${
                                          isSourceDisabled ? "line-through opacity-75" : ""
                                        }`}
                                      >
                                        {obs.scaled.toFixed(1)}
                                      </span>
                                    </div>
                                    <div className="text-[10px] text-zinc-400 dark:text-zinc-500">
                                      {isSourceDisabled
                                        ? "已排除 · 权重 0.0%"
                                        : `桶内权重 ${(obs.w * 100).toFixed(1)}%`}
                                    </div>
                                  </div>
                                ) : (
                                  <div className="text-right text-[11px] text-zinc-400 dark:text-zinc-500 shrink-0">
                                    {isSourceDisabled ? "已排除" : "未收录"}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </section>
            );
          })()}
        </div>
      </aside>
    </div>
  );
};
