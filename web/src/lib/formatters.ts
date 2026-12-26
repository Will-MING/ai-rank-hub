import type {
  BucketId,
  CostMode,
  EffortTier,
  EstimationMethod,
  MetricUnit,
  ModelEntry,
  PricingInfo,
  RecomputedModelResult,
  SourceHealth,
  SourceStatus,
  SourceTier,
  TaskCostBreakdown,
  TaskTokenBreakdown,
} from "../types/rankings";

export const BUCKET_SHORT_LABELS: Record<BucketId, string> = {
  human_pref: "人类偏好",
  reasoning_math: "推理数学",
  coding_agent: "编程Agent",
  chinese: "中文生态",
  composite_scale: "综合标尺",
};

export const BUCKET_COLORS: Record<BucketId, string> = {
  human_pref: "#0EA5E9", // Sky
  reasoning_math: "#10B981", // Emerald
  coding_agent: "#F59E0B", // Amber
  chinese: "#F43F5E", // Rose
  composite_scale: "#64748B", // Slate
};

export const EFFORT_LABELS: Record<EffortTier, string> = {
  "non-thinking": "非推理",
  minimal: "Minimal",
  low: "Low",
  medium: "Med",
  high: "High",
  xhigh: "xHigh",
  max: "Max",
  default: "Default",
};

export const COST_MODE_LABELS: Record<
  CostMode,
  { short: string; label: string; uHint: string }
> = {
  task_cost: { short: "每任务成本", label: "每任务实测成本", uHint: "任务成本" },
  task_tokens: { short: "输出 Token", label: "每任务输出 Token", uHint: "Token" },
  unit_price: { short: "$/1M 单价", label: "$/1M 标称单价", uHint: "单价" },
};

export const TASK_COST_SOURCE_ORDER: readonly (keyof TaskCostBreakdown)[] = [
  "aa",
  "lb",
  "tb",
  "lma_agent",
  "arc2",
  "da",
];

export const TASK_COST_SOURCE_LABELS: Record<keyof TaskCostBreakdown, string> = {
  aa: "AA",
  lb: "LiveBench/题",
  tb: "TB 4.1",
  lma_agent: "LMArena Agent P50",
  arc2: "ARC-AGI-2",
  da: "DesignArena",
};

const TASK_COST_TOOLTIP_LABELS: Record<keyof TaskCostBreakdown, { prefix: string; suffix?: string }> = {
  aa: { prefix: "AA" },
  lb: { prefix: "LB", suffix: "/题" },
  tb: { prefix: "TB" },
  lma_agent: { prefix: "Agent" },
  arc2: { prefix: "ARC2" },
  da: { prefix: "DA" },
};

export const TASK_TOKEN_SOURCE_ORDER: readonly (keyof TaskTokenBreakdown)[] = [
  "lb",
  "tb",
  "lma_agent",
  "oc",
  "aa_est",
];

export const TASK_TOKEN_SOURCE_LABELS: Record<keyof TaskTokenBreakdown, string> = {
  lb: "LiveBench",
  tb: "TB 4.1",
  lma_agent: "LMArena Agent",
  oc: "OpenCompass",
  aa_est: "AA 估算",
};

const TASK_TOKEN_TOOLTIP_LABELS: Record<keyof TaskTokenBreakdown, string> = {
  lb: "LB",
  tb: "TB",
  lma_agent: "Agent",
  oc: "OC",
  aa_est: "AA估",
};

