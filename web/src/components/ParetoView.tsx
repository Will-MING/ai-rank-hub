import React, { useMemo, useState } from "react";
import {
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts";
import { Diamond, Layers, Sparkles } from "lucide-react";
import type {
  CostMode,
  EstimationMethod,
  ModelEntry,
  RecomputedModelResult,
  ScoringConfig,
  WeightVector,
} from "../types/rankings";
import {
  COST_MODE_LABELS,
  EFFORT_LABELS,
  formatPct,
  formatPrice,
  formatRelMult,
  formatScore,
  formatScoreSe,
  formatTaskCost,
  formatTaskTokens,
  getProviderColor,
  getVerbosityColorClass,
} from "../lib/formatters";
import { extractCostMetric, recomputeAll } from "../lib/scoring";
import { ProviderIcon } from "./ProviderIcon";

interface ParetoViewProps {
  models: ModelEntry[];
  recomputedMap: Map<string, RecomputedModelResult>;
  rawWeights: WeightVector;
  scoring: ScoringConfig;
  costMode: CostMode;
  onCostModeChange: (mode: CostMode) => void;
  includePreliminary: boolean;
  onTogglePreliminary: () => void;
  theme: "dark" | "light";
  onSelectDetail: (id: string) => void;
}

type ColorMode = "category" | "provider";

interface ScatterPoint {
  id: string;
  checkpointId: string;
  familyId: string;
  name: string;
  provider: string;
  providerLabel: string;
  effort: string;
  tier: "main" | "preview" | "library";
  estimationMethod: EstimationMethod;
  isPreliminary: boolean;
  scoreSe: number | null;
  siblingParentName: string | null;
  siblingDelta: number | null;
  xValue: number;
  rawX: number;
  taskCostUsd: number | null;
  taskCostRel: number | null;
  outTokensK: number | null;
  verbosityRel: number | null;
  unitPrice: number | null;
  yScore: number;
  coverage: number;
  valueUtility: number | null;
  isPareto: boolean;
  isFreeTier: boolean;
  isOpen: boolean;
  isDomestic: boolean;
  color: string;
}

const CATEGORY_COLORS = {
  closed_global: "#0EA5E9",
  open_weights: "#10B981",
  domestic: "#F59E0B",
};

function getCategoryColor(m: ModelEntry): string {
  if (m.is_domestic) return CATEGORY_COLORS.domestic;
  if (m.is_open_weights) return CATEGORY_COLORS.open_weights;
  return CATEGORY_COLORS.closed_global;
}

const StarShape: React.FC<{ cx?: number; cy?: number; fill?: string; onClick?: () => void }> = ({
  cx = 0,
  cy = 0,
  fill = "#10B981",
  onClick,
}) => {
  const outerR = 7;
  const innerR = 3.2;
  const points: string[] = [];
  for (let i = 0; i < 10; i++) {
    const angle = (Math.PI / 5) * i - Math.PI / 2;
    const r = i % 2 === 0 ? outerR : innerR;
    points.push(`${cx + Math.cos(angle) * r},${cy + Math.sin(angle) * r}`);
  }
  return (
    <polygon
      points={points.join(" ")}
      fill="none"
      stroke={fill}
      strokeWidth={1.8}
      className="cursor-pointer"
      onClick={onClick}
    />
  );
};

const DotShape: React.FC<{
  cx?: number;
  cy?: number;
  payload?: ScatterPoint;
  onSelect: (id: string) => void;
}> = ({ cx = 0, cy = 0, payload, onSelect }) => {
  if (!payload) return null;

  if (payload.isFreeTier) {
    return (
      <StarShape
        cx={cx}
        cy={cy}
        fill="#10B981"
        onClick={() => onSelect(payload.id)}
      />
    );
  }

  const isSibling = payload.estimationMethod === "sibling_anchor";
  const isPrelim = payload.isPreliminary && !isSibling;
  const r = payload.isPareto ? 6.4 : isSibling ? 4.4 : isPrelim ? 4.8 : 5.2;

  if (isSibling) {
    // Crisp hollow diamond for sibling-anchored multi-effort variants
    const d = payload.isPareto ? 6.2 : 4.9;
    const pts = `${cx},${cy - d} ${cx + d},${cy} ${cx},${cy + d} ${cx - d},${cy}`;
    return (
      <g onClick={() => onSelect(payload.id)} className="cursor-pointer">
        {payload.isPareto && (
          <circle
            cx={cx}
            cy={cy}
            r={d + 3.2}
            fill="none"
            stroke="#10B981"
            strokeWidth={1.5}
            strokeOpacity={0.75}
          />
        )}
        <polygon
          points={pts}
          fill={payload.color}
          fillOpacity={0.2}
          stroke={payload.isPareto ? "#10B981" : payload.color}
          strokeWidth={1.8}
        />
      </g>
    );
  }

  return (
    <g
      onClick={() => onSelect(payload.id)}
      className="cursor-pointer"
    >
      {payload.isPareto && (
        <circle
          cx={cx}
          cy={cy}
          r={r + 3}
          fill="none"
          stroke="#10B981"
          strokeWidth={1.5}
          strokeOpacity={0.75}
        />
      )}
      <circle
        cx={cx}
        cy={cy}
        r={r}
        fill={payload.color}
        fillOpacity={isPrelim ? 0.25 : 0.88}
        stroke={payload.isPareto ? "#10B981" : isPrelim ? "#F59E0B" : payload.color}
        strokeWidth={isPrelim ? 1.8 : 1.5}
        strokeDasharray={isPrelim ? "2.5 1.5" : undefined}
      />
    </g>
  );
};

export const ParetoView: React.FC<ParetoViewProps> = ({
  models,
  rawWeights,
  scoring,
  costMode,
  onCostModeChange,
  includePreliminary,
  onTogglePreliminary,
  theme,
  onSelectDetail,
}) => {
  const [colorMode, setColorMode] = useState<ColorMode>("category");
  const [showMultiEffort, setShowMultiEffort] = useState(true);

  const paretoRecomputedMap = useMemo(
    () =>
      recomputeAll(models, rawWeights, scoring, costMode, {
        includePreliminary,
        includeSiblingEfforts: showMultiEffort,
      }),
    [models, rawWeights, scoring, costMode, includePreliminary, showMultiEffort]
  );

  const {
    commercialPoints,
    freePoints,
    paretoLine,
    effortLadders,
    prelimCount,
    siblingCount,
    unpricedCount,
    yDomain,
    xDomain,
    providers,
  } = useMemo(() => {
    const modelNameMap = new Map(models.map((m) => [m.eval_variant_id, m.display_name]));
    const commercial: ScatterPoint[] = [];
    const free: ScatterPoint[] = [];
    let unpriced = 0;
    let prelimAvail = 0;
    let siblingAvail = 0;

    for (const m of models) {
      const res = paretoRecomputedMap.get(m.eval_variant_id);
      if (!res || res.composite_score === null) continue;
      const isSibling = res.estimation_method === "sibling_anchor";
      const isStandalonePrelim = Boolean(res.is_preliminary) && !isSibling;

      if (isStandalonePrelim) prelimAvail += 1;
      if (isSibling) siblingAvail += 1;

      const included =
        res.tier === "main" ||
        (includePreliminary && isStandalonePrelim) ||
        (showMultiEffort && isSibling);
      if (!included) continue;

      const { value: rawX, floor } = extractCostMetric(m, costMode, scoring.value_utility);
      if (rawX === null) {
        unpriced += 1;
        continue;
      }

      const isFree =
        costMode !== "task_tokens" &&
        (m.pricing.is_free_tier || rawX <= 0);
      const point: ScatterPoint = {
        id: m.eval_variant_id,
        checkpointId: m.checkpoint_id,
        familyId: m.family_id,
        name: m.display_name,
        provider: m.provider,
        providerLabel: m.provider_label,
        effort: EFFORT_LABELS[m.effort] ?? m.effort,
        tier: res.tier,
        estimationMethod: res.estimation_method ?? "direct",
        isPreliminary: Boolean(res.is_preliminary),
        scoreSe: res.score_se ?? null,
        siblingParentName: m.sibling_anchor?.parent_id
          ? modelNameMap.get(m.sibling_anchor.parent_id) ?? m.sibling_anchor.parent_id
          : null,
        siblingDelta: m.sibling_anchor?.delta ?? null,
        xValue: isFree ? floor : Math.max(floor, rawX),
        rawX,
        taskCostUsd: m.pricing.task_cost_usd ?? null,
        taskCostRel: m.pricing.task_cost_rel ?? null,
        outTokensK: m.pricing.out_tokens_k ?? null,
        verbosityRel: m.pricing.verbosity_rel ?? null,
        unitPrice: m.pricing.blended_3to1 ?? null,
        yScore: Number(res.composite_score.toFixed(2)),
        coverage: res.coverage,
        valueUtility: res.value_utility,
        isPareto: res.is_pareto,
        isFreeTier: isFree,
        isOpen: m.is_open_weights,
        isDomestic: m.is_domestic,
        color: colorMode === "category" ? getCategoryColor(m) : getProviderColor(m.provider),
      };

      if (isFree) free.push(point);
      else commercial.push(point);
    }

    const frontier = commercial
      .filter((p) => p.isPareto)
      .sort((a, b) => a.xValue - b.xValue);

    // Group same-checkpoint effort ladders (Low -> Med -> High -> xHigh -> Max)
    const ladders: { checkpointId: string; color: string; points: ScatterPoint[] }[] = [];
    if (showMultiEffort) {
      const byCp = new Map<string, ScatterPoint[]>();
      for (const pt of commercial) {
        const list = byCp.get(pt.checkpointId) ?? [];
        list.push(pt);
        byCp.set(pt.checkpointId, list);
      }
      byCp.forEach((pts, cpId) => {
        if (pts.length >= 2) {
          const sorted = [...pts].sort((a, b) => a.xValue - b.xValue || a.yScore - b.yScore);
          ladders.push({
            checkpointId: cpId,
            color: sorted[sorted.length - 1].color,
            points: sorted,
          });
        }
      });
    }

    const allPts = [...commercial, ...free];
    const allScores = allPts.map((p) => p.yScore);
    const minS = allScores.length > 0 ? Math.min(...allScores) : 50;
    const maxS = allScores.length > 0 ? Math.max(...allScores) : 95;
    const domainY: [number, number] = [Math.max(0, Math.floor(minS - 3)), Math.ceil(maxS + 2)];

    const allX = allPts.map((p) => p.xValue);
    const minX = allX.length > 0 ? Math.min(...allX) : 0.1;
    let domainX: [number, "auto"];
    if (costMode === "task_tokens") {
      domainX = [Math.max(2, Math.min(15, Math.floor(minX * 0.85))), "auto"];
    } else if (costMode === "task_cost") {
      domainX = [minX < 0.08 || free.length > 0 ? 0.025 : 0.08, "auto"];
    } else {
      domainX = [0.04, "auto"];
    }

    const providerLegend = Array.from(
      new Map(
        allPts.map((p) => [
          p.provider,
          { id: p.provider, label: p.providerLabel, color: getProviderColor(p.provider) },
        ])
      ).values()
    );

    return {
      commercialPoints: commercial,
      freePoints: free,
      paretoLine: frontier,
      effortLadders: ladders,
      prelimCount: prelimAvail,
      siblingCount: siblingAvail,
      unpricedCount: unpriced,
      yDomain: domainY,
      xDomain: domainX,
      providers: providerLegend,
    };
  }, [
    models,
    paretoRecomputedMap,
    scoring.value_utility,
    costMode,
    colorMode,
    includePreliminary,
    showMultiEffort,
  ]);

  const gridColor = theme === "dark" ? "#27272A" : "#E4E4E7";
  const axisTextColor = theme === "dark" ? "#A1A1AA" : "#71717A";

  const xAxisMeta = useMemo(() => {
    if (costMode === "task_cost") {
      return {
        title: "综合分 vs 每任务实测成本（对数坐标 · 真实任务帕累托前沿）",
        axisName: "每任务实测成本",
        axisLabel: "每任务实测成本 (USD / task · Log10)",
        ticks: [0.1, 0.25, 0.5, 1, 2, 5, 10, 20],
        tickFormatter: (v: number) => `$${v}`,
        unpricedSuffix: "暂无实测任务成本未计入",
        refVal: scoring.value_utility.task_cost_ref_usd ?? 2.0,
        refLabel: `主榜中位 ($${(scoring.value_utility.task_cost_ref_usd ?? 2.0).toFixed(2)})`,
        formatChip: (v: number) => `${formatTaskCost(v)}/任`,
      };
    }
    if (costMode === "task_tokens") {
      return {
        title: "综合分 vs 每任务输出 Token（对数坐标 · 思维精炼度帕累托前沿）",
        axisName: "每任务输出 Token",
        axisLabel: "每任务输出 Token 量 (K tokens / task · Log10)",
        ticks: [20, 40, 60, 100, 150, 250],
        tickFormatter: (v: number) => `${v}K`,
        unpricedSuffix: "暂无实测输出 Token 未计入",
        refVal: scoring.value_utility.task_tokens_ref_k ?? 80,
        refLabel: `主榜中位 (${(scoring.value_utility.task_tokens_ref_k ?? 80).toFixed(0)}K)`,
        formatChip: (v: number) => formatTaskTokens(v),
      };
    }
    return {
      title: "综合分 vs 3:1 标称混合单价（对数坐标 · 商业 API 帕累托前沿）",
      axisName: "3:1 混合单价",
      axisLabel: "3:1 标称混合单价 (USD / 1M tokens · Log10)",
      ticks: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20],
      tickFormatter: (v: number) => `$${v}`,
      unpricedSuffix: "暂无公开定价未计入",
      refVal: scoring.value_utility.price_ref_usd ?? 1.0,
      refLabel: `参考单价 ($${scoring.value_utility.price_ref_usd ?? 1})`,
      formatChip: (v: number) => `${formatPrice(v)}/M`,
    };
  }, [costMode, scoring.value_utility]);

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
            {xAxisMeta.title}
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            拖动上方权重滑块实时重算帕累托前沿折线；点击任意散点打开得分瀑布抽屉
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 3-Way Cost Mode Segmented Switch */}
          <div
            className="inline-flex items-center p-0.5 rounded-md bg-zinc-100 dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800"
            role="group"
            aria-label="帕累托横轴成本口径"
          >
            {(
              [
                { id: "task_cost", label: "每任务实测成本", badge: "推荐" },
                { id: "task_tokens", label: "每任务输出 Token" },
                { id: "unit_price", label: "$/1M 标称单价" },
              ] as const
            ).map((opt) => {
              const active = costMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onCostModeChange(opt.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                    active
                      ? "bg-white dark:bg-[#27272A] text-sky-600 dark:text-sky-400 shadow-xs"
                      : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
                  }`}
                >
                  <span>{opt.label}</span>
                  {"badge" in opt && (
                    <span
                      className={`text-[9px] px-1 py-0.2 rounded ${
                        active
                          ? "bg-sky-500/15 text-sky-600 dark:text-sky-300"
                          : "bg-zinc-200/80 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400"
                      }`}
                    >
                      {opt.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Color Toggle */}
          <div className="inline-flex items-center p-0.5 rounded-md bg-zinc-100 dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => setColorMode("category")}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                colorMode === "category"
                  ? "bg-white dark:bg-[#27272A] text-zinc-950 dark:text-zinc-50 shadow-xs"
                  : "text-zinc-600 dark:text-zinc-400"
              }`}
            >
              阵营着色
            </button>
            <button
              type="button"
              onClick={() => setColorMode("provider")}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                colorMode === "provider"
                  ? "bg-white dark:bg-[#27272A] text-zinc-950 dark:text-zinc-50 shadow-xs"
                  : "text-zinc-600 dark:text-zinc-400"
              }`}
            >
              厂商着色
            </button>
          </div>

          {/* Preliminary Toggle (synced with App) */}
          <button
            type="button"
            onClick={onTogglePreliminary}
            className={`h-8 px-2.5 text-xs font-medium rounded-md border transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
              includePreliminary
                ? "border-amber-500/50 bg-amber-500/12 text-amber-700 dark:text-amber-300"
                : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>含初步评估</span>
            {prelimCount > 0 && (
              <span className="font-mono tabular-nums text-[10px] opacity-80">{prelimCount}</span>
            )}
          </button>

          {/* Multi-Effort Toggle (default ON in Pareto) */}
          <button
            type="button"
            onClick={() => setShowMultiEffort((v) => !v)}
            title="显示旗舰同族 Low/Med/High/xHigh 思考档位及虚线梯度曲线，揭示省费甜点"
            className={`h-8 px-2.5 text-xs font-medium rounded-md border transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
              showMultiEffort
                ? "border-indigo-500/50 bg-indigo-500/12 text-indigo-700 dark:text-indigo-300"
                : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>显示多档思考</span>
            {siblingCount > 0 && (
              <span className="font-mono tabular-nums text-[10px] opacity-80">{siblingCount}</span>
            )}
          </button>
        </div>
      </div>

      {/* Main Chart Card */}
      <div className="p-3 sm:p-5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114]">
        {/* Legend Row */}
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-zinc-600 dark:text-zinc-400">
            {colorMode === "category" ? (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#0EA5E9]" />
                  <span>闭源海外</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#10B981]" />
                  <span>开源权重</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#F59E0B]" />
                  <span>国产模型</span>
                </span>
              </>
            ) : (
              providers.map((p) => (
                <span key={p.id} className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: p.color }} />
                  <ProviderIcon provider={p.id} providerLabel={p.label} size={14} />
                  <span>{p.label}</span>
                </span>
              ))
            )}
            <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-medium">
              <span className="w-4 h-0.5 bg-emerald-500" />
              <span>帕累托前沿 ({paretoLine.length})</span>
            </span>
            {includePreliminary && (
              <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                <span className="w-2.5 h-2.5 rounded-full border border-dashed border-amber-500 bg-amber-500/20" />
                <span>初步评估</span>
              </span>
            )}
            {showMultiEffort && (
              <span className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400">
                <span className="w-2 h-2 rotate-45 border border-indigo-400 bg-indigo-500/20" />
                <span>多档思考 ({effortLadders.length} 族阶梯)</span>
              </span>
            )}
            {freePoints.length > 0 && (
              <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                <span>☆ 免费层 ({freePoints.length})</span>
              </span>
            )}
          </div>

          <span className="font-mono tabular-nums text-[11px] text-zinc-400 dark:text-zinc-500">
            已绘 {commercialPoints.length + freePoints.length} 个模型
            {unpricedCount > 0 ? ` · ${unpricedCount} 个${xAxisMeta.unpricedSuffix}` : ""}
          </span>
        </div>

        {/* Scatter Plot */}
        <div className="w-full h-[420px] sm:h-[480px]">
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart key={costMode} margin={{ top: 16, right: 24, bottom: 28, left: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
              <XAxis
                type="number"
                dataKey="xValue"
                name={xAxisMeta.axisName}
                scale="log"
                domain={xDomain}
                ticks={xAxisMeta.ticks}
                tickFormatter={xAxisMeta.tickFormatter}
                tick={{ fill: axisTextColor, fontSize: 11, fontFamily: "JetBrains Mono, monospace" }}
                stroke={gridColor}
                label={{
                  value: xAxisMeta.axisLabel,
                  position: "insideBottom",
                  offset: -16,
                  fill: axisTextColor,
                  fontSize: 11,
                }}
              />
              <YAxis
                type="number"
                dataKey="yScore"
                name="综合分"
                domain={yDomain}
                tick={{ fill: axisTextColor, fontSize: 11, fontFamily: "JetBrains Mono, monospace" }}
                stroke={gridColor}
                label={{
                  value: "综合分",
                  angle: -90,
                  position: "insideLeft",
                  offset: 12,
                  fill: axisTextColor,
                  fontSize: 11,
                }}
              />
              <ZAxis range={[60, 60]} />

              {/* Left $0.05 dashed reference line for free-tier pin (unit_price or when free points exist) */}
              {(costMode === "unit_price" || freePoints.length > 0) &&
                costMode !== "task_tokens" && (
                  <ReferenceLine
                    x={0.05}
                    stroke="#10B981"
                    strokeDasharray="4 4"
                    strokeOpacity={0.6}
                    label={{
                      value: "免费层参考线 ($0.05)",
                      position: "insideTopRight",
                      fill: "#10B981",
                      fontSize: 10,
                    }}
                  />
                )}

              {/* Subtle median / reference line for task_cost & task_tokens */}
              {(costMode === "task_cost" || costMode === "task_tokens") && (
                <ReferenceLine
                  x={xAxisMeta.refVal}
                  stroke={theme === "dark" ? "#52525B" : "#A1A1AA"}
                  strokeDasharray="4 4"
                  strokeOpacity={0.75}
                  label={{
                    value: xAxisMeta.refLabel,
                    position: "insideTopRight",
                    fill: axisTextColor,
                    fontSize: 10,
                  }}
                />
              )}

              <Tooltip
                cursor={{ strokeDasharray: "3 3", stroke: "#0EA5E9" }}
                content={({ active, payload }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const pt = payload[0].payload as ScatterPoint | undefined;
                  if (!pt || !pt.id) return null;
                  const seStr = formatScoreSe(pt.scoreSe, 1);
                  const badge =
                    pt.estimationMethod === "sibling_anchor"
                      ? { label: "同族估算", cls: "bg-indigo-500/14 text-indigo-700 dark:text-indigo-300" }
                      : pt.isPreliminary
                        ? { label: "初步", cls: "bg-amber-500/14 text-amber-700 dark:text-amber-300" }
                        : { label: "正式", cls: "bg-emerald-500/14 text-emerald-700 dark:text-emerald-300" };
                  return (
                    <div className="p-3 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#18181B] shadow-lg text-xs space-y-1.5 min-w-[248px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-950 dark:text-zinc-50">
                          <ProviderIcon
                            provider={pt.provider}
                            familyId={pt.familyId}
                            displayName={pt.name}
                            providerLabel={pt.providerLabel}
                            size={16}
                          />
                          <span>{pt.name}</span>
                        </span>
                        <span className="inline-flex items-center gap-1 shrink-0">
                          <span className={`text-[10px] font-medium px-1.5 py-0.2 rounded ${badge.cls}`}>
                            {badge.label}
                          </span>
                          {pt.isPareto && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                              <Diamond className="w-2.5 h-2.5 fill-current" />
                              <span>前沿</span>
                            </span>
                          )}
                        </span>
                      </div>
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        {pt.providerLabel} · {pt.effort}
                        {pt.siblingParentName && pt.siblingDelta !== null && (
                          <span className="block text-[10px] text-indigo-600 dark:text-indigo-400 mt-0.5">
                            锚定自 {pt.siblingParentName} (Δ {pt.siblingDelta >= 0 ? "+" : ""}
                            {pt.siblingDelta.toFixed(2)})
                          </span>
                        )}
                      </div>
                      <div className="pt-1 border-t border-zinc-200 dark:border-zinc-800 grid grid-cols-2 gap-x-4 gap-y-1 font-mono tabular-nums text-[11px]">
                        <span className="text-zinc-400">综合分</span>
                        <span className="text-right font-semibold text-zinc-900 dark:text-zinc-100">
                          {formatScore(pt.yScore, 2)}
                          {seStr && (
                            <span className="ml-1 text-[10px] font-normal text-zinc-400">
                              {seStr}
                            </span>
                          )}
                        </span>
                        <span className="text-zinc-400">每任务成本</span>
                        <span className="text-right text-zinc-900 dark:text-zinc-100">
                          {pt.taskCostUsd !== null ? (
                            <>
                              {formatTaskCost(pt.taskCostUsd)}
                              {pt.taskCostRel !== null && (
                                <span className="text-zinc-400 ml-1">
                                  ({formatRelMult(pt.taskCostRel)})
                                </span>
                              )}
                            </>
                          ) : (
                            "—"
                          )}
                        </span>
                        <span className="text-zinc-400">输出 Token</span>
                        <span
                          className={`text-right ${getVerbosityColorClass(pt.verbosityRel)}`}
                        >
                          {pt.outTokensK !== null ? (
                            <>
                              {formatTaskTokens(pt.outTokensK)}
                              {pt.verbosityRel !== null && (
                                <span className="ml-1 opacity-80">
                                  ({formatRelMult(pt.verbosityRel)})
                                </span>
                              )}
                            </>
                          ) : (
                            "—"
                          )}
                        </span>
                        <span className="text-zinc-400">3:1 单价</span>
                        <span className="text-right text-zinc-700 dark:text-zinc-300">
                          {pt.isFreeTier
                            ? "免费层"
                            : pt.unitPrice !== null
                              ? `${formatPrice(pt.unitPrice)}/M`
                              : "—"}
                        </span>
                        <span className="text-zinc-400">
                          U_m ({COST_MODE_LABELS[costMode].uHint})
                        </span>
                        <span className="text-right text-emerald-600 dark:text-emerald-400 font-medium">
                          {formatScore(pt.valueUtility, 2)}
                        </span>
                        <span className="text-zinc-400">覆盖率</span>
                        <span className="text-right text-zinc-700 dark:text-zinc-300">
                          {formatPct(pt.coverage, 0)}
                        </span>
                      </div>
                      <div className="text-[10px] text-sky-600 dark:text-sky-400 pt-0.5">
                        点击散点查看完整瀑布归因与成本拆解 →
                      </div>
                    </div>
                  );
                }}
              />

              {/* Faint Dashed Multi-Effort Ladder Guide Lines (Low -> Med -> High -> xHigh -> Max) */}
              {effortLadders.map((ladder) => (
                <Scatter
                  key={`ladder-${ladder.checkpointId}`}
                  data={ladder.points}
                  line={{
                    stroke: ladder.color,
                    strokeWidth: 1.35,
                    strokeDasharray: "3 3",
                    strokeOpacity: 0.45,
                  }}
                  lineType="joint"
                  shape={() => <g />}
                  isAnimationActive={false}
                />
              ))}

              {/* Emerald Pareto Frontier Polyline */}
              {paretoLine.length >= 2 && (
                <Scatter
                  name="帕累托前沿"
                  data={paretoLine}
                  line={{ stroke: "#10B981", strokeWidth: 2 }}
                  lineType="joint"
                  shape={() => <g />}
                  isAnimationActive={false}
                />
              )}

              {/* Commercial API Scatter Points */}
              <Scatter
                name="商业模型"
                data={commercialPoints}
                isAnimationActive={false}
                shape={(props: any) => (
                  <DotShape
                    cx={props.cx}
                    cy={props.cy}
                    payload={props.payload}
                    onSelect={onSelectDetail}
                  />
                )}
              />

              {/* Free Tier Star Markers */}
              {freePoints.length > 0 && (
                <Scatter
                  name="免费层模型"
                  data={freePoints}
                  isAnimationActive={false}
                  shape={(props: any) => (
                    <DotShape
                      cx={props.cx}
                      cy={props.cy}
                      payload={props.payload}
                      onSelect={onSelectDetail}
                    />
                  )}
                />
              )}
            </ScatterChart>
          </ResponsiveContainer>
        </div>

        {/* Footnote & Frontier List */}
        <div className="mt-3 pt-3 border-t border-zinc-200/80 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-emerald-600 dark:text-emerald-400">
              当前帕累托前沿模型：
            </span>
            {paretoLine.map((pt) => (
              <button
                key={pt.id}
                type="button"
                onClick={() => onSelectDetail(pt.id)}
                className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-700 dark:text-zinc-300 hover:text-sky-600 dark:hover:text-sky-400 underline decoration-zinc-300 dark:decoration-zinc-700 underline-offset-2 cursor-pointer"
              >
                <ProviderIcon
                  provider={pt.provider}
                  familyId={pt.familyId}
                  displayName={pt.name}
                  providerLabel={pt.providerLabel}
                  size={13}
                />
                <span>{pt.name} ({xAxisMeta.formatChip(pt.rawX)})</span>
              </button>
            ))}
          </div>
          <span>
            {costMode === "task_tokens"
              ? "注：按跨基准几何锚定输出 Token 排序，越靠左上角代表思维越精炼且能力越强。"
              : "注：免费层模型（$0）以空心星标单独标注，不计入商业 API 帕累托前沿折线。"}
          </span>
        </div>
      </div>
    </div>
  );
};
