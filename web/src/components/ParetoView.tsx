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
import { Diamond } from "lucide-react";
import type { ModelEntry, RecomputedModelResult } from "../types/rankings";
import {
  EFFORT_LABELS,
  formatPct,
  formatPrice,
  formatScore,
  getProviderColor,
} from "../lib/formatters";

interface ParetoViewProps {
  models: ModelEntry[];
  recomputedMap: Map<string, RecomputedModelResult>;
  theme: "dark" | "light";
  onSelectDetail: (id: string) => void;
}

type ColorMode = "category" | "provider";

interface ScatterPoint {
  id: string;
  name: string;
  provider: string;
  providerLabel: string;
  effort: string;
  tier: "main" | "preview" | "library";
  xPrice: number;
  rawPrice: number;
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

  const isPreview = payload.tier === "preview";
  const r = payload.isPareto ? 6.5 : isPreview ? 4.5 : 5.2;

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
          strokeOpacity={0.7}
        />
      )}
      <circle
        cx={cx}
        cy={cy}
        r={r}
        fill={isPreview ? "transparent" : payload.color}
        fillOpacity={isPreview ? 0 : 0.88}
        stroke={payload.isPareto ? "#10B981" : payload.color}
        strokeWidth={isPreview ? 1.8 : 1.5}
        strokeDasharray={isPreview ? "2 2" : undefined}
      />
    </g>
  );
};