export const PROVIDER_COLORS: Record<string, string> = {
  openai: "#10B981",
  google: "#4285F4",
  anthropic: "#D97706",
  deepseek: "#4D6BFE",
  qwen: "#615CED",
  alibaba: "#615CED",
  meta: "#0081FB",
  mistral: "#FA500F",
  xai: "#71717A",
  zhipu: "#14B8A6",
  zai: "#14B8A6",
  minimax: "#F43F5E",
  moonshot: "#38BDF8",
  kimi: "#38BDF8",
  bytedance: "#3C8CFF",
  tencent: "#0070F3",
  xiaomi: "#FF6900",
  stepfun: "#2563EB",
  amazon: "#FF9900",
  nvidia: "#76B900",
  cohere: "#FF7759",
  thinkingmachines: "#A1A1AA",
  reflection: "#818CF8",
  baidu: "#3B82F6",
  ibm: "#0F62FE",
  "01ai": "#10B981",
  ai21: "#EC4899",
  upstage: "#8B5CF6",
  microsoft: "#00A4EF",
  subquadratic: "#6366F1",
  inclusionai: "#10B981",
};

export function getProviderColor(provider: string): string {
  const key = provider.toLowerCase();
  if (PROVIDER_COLORS[key]) return PROVIDER_COLORS[key];
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = key.charCodeAt(i) + ((hash << 5) - hash);
  }
  const palette = ["#0EA5E9", "#10B981", "#F59E0B", "#F43F5E", "#14B8A6", "#3B82F6", "#64748B"];
  return palette[Math.abs(hash) % palette.length];
}

export function formatScore(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  return val.toFixed(digits);
}

export function formatScoreSe(
  se: number | null | undefined,
  digits = 1
): string | null {
  if (se === null || se === undefined || !Number.isFinite(se) || se <= 0.05) return null;
  return `±${se.toFixed(digits)}`;
}

export type EstimationBadgeKind = "direct" | "main_eb" | "preliminary" | "sibling_anchor";

export interface EstimationBadgeMeta {
  kind: EstimationBadgeKind;
  shortLabel: string;
  fullLabel: string;
  tooltip: string;
}

export function getEstimationBadgeMeta(
  res: Pick<RecomputedModelResult, "tier" | "estimation_method" | "is_preliminary" | "score_se">,
  model?: Pick<ModelEntry, "core_source_count" | "sibling_anchor">,
  parentName?: string
): EstimationBadgeMeta {
  const method: EstimationMethod = res.estimation_method ?? "direct";
  const seStr = formatScoreSe(res.score_se, 1);

  if (method === "sibling_anchor") {
    const anchor = model?.sibling_anchor;
    const parentLabel = parentName || anchor?.parent_id || "同家族主档位";
    const deltaStr =
      anchor && Number.isFinite(anchor.delta)
        ? `${anchor.delta >= 0 ? "+" : ""}${anchor.delta.toFixed(2)}`
        : "—";
    const srcPart = anchor?.n_sources ? ` · ${anchor.n_sources} 个共测源` : "";
    const sePart = seStr ? ` · 不确定度 ${seStr}` : "";
    return {
      kind: "sibling_anchor",
      shortLabel: "估算",
      fullLabel: "同族锚定估算",
      tooltip: `同族锚定估算：基于 ${parentLabel} 推算 (Δ ${deltaStr}${srcPart}${sePart})`,
    };
  }

  if (res.is_preliminary) {
    const srcPart = model?.core_source_count ? `${model.core_source_count} 个核心源` : "多源融合";
    const sePart = seStr ? ` · 不确定度 ${seStr}` : "";
    return {
      kind: "preliminary",
      shortLabel: "初步",
      fullLabel: "初步评估",
      tooltip: `初步评估（Empirical Bayes 跨源早期估分 · ${srcPart}${sePart}）`,
    };
  }

  if (res.tier === "main" && method === "eb_blend") {
    const srcPart = model?.core_source_count ? `${model.core_source_count} 个核心源` : "部分缺测";
    const sePart = seStr ? ` · 不确定度 ${seStr}` : "";
    return {
      kind: "main_eb",
      shortLabel: "EB融合",
      fullLabel: "正式主榜 (EB补齐)",
      tooltip: `正式主榜（Empirical Bayes 补齐未测桶 · ${srcPart}${sePart}）`,
    };
  }

  return {
    kind: "direct",
    shortLabel: "实测",
    fullLabel: "正式主榜 (全量实测)",
    tooltip: "全量实测得分（5 能力桶全部核心基准完整覆盖，不确定度 ±0.0）",
  };
}

