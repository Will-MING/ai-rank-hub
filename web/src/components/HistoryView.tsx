import React, { useEffect, useMemo, useState } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Calendar, Loader2 } from "lucide-react";
import type {
  HistoryIndexPayload,
  HistorySnapshotPayload,
  ModelEntry,
} from "../types/rankings";

interface HistoryViewProps {
  snapshotDate: string;
  scoringVersion: string;
  anchorsVersion: string;
  models: ModelEntry[];
  theme: "dark" | "light";
}

const LINE_COLORS = ["#0EA5E9", "#10B981", "#F59E0B", "#F43F5E", "#14B8A6"];

export const HistoryView: React.FC<HistoryViewProps> = ({
  snapshotDate,
  scoringVersion,
  anchorsVersion,
  models,
  theme,
}) => {
  const [loading, setLoading] = useState(true);
  const [indexData, setIndexData] = useState<HistoryIndexPayload | null>(null);
  const [snapshots, setSnapshots] = useState<HistorySnapshotPayload[]>([]);
  const [metricMode, setMetricMode] = useState<"score" | "rank">("score");

  useEffect(() => {
    let cancelled = false;

    async function loadHistory() {
      setLoading(true);
      try {
        const res = await fetch("./data/history/index.json", { cache: "no-cache" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const idx = (await res.json()) as HistoryIndexPayload;
        if (!idx || !Array.isArray(idx.snapshots)) throw new Error("Invalid history index");
        if (cancelled) return;
        setIndexData(idx);

        if (idx.snapshots.length >= 3) {
          const recent = idx.snapshots.slice(-30);
          const loaded = await Promise.all(
            recent.map(async (entry) => {
              const normalized = entry.path.replace(/^\.?\//, "");
              const path = normalized.startsWith("data/")
                ? `./${normalized}`
                : `./data/history/${normalized}`;
              const r = await fetch(path, { cache: "no-cache" });
              if (!r.ok) return null;
              return (await r.json()) as HistorySnapshotPayload;
            })
          );
          if (!cancelled) {
            setSnapshots(loaded.filter((s): s is HistorySnapshotPayload => s !== null));
          }
        }
      } catch {
        if (!cancelled) {
          setIndexData(null);
          setSnapshots([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadHistory();
    return () => {
      cancelled = true;
    };
  }, []);

  const { chartData, trackedSeries, versionChangeDates } = useMemo(() => {
    if (snapshots.length < 3) {
      return { chartData: [], trackedSeries: [], versionChangeDates: [] };
    }

    const sorted = [...snapshots].sort((a, b) => a.snapshot_date.localeCompare(b.snapshot_date));
    const latest = sorted[sorted.length - 1];
    const modelLabelMap = new Map(models.map((m) => [m.eval_variant_id, m.display_name]));

    const topIds = latest.rows
      .filter((r) => r.tier === "main" && r.rank !== null)
      .sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999))
      .slice(0, 5)
      .map((r) => r.id);

    const series = topIds.map((id, idx) => ({
      id,
      label: modelLabelMap.get(id) ?? id,
      color: LINE_COLORS[idx % LINE_COLORS.length],
    }));

    const changes: { date: string; label: string }[] = [];
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const cur = sorted[i];
      if (
        prev.scoring_version !== cur.scoring_version ||
        prev.anchors_version !== cur.anchors_version
      ) {
        changes.push({
          date: cur.snapshot_date,
          label: `${cur.scoring_version} / ${cur.anchors_version}`,
        });
      }
    }

    const data = sorted.map((snap) => {
      const row: Record<string, string | number | null> = {
        date: snap.snapshot_date,
      };
      const rowMap = new Map(snap.rows.map((r) => [r.id, r]));
      series.forEach((s) => {
        const pt = rowMap.get(s.id);
        row[s.id] = metricMode === "score" ? (pt?.score ?? null) : (pt?.rank ?? null);
      });
      return row;
    });

    return { chartData: data, trackedSeries: series, versionChangeDates: changes };
  }, [snapshots, models, metricMode]);

  const gridColor = theme === "dark" ? "#27272A" : "#E4E4E7";
  const axisColor = theme === "dark" ? "#A1A1AA" : "#71717A";

  if (loading) {
    return (
      <div className="py-16 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] flex flex-col items-center justify-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
        <Loader2 className="w-5 h-5 animate-spin text-sky-500" />
        <span>正在读取历史快照索引 (./data/history/index.json)...</span>
      </div>
    );
  }

  const snapshotCount = indexData?.snapshots.length ?? 1;

  if (snapshots.length < 3) {
    return (
      <div className="p-6 sm:p-8 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] max-w-2xl mx-auto">
        <div className="flex items-start gap-3.5">
          <div className="w-9 h-9 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#18181B] flex items-center justify-center shrink-0">
            <Calendar className="w-4 h-4 text-sky-500" />
          </div>
          <div className="space-y-2.5 flex-1">
            <h2 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">
              历史走势曲线积累中
            </h2>
            <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
              PrismRank 每日定时归档全量评测快照。当连续积累达到{" "}
              <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">≥ 3 天</span>{" "}
              的历史快照后，本视图将自动解锁多模型综合分与排名演进曲线，并在评分规范或双锚点版本变更日标注垂直参考线。
            </p>

            <div className="pt-2 grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <div className="p-2.5 rounded-md border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/60 dark:bg-[#18181B]/60">
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400">当前最新快照</div>
                <div className="mt-0.5 font-mono tabular-nums font-semibold text-zinc-900 dark:text-zinc-100">
                  {snapshotDate}
                </div>
              </div>
              <div className="p-2.5 rounded-md border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/60 dark:bg-[#18181B]/60">
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400">已归档天数</div>
                <div className="mt-0.5 font-mono tabular-nums font-semibold text-sky-600 dark:text-sky-400">
                  {snapshotCount} / 3 天
                </div>
              </div>
              <div className="p-2.5 rounded-md border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/60 dark:bg-[#18181B]/60">
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400">当前口径版本</div>
                <div className="mt-0.5 font-mono tabular-nums text-[11px] font-medium text-zinc-900 dark:text-zinc-100">
                  {scoringVersion} · {anchorsVersion}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
            主榜旗舰历史演进（共 {snapshots.length} 个每日快照）
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            追踪主榜 Top 5 模型的每日得分与排名轨迹，虚线标记评分引擎或锚点版本变更节点
          </p>
        </div>

        <div className="inline-flex items-center p-0.5 rounded-md bg-zinc-100 dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800">
          <button
            type="button"
            onClick={() => setMetricMode("score")}
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
              metricMode === "score"
                ? "bg-white dark:bg-[#27272A] text-zinc-950 dark:text-zinc-50 shadow-xs"
                : "text-zinc-600 dark:text-zinc-400"
            }`}
          >
            综合分走势
          </button>
          <button
            type="button"
            onClick={() => setMetricMode("rank")}
            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
              metricMode === "rank"
                ? "bg-white dark:bg-[#27272A] text-zinc-950 dark:text-zinc-50 shadow-xs"
                : "text-zinc-600 dark:text-zinc-400"
            }`}
          >
            排名走势
          </button>
        </div>
      </div>

      <div className="p-4 sm:p-5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114]">
        <div className="w-full h-[400px]">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData} margin={{ top: 12, right: 20, bottom: 12, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
              <XAxis
                dataKey="date"
                tick={{ fill: axisColor, fontSize: 11, fontFamily: "JetBrains Mono, monospace" }}
                stroke={gridColor}
              />
              <YAxis
                reversed={metricMode === "rank"}
                domain={metricMode === "rank" ? [1, "auto"] : ["auto", "auto"]}
                tick={{ fill: axisColor, fontSize: 11, fontFamily: "JetBrains Mono, monospace" }}
                stroke={gridColor}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: theme === "dark" ? "#18181B" : "#FFFFFF",
                  borderColor: gridColor,
                  borderRadius: "6px",
                  fontSize: "12px",
                  fontFamily: "JetBrains Mono, monospace",
                }}
              />
              <Legend wrapperStyle={{ fontSize: "11px" }} />

              {versionChangeDates.map((vc) => (
                <ReferenceLine
                  key={vc.date}
                  x={vc.date}
                  stroke="#F59E0B"
                  strokeDasharray="4 4"
                  label={{
                    value: vc.label,
                    position: "insideTopRight",
                    fill: "#F59E0B",
                    fontSize: 10,
                  }}
                />
              ))}

              {trackedSeries.map((s) => (
                <Line
                  key={s.id}
                  type="monotone"
                  dataKey={s.id}
                  name={s.label}
                  stroke={s.color}
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  connectNulls
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
};
