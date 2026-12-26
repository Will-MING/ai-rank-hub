import React, { useId } from "react";
import { getProviderColor } from "../lib/formatters";

export type ProviderBrandId =
  | "openai"
  | "anthropic"
  | "google"
  | "deepseek"
  | "alibaba"
  | "zhipu"
  | "moonshot"
  | "minimax"
  | "meta"
  | "mistral"
  | "xai"
  | "xiaomi"
  | "tencent"
  | "bytedance"
  | "stepfun"
  | "amazon"
  | "nvidia"
  | "cohere"
  | "thinkingmachines"
  | "reflection"
  | "baidu"
  | "ibm"
  | "01ai"
  | "ai21"
  | "upstage"
  | "microsoft"
  | "subquadratic"
  | "inclusionai"
  | "fallback";

const PROVIDER_ALIASES: Record<string, Exclude<ProviderBrandId, "fallback">> = {
  openai: "openai",
  "open-ai": "openai",
  anthropic: "anthropic",
  claude: "anthropic",
  google: "google",
  deepmind: "google",
  "google-deepmind": "google",
  gemini: "google",
  deepseek: "deepseek",
  "deep-seek": "deepseek",
  alibaba: "alibaba",
  "alibaba-cloud": "alibaba",
  qwen: "alibaba",
  tongyi: "alibaba",
  zhipu: "zhipu",
  zhipuai: "zhipu",
  "zhipu-ai": "zhipu",
  zai: "zhipu",
  "z-ai": "zhipu",
  "z.ai": "zhipu",
  glm: "zhipu",
  moonshot: "moonshot",
  moonshotai: "moonshot",
  "moonshot-ai": "moonshot",
  kimi: "moonshot",
  minimax: "minimax",
  "mini-max": "minimax",
  meta: "meta",
  "meta-llama": "meta",
  "meta-ai": "meta",
  facebook: "meta",
  mistral: "mistral",
  mistralai: "mistral",
  "mistral-ai": "mistral",
  xai: "xai",
  "x-ai": "xai",
  "x.ai": "xai",
  grok: "xai",
  xiaomi: "xiaomi",
  mimo: "xiaomi",
  tencent: "tencent",
  hunyuan: "tencent",
  bytedance: "bytedance",
  "byte-dance": "bytedance",
  doubao: "bytedance",
  volcengine: "bytedance",
  seed: "bytedance",
  stepfun: "stepfun",
  "step-fun": "stepfun",
  amazon: "amazon",
  aws: "amazon",
  bedrock: "amazon",
  nvidia: "nvidia",
  cohere: "cohere",
  cohereforai: "cohere",
  thinkingmachines: "thinkingmachines",
  "thinking-machines": "thinkingmachines",
  "thinking-machines-lab": "thinkingmachines",
  reflection: "reflection",
  reflectionai: "reflection",
  "reflection-ai": "reflection",
  baidu: "baidu",
  ernie: "baidu",
  ibm: "ibm",
  "01ai": "01ai",
  "01-ai": "01ai",
  "01.ai": "01ai",
  zeroone: "01ai",
  yi: "01ai",
  ai21: "ai21",
  ai21labs: "ai21",
  "ai21-labs": "ai21",
  upstage: "upstage",
  microsoft: "microsoft",
  msft: "microsoft",
  subquadratic: "subquadratic",
  "sub-quadratic": "subquadratic",
  inclusionai: "inclusionai",
  "inclusion-ai": "inclusionai",
  ant: "inclusionai",
};

