import React from "react";
import {
  BarChart3,
  BookOpen,
  GitCompareArrows,
  History,
  Link2,
  Moon,
  ScatterChart,
  Sun,
} from "lucide-react";
import type { MainTab } from "../lib/urlSync";

interface HeaderProps {
  activeTab: MainTab;
  onTabChange: (tab: MainTab) => void;
  compareCount: number;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  onCopyShareUrl: () => void;
  onOpenMethodology: () => void;
}

const TABS: { id: MainTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "leaderboard", label: "总榜", icon: BarChart3 },
  { id: "pareto", label: "性价比图", icon: ScatterChart },
  { id: "compare", label: "对比", icon: GitCompareArrows },
  { id: "history", label: "历史", icon: History },
];

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  onTabChange,
  compareCount,
  theme,
  onToggleTheme,
  onCopyShareUrl,
  onOpenMethodology,
}) => {
  return (
    <>
      <header className="sticky top-0 z-30 border-b border-zinc-200 dark:border-zinc-800 bg-white/90 dark:bg-[#09090B]/90 backdrop-blur-md">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-5 h-13 flex items-center justify-between gap-4">
          {/* Brand */}
          <button
            type="button"
            onClick={() => onTabChange("leaderboard")}
            className="flex items-center gap-2.5 text-left shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 rounded-md py-1"
          >
            <span className="w-7 h-7 rounded-md bg-zinc-900 dark:bg-zinc-100 flex items-center justify-center shrink-0">
              <svg
                viewBox="0 0 24 24"
                className="w-4 h-4 text-white dark:text-zinc-950"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polygon points="12 3 21 19 3 19" />
                <line x1="12" y1="3" x2="12" y2="19" />
                <line x1="12" y1="11" x2="18.5" y2="19" />
              </svg>
            </span>
            <span className="text-[15px] font-semibold tracking-tight text-zinc-950 dark:text-zinc-50 whitespace-nowrap">
              AI 智榜 <span className="text-zinc-400 dark:text-zinc-500 font-normal">·</span> PrismRank
            </span>
          </button>

          {/* Desktop Navigation Tabs */}
          <nav
            aria-label="主导航"
            className="hidden sm:flex items-center gap-1 h-full"
          >
            {TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onTabChange(tab.id)}
                  className={`relative h-full px-3.5 text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                    isActive
                      ? "text-zinc-950 dark:text-zinc-50"
                      : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.id === "compare" && compareCount > 0 && (
                    <span className="font-mono tabular-nums text-[11px] font-semibold text-sky-600 dark:text-sky-400">
                      ({compareCount})
                    </span>
                  )}
                  {isActive && (
                    <span className="absolute bottom-0 left-2 right-2 h-[2px] bg-sky-500 rounded-full" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right Actions */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onCopyShareUrl}
              title="复制当前配方与筛选分享链接"
              className="h-8 px-2.5 sm:px-3 text-xs font-medium rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/80 hover:text-zinc-950 dark:hover:text-zinc-50 transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
            >
              <Link2 className="w-3.5 h-3.5 text-sky-500 shrink-0" />
              <span className="hidden md:inline">复制分享链接</span>
              <span className="md:hidden">分享</span>
            </button>

            <button
              type="button"
              onClick={onOpenMethodology}
              className="h-8 px-2.5 sm:px-3 text-xs font-medium rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/80 hover:text-zinc-950 dark:hover:text-zinc-50 transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
            >
              <BookOpen className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" />
              <span>方法论</span>
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === "dark" ? "切换至浅色模式" : "切换至深色模式"}
              title={theme === "dark" ? "切换至浅色模式" : "切换至深色模式"}
              className="h-8 w-8 rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-zinc-800/80 hover:text-zinc-950 dark:hover:text-zinc-50 transition-colors flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
            >
              {theme === "dark" ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Bottom Tab Bar (<640px) */}
      <nav
        aria-label="移动端主导航"
        className="sm:hidden fixed bottom-0 inset-x-0 z-30 h-14 border-t border-zinc-200 dark:border-zinc-800 bg-white/95 dark:bg-[#09090B]/95 backdrop-blur-md grid grid-cols-4"
      >
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onTabChange(tab.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                isActive
                  ? "text-sky-600 dark:text-sky-400"
                  : "text-zinc-500 dark:text-zinc-400"
              }`}
            >
              <span className="relative">
                <Icon className="w-4 h-4" />
                {tab.id === "compare" && compareCount > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 font-mono tabular-nums text-[10px] font-bold text-sky-500">
                    {compareCount}
                  </span>
                )}
              </span>
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
};
