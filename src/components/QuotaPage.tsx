import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  Clock,
  Info,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import {
  AppConfig,
  PlatformQuotaCard,
  QuotaSparkPoint,
  QuotaStatus,
  QuotaWindowItem,
  QuotasPayload,
} from "../types";

interface Props {
  quotas: QuotasPayload | null;
  loading: boolean;
  config: AppConfig | null;
  onOpenPlatformSettings: () => void;
  onUpdateWorkbuddyLimit: (limit: number) => void;
}

function formatLiveCountdown(resetsAt: number, nowSecs: number): string {
  if (resetsAt <= nowSecs) {
    return "周期已刷新 · 满额可用";
  }
  const diff = resetsAt - nowSecs;
  const days = Math.floor(diff / 86_400);
  const hours = Math.floor((diff % 86_400) / 3_600);
  const mins = Math.floor((diff % 3_600) / 60);
  if (days > 0) {
    return `${days}天 ${hours}小时 后重置`;
  }
  if (hours > 0) {
    return `${hours}小时 ${mins}分钟 后重置`;
  }
  return `${Math.max(1, mins)}分钟 后重置`;
}

function getStatusColors(
  status: QuotaStatus,
  accentColor: string
): {
  text: string;
  stroke: string;
  barColor: string;
} {
  switch (status) {
    case "ok":
      return {
        text: "text-emerald-600 dark:text-emerald-400",
        stroke: "#10b981",
        barColor: "#10b981",
      };
    case "warn":
      return {
        text: "text-amber-600 dark:text-amber-400",
        stroke: "#f59e0b",
        barColor: "#f59e0b",
      };
    case "critical":
      return {
        text: "text-rose-600 dark:text-rose-400",
        stroke: "#f43f5e",
        barColor: "#f43f5e",
      };
    default:
      return {
        text: "text-slate-900 dark:text-zinc-100",
        stroke: accentColor,
        barColor: accentColor,
      };
  }
}

/**
 * High-precision anti-aliased vector progress ring.
 * Avoids CSS `-rotate-90` on `<svg>` (which triggers blurry/jagged texture
 * rasterization in Windows WebView2) by using a high-resolution `100x100`
 * viewBox with native SVG rotation on the arc element and generous margin.
 */
const ProgressRing: React.FC<{
  percent: number;
  strokeColor: string;
}> = ({ percent, strokeColor }) => {
  const clamped = Math.max(0, Math.min(100, percent));
  const radius = 38;
  const strokeWidth = 9.5;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);

  return (
    <svg
      width={32}
      height={32}
      viewBox="0 0 100 100"
      shapeRendering="geometricPrecision"
      className="shrink-0 overflow-visible"
      aria-hidden="true"
    >
      <circle
        cx={50}
        cy={50}
        r={radius}
        fill="none"
        strokeWidth={strokeWidth}
        className="stroke-slate-200/90 dark:stroke-white/[0.12]"
      />
      {clamped >= 99.8 ? (
        <circle
          cx={50}
          cy={50}
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth={strokeWidth}
        />
      ) : (
        clamped > 0 && (
          <circle
            cx={50}
            cy={50}
            r={radius}
            fill="none"
            stroke={strokeColor}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            transform="rotate(-90 50 50)"
            style={{ transition: "stroke-dashoffset 300ms ease" }}
          />
        )
      )}
    </svg>
  );
};