const FAMILY_PREFIX_RULES: readonly [RegExp, Exclude<ProviderBrandId, "fallback">][] = [
  [/^(gpt[-_\s.]?|chatgpt|o[134](?:[-_\s.]|$))/, "openai"],
  [/^claude/, "anthropic"],
  [/^(gemini|gemma|palm)/, "google"],
  [/^deepseek/, "deepseek"],
  [/^(qwen|qwq|qvq)/, "alibaba"],
  [/^(glm|chatglm|codegeex)/, "zhipu"],
  [/^(kimi|moonshot)/, "moonshot"],
  [/^(minimax|abab)/, "minimax"],
  [/^(muse|llama|meta[-_\s])/, "meta"],
  [/^(mistral|mixtral|codestral|magistral|pixtral|devstral|ministral)/, "mistral"],
  [/^grok/, "xai"],
  [/^(mimo|xiaomi)/, "xiaomi"],
  [/^(hy4|hy[-_\s.]?\d|hunyuan)/, "tencent"],
  [/^(doubao|seed[-_\s.]|bytedance)/, "bytedance"],
  [/^(step[-_\s.]?\d|stepfun)/, "stepfun"],
  [/^(nova[-_\s.]|titan[-_\s.]|amazon)/, "amazon"],
  [/^(nemotron|nvidia)/, "nvidia"],
  [/^(command[-_\s.]|aya[-_\s.]|cohere)/, "cohere"],
  [/^inkling/, "thinkingmachines"],
  [/^(beam[-_\s.]|reflection)/, "reflection"],
  [/^(ernie|baidu)/, "baidu"],
  [/^(granite|ibm)/, "ibm"],
  [/^(yi[-_\s.]|yi\d)/, "01ai"],
  [/^(jamba|jurassic|ai21)/, "ai21"],
  [/^(solar[-_\s.]|upstage)/, "upstage"],
  [/^(microsoft[-_\s.]?phi|phi[-_\s.]?\d)/, "microsoft"],
  [/^(subq|subquadratic)/, "subquadratic"],
  [/^(inclusionai|ling[-_\s.]?\d|ring[-_\s.]?\d)/, "inclusionai"],
];

export function resolveProviderBrand(
  provider?: string | null,
  familyId?: string | null,
  displayName?: string | null
): ProviderBrandId {
  const normProvider = (provider ?? "").trim().toLowerCase().replace(/\s+/g, "-");
  if (normProvider && normProvider !== "unknown") {
    const direct = PROVIDER_ALIASES[normProvider];
    if (direct) return direct;
    const compact = normProvider.replace(/[-_.]/g, "");
    const compactHit = PROVIDER_ALIASES[compact];
    if (compactHit) return compactHit;
  }

  const candidates = [familyId, displayName]
    .map((s) => (s ?? "").trim().toLowerCase())
    .filter(Boolean);

  for (const text of candidates) {
    for (const [pattern, brand] of FAMILY_PREFIX_RULES) {
      if (pattern.test(text)) return brand;
    }
  }

  return "fallback";
}

function getFallbackMonogram(
  provider?: string | null,
  providerLabel?: string | null,
  displayName?: string | null
): string {
  const cleanLabel = (providerLabel ?? "").trim();
  if (cleanLabel && cleanLabel.toLowerCase() !== "unknown") {
    const ascii = cleanLabel.match(/[A-Za-z0-9]+/g);
    if (ascii && ascii.length >= 2) {
      return `${ascii[0][0]}${ascii[1][0]}`.toUpperCase();
    }
    if (ascii && ascii.length === 1) {
      return ascii[0].slice(0, 2).toUpperCase();
    }
    return cleanLabel.slice(0, 1).toUpperCase();
  }
  const cleanProv = (provider ?? "").trim();
  if (cleanProv && cleanProv.toLowerCase() !== "unknown") {
    return cleanProv.slice(0, 2).toUpperCase();
  }
  const cleanName = (displayName ?? "").trim();
  if (cleanName) {
    const token = cleanName.match(/[A-Za-z0-9]+/);
    if (token) return token[0].slice(0, 2).toUpperCase();
    return cleanName.slice(0, 1).toUpperCase();
  }
  return "?";
}

export interface ProviderIconProps {
  provider?: string | null;
  familyId?: string | null;
  displayName?: string | null;
  providerLabel?: string | null;
  size?: number;
  className?: string;
}

