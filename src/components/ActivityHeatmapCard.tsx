import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ActivityViewMode, DailyPlatformRow, PlatformSummary, ThemeMode } from "../types";
import { CustomSelect } from "./CustomSelect";
import {
  buildYearGrid,
  computeIntensityLevel,
  formatCompactTokens,
  formatDateZh,
  formatExactTokens,
  getHeatmapPalette,
} from "../utils/format";

interface Props {
  year: number;
  availableYears: number[];
  onYearChange: (year: number) => void;
  viewMode: ActivityViewMode;
  onViewModeChange: (mode: ActivityViewMode) => void;
  platformFilter: string;
  daily: DailyPlatformRow[];
  platforms: PlatformSummary[];
  theme: ThemeMode;
}

interface DayAgg {
  total: number;
  input: number;
  cache: number;
  output: number;
  turns: number;
  byPlatform: Record<string, number>;
}

interface WeekAgg {
  col: number;
  startDate: string;
  endDate: string;
  total: number;
  byPlatform: Record<string, number>;
}

interface HoverState {
  key: string;
  title: string;
  subtitle?: string;
  total: number;
  input?: number;
  cache?: number;
  output?: number;
  turns?: number;
  byPlatform?: Record<string, number>;
  x: number;
  y: number;
}

const VIEW_TABS: Array<{ id: ActivityViewMode; label: string }> = [
  { id: "daily", label: "每天" },
  { id: "weekly", label: "每周" },
  { id: "cumulative", label: "累计总量" },
];

