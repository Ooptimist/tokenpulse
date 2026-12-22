import React, { useMemo } from "react";
import { ModelUsageRow, PlatformSummary } from "../types";
import { formatCompactTokens, formatPercent } from "../utils/format";

interface BreakdownPanelProps {
  platforms: PlatformSummary[];
  models: ModelUsageRow[];
  platformFilter: string;
}

export const BreakdownPanel: React.FC<BreakdownPanelProps> = ({
  platforms,
  models,
  platformFilter,
}) => {
  const platformMap = useMemo(() => {
    const m = new Map<string, PlatformSummary>();
    for (const p of platforms) m.set(p.id, p);
    return m;
  }, [platforms]);

  const filteredPlatforms = useMemo(
    () =>
      platforms.filter(
        (p) => p.enabled && (platformFilter === "all" || p.id === platformFilter)
      ),
    [platforms, platformFilter]
  );

  const totals = useMemo(() => {
    let input = 0;
    let cache = 0;
    let output = 0;
    for (const p of filteredPlatforms) {
      input += p.total.inputTokens;
      cache += p.total.cacheReadTokens;
      output += p.total.outputTokens;
    }
    return { input, cache, output, total: input + cache + output };
  }, [filteredPlatforms]);

  const topModels = useMemo(() => {
    const list = models.filter(
      (m) => platformFilter === "all" || m.platform === platformFilter
    );
    return list.slice(0, 8);
  }, [models, platformFilter]);

  const maxModelTokens = Math.max(1, topModels[0]?.totalTokens ?? 1);

  return (
    <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* Left: Token Type Composition */}
      <div className="tp-card rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm dark:border-white/[0.07] dark:bg-[#151518] dark:shadow-none lg:col-span-5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Token 构成分布
          </h3>
          <span className="text-xs text-slate-500 dark:text-zinc-500">
            总计 {formatCompactTokens(totals.total)}
          </span>
        </div>

        {/* Stacked bar */}
        <div className="mt-4 flex h-3 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/[0.06]">
          {totals.total > 0 && (
            <>
              <div
                style={{ width: `${(totals.input / totals.total) * 100}%` }}
                className="bg-blue-500 transition-all duration-500"
                title={`新增输入: ${formatCompactTokens(totals.input)}`}
              />
              <div
                style={{ width: `${(totals.cache / totals.total) * 100}%` }}
                className="bg-sky-400 dark:bg-sky-300 transition-all duration-500"
                title={`缓存命中: ${formatCompactTokens(totals.cache)}`}
              />
              <div
                style={{ width: `${(totals.output / totals.total) * 100}%` }}
                className="bg-emerald-500 dark:bg-emerald-400 transition-all duration-500"
                title={`模型输出: ${formatCompactTokens(totals.output)}`}
              />
            </>
          )}
        </div>

        {/* Detailed rows */}
        <div className="mt-5 space-y-3">
          {[
            {
              label: "新增输入 (Input)",
              value: totals.input,
              color: "bg-blue-500",
              desc: "未命中缓存的上下文与提问",
            },
            {
              label: "缓存读取 (Cache Read)",
              value: totals.cache,
              color: "bg-sky-400 dark:bg-sky-300",
              desc: "命中 Prompt 缓存，大幅节省成本",
            },
            {
              label: "模型输出 (Output)",
              value: totals.output,
              color: "bg-emerald-500 dark:bg-emerald-400",
              desc: "推理思考与最终回复内容",
            },
          ].map((item) => (
            <div
              key={item.label}
              className="tp-subcard flex items-center justify-between rounded-xl bg-slate-50 px-3.5 py-2.5 dark:bg-white/[0.025]"
            >
              <div className="flex items-center gap-2.5">
                <span className={`h-2.5 w-2.5 rounded-sm ${item.color}`} />
                <div>
                  <div className="text-xs font-medium text-slate-800 dark:text-zinc-200">
                    {item.label}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-zinc-500">
                    {item.desc}
                  </div>
                </div>
              </div>
              <div className="text-right">
                <div className="font-mono text-sm font-semibold text-slate-900 dark:text-white">
                  {formatCompactTokens(item.value)}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-zinc-500">
                  {formatPercent(item.value, totals.total)}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Right: Top Models Leaderboard */}
      <div className="tp-card rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm dark:border-white/[0.07] dark:bg-[#151518] dark:shadow-none lg:col-span-7">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            模型消耗排行
          </h3>
          <span className="text-xs text-slate-500 dark:text-zinc-500">
            Top {topModels.length}
          </span>
        </div>

        {topModels.length === 0 ? (
          <div className="flex h-44 items-center justify-center text-xs text-slate-400 dark:text-zinc-500">
            当前筛选条件下暂无模型用量记录
          </div>
        ) : (
          <div className="mt-4 space-y-2.5">
            {topModels.map((m) => {
              const pmeta = platformMap.get(m.platform);
              const pct = (m.totalTokens / maxModelTokens) * 100;
              return (
                <div key={`${m.platform}-${m.model}`} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
                        style={{
                          backgroundColor: `${pmeta?.accentColor ?? "#3b82f6"}22`,
                          color: pmeta?.accentColor ?? "#3b82f6",
                        }}
                      >
                        {pmeta?.name ?? m.platform}
                      </span>
                      <span className="truncate font-mono text-slate-800 dark:text-zinc-200">
                        {m.model}
                      </span>
                    </div>
                    <div className="ml-3 flex shrink-0 items-center gap-3">
                      <span className="text-[11px] text-slate-500 dark:text-zinc-500">
                        {m.turns.toLocaleString("en-US")} 次
                      </span>
                      <span className="w-16 text-right font-mono font-medium text-slate-900 dark:text-white">
                        {formatCompactTokens(m.totalTokens)}
                      </span>
                    </div>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/[0.05]">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{
                        width: `${Math.max(2, pct)}%`,
                        backgroundColor: pmeta?.accentColor ?? "#3b82f6",
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