export const ParetoView: React.FC<ParetoViewProps> = ({
  models,
  recomputedMap,
  theme,
  onSelectDetail,
}) => {
  const [colorMode, setColorMode] = useState<ColorMode>("category");
  const [showPreview, setShowPreview] = useState(false);

  const { commercialPoints, freePoints, paretoLine, unpricedCount, yDomain, providers } = useMemo(() => {
    const commercial: ScatterPoint[] = [];
    const free: ScatterPoint[] = [];
    let unpriced = 0;

    for (const m of models) {
      const res = recomputedMap.get(m.eval_variant_id);
      if (!res || res.composite_score === null) continue;
      if (res.tier === "library") continue;
      if (res.tier === "preview" && !showPreview) continue;

      const p = m.pricing.blended_3to1;
      if (p === null) {
        unpriced += 1;
        continue;
      }

      const isFree = m.pricing.is_free_tier || p <= 0;
      const point: ScatterPoint = {
        id: m.eval_variant_id,
        name: m.display_name,
        provider: m.provider,
        providerLabel: m.provider_label,
        effort: EFFORT_LABELS[m.effort] ?? m.effort,
        tier: res.tier,
        xPrice: isFree ? 0.05 : Math.max(0.05, p),
        rawPrice: p,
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
      .filter((p) => p.isPareto && p.tier === "main")
      .sort((a, b) => a.xPrice - b.xPrice);

    const allScores = [...commercial, ...free].map((p) => p.yScore);
    const minS = allScores.length > 0 ? Math.min(...allScores) : 50;
    const maxS = allScores.length > 0 ? Math.max(...allScores) : 95;
    const domain: [number, number] = [Math.max(0, Math.floor(minS - 3)), Math.ceil(maxS + 2)];

    const providerLegend = Array.from(
      new Map(
        [...commercial, ...free].map((p) => [
          p.provider,
          { id: p.provider, label: p.providerLabel, color: getProviderColor(p.provider) },
        ])
      ).values()
    );

    return {
      commercialPoints: commercial,
      freePoints: free,
      paretoLine: frontier,
      unpricedCount: unpriced,
      yDomain: domain,
      providers: providerLegend,
    };
  }, [models, recomputedMap, colorMode, showPreview]);

  const gridColor = theme === "dark" ? "#27272A" : "#E4E4E7";
  const axisTextColor = theme === "dark" ? "#A1A1AA" : "#71717A";

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
            综合分 vs 混合单价（对数坐标 · 商业 API 帕累托前沿）
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            拖动上方权重滑块实时重算帕累托前沿折线；点击任意散点打开得分瀑布抽屉
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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

          {/* Overlay Preview Toggle */}
          <button
            type="button"
            onClick={() => setShowPreview((v) => !v)}
            className={`h-8 px-2.5 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
              showPreview
                ? "border-amber-500/50 bg-amber-500/12 text-amber-700 dark:text-amber-300"
                : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
            }`}
          >
            {showPreview ? "已叠加预览区模型" : "叠加预览区模型"}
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
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: p.color }} />
                  <span>{p.label}</span>
                </span>
              ))
            )}
            <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-medium">
              <span className="w-4 h-0.5 bg-emerald-500" />
              <span>帕累托前沿 ({paretoLine.length})</span>
            </span>
            {freePoints.length > 0 && (
              <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                <span>☆ 免费层 ({freePoints.length})</span>
              </span>
            )}
          </div>

          <span className="font-mono tabular-nums text-[11px] text-zinc-400 dark:text-zinc-500">
            已绘 {commercialPoints.length + freePoints.length} 个有价模型
            {unpricedCount > 0 ? ` · ${unpricedCount} 个暂无公开定价未计入` : ""}
          </span>
        </div>

        {/* Scatter Plot */}
        <div className="w-full h-[420px] sm:h-[480px]">
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart margin={{ top: 16, right: 24, bottom: 28, left: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
              <XAxis
                type="number"
                dataKey="xPrice"
                name="3:1 混合单价"
                scale="log"
                domain={[0.04, "auto"]}
                ticks={[0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20]}
                tickFormatter={(v) => (v < 1 ? `$${v}` : `$${v}`)}
                tick={{ fill: axisTextColor, fontSize: 11, fontFamily: "JetBrains Mono, monospace" }}
                stroke={gridColor}
                label={{
                  value: "3:1 混合单价 (USD / 1M tokens · Log10)",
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

              {/* Left $0.05 dashed reference line for free-tier pin */}
              <ReferenceLine
                x={0.05}
                stroke="#10B981"
                strokeDasharray="4 4"
                strokeOpacity={0.65}
                label={{
                  value: "免费层参考线 ($0.05)",
                  position: "insideTopRight",
                  fill: "#10B981",
                  fontSize: 10,
                }}
              />

              <Tooltip
                cursor={{ strokeDasharray: "3 3", stroke: "#0EA5E9" }}
                content={({ active, payload }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const pt = payload[0].payload as ScatterPoint | undefined;
                  if (!pt || !pt.id) return null;
                  return (
                    <div className="p-3 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#18181B] shadow-lg text-xs space-y-1.5 min-w-[210px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-zinc-950 dark:text-zinc-50">
                          {pt.name}
                        </span>
                        {pt.isPareto && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                            <Diamond className="w-2.5 h-2.5 fill-current" />
                            <span>前沿</span>
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        {pt.providerLabel} · {pt.effort} · {pt.tier === "main" ? "主榜" : "预览区"}
                      </div>
                      <div className="pt-1 border-t border-zinc-200 dark:border-zinc-800 grid grid-cols-2 gap-x-4 gap-y-1 font-mono tabular-nums text-[11px]">
                        <span className="text-zinc-400">综合分</span>
                        <span className="text-right font-semibold text-zinc-900 dark:text-zinc-100">
                          {formatScore(pt.yScore, 2)}
                        </span>
                        <span className="text-zinc-400">3:1 单价</span>
                        <span className="text-right text-zinc-900 dark:text-zinc-100">
                          {pt.isFreeTier ? "免费层" : `${formatPrice(pt.rawPrice)}/M`}
                        </span>
                        <span className="text-zinc-400">性价比 U_m</span>
                        <span className="text-right text-emerald-600 dark:text-emerald-400 font-medium">
                          {formatScore(pt.valueUtility, 2)}
                        </span>
                        <span className="text-zinc-400">覆盖率</span>
                        <span className="text-right text-zinc-700 dark:text-zinc-300">
                          {formatPct(pt.coverage, 0)}
                        </span>
                      </div>
                      <div className="text-[10px] text-sky-600 dark:text-sky-400 pt-0.5">
                        点击散点查看完整瀑布归因 →
                      </div>
                    </div>
                  );
                }}
              />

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
                className="font-mono text-[11px] text-zinc-700 dark:text-zinc-300 hover:text-sky-600 dark:hover:text-sky-400 underline decoration-zinc-300 dark:decoration-zinc-700 underline-offset-2 cursor-pointer"
              >
                {pt.name} ({formatPrice(pt.rawPrice)})
              </button>
            ))}
          </div>
          <span>
            注：免费层模型（$0）以空心星标固定于 $0.05 参考线，不计入商业 API 帕累托折线。
          </span>
        </div>
      </div>
    </div>
  );
};