export const ActivityHeatmapCard: React.FC<Props> = ({
  year,
  availableYears,
  onYearChange,
  viewMode,
  onViewModeChange,
  platformFilter,
  daily,
  platforms,
  theme,
}) => {
  const [hover, setHover] = useState<HoverState | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const [tipSize, setTipSize] = useState<{ w: number; h: number }>({
    w: 256,
    h: 170,
  });
  const isDark = theme === "dark";

  useLayoutEffect(() => {
    if (!hover || !tooltipRef.current) return;
    const rect = tooltipRef.current.getBoundingClientRect();
    if (
      Math.abs(rect.width - tipSize.w) > 1 ||
      Math.abs(rect.height - tipSize.h) > 1
    ) {
      setTipSize({ w: rect.width, h: rect.height });
    }
  }, [hover, tipSize.w, tipSize.h]);

  const tooltipPos = useMemo(() => {
    if (!hover) return null;
    const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
    const vh = typeof window !== "undefined" ? window.innerHeight : 800;
    const margin = 12;
    const gap = 18;
    const w = tipSize.w;
    const h = tipSize.h;

    const fitsRight = hover.x + gap + w <= vw - margin;
    const fitsLeft = hover.x - gap - w >= margin;
    const fitsAbove = hover.y - gap - h >= margin;
    const fitsBelow = hover.y + gap + h <= vh - margin;

    let left: number;
    let top: number;

    if (fitsRight || fitsLeft) {
      // Strictly separated horizontally from the hovered cell/cursor
      left = fitsRight ? hover.x + gap : hover.x - gap - w;
      if (fitsAbove) {
        top = hover.y - h * 0.45;
      } else if (fitsBelow) {
        top = hover.y + gap;
      } else {
        top = hover.y - h / 2;
      }
      top = Math.max(margin, Math.min(top, vh - margin - h));
    } else {
      // Narrow viewport fallback: strictly separate vertically (above or below cursor)
      left = Math.max(margin, Math.min(hover.x - w / 2, vw - margin - w));
      if (fitsAbove) {
        top = hover.y - gap - h;
      } else if (fitsBelow) {
        top = hover.y + gap;
      } else {
        const spaceAbove = hover.y - margin;
        const spaceBelow = vh - margin - hover.y;
        top =
          spaceAbove >= spaceBelow
            ? Math.max(margin, hover.y - gap - h)
            : Math.min(vh - margin - h, hover.y + gap);
      }
    }

    return { left: Math.round(left), top: Math.round(top) };
  }, [hover, tipSize]);

  const platformMeta = useMemo(() => {
    const map = new Map<string, PlatformSummary>();
    for (const p of platforms) map.set(p.id, p);
    return map;
  }, [platforms]);

  const yearPrefix = `${year}-`;
  const grid = useMemo(() => buildYearGrid(year), [year]);
  const palette = useMemo(
    () => getHeatmapPalette(platformFilter, theme),
    [platformFilter, theme]
  );

  const dayMap = useMemo(() => {
    const map = new Map<string, DayAgg>();
    for (const row of daily) {
      if (!row.date.startsWith(yearPrefix)) continue;
      if (platformFilter !== "all" && row.platform !== platformFilter) continue;

      let agg = map.get(row.date);
      if (!agg) {
        agg = { total: 0, input: 0, cache: 0, output: 0, turns: 0, byPlatform: {} };
        map.set(row.date, agg);
      }
      agg.total += row.totalTokens;
      agg.input += row.inputTokens;
      agg.cache += row.cacheReadTokens;
      agg.output += row.outputTokens;
      agg.turns += row.turns;
      agg.byPlatform[row.platform] = (agg.byPlatform[row.platform] ?? 0) + row.totalTokens;
    }
    return map;
  }, [daily, yearPrefix, platformFilter]);

  const positiveValues = useMemo(() => {
    const vals: number[] = [];
    for (const d of dayMap.values()) {
      if (d.total > 0) vals.push(d.total);
    }
    vals.sort((a, b) => a - b);
    return vals;
  }, [dayMap]);

  const yearTotal = useMemo(() => {
    let sum = 0;
    for (const d of dayMap.values()) sum += d.total;
    return sum;
  }, [dayMap]);

  const activeDaysCount = positiveValues.length;

  const weeklyData = useMemo<WeekAgg[]>(() => {
    const weeks: WeekAgg[] = [];
    for (let col = 0; col < grid.weeks; col++) {
      const colCells = grid.cells.filter((c) => c.col === col && c.inYear);
      if (colCells.length === 0) continue;
      let total = 0;
      const byPlatform: Record<string, number> = {};
      for (const c of colCells) {
        const d = dayMap.get(c.date);
        if (!d) continue;
        total += d.total;
        for (const [pid, val] of Object.entries(d.byPlatform)) {
          byPlatform[pid] = (byPlatform[pid] ?? 0) + val;
        }
      }
      weeks.push({
        col,
        startDate: colCells[0].date,
        endDate: colCells[colCells.length - 1].date,
        total,
        byPlatform,
      });
    }
    return weeks;
  }, [grid, dayMap]);

  const cumulativeSeries = useMemo(() => {
    const points: Array<{ date: string; cumulative: number; delta: number }> = [];
    const jan1 = new Date(year, 0, 1);
    const dec31 = new Date(year, 11, 31);
    const today = new Date();
    const maxDate = year === today.getFullYear() && today < dec31 ? today : dec31;

    let running = 0;
    const cursor = new Date(jan1);
    while (cursor <= maxDate) {
      const y = cursor.getFullYear();
      const m = String(cursor.getMonth() + 1).padStart(2, "0");
      const day = String(cursor.getDate()).padStart(2, "0");
      const iso = `${y}-${m}-${day}`;
      const delta = dayMap.get(iso)?.total ?? 0;
      running += delta;
      points.push({ date: iso, cumulative: running, delta });
      cursor.setDate(cursor.getDate() + 1);
    }
    return points;
  }, [year, dayMap]);

  const cellSize = 14;
  const cellGap = 4;
  const step = cellSize + cellGap;
  const svgWidth = grid.weeks * step - cellGap;
  const heatmapHeight = 7 * step - cellGap;
  const chartHeight = heatmapHeight;

  const maxWeekTotal = useMemo(
    () => Math.max(1, ...weeklyData.map((w) => w.total)),
    [weeklyData]
  );

  const maxCumulative = useMemo(
    () => Math.max(1, cumulativeSeries[cumulativeSeries.length - 1]?.cumulative ?? 0),
    [cumulativeSeries]
  );

  const activePlatformList = useMemo(
    () => platforms.filter((p) => p.enabled),
    [platforms]
  );

  const axisLabelColor = isDark ? "#9ca3af" : "#475569";
  const gridStroke = isDark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.08)";
  const emptyBarColor = isDark ? "#26262a" : "#e2e8f0";

  const handleMousePos = (
    e: React.MouseEvent,
    payload: Omit<HoverState, "x" | "y">
  ) => {
    setHover({
      ...payload,
      x: e.clientX,
      y: e.clientY,
    });
  };

  return (
    <section className="tp-card relative rounded-2xl border border-slate-200/90 bg-white px-6 py-5 shadow-sm transition-colors dark:border-white/[0.07] dark:bg-[#151518] dark:shadow-[0_8px_32px_rgba(0,0,0,0.35)]">
      {/* Header matching Codex Token 活动 layout */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <h2 className="text-[17px] font-semibold tracking-tight text-slate-900 dark:text-white">
            Token 活动
          </h2>
          <span className="text-xs text-slate-500 dark:text-zinc-500">
            {year}年 · 活跃 {activeDaysCount} 天 · 共{" "}
            <span className="font-medium text-slate-700 dark:text-zinc-300">
              {formatCompactTokens(yearTotal)}
            </span>{" "}
            Tokens
          </span>
        </div>

        <div className="flex items-center gap-5">
          <div className="flex items-center gap-4 text-[13px]">
            {VIEW_TABS.map((tab) => {
              const active = viewMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onViewModeChange(tab.id)}
                  className={`cursor-pointer rounded-md px-1 py-0.5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/50 ${
                    active
                      ? "font-medium text-slate-950 dark:text-white"
                      : "text-slate-400 hover:text-slate-700 dark:text-zinc-500 dark:hover:text-zinc-300"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <CustomSelect
            ariaLabel="选择年份"
            value={year}
            options={availableYears.map((y) => ({ value: y, label: `${y} 年` }))}
            onChange={(nextYear) => onYearChange(nextYear)}
            minWidthClass="min-w-[88px]"
          />
        </div>
      </div>

      {/* Main Chart Body */}
      <div
        className="w-full overflow-x-auto pb-1"
        onMouseLeave={() => setHover(null)}
      >
        {viewMode === "daily" && (
          <svg
            viewBox={`-2 -2 ${svgWidth + 4} ${heatmapHeight + 30}`}
            className="h-auto w-full min-w-[740px] select-none"
          >
            {grid.cells.map((cell) => {
              const x = cell.col * step;
              const y = cell.row * step;
              if (!cell.inYear) {
                return (
                  <rect
                    key={cell.date}
                    x={x}
                    y={y}
                    width={cellSize}
                    height={cellSize}
                    rx={3.5}
                    fill="transparent"
                  />
                );
              }
              const agg = dayMap.get(cell.date);
              const total = agg?.total ?? 0;
              const level = computeIntensityLevel(total, positiveValues);
              const fill = palette[level];
              const isHovered = hover?.key === `day:${cell.date}`;

              return (
                <rect
                  key={cell.date}
                  x={x}
                  y={y}
                  width={cellSize}
                  height={cellSize}
                  rx={3.5}
                  fill={fill}
                  stroke={isHovered ? (isDark ? "#ffffff" : "#0f172a") : "none"}
                  strokeWidth={isHovered ? 1.8 : 0}
                  className="cursor-pointer transition-opacity duration-100"
                  onMouseEnter={(e) =>
                    handleMousePos(e, {
                      key: `day:${cell.date}`,
                      title: formatDateZh(cell.date),
                      total,
                      input: agg?.input ?? 0,
                      cache: agg?.cache ?? 0,
                      output: agg?.output ?? 0,
                      turns: agg?.turns ?? 0,
                      byPlatform: agg?.byPlatform,
                    })
                  }
                  onMouseMove={(e) =>
                    handleMousePos(e, {
                      key: `day:${cell.date}`,
                      title: formatDateZh(cell.date),
                      total,
                      input: agg?.input ?? 0,
                      cache: agg?.cache ?? 0,
                      output: agg?.output ?? 0,
                      turns: agg?.turns ?? 0,
                      byPlatform: agg?.byPlatform,
                    })
                  }
                />
              );
            })}

            {grid.monthLabels.map((m) => (
              <text
                key={m.month}
                x={m.col * step}
                y={heatmapHeight + 22}
                fill={axisLabelColor}
                fontSize="12"
                fontWeight="400"
              >
                {m.label}
              </text>
            ))}
          </svg>
        )}

        {viewMode === "weekly" && (
          <svg
            viewBox={`-2 -2 ${svgWidth + 4} ${chartHeight + 30}`}
            className="h-auto w-full min-w-[740px] select-none"
          >
            {[0.25, 0.5, 0.75, 1].map((frac) => {
              const y = chartHeight - frac * (chartHeight - 10);
              return (
                <line
                  key={frac}
                  x1={0}
                  x2={svgWidth}
                  y1={y}
                  y2={y}
                  stroke={gridStroke}
                  strokeDasharray="3 4"
                />
              );
            })}

            {weeklyData.map((w) => {
              const x = w.col * step;
              const barMaxH = chartHeight - 8;
              const totalH =
                w.total > 0 ? Math.max(3, (w.total / maxWeekTotal) * barMaxH) : 2;

              const segments: Array<{ id: string; y: number; h: number; color: string }> = [];
              if (w.total === 0) {
                segments.push({
                  id: "empty",
                  y: chartHeight - 2,
                  h: 2,
                  color: emptyBarColor,
                });
              } else if (platformFilter !== "all") {
                segments.push({
                  id: platformFilter,
                  y: chartHeight - totalH,
                  h: totalH,
                  color: palette[3],
                });
              } else {
                let cursorY = chartHeight;
                for (const p of activePlatformList) {
                  const val = w.byPlatform[p.id] ?? 0;
                  if (val <= 0) continue;
                  const h = Math.max(1.5, (val / w.total) * totalH);
                  cursorY -= h;
                  segments.push({
                    id: p.id,
                    y: cursorY,
                    h,
                    color: p.accentColor,
                  });
                }
              }

              return (
                <g
                  key={w.col}
                  className="cursor-pointer"
                  onMouseEnter={(e) =>
                    handleMousePos(e, {
                      key: `week:${w.col}`,
                      title: `${w.startDate} ~ ${w.endDate}`,
                      subtitle: "单周消耗",
                      total: w.total,
                      byPlatform: w.byPlatform,
                    })
                  }
                  onMouseMove={(e) =>
                    handleMousePos(e, {
                      key: `week:${w.col}`,
                      title: `${w.startDate} ~ ${w.endDate}`,
                      subtitle: "单周消耗",
                      total: w.total,
                      byPlatform: w.byPlatform,
                    })
                  }
                >
                  <rect
                    x={x - 1}
                    y={0}
                    width={cellSize + 2}
                    height={chartHeight}
                    rx={3}
                    fill={
                      hover?.key === `week:${w.col}`
                        ? isDark
                          ? "rgba(255,255,255,0.06)"
                          : "rgba(15,23,42,0.06)"
                        : "transparent"
                    }
                  />
                  {segments.map((seg) => (
                    <rect
                      key={seg.id}
                      x={x}
                      y={seg.y}
                      width={cellSize}
                      height={seg.h}
                      rx={2.5}
                      fill={seg.color}
                      className="transition-opacity hover:opacity-85"
                    />
                  ))}
                </g>
              );
            })}

            {grid.monthLabels.map((m) => (
              <text
                key={m.month}
                x={m.col * step}
                y={chartHeight + 22}
                fill={axisLabelColor}
                fontSize="12"
              >
                {m.label}
              </text>
            ))}
          </svg>
        )}

        {viewMode === "cumulative" && (
          <svg
            viewBox={`-4 -6 ${svgWidth + 8} ${chartHeight + 34}`}
            className="h-auto w-full min-w-[740px] select-none"
          >
            <defs>
              <linearGradient id="cumAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="0%"
                  stopColor={palette[3]}
                  stopOpacity={isDark ? "0.42" : "0.28"}
                />
                <stop offset="100%" stopColor={palette[3]} stopOpacity="0.02" />
              </linearGradient>
            </defs>

            {[0.25, 0.5, 0.75, 1].map((frac) => {
              const y = chartHeight - frac * (chartHeight - 12);
              return (
                <g key={frac}>
                  <line
                    x1={0}
                    x2={svgWidth}
                    y1={y}
                    y2={y}
                    stroke={gridStroke}
                    strokeDasharray="3 4"
                  />
                  <text x={2} y={y - 3} fill={axisLabelColor} fontSize="10">
                    {formatCompactTokens(maxCumulative * frac)}
                  </text>
                </g>
              );
            })}

            {cumulativeSeries.length > 1 &&
              (() => {
                const totalDaysInYear =
                  (new Date(year, 11, 31).getTime() - new Date(year, 0, 1).getTime()) /
                    86_400_000 +
                  1;
                const coords = cumulativeSeries.map((pt, i) => {
                  const x = (i / Math.max(1, totalDaysInYear - 1)) * svgWidth;
                  const y =
                    chartHeight - (pt.cumulative / maxCumulative) * (chartHeight - 12);
                  return { x, y, pt };
                });
                const linePath = coords
                  .map(
                    (c, idx) =>
                      `${idx === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`
                  )
                  .join(" ");
                const lastX = coords[coords.length - 1].x;
                const areaPath = `${linePath} L${lastX.toFixed(1)},${chartHeight} L0,${chartHeight} Z`;

                return (
                  <>
                    <path d={areaPath} fill="url(#cumAreaGrad)" />
                    <path
                      d={linePath}
                      fill="none"
                      stroke={isDark ? palette[4] : palette[3]}
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    {coords.map((c, idx) => {
                      const stripW = Math.max(2, svgWidth / totalDaysInYear);
                      const isHovered = hover?.key === `cum:${c.pt.date}`;
                      return (
                        <g key={idx}>
                          {isHovered && (
                            <>
                              <line
                                x1={c.x}
                                x2={c.x}
                                y1={0}
                                y2={chartHeight}
                                stroke={isDark ? "rgba(255,255,255,0.28)" : "rgba(15,23,42,0.25)"}
                                strokeDasharray="2 3"
                              />
                              <circle
                                cx={c.x}
                                cy={c.y}
                                r={4}
                                fill={isDark ? palette[4] : palette[3]}
                                stroke={isDark ? "#0e0e11" : "#ffffff"}
                                strokeWidth={1.8}
                              />
                            </>
                          )}
                          <rect
                            x={c.x - stripW / 2}
                            y={0}
                            width={stripW}
                            height={chartHeight}
                            fill="transparent"
                            className="cursor-crosshair"
                            onMouseEnter={(e) =>
                              handleMousePos(e, {
                                key: `cum:${c.pt.date}`,
                                title: formatDateZh(c.pt.date),
                                subtitle: `当日新增 +${formatCompactTokens(c.pt.delta)}`,
                                total: c.pt.cumulative,
                              })
                            }
                            onMouseMove={(e) =>
                              handleMousePos(e, {
                                key: `cum:${c.pt.date}`,
                                title: formatDateZh(c.pt.date),
                                subtitle: `当日新增 +${formatCompactTokens(c.pt.delta)}`,
                                total: c.pt.cumulative,
                              })
                            }
                          />
                        </g>
                      );
                    })}
                  </>
                );
              })()}

            {grid.monthLabels.map((m) => (
              <text
                key={m.month}
                x={m.col * step}
                y={chartHeight + 22}
                fill={axisLabelColor}
                fontSize="12"
              >
                {m.label}
              </text>
            ))}
          </svg>
        )}
      </div>

      {/* Bottom subtle legend */}
      <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-zinc-500">
        <div>
          {viewMode === "weekly" && platformFilter === "all" ? (
            <div className="flex flex-wrap items-center gap-4">
              {activePlatformList.map((p) => (
                <span key={p.id} className="inline-flex items-center gap-1.5">
                  <span
                    className="h-2.5 w-2.5 rounded-[3px]"
                    style={{ backgroundColor: p.accentColor }}
                  />
                  <span>{p.name}</span>
                </span>
              ))}
            </div>
          ) : (
            <span>悬浮查看每日详细 Token 与平台构成</span>
          )}
        </div>

        {viewMode === "daily" && (
          <div className="flex items-center gap-1.5">
            <span>少</span>
            {palette.map((color, i) => (
              <span
                key={i}
                className="inline-block h-2.5 w-2.5 rounded-[2.5px]"
                style={{ backgroundColor: color }}
              />
            ))}
            <span>多</span>
          </div>
        )}
      </div>

      {/* Floating Tooltip (auto-flips across quadrants so it never covers the hovered cell) */}
      {hover && tooltipPos && (
        <div
          ref={tooltipRef}
          className="tp-popover pointer-events-none fixed z-50 w-64 rounded-xl border border-slate-200 bg-white/95 px-3.5 py-2.5 text-xs shadow-xl backdrop-blur-md dark:border-white/12 dark:bg-[#1c1c21]/95 dark:shadow-2xl"
          style={{
            left: tooltipPos.left,
            top: tooltipPos.top,
          }}
        >
          <div className="font-medium text-slate-900 dark:text-zinc-100">
            {hover.title}
          </div>
          {hover.subtitle && (
            <div className="mt-0.5 text-[11px] text-sky-600 dark:text-sky-400">
              {hover.subtitle}
            </div>
          )}

          <div className="mt-2 flex items-baseline justify-between border-b border-slate-200 pb-2 dark:border-white/[0.08]">
            <span className="text-slate-500 dark:text-zinc-400">
              {viewMode === "cumulative" ? "累计总量" : "总消耗"}
            </span>
            <span className="font-mono text-sm font-semibold text-slate-900 dark:text-white">
              {formatExactTokens(hover.total)}
            </span>
          </div>

          {hover.total > 0 && hover.input !== undefined && (
            <div className="mt-1.5 grid grid-cols-3 gap-1 text-[11px] text-slate-500 dark:text-zinc-400">
              <div>
                输入{" "}
                <span className="text-slate-800 dark:text-zinc-200">
                  {formatCompactTokens(hover.input)}
                </span>
              </div>
              <div>
                缓存{" "}
                <span className="text-sky-600 dark:text-sky-300">
                  {formatCompactTokens(hover.cache ?? 0)}
                </span>
              </div>
              <div>
                输出{" "}
                <span className="text-emerald-600 dark:text-emerald-300">
                  {formatCompactTokens(hover.output ?? 0)}
                </span>
              </div>
            </div>
          )}

          {hover.byPlatform && Object.keys(hover.byPlatform).length > 0 && (
            <div className="mt-2 space-y-1 border-t border-slate-200 pt-1.5 dark:border-white/[0.08]">
              {Object.entries(hover.byPlatform)
                .sort((a, b) => b[1] - a[1])
                .map(([pid, val]) => {
                  const meta = platformMeta.get(pid);
                  return (
                    <div
                      key={pid}
                      className="flex items-center justify-between text-[11px]"
                    >
                      <span className="flex items-center gap-1.5 text-slate-600 dark:text-zinc-300">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{
                            backgroundColor: meta?.accentColor ?? "#3b82f6",
                          }}
                        />
                        {meta?.name ?? pid}
                      </span>
                      <span className="font-mono text-slate-800 dark:text-zinc-200">
                        {formatCompactTokens(val)}
                      </span>
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
