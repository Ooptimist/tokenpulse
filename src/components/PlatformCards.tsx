import React from "react";
import { AlertCircle, CheckCircle2, FolderOpen } from "lucide-react";
import { PlatformSummary } from "../types";
import { formatCompactTokens, formatPercent } from "../utils/format";

interface PlatformCardsProps {
  platforms: PlatformSummary[];
  platformFilter: string;
  onSelectFilter: (id: string) => void;
  onTogglePlatform: (id: string, enabled: boolean) => void;
  onOpenSettings: () => void;
}

export const PlatformCards: React.FC<PlatformCardsProps> = ({
  platforms,
  platformFilter,
  onSelectFilter,
  onTogglePlatform,
  onOpenSettings,
}) => {
  const grandTotal = platforms
    .filter((p) => p.enabled)
    .reduce((acc, p) => acc + p.total.totalTokens, 0);

  return (
    <section>
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {platforms.map((p) => {
          const isSelected = platformFilter === p.id;
          const sharePct =
            p.enabled && grandTotal > 0
              ? (p.total.totalTokens / grandTotal) * 100
              : 0;

          return (
            <div
              key={p.id}
              onClick={() => {
                if (!p.enabled) return;
                onSelectFilter(isSelected ? "all" : p.id);
              }}
              className={`tp-card relative rounded-2xl border px-4 py-4 transition ${
                !p.enabled
                  ? "border-slate-200/70 bg-slate-100/70 opacity-65 dark:border-white/[0.05] dark:bg-[#121215]/70"
                  : isSelected
                    ? "cursor-pointer border-sky-500/70 bg-sky-50/70 shadow-sm ring-1 ring-sky-500/35 dark:border-sky-400/60 dark:bg-[#181b22] dark:ring-sky-400/30"
                    : "cursor-pointer border-slate-200/90 bg-white shadow-sm hover:border-slate-300 dark:border-white/[0.07] dark:bg-[#151518] dark:shadow-none dark:hover:border-white/[0.16]"
              }`}
            >
              {/* Top Row: Name + Enable Switch */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{
                      backgroundColor: p.enabled ? p.accentColor : "#94a3b8",
                      boxShadow: p.enabled ? `0 0 10px ${p.accentColor}77` : "none",
                    }}
                  />
                  <span className="truncate text-[15px] font-semibold text-slate-900 dark:text-white">
                    {p.name}
                  </span>
                </div>

                {/* Toggle Switch */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={p.enabled}
                  aria-label={`切换接入 ${p.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onTogglePlatform(p.id, !p.enabled);
                  }}
                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                    p.enabled ? "bg-sky-500" : "bg-slate-300 dark:bg-zinc-700"
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                      p.enabled ? "translate-x-4.5" : "translate-x-1"
                    }`}
                  />
                </button>
              </div>

              {/* Status badge row */}
              <div className="mt-1.5 flex items-center gap-1.5">
                {p.enabled && p.pathExists && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-500 dark:bg-white/[0.06] dark:text-zinc-400">
                    <CheckCircle2 className="h-2.5 w-2.5 text-emerald-500 dark:text-emerald-400" />
                    {p.filesScanned} 个日志
                  </span>
                )}
                {p.enabled && !p.pathExists && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenSettings();
                    }}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] text-amber-700 dark:bg-amber-500/15 dark:text-amber-300"
                  >
                    <AlertCircle className="h-2.5 w-2.5" />
                    未找到目录
                  </button>
                )}
              </div>

              {/* Main Metric */}
              <div className="mt-3 flex items-baseline justify-between">
                <div className="font-mono text-2xl font-semibold text-slate-900 dark:text-white">
                  {p.enabled ? formatCompactTokens(p.total.totalTokens) : "未接入"}
                </div>
                {p.enabled && (
                  <span className="text-xs font-medium text-slate-500 dark:text-zinc-400">
                    占比 {formatPercent(p.total.totalTokens, grandTotal)}
                  </span>
                )}
              </div>

              {/* Share Progress Bar */}
              <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/[0.06]">
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{
                    width: `${Math.min(100, sharePct)}%`,
                    backgroundColor: p.accentColor,
                  }}
                />
              </div>

              {/* Micro stats footer */}
              <div className="mt-3 flex items-center justify-between text-[11px] text-slate-500 dark:text-zinc-500">
                {p.enabled ? (
                  <>
                    <span>
                      今日{" "}
                      <strong className="font-mono text-slate-700 dark:text-zinc-300">
                        {formatCompactTokens(p.todayTokens)}
                      </strong>
                      {" · "}7日{" "}
                      <strong className="font-mono text-slate-700 dark:text-zinc-300">
                        {formatCompactTokens(p.last7dTokens)}
                      </strong>
                    </span>
                    <span>
                      {p.lastActiveDate ? `最近 ${p.lastActiveDate.slice(5)}` : "暂无"}
                    </span>
                  </>
                ) : (
                  <span className="inline-flex items-center gap-1 text-slate-500 dark:text-zinc-500">
                    <FolderOpen className="h-3 w-3" />
                    开启开关后自动统计该平台
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
