import React from "react";
import { CalendarDays, Flame, Layers, Zap } from "lucide-react";
import { formatCompactTokens, formatExactTokens, formatPercent } from "../utils/format";

interface KpiStripProps {
  todayTokens: number;
  last7dTokens: number;
  thisMonthTokens: number;
  totalTokens: number;
  totalInput: number;
  totalCache: number;
  totalTurns: number;
  scopeLabel: string;
}

export const KpiStrip: React.FC<KpiStripProps> = ({
  todayTokens,
  last7dTokens,
  thisMonthTokens,
  totalTokens,
  totalInput,
  totalCache,
  totalTurns,
  scopeLabel,
}) => {
  const promptTotal = totalInput + totalCache;
  const cacheRate = formatPercent(totalCache, promptTotal);
  const dailyAvg7d = Math.round(last7dTokens / 7);

  const cards = [
    {
      label: "今日消耗",
      value: formatCompactTokens(todayTokens),
      exact: formatExactTokens(todayTokens),
      hint: todayTokens > 0 ? "实时同步本机日志" : "今日暂无新增记录",
      icon: Zap,
      accent: "text-sky-500 dark:text-sky-400",
    },
    {
      label: "近 7 天消耗",
      value: formatCompactTokens(last7dTokens),
      exact: formatExactTokens(last7dTokens),
      hint: `日均 ${formatCompactTokens(dailyAvg7d)} Tokens`,
      icon: Flame,
      accent: "text-blue-500 dark:text-blue-400",
    },
    {
      label: "本月消耗",
      value: formatCompactTokens(thisMonthTokens),
      exact: formatExactTokens(thisMonthTokens),
      hint: `缓存命中率 ${cacheRate}`,
      icon: CalendarDays,
      accent: "text-violet-500 dark:text-violet-400",
    },
    {
      label: `累计总量 (${scopeLabel})`,
      value: formatCompactTokens(totalTokens),
      exact: formatExactTokens(totalTokens),
      hint: `共 ${totalTurns.toLocaleString("en-US")} 次模型调用`,
      icon: Layers,
      accent: "text-emerald-500 dark:text-emerald-400",
    },
  ];

  return (
    <section className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
      {cards.map((c) => {
        const Icon = c.icon;
        return (
          <div
            key={c.label}
            title={`精确值：${c.exact} Tokens`}
            className="tp-card group rounded-2xl border border-slate-200/90 bg-white px-4 py-4 shadow-sm transition hover:border-slate-300 dark:border-white/[0.07] dark:bg-[#151518] dark:shadow-none dark:hover:border-white/[0.14]"
          >
            <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-zinc-400">
              <span className="truncate">{c.label}</span>
              <Icon className={`h-4 w-4 shrink-0 ${c.accent} opacity-85`} />
            </div>
            <div className="mt-2.5 font-mono text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
              {c.value}
            </div>
            <div className="mt-1.5 text-[11px] text-slate-500 dark:text-zinc-500">
              {c.hint}
            </div>
          </div>
        );
      })}
    </section>
  );
};