export function formatPct(val: number | null | undefined, digits = 0): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  return `${(val * 100).toFixed(digits)}%`;
}

export function formatPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  if (val === 0) return "$0";
  if (val < 0.01) return `$${val.toFixed(4)}`;
  if (val < 1) return `$${val.toFixed(2)}`;
  if (val < 10) return `$${val.toFixed(2)}`;
  return `$${val.toFixed(2)}`;
}

export function formatShortPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  if (val === 0) return "0";
  if (val < 1) return val.toFixed(2);
  if (Number.isInteger(val)) return val.toString();
  return val.toFixed(val < 10 ? 2 : 1);
}

export function formatTaskCost(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  if (val === 0) return "$0";
  if (val < 0.1) return `$${val.toFixed(3)}`;
  return `$${val.toFixed(2)}`;
}

export function formatTaskTokens(k: number | null | undefined): string {
  if (k === null || k === undefined || Number.isNaN(k)) return "—";
  if (k >= 1000) {
    return `${(k / 1000).toFixed(1)}M`;
  }
  return `${k.toFixed(1)}K`;
}

export function formatRelMult(rel: number | null | undefined): string {
  if (rel === null || rel === undefined || Number.isNaN(rel)) return "—";
  if (rel < 1) return `${rel.toFixed(2)}×`;
  return `${rel.toFixed(1)}×`;
}

export function getVerbosityColorClass(rel: number | null | undefined): string {
  if (rel === null || rel === undefined || Number.isNaN(rel)) {
    return "text-zinc-500 dark:text-zinc-400";
  }
  if (rel <= 0.65) return "text-emerald-600 dark:text-emerald-400";
  if (rel >= 1.6) return "text-amber-600 dark:text-amber-400";
  return "text-zinc-500 dark:text-zinc-400";
}

export function buildPricingTooltip(pricing: PricingInfo): string {
  const parts: string[] = [];

  if (pricing.task_costs) {
    const costItems: string[] = [];
    for (const k of TASK_COST_SOURCE_ORDER) {
      const v = pricing.task_costs[k];
      if (typeof v === "number" && Number.isFinite(v)) {
        const meta = TASK_COST_TOOLTIP_LABELS[k];
        costItems.push(`${meta.prefix} ${formatTaskCost(v)}${meta.suffix ?? ""}`);
      }
    }
    if (costItems.length > 0) {
      const basisNote = pricing.task_cost_basis === "secondary" ? " [次级估算]" : "";
      parts.push(`${costItems.join(" · ")}${basisNote}`);
    }
  }

  if (pricing.task_tokens_k) {
    const tokItems: string[] = [];
    for (const k of TASK_TOKEN_SOURCE_ORDER) {
      const v = pricing.task_tokens_k[k];
      if (typeof v === "number" && Number.isFinite(v)) {
        tokItems.push(`${TASK_TOKEN_TOOLTIP_LABELS[k]} ${formatTaskTokens(v)}`);
      }
    }
    if (tokItems.length > 0) {
      parts.push(`输出 Token: ${tokItems.join(" · ")}`);
    }
  }

  if (pricing.is_free_tier || pricing.blended_3to1 === 0) {
    parts.push("3:1 单价 免费");
  } else if (pricing.blended_3to1 !== null && pricing.blended_3to1 !== undefined) {
    const ioPart =
      pricing.input !== null && pricing.output !== null
        ? ` (入$${formatShortPrice(pricing.input)}/出$${formatShortPrice(pricing.output)})`
        : "";
    parts.push(`3:1 单价 $${formatShortPrice(pricing.blended_3to1)}/M${ioPart}`);
  }

  return parts.join(" | ");
}