export const ProviderIcon: React.FC<ProviderIconProps> = React.memo(
  ({ provider, familyId, displayName, providerLabel, size = 18, className = "" }) => {
    const uid = useId().replace(/:/g, "");
    const brand = resolveProviderBrand(provider, familyId, displayName);
    const commonProps = {
      width: size,
      height: size,
      "aria-hidden": true as const,
      focusable: false as const,
    };

    const wrap = (svg: React.ReactNode, colorClass = "") => (
      <span
        aria-hidden="true"
        className={`inline-flex items-center justify-center shrink-0 select-none ${colorClass} ${className}`}
        style={{ width: size, height: size }}
      >
        {svg}
      </span>
    );

    switch (brand) {
      case "openai":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="currentColor">
            <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.911 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.182a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .511 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.989 5.989 0 0 0 3.998-2.9 6.056 6.056 0 0 0-.748-7.073zm-9.022 12.608a4.476 4.476 0 0 1-2.876-1.041l.142-.08 4.778-2.758a.795.795 0 0 0 .393-.681v-6.737l2.02 1.169a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.495 4.494zm-9.661-4.125a4.471 4.471 0 0 1-.535-3.014l.142.085 4.783 2.758a.771.771 0 0 0 .781 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.499 4.499 0 0 1-6.141-1.646zM2.341 7.896a4.485 4.485 0 0 1 2.365-1.973V11.6a.766.766 0 0 0 .388.677l5.814 3.354-2.02 1.169a.076.076 0 0 1-.071 0l-4.83-2.787a4.504 4.504 0 0 1-1.646-6.117zm16.596 3.856L13.104 8.364 15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.104v-5.677a.79.79 0 0 0-.407-.667zm2.011-3.023-.142-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.062l4.83-2.787a4.499 4.499 0 0 1 6.68 4.66zM8.307 12.863l-2.02-1.164a.08.08 0 0 1-.038-.057V6.074a4.499 4.499 0 0 1 7.376-3.454l-.142.081-4.779 2.758a.795.795 0 0 0-.393.681zm1.097-2.365 2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z" />
          </svg>,
          "text-zinc-900 dark:text-zinc-50"
        );

      case "anthropic":
        return wrap(
          <svg {...commonProps} viewBox="-0.5 0 25 24" fill="currentColor">
            <path
              fillRule="evenodd"
              d="M17.304 3.541h-3.672l6.696 16.918H24L17.304 3.541Zm-10.608 0L0 20.459h3.744l1.369-3.553h7.005l1.37 3.553h3.744L10.536 3.541H6.696Zm-.371 10.223 2.291-5.946 2.292 5.946H6.325Z"
            />
          </svg>,
          "text-zinc-900 dark:text-zinc-50"
        );

      case "google":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            <path
              fill="#4285F4"
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
            />
            <path
              fill="#34A853"
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            />
            <path
              fill="#FBBC05"
              d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
            />
            <path
              fill="#EA4335"
              d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
            />
          </svg>
        );

      case "deepseek":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            <defs>
              <linearGradient id={`${uid}-ds`} x1="2" y1="5" x2="22" y2="20" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#6080FF" />
                <stop offset="100%" stopColor="#3B5BFF" />
              </linearGradient>
            </defs>
            {/* Stylized DeepSeek blue whale with upturned tail flukes and curved belly fin */}
            <path
              fill={`url(#${uid}-ds)`}
              fillRule="evenodd"
              d="M19.8 5.2c-1.15.22-2.18.92-2.72 1.92-.5-.88-1.44-1.44-2.46-1.44-.22 0-.4.17-.36.39.24 1.38.94 2.48 1.92 3.16-.58 1.55-1.7 3.02-3.3 3.86-.56-.72-1.44-1.28-2.64-1.36.44-.82.46-1.82.06-2.68-.11-.23-.41-.29-.6-.12-.84.72-1.26 1.76-1.16 2.74-1.36-.34-2.86-.1-4.12.7-1.7 1.08-2.62 2.94-2.42 4.84.22 2.06 1.84 3.74 4.02 4.18 2.84.56 6.22.02 8.78-1.8 2.54-1.82 4.14-4.76 4.46-8.18.14-1.46.78-2.78 1.84-3.74.38-.34.68-.98.58-1.64-.08-.58-.74-.96-1.48-.83h-.4ZM8.05 16.45a1.15 1.15 0 1 1 0-2.3 1.15 1.15 0 0 1 0 2.3Z"
            />
            <path
              d="M9.6 18.05c1.55.28 3.2-.14 4.35-1.15"
              stroke="#FFFFFF"
              strokeOpacity="0.65"
              strokeWidth="1.25"
              strokeLinecap="round"
            />
          </svg>
        );

      case "alibaba":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            <defs>
              <linearGradient id={`${uid}-qwen`} x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#6B6BFF" />
                <stop offset="100%" stopColor="#4353FF" />
              </linearGradient>
            </defs>
            {/* Qwen 6-fold geometric aperture star with natural hexagonal center */}
            <g fill={`url(#${uid}-qwen)`}>
              {[0, 60, 120, 180, 240, 300].map((deg) => (
                <path
                  key={deg}
                  transform={`rotate(${deg} 12 12)`}
                  d="M12.0 8.55L15.15 3.15c.28-.48.92-.62 1.38-.3l2.62 1.82c.46.32.56.96.22 1.41l-4.39 4.2L12.0 8.55Z"
                />
              ))}
            </g>
          </svg>
        );

      case "zhipu":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="currentColor">
            {/* Z.ai / Zhipu rounded square badge with true evenodd Z cutout */}
            <path
              fillRule="evenodd"
              d="M6.5 2h11A4.5 4.5 0 0 1 22 6.5v11a4.5 4.5 0 0 1-4.5 4.5h-11A4.5 4.5 0 0 1 2 17.5v-11A4.5 4.5 0 0 1 6.5 2Zm-.1 4.2v2.45h6.9l-6.9 6.7v2.45h11.2v-2.45h-6.9l6.9-6.7V6.2H6.4Z"
            />
          </svg>,
          "text-zinc-900 dark:text-white"
        );

      case "moonshot":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            {/* Kimi K + cyan dot mark */}
            <path
              fill="currentColor"
              d="M4.2 5.2h2.85v5.65L12.6 5.2h3.55l-5.75 5.95 6.1 7.65h-3.6L8.45 13.1l-1.4 1.45v4.25H4.2V5.2Z"
            />
            <circle cx="19.1" cy="6.6" r="2.25" fill="#38BDF8" />
          </svg>,
          "text-zinc-900 dark:text-zinc-50"
        );

      case "minimax":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            <defs>
              <linearGradient id={`${uid}-mm`} x1="2" y1="4" x2="22" y2="20" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#FF3B6B" />
                <stop offset="55%" stopColor="#FF5E5B" />
                <stop offset="100%" stopColor="#FF8A3D" />
              </linearGradient>
            </defs>
            {/* MiniMax coral-magenta rhythmic wave bars forming stylized M-orb */}
            <rect x="2.4" y="8.6" width="2.7" height="7.6" rx="1.35" fill={`url(#${uid}-mm)`} />
            <rect x="6.5" y="4.8" width="2.7" height="14.4" rx="1.35" fill={`url(#${uid}-mm)`} />
            <rect x="10.65" y="7.2" width="2.7" height="10.6" rx="1.35" fill={`url(#${uid}-mm)`} />
            <rect x="14.8" y="4.8" width="2.7" height="14.4" rx="1.35" fill={`url(#${uid}-mm)`} />
            <rect x="18.9" y="8.6" width="2.7" height="7.6" rx="1.35" fill={`url(#${uid}-mm)`} />
          </svg>
        );

      case "meta":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            <defs>
              <linearGradient id={`${uid}-meta`} x1="2" y1="6" x2="22" y2="18" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#0081FB" />
                <stop offset="50%" stopColor="#0064E0" />
                <stop offset="100%" stopColor="#0082FB" />
              </linearGradient>
            </defs>
            {/* Meta blue infinity loop */}
            <path
              d="M4.1 14.35c0-3.55 2.05-6.95 4.35-6.95 1.85 0 3.05 1.75 4.45 4.25l.35.62c1.28 2.28 2.4 3.93 3.95 3.93 1.55 0 2.7-1.4 2.7-3.45 0-2.9-1.7-5.35-3.65-5.35-1.45 0-2.5 1.05-3.4 2.55"
              stroke={`url(#${uid}-meta)`}
              strokeWidth="2.35"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M19.9 12.75c0 2.05-1.15 3.45-2.7 3.45-1.55 0-2.67-1.65-3.95-3.93l-.35-.62c-1.4-2.5-2.6-4.25-4.45-4.25-2.3 0-4.35 3.4-4.35 6.95 0 1.9 1.08 3.25 2.58 3.25 1.42 0 2.46-.95 3.72-3.05"
              stroke={`url(#${uid}-meta)`}
              strokeWidth="2.35"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        );

      case "mistral":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            {/* Official 7x5 Mistral pixel-M in 5 signature color bands */}
            <rect x="4.5" y="4.5" width="3" height="3" fill="#FFD800" />
            <rect x="16.5" y="4.5" width="3" height="3" fill="#FFD800" />

            <rect x="4.5" y="7.5" width="6" height="3" fill="#FFAF00" />
            <rect x="13.5" y="7.5" width="6" height="3" fill="#FFAF00" />

            <rect x="4.5" y="10.5" width="15" height="3" fill="#FF8205" />

            <rect x="4.5" y="13.5" width="3" height="3" fill="#FA500F" />
            <rect x="10.5" y="13.5" width="3" height="3" fill="#FA500F" />
            <rect x="16.5" y="13.5" width="3" height="3" fill="#FA500F" />

            <rect x="1.5" y="16.5" width="9" height="3" fill="#E10500" />
            <rect x="13.5" y="16.5" width="9" height="3" fill="#E10500" />
          </svg>
        );

      case "xai":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="currentColor">
            {/* Stylized xAI geometric slash-X + right vertical pillar */}
            <path d="M2.6 8.9h3.7l4.75 6.75-1.85 2.65L2.6 8.9Z" />
            <path d="M2.6 20.5h3.7l2.55-3.65-1.85-2.65L2.6 20.5Z" />
            <path d="M17.8 3.5h3.6L11.55 17.6 9.7 14.95 17.8 3.5Z" />
            <path d="M18.35 10.95V20.5h3.05V6.6l-3.05 4.35Z" />
          </svg>,
          "text-zinc-900 dark:text-zinc-50"
        );

      case "xiaomi":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            {/* Xiaomi iconic squircle badge with crisp geometric MI */}
            <rect x="2" y="2" width="20" height="20" rx="6" fill="#FF6900" />
            <path
              fill="#FFFFFF"
              d="M6.2 16.4V8.5h5.2c1.55 0 2.55.9 2.55 2.45v5.45h-2.05v-5.15c0-.58-.32-.9-.95-.9H8.25v6.05H6.2Zm3.05-4.35h1.85v4.35H9.25v-4.35Zm6.5-3.55h2.05v7.9h-2.05V8.5Z"
            />
          </svg>
        );

      case "tencent":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            <defs>
              <linearGradient id={`${uid}-tc1`} x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#38BDF8" />
                <stop offset="55%" stopColor="#0070F3" />
                <stop offset="100%" stopColor="#0044C4" />
              </linearGradient>
              <linearGradient id={`${uid}-tc2`} x1="4" y1="4" x2="18" y2="16" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#E0F2FE" />
                <stop offset="100%" stopColor="#38BDF8" />
              </linearGradient>
            </defs>
            {/* Tencent Hunyuan swirling blue sphere */}
            <circle cx="12" cy="12" r="9.8" fill={`url(#${uid}-tc1)`} />
            <path
              fill={`url(#${uid}-tc2)`}
              d="M12 2.2A9.8 9.8 0 0 0 3.3 16.5c.85-3.25 3.65-5.35 7.2-5.45 2.8-.08 5.2-1.45 6.45-3.95A9.75 9.75 0 0 0 12 2.2Z"
            />
            <path
              d="M6.3 17.6c1.55-2.6 4.4-4.05 7.65-4.1 2.25-.03 4.2-.85 5.45-2.4"
              stroke="#FFFFFF"
              strokeOpacity="0.82"
              strokeWidth="1.65"
              strokeLinecap="round"
            />
          </svg>
        );

      case "bytedance":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            {/* ByteDance 4 slanted gradient bars */}
            <g transform="skewX(-8) translate(1.8 0)">
              <rect x="2.6" y="7.5" width="3.1" height="11.5" rx="1.2" fill="#325AB4" />
              <rect x="7.3" y="10.2" width="3.1" height="8.8" rx="1.2" fill="#3C8CFF" />
              <rect x="12.0" y="6.8" width="3.1" height="10.2" rx="1.2" fill="#00C8D2" />
              <rect x="16.7" y="4.2" width="3.1" height="14.8" rx="1.2" fill="#38E8D6" />
            </g>
          </svg>
        );

      case "stepfun":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            <defs>
              <linearGradient id={`${uid}-sf`} x1="3" y1="20" x2="21" y2="4" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#1D4ED8" />
                <stop offset="100%" stopColor="#38BDF8" />
              </linearGradient>
            </defs>
            {/* StepFun ascending celestial steps + star spark */}
            <path
              fill={`url(#${uid}-sf)`}
              d="M3.2 15.8h5.2v-4.1h5.2V7.6h7.2v3.1h-4.1v4.1h-5.2v4.1H3.2v-3.1Z"
            />
            <path
              fill="#38BDF8"
              d="M7.5 3.6l.95 2.05 2.05.95-2.05.95-.95 2.05-.95-2.05-2.05-.95 2.05-.95.95-2.05Z"
            />
          </svg>
        );

      case "amazon":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            {/* Clean lowercase 'a' + iconic Amazon orange smile arrow */}
            <path
              fill="currentColor"
              d="M13.95 11.45v-.55c0-1.52-.9-2.25-2.55-2.25-1.15 0-2.18.38-2.85.92l-.92-1.65c1.05-.78 2.48-1.22 4.08-1.22 2.85 0 4.55 1.42 4.55 4.25v4.85h-2.1v-.95c-.78.78-1.82 1.18-3.05 1.18-2.08 0-3.52-1.15-3.52-2.92 0-1.85 1.48-2.88 4.02-2.88h2.34Zm0 1.48h-2.02c-1.35 0-2.08.45-2.08 1.25 0 .75.62 1.2 1.62 1.2 1.38 0 2.48-.8 2.48-2.02v-.43Z"
            />
            <path
              d="M4.2 17.85c3.95 2.35 10.65 2.45 15.1-.15"
              stroke="#FF9900"
              strokeWidth="2.1"
              strokeLinecap="round"
            />
            <path
              d="M17.3 16.45l2.65.9-.75 2.65"
              stroke="#FF9900"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>,
          "text-zinc-900 dark:text-zinc-50"
        );

      case "nvidia":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            {/* NVIDIA green badge with iconic swirling eye */}
            <rect x="2" y="2" width="20" height="20" rx="5" fill="#76B900" />
            <path
              d="M5.2 12.2c1.65-2.8 4.2-4.35 7.25-4.35 3.35 0 5.8 1.85 6.65 4.45-1.55 2.65-4.15 4.3-7.15 4.3-2.55 0-4.65-1.1-5.8-2.95"
              stroke="#FFFFFF"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M8.4 12.35c.85-1.55 2.3-2.35 4.05-2.35 1.85 0 3.25 1 3.75 2.4-.9 1.4-2.25 2.2-3.95 2.2-1.1 0-2.05-.42-2.65-1.15"
              stroke="#FFFFFF"
              strokeWidth="1.65"
              strokeLinecap="round"
            />
            <circle cx="12.4" cy="12.25" r="1.15" fill="#FFFFFF" />
          </svg>
        );

      case "cohere":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            {/* Cohere organic 3-cell capsule emblem */}
            <path
              fill="#FF7759"
              d="M12.2 4.2c3.8 0 6.5 1.9 6.5 4.55 0 2.35-2.05 3.95-5.35 4.2l-3.95.3c-3.15.22-5.4-1.45-5.4-4.15C4 6.1 7.6 4.2 12.2 4.2Z"
            />
            <path
              fill="#2DD4BF"
              d="M9.6 14.35c2.95 0 4.85 1.25 4.85 2.95 0 1.65-1.85 2.85-4.85 2.85-2.95 0-5.1-1.2-5.1-2.85 0-1.7 2.15-2.95 5.1-2.95Z"
            />
            <circle cx="17.85" cy="17.15" r="2.75" fill="#A855F7" />
          </svg>
        );

      case "thinkingmachines":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            {/* Thinking Machines Lab geometric prism / ink-nib mark */}
            <rect
              x="2.6"
              y="2.6"
              width="18.8"
              height="18.8"
              rx="4.5"
              stroke="currentColor"
              strokeWidth="1.8"
            />
            <path
              fill="currentColor"
              d="M6.8 7.4h10.4v2.2h-4.1v7.2h-2.2V9.6H6.8V7.4Z"
            />
            <circle cx="16.5" cy="15.8" r="1.55" fill="#38BDF8" />
          </svg>,
          "text-zinc-900 dark:text-zinc-100"
        );

      case "reflection":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            <defs>
              <linearGradient id={`${uid}-ref`} x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#38BDF8" />
                <stop offset="100%" stopColor="#818CF8" />
              </linearGradient>
            </defs>
            {/* Reflection AI mirrored light beams (Beam) */}
            <path fill="#38BDF8" d="M3.2 12L10.3 4.6v14.8L3.2 12Z" />
            <path fill={`url(#${uid}-ref)`} d="M20.8 12L13.7 4.6v14.8L20.8 12Z" />
            <rect x="11.35" y="3.6" width="1.3" height="16.8" rx="0.65" fill="#E0F2FE" />
          </svg>
        );

      case "baidu":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            {/* Baidu iconic blue paw print */}
            <g fill="#3B82F6">
              <ellipse cx="5.2" cy="10.2" rx="2.05" ry="2.75" transform="rotate(-18 5.2 10.2)" />
              <ellipse cx="9.6" cy="6.4" rx="2.05" ry="2.8" transform="rotate(-6 9.6 6.4)" />
              <ellipse cx="14.6" cy="6.4" rx="2.05" ry="2.8" transform="rotate(6 14.6 6.4)" />
              <ellipse cx="18.9" cy="10.2" rx="2.05" ry="2.75" transform="rotate(18 18.9 10.2)" />
              <path d="M12 10.8c-3.15 0-5.85 2.45-5.85 5.15 0 2.05 1.65 3.45 3.85 3.45 1.15 0 1.6-.35 2-.35s.85.35 2 .35c2.2 0 3.85-1.4 3.85-3.45 0-2.7-2.7-5.15-5.85-5.15Z" />
            </g>
          </svg>
        );

      case "ibm":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            {/* IBM blue 5-stripe geometric badge */}
            <rect x="2" y="2" width="20" height="20" rx="4.5" fill="#0F62FE" />
            <g fill="#FFFFFF">
              <rect x="5.2" y="6.0" width="13.6" height="1.7" rx="0.4" />
              <rect x="5.2" y="9.1" width="13.6" height="1.7" rx="0.4" />
              <rect x="7.4" y="12.2" width="9.2" height="1.7" rx="0.4" />
              <rect x="5.2" y="15.3" width="13.6" height="1.7" rx="0.4" />
            </g>
          </svg>
        );

      case "01ai":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            {/* 01.AI crisp emerald 01 mark */}
            <rect x="2" y="2" width="20" height="20" rx="5" fill="#10B981" fillOpacity="0.16" stroke="#10B981" strokeWidth="1.5" />
            <rect x="5.6" y="7.2" width="6.2" height="9.6" rx="3.1" stroke="#10B981" strokeWidth="2.1" />
            <path d="M16.2 7.4v9.4" stroke="#10B981" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M14.3 9.1l1.9-1.7" stroke="#10B981" strokeWidth="1.9" strokeLinecap="round" />
          </svg>
        );

      case "ai21":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            <defs>
              <linearGradient id={`${uid}-ai21`} x1="2" y1="3" x2="22" y2="21" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#EC4899" />
                <stop offset="100%" stopColor="#8B5CF6" />
              </linearGradient>
            </defs>
            <rect x="2" y="2" width="20" height="20" rx="5" fill={`url(#${uid}-ai21)`} />
            <path
              fill="#FFFFFF"
              d="M6.4 10.35c0-1.75 1.35-2.95 3.35-2.95 1.9 0 3.15 1.05 3.15 2.65 0 1.25-.7 2.15-2.1 3.1l-1.9 1.3h4.1v1.85H6.2v-1.65l3.25-2.3c1.05-.75 1.45-1.3 1.45-2.05 0-.7-.5-1.15-1.25-1.15-.8 0-1.35.48-1.4 1.25H6.4v-.05Zm9.65-2.85h1.95v8.8h-2.05V9.65l-1.55.95v-1.8l1.65-1.3Z"
            />
          </svg>
        );

      case "upstage":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            <defs>
              <linearGradient id={`${uid}-up`} x1="3" y1="20" x2="21" y2="4" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#6D28D9" />
                <stop offset="100%" stopColor="#C084FC" />
              </linearGradient>
            </defs>
            <rect x="2" y="2" width="20" height="20" rx="5.5" fill={`url(#${uid}-up)`} />
            <path
              d="M7.5 7.5v5.1a4.5 4.5 0 0 0 9 0V7.5"
              stroke="#FFFFFF"
              strokeWidth="2.4"
              strokeLinecap="round"
            />
          </svg>
        );

      case "microsoft":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            <rect x="2.5" y="2.5" width="8.7" height="8.7" rx="1" fill="#F25022" />
            <rect x="12.8" y="2.5" width="8.7" height="8.7" rx="1" fill="#7FBA00" />
            <rect x="2.5" y="12.8" width="8.7" height="8.7" rx="1" fill="#00A4EF" />
            <rect x="12.8" y="12.8" width="8.7" height="8.7" rx="1" fill="#FFB900" />
          </svg>
        );

      case "subquadratic":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            <defs>
              <linearGradient id={`${uid}-sq`} x1="2" y1="3" x2="22" y2="21" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#6366F1" />
                <stop offset="100%" stopColor="#06B6D4" />
              </linearGradient>
            </defs>
            <rect x="2" y="2" width="20" height="20" rx="5.5" fill={`url(#${uid}-sq)`} />
            <path
              d="M6.4 15.8c1.4-4.6 3.5-7.4 5.6-7.4 2.1 0 3.3 2.5 5.6 2.5"
              stroke="#FFFFFF"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <circle cx="17.6" cy="10.9" r="1.4" fill="#FFFFFF" />
          </svg>
        );

      case "inclusionai":
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            <defs>
              <linearGradient id={`${uid}-inc`} x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#10B981" />
                <stop offset="100%" stopColor="#0EA5E9" />
              </linearGradient>
            </defs>
            <rect x="2" y="2" width="20" height="20" rx="5.5" fill={`url(#${uid}-inc)`} />
            <path
              d="M12 5.6L17.4 12 12 18.4 6.6 12 12 5.6Z"
              stroke="#FFFFFF"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <circle cx="12" cy="12" r="1.8" fill="#FFFFFF" />
          </svg>
        );

      case "fallback":
      default: {
        const key = (provider && provider !== "unknown" ? provider : displayName) ?? "other";
        const color = getProviderColor(key);
        const monogram = getFallbackMonogram(provider, providerLabel, displayName);
        return wrap(
          <svg {...commonProps} viewBox="0 0 24 24" fill="none">
            <rect
              x="2"
              y="2"
              width="20"
              height="20"
              rx="5.5"
              fill={color}
              fillOpacity="0.16"
              stroke={color}
              strokeOpacity="0.55"
              strokeWidth="1.5"
            />
            <text
              x="12"
              y="12.6"
              textAnchor="middle"
              dominantBaseline="central"
              fill={color}
              fontSize={monogram.length > 1 ? "9.5" : "11.5"}
              fontWeight="700"
              fontFamily="Inter, system-ui, sans-serif"
            >
              {monogram}
            </text>
          </svg>
        );
      }
    }
  }
);

ProviderIcon.displayName = "ProviderIcon";