const QuotaSparkline: React.FC<{
  title: string;
  points: QuotaSparkPoint[];
  accentColor: string;
}> = ({ title, points, accentColor }) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const maxVal = useMemo(() => {
    const m = Math.max(...points.map((p) => p.value), 0);
    return m > 0 ? m : 1;
  }, [points]);

  const activePoint =
    hoveredIdx !== null ? points[hoveredIdx] : points[points.length - 1];

  return (
    <div className="tp-subcard rounded-xl border border-slate-200/75 bg-slate-50/75 px-3.5 py-2.5 dark:border-white/[0.06] dark:bg-white/[0.03]">
      <div className="mb-2 flex items-center justify-between gap-2 text-[11px]">
        <span className="font-medium text-slate-600 dark:text-zinc-300">
          {title}
        </span>
        {activePoint && (
          <span className="font-mono text-slate-700 tabular-nums dark:text-zinc-200">
            {activePoint.label} · {activePoint.displayValue}
          </span>
        )}
      </div>

      <div
        className="flex h-11 items-end gap-1"
        onMouseLeave={() => setHoveredIdx(null)}
      >
        {points.map((pt, idx) => {
          const heightPct =
            pt.value <= 0 ? 7 : Math.max(14, Math.round((pt.value / maxVal) * 100));
          const isHovered = hoveredIdx === idx;
          return (
            <div
              key={`${pt.label}-${idx}`}
              onMouseEnter={() => setHoveredIdx(idx)}
              className="group flex h-full flex-1 cursor-pointer items-end"
            >
              <div
                className="w-full rounded-t-[3px] transition-all duration-150"
                style={{
                  height: `${heightPct}%`,
                  backgroundColor:
                    pt.value <= 0
                      ? undefined
                      : accentColor,
                  opacity:
                    pt.value <= 0
                      ? undefined
                      : isHovered
                      ? 1
                      : 0.72,
                }}
              >
                {pt.value <= 0 && (
                  <div className="h-full w-full rounded-t-[3px] bg-slate-200/80 dark:bg-white/[0.09]" />
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400 dark:text-zinc-500">
        <span>{points[0]?.label}</span>
        <span>{points[Math.floor(points.length / 2)]?.label}</span>
        <span>{points[points.length - 1]?.label}</span>
      </div>
    </div>
  );
};

const QuotaWindowRow: React.FC<{
  item: QuotaWindowItem;
  nowSecs: number;
  accentColor: string;
}> = ({ item, nowSecs, accentColor }) => {
  const isLiveReset =
    item.resetsAt !== null &&
    item.resetsAt <= nowSecs &&
    item.remainingPercent !== null;
  const effectiveVisualPct = isLiveReset
    ? 100
    : item.visualPercent ?? item.remainingPercent;
  const effectiveStatus: QuotaStatus = isLiveReset ? "ok" : item.status;
  const effectiveDisplay =
    isLiveReset && item.remainingPercent !== null
      ? "剩余 100%"
      : item.displayValue;
  const effectiveSub =
    item.resetsAt !== null
      ? formatLiveCountdown(item.resetsAt, nowSecs)
      : item.subLabel;

  const colors = getStatusColors(effectiveStatus, accentColor);
  const showRing =
    effectiveVisualPct !== null && item.visualStyle === "ring";
  const showBar =
    effectiveVisualPct !== null &&
    (item.visualStyle === "ring" || item.visualStyle === "bar");

  return (
    <div className="tp-subcard rounded-xl border border-slate-200/75 bg-slate-50/75 px-3.5 py-3 dark:border-white/[0.06] dark:bg-white/[0.03]">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-[13px] font-medium text-slate-800 dark:text-zinc-100">
            {item.label}
          </div>
          <div className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500 dark:text-zinc-400">
            {item.resetsAt !== null && (
              <Clock className="h-3 w-3 shrink-0 opacity-75" />
            )}
            <span className="truncate">{effectiveSub}</span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          <span
            className={`font-mono text-sm font-semibold tabular-nums ${colors.text}`}
          >
            {effectiveDisplay}
          </span>
          {showRing && effectiveVisualPct !== null && (
            <ProgressRing
              percent={effectiveVisualPct}
              strokeColor={colors.stroke}
            />
          )}
        </div>
      </div>

      {showBar && effectiveVisualPct !== null && (
        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/[0.08]">
          <div
            className="h-full rounded-full transition-all duration-300"
            style={{
              width: `${Math.max(
                effectiveVisualPct > 0 ? 3 : 0,
                Math.min(100, effectiveVisualPct)
              )}%`,
              backgroundColor: colors.barColor,
            }}
          />
        </div>
      )}
    </div>
  );
};

interface GroupedWindows {
  group: string | null;
  items: QuotaWindowItem[];
}

function groupWindows(windows: QuotaWindowItem[]): GroupedWindows[] {
  const groups: GroupedWindows[] = [];
  for (const w of windows) {
    const existing = groups.find((g) => g.group === w.group);
    if (existing) {
      existing.items.push(w);
    } else {
      groups.push({ group: w.group, items: [w] });
    }
  }
  return groups;
}

const WorkbuddyBudgetControl: React.FC<{
  currentLimit: number;
  onSave: (limit: number) => void;
}> = ({ currentLimit, onSave }) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(
    currentLimit > 0 ? String(Math.round(currentLimit)) : ""
  );

  useEffect(() => {
    setDraft(currentLimit > 0 ? String(Math.round(currentLimit)) : "");
  }, [currentLimit]);

  const applyDraft = () => {
    const parsed = Number(draft);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      onSave(0);
    } else {
      onSave(Math.round(parsed));
    }
    setEditing(false);
  };

  if (!editing) {
    return (
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-slate-500 dark:text-zinc-400">
          月度积分上限：
          <span className="font-medium text-slate-800 dark:text-zinc-200">
            {currentLimit > 0
              ? `${Math.round(currentLimit).toLocaleString()} 积分`
              : "未设置"}
          </span>
        </span>
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-zinc-200 dark:hover:bg-white/[0.08]"
        >
          <SlidersHorizontal className="h-3 w-3 text-emerald-500" />
          {currentLimit > 0 ? "调整上限" : "设置上限"}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5">
        <input
          type="number"
          min={0}
          step={500}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") applyDraft();
            if (e.key === "Escape") setEditing(false);
          }}
          placeholder="输入月度套餐总积分，如 5000"
          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 outline-none focus:border-emerald-500 dark:border-white/[0.12] dark:bg-[#0e0e11] dark:text-zinc-100"
          autoFocus
        />
        <button
          type="button"
          onClick={applyDraft}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-emerald-500"
        >
          <Check className="h-3.5 w-3.5" />
          应用
        </button>
        <button
          type="button"
          onClick={() => setEditing(false)}
          className="inline-flex shrink-0 cursor-pointer items-center rounded-lg border border-slate-200 px-2 py-1 text-xs text-slate-500 transition hover:bg-slate-100 dark:border-white/[0.1] dark:text-zinc-400 dark:hover:bg-white/[0.06]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className="text-slate-400 dark:text-zinc-500">快捷预设：</span>
        {[2000, 5000, 10000, 20000].map((val) => (
          <button
            key={val}
            type="button"
            onClick={() => {
              onSave(val);
              setEditing(false);
            }}
            className="cursor-pointer rounded-md border border-slate-200/80 px-2 py-0.5 text-slate-600 transition hover:border-emerald-400 hover:text-emerald-600 dark:border-white/[0.08] dark:text-zinc-300 dark:hover:border-emerald-500/50 dark:hover:text-emerald-400"
          >
            {val.toLocaleString()}
          </button>
        ))}
        {currentLimit > 0 && (
          <button
            type="button"
            onClick={() => {
              onSave(0);
              setEditing(false);
            }}
            className="cursor-pointer rounded-md px-2 py-0.5 text-slate-400 transition hover:text-rose-500 dark:text-zinc-500 dark:hover:text-rose-400"
          >
            清除上限
          </button>
        )}
      </div>
    </div>
  );
};

const QuotaCard: React.FC<{
  card: PlatformQuotaCard;
  nowSecs: number;
  workbuddyLimit: number;
  onUpdateWorkbuddyLimit: (limit: number) => void;
}> = ({ card, nowSecs, workbuddyLimit, onUpdateWorkbuddyLimit }) => {
  const grouped = useMemo(() => groupWindows(card.windows), [card.windows]);

  const sourceDotClass =
    card.sourceKind === "live_cli"
      ? "bg-emerald-500"
      : card.sourceKind === "local_snapshot" || card.sourceKind === "local_ledger"
      ? "bg-sky-500"
      : card.sourceKind === "local_estimate"
      ? "bg-amber-500"
      : "bg-slate-400";

  return (
    <div className="tp-card flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-xs transition-colors dark:border-white/[0.08] dark:bg-[#151518] dark:shadow-none">
      <div>
        {/* Card Header */}
        <div className="flex flex-wrap items-start justify-between gap-2 pb-4">
          <div className="flex items-center gap-2.5">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: card.accentColor }}
            />
            <h3 className="text-[15px] font-semibold tracking-tight text-slate-900 dark:text-white">
              {card.name}
            </h3>
            <span className="rounded-full border border-slate-200/80 bg-slate-100/80 px-2.5 py-0.5 text-[11px] font-medium text-slate-700 dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-zinc-200">
              {card.planBadge}
            </span>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-zinc-400">
            <span className="inline-flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 rounded-full ${sourceDotClass}`} />
              {card.sourceLabel}
            </span>
            {card.updatedAt && (
              <span className="text-slate-400 dark:text-zinc-500">
                · {card.updatedAt}
              </span>
            )}
          </div>
        </div>

        {/* Quota Windows */}
        {card.windows.length === 0 ? (
          <div className="tp-subcard rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-xs text-slate-500 dark:border-white/[0.08] dark:text-zinc-400">
            暂未读取到该平台的限额数据
          </div>
        ) : (
          <div className="space-y-3.5">
            {grouped.map((g, gi) => (
              <div key={g.group ?? `default-${gi}`} className="space-y-2">
                {g.group && (
                  <div className="flex items-center gap-2 px-0.5">
                    <span className="text-xs font-semibold tracking-tight text-slate-700 dark:text-zinc-200">
                      {g.group}
                    </span>
                    <div className="h-px flex-1 bg-slate-200/70 dark:bg-white/[0.07]" />
                  </div>
                )}
                <div className="space-y-2">
                  {g.items.map((item) => (
                    <QuotaWindowRow
                      key={item.id}
                      item={item}
                      nowSecs={nowSecs}
                      accentColor={card.accentColor}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Mini Trend Bar Chart */}
        {card.sparkline.length > 0 && card.sparklineTitle && (
          <div className="mt-3">
            <QuotaSparkline
              title={card.sparklineTitle}
              points={card.sparkline}
              accentColor={card.accentColor}
            />
          </div>
        )}
      </div>

      {/* Footer: WorkBuddy limit editor + Extras + Notes */}
      {(card.extras.length > 0 || card.note || card.id === "workbuddy") && (
        <div className="mt-4 space-y-2.5 border-t border-slate-200/75 pt-3.5 dark:border-white/[0.07]">
          {card.id === "workbuddy" && (
            <WorkbuddyBudgetControl
              currentLimit={workbuddyLimit}
              onSave={onUpdateWorkbuddyLimit}
            />
          )}

          {card.extras.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs">
              {card.extras.map((ex) => (
                <div key={ex.label} className="flex items-center gap-1.5">
                  <span className="text-slate-500 dark:text-zinc-400">
                    {ex.label}
                  </span>
                  <span className="font-mono font-medium text-slate-800 dark:text-zinc-100">
                    {ex.value}
                  </span>
                </div>
              ))}
            </div>
          )}

          {card.note && (
            <div className="flex items-start gap-2 rounded-xl border border-sky-500/20 bg-sky-500/[0.06] px-3 py-2 text-[11px] leading-relaxed text-slate-600 dark:border-sky-400/20 dark:bg-sky-400/[0.08] dark:text-zinc-300">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
              <span>{card.note}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const QuotaPage: React.FC<Props> = ({
  quotas,
  loading,
  config,
  onOpenPlatformSettings,
  onUpdateWorkbuddyLimit,
}) => {
  const [nowSecs, setNowSecs] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowSecs(Math.floor(Date.now() / 1000));
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const summary = useMemo(() => {
    const platforms = quotas?.platforms ?? [];
    let warnCount = 0;
    let criticalCount = 0;
    let liveCount = 0;
    for (const p of platforms) {
      if (
        p.sourceKind === "live_cli" ||
        p.sourceKind === "local_snapshot" ||
        p.sourceKind === "local_ledger"
      ) {
        liveCount += 1;
      }
      for (const w of p.windows) {
        const isReset =
          w.resetsAt !== null && w.resetsAt <= nowSecs && w.remainingPercent !== null;
        if (isReset) continue;
        if (w.status === "critical") criticalCount += 1;
        else if (w.status === "warn") warnCount += 1;
      }
    }
    return { total: platforms.length, liveCount, warnCount, criticalCount };
  }, [quotas, nowSecs]);

  if (loading && !quotas) {
    return (
      <div className="flex h-[58vh] flex-col items-center justify-center gap-3 text-sm text-slate-500 dark:text-zinc-400">
        <RefreshCw className="h-6 w-6 animate-spin text-sky-500 dark:text-sky-400" />
        <span>正在同步各 AI 平台实时额度与限额状态...</span>
      </div>
    );
  }

  const cards = quotas?.platforms ?? [];

  return (
    <div className="space-y-4">
      {/* Compact Status Pills Bar */}
      {cards.length > 0 && (
        <div className="flex flex-wrap items-center gap-2.5 px-0.5">
          <span className="tp-control inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-50/90 px-3 py-1 text-xs font-medium text-emerald-700 shadow-xs dark:border-emerald-400/25 dark:bg-emerald-500/15 dark:text-emerald-300 dark:shadow-none">
            <Sparkles className="h-3.5 w-3.5" />
            已接入 {summary.liveCount} / {summary.total} 平台
          </span>
          {summary.criticalCount > 0 && (
            <span className="tp-control inline-flex items-center gap-1.5 rounded-full border border-rose-500/25 bg-rose-50/90 px-3 py-1 text-xs font-medium text-rose-700 shadow-xs dark:border-rose-400/25 dark:bg-rose-500/15 dark:text-rose-300 dark:shadow-none">
              <AlertTriangle className="h-3.5 w-3.5" />
              {summary.criticalCount} 项即将耗尽
            </span>
          )}
          {summary.warnCount > 0 && (
            <span className="tp-control inline-flex items-center gap-1.5 rounded-full border border-amber-500/25 bg-amber-50/90 px-3 py-1 text-xs font-medium text-amber-700 shadow-xs dark:border-amber-400/25 dark:bg-amber-500/15 dark:text-amber-300 dark:shadow-none">
              <AlertTriangle className="h-3.5 w-3.5" />
              {summary.warnCount} 项偏低
            </span>
          )}
        </div>
      )}

      {/* Cards Grid */}
      {cards.length === 0 ? (
        <div className="tp-card flex flex-col items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-white px-6 py-16 text-center dark:border-white/[0.08] dark:bg-[#151518]">
          <p className="text-sm font-medium text-slate-800 dark:text-zinc-200">
            尚未启用任何 AI 平台
          </p>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            前往「设置 → 平台接入」启用 Codex、Antigravity、WorkBuddy 或 DeepSeek Harness 即可自动同步额度。
          </p>
          <button
            type="button"
            onClick={onOpenPlatformSettings}
            className="mt-1 cursor-pointer rounded-xl bg-slate-900 px-4 py-2 text-xs font-medium text-white transition hover:bg-slate-800 dark:bg-white dark:text-slate-900"
          >
            去配置平台
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {cards.map((card) => (
            <QuotaCard
              key={card.id}
              card={card}
              nowSecs={nowSecs}
              workbuddyLimit={config?.workbuddyMonthlyCreditLimit ?? 0}
              onUpdateWorkbuddyLimit={onUpdateWorkbuddyLimit}
            />
          ))}
        </div>
      )}
    </div>
  );
};
