import type {
  BucketId,
  EffortTier,
  MetricUnit,
  SourceHealth,
  SourceStatus,
  SourceTier,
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
  low: "Low",
  medium: "Med",
  high: "High",
  xhigh: "xHigh",
  max: "Max",
  default: "Default",
};

export const PROVIDER_COLORS: Record<string, string> = {
  openai: "#10B981",
  google: "#0EA5E9",
  anthropic: "#F59E0B",
  deepseek: "#06B6D4",
  qwen: "#3B82F6",
  alibaba: "#3B82F6",
  meta: "#0284C7",
  mistral: "#F97316",
  xai: "#71717A",
  zhipu: "#14B8A6",
  minimax: "#EC4899",
  moonshot: "#84CC16",
  bytedance: "#2563EB",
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