export function formatSpeed(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  return `${val.toFixed(val >= 100 ? 0 : 1)} tok/s`;
}

export function formatTtft(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  if (val >= 60) {
    return `${val.toFixed(1)}s`;
  }
  return `${val.toFixed(2)}s`;
}

export function formatContext(k: number | null | undefined): string {
  if (k === null || k === undefined || Number.isNaN(k)) return "—";
  if (k >= 1000) {
    const m = k / 1000;
    return `${Number.isInteger(m) ? m : m.toFixed(2).replace(/\.?0+$/, "")}M`;
  }
  return `${Math.round(k)}K`;
}

export function formatMetricRaw(raw: number, unit: MetricUnit): string {
  if (unit === "pct") return `${raw.toFixed(1)}%`;
  if (unit === "elo") return Math.round(raw).toString();
  if (unit === "eci") return raw.toFixed(1);
  return raw.toFixed(2);
}

export function formatMetricCI(ci: [number, number] | undefined, raw: number, unit: MetricUnit): string | null {
  if (!ci || ci.length !== 2) return null;
  const half = (ci[1] - ci[0]) / 2;
  if (!Number.isFinite(half) || half <= 0) return null;
  if (unit === "elo") return `±${Math.round(half)}`;
  if (unit === "pct") return `±${half.toFixed(1)}%`;
  return `±${half.toFixed(1)}`;
}

export function getScoreBandClass(score: number | null): string {
  if (score === null) return "text-zinc-400 dark:text-zinc-600";
  if (score >= 90) {
    return "bg-emerald-500/14 text-emerald-700 dark:bg-emerald-500/16 dark:text-emerald-300 font-medium";
  }
  if (score >= 85) {
    return "bg-emerald-500/8 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300";
  }
  if (score >= 80) {
    return "bg-sky-500/8 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300";
  }
  if (score >= 70) {
    return "text-zinc-700 dark:text-zinc-300";
  }
  if (score >= 60) {
    return "bg-amber-500/8 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300";
  }
  return "bg-rose-500/8 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300";
}

export function getSourceStatusMeta(status: SourceStatus): {
  label: string;
  dotClass: string;
  textClass: string;
} {
  switch (status) {
    case "ok":
      return {
        label: "正常",
        dotClass: "bg-emerald-500",
        textClass: "text-emerald-600 dark:text-emerald-400",
      };
    case "stale":
      return {
        label: "缓存陈旧",
        dotClass: "bg-amber-500",
        textClass: "text-amber-600 dark:text-amber-400",
      };
    case "degraded":
      return {
        label: "部分降级",
        dotClass: "bg-orange-500",
        textClass: "text-orange-600 dark:text-orange-400",
      };
    case "error":
      return {
        label: "抓取异常",
        dotClass: "bg-rose-500",
        textClass: "text-rose-600 dark:text-rose-400",
      };
    case "disabled":
    default:
      return {
        label: "已停用",
        dotClass: "bg-zinc-400 dark:bg-zinc-600",
        textClass: "text-zinc-500 dark:text-zinc-400",
      };
  }
}

export function getSourceTierLabel(tier: SourceTier): string {
  switch (tier) {
    case "core":
      return "核心源";
    case "optional":
      return "可选源";
    case "metadata":
      return "元数据";
  }
}

export function resolveSafeMetricUrl(ref: string | undefined, source: SourceHealth | undefined): string | null {
  const base = source?.homepage_url;
  if (ref) {
    if (ref.startsWith("https://") || ref.startsWith("http://")) {
      return ref;
    }
    if (ref.startsWith("/") && base) {
      try {
        const origin = new URL(base).origin;
        return `${origin}${ref}`;
      } catch {
        return base;
      }
    }
  }
  if (base && (base.startsWith("https://") || base.startsWith("http://"))) {
    return base;
  }
  return null;
}

export function formatIsoDateTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}
