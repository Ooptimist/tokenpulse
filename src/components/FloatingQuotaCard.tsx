import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Check,
  Clock,
  Gauge,
  Pin,
  RefreshCw,
  SlidersHorizontal,
} from "lucide-react";
import {
  AppConfig,
  AppearanceStyle,
  PlatformQuotaCard,
  QuotaStatus,
  QuotaWindowItem,
  QuotasPayload,
  ThemePreference,
} from "../types";
import {
  applyAppearanceToDocument,
  normalizeAppearanceStyle,
  normalizeFrostIntensity,
} from "../utils/appearance";

const MIN_CARD_HEIGHT = 180;
const DEFAULT_CARD_MAX_HEIGHT = 520;
const SAFE_PADDING_Y = 24; // p-3 top (12px) + bottom (12px)

function getSystemDark(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

function formatShortCountdown(resetsAt: number, nowSecs: number): string {
  if (resetsAt <= nowSecs) {
    return "已刷新";
  }
  const diff = resetsAt - nowSecs;
  const days = Math.floor(diff / 86_400);
  const hours = Math.floor((diff % 86_400) / 3_600);
  const mins = Math.floor((diff % 3_600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${Math.max(1, mins)}m`;
}

function shortenPlanBadge(badge: string): string {
  const b = badge.trim();
  if (b.endsWith(" 套餐")) return b.slice(0, -3);
  if (b === "Google AI Plan") return "AI Plan";
  if (b.startsWith("按量余额 · ")) return b.replace("按量余额 · ", "");
  if (b === "积分计量") return "积分";
  if (b.startsWith("月度 ") && b.endsWith(" 积分")) {
    return `${b.slice(3, -3)}/月`;
  }
  if (b === "需 agy CLI 登录同步") return "本地统计";
  return b;
}

function shortenGroupName(group: string): string {
  const lower = group.toLowerCase();
  if (lower.includes("gemini")) return "Gemini";
  if (lower.includes("claude") || lower.includes("gpt")) return "Claude / GPT";
  return group;
}

function shortenWindowLabel(label: string): string {
  const l = label.trim();
  if (l.includes("5 小时") || l.toLowerCase().includes("5h")) return "5 小时";
  if (l.includes("每周") || l.toLowerCase().includes("weekly")) return "每周";
  if (l === "账户可用余额") return "余额";
  if (l === "本月 API 费用消耗") return "本月";
  if (l === "近 30 天积分余量") return "30 天余量";
  if (l === "近 30 天积分消耗") return "30 天";
  if (l === "近 7 天积分消耗") return "7 天";
  if (l === "近 7 天窗口消耗") return "7 天";
  if (l === "近 5 小时窗口消耗") return "5 小时";
  return l
    .replace(/用量上限/g, "")
    .replace(/限额/g, "")
    .replace(/\s*\([^)]*\)\s*/g, "")
    .trim();
}

function shortenDisplayValue(val: string): string {
  return val
    .replace(/^剩余\s*/, "")
    .replace(/\s*积分$/, "")
    .trim();
}

function shortenSubLabel(sub: string): string {
  const s = sub.trim();
  if (!s) return "";
  if (s.includes("周期已刷新")) return "已刷新";
  if (s.includes("满额可用")) return "满额";
  if (s.includes("暂停计数")) return "周额耗尽";
  const poolMatch = s.match(/余量\s*(\d+%)/);
  if (poolMatch) return `余量 ${poolMatch[1]}`;
  const usedMatch = s.match(/已用\s*(\d+\s*\/\s*\d+)/);
  if (usedMatch) return usedMatch[1];
  const shareMatch = s.match(/占历史总积分\s*(\d+%)/);
  if (shareMatch) return `占总 ${shareMatch[1]}`;
  const weekCostMatch = s.match(/近\s*7\s*日\s*([¥$][\d.]+)/);
  if (weekCostMatch) return `7日 ${weekCostMatch[1]}`;
  const h24Match = s.match(/24\s*小时消耗\s*([\d.]+)/);
  if (h24Match) return `24h ${h24Match[1]}`;
  const share7dMatch = s.match(/占\s*7\s*日总量\s*(\d+%)/);
  if (share7dMatch) return share7dMatch[1];
  if (s.includes("日均强度")) return "";
  return s;
}

function getStatusPalette(
  status: QuotaStatus,
  accentColor: string
): { text: string; stroke: string; barColor: string } {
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

const MiniProgressRing: React.FC<{
  percent: number;
  strokeColor: string;
}> = ({ percent, strokeColor }) => {
  const clamped = Math.max(0, Math.min(100, percent));
  const radius = 37;
  const strokeWidth = 11.5;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);

  return (
    <svg
      width={18}
      height={18}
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
          />
        )
      )}
    </svg>
  );
};

interface GroupedItems {
  group: string | null;
  items: QuotaWindowItem[];
}

function groupWindows(windows: QuotaWindowItem[]): GroupedItems[] {
  const groups: GroupedItems[] = [];
  for (const w of windows) {
    const found = groups.find((g) => g.group === w.group);
    if (found) found.items.push(w);
    else groups.push({ group: w.group, items: [w] });
  }
  return groups;
}

const CompactQuotaRow: React.FC<{
  item: QuotaWindowItem;
  nowSecs: number;
  accentColor: string;
}> = ({ item, nowSecs, accentColor }) => {
  const isLiveReset =
    item.resetsAt !== null &&
    item.resetsAt <= nowSecs &&
    item.remainingPercent !== null;
  const visualPct = isLiveReset
    ? 100
    : item.visualPercent ?? item.remainingPercent;
  const status: QuotaStatus = isLiveReset ? "ok" : item.status;
  const displayValue =
    isLiveReset && item.remainingPercent !== null
      ? "100%"
      : shortenDisplayValue(item.displayValue);
  const subText =
    item.resetsAt !== null
      ? formatShortCountdown(item.resetsAt, nowSecs)
      : shortenSubLabel(item.subLabel);

  const palette = getStatusPalette(status, accentColor);

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 text-[11px] font-medium text-slate-700 dark:text-zinc-200">
            {shortenWindowLabel(item.label)}
          </span>
          {subText && (
            <span className="flex min-w-0 items-center gap-0.5 truncate font-mono text-[10px] tabular-nums text-slate-400 dark:text-zinc-400">
              {item.resetsAt !== null && <Clock className="h-2.5 w-2.5 shrink-0" />}
              <span className="truncate">{subText}</span>
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span
            className={`font-mono text-[11px] font-semibold tabular-nums ${palette.text}`}
          >
            {displayValue}
          </span>
          {visualPct !== null && item.visualStyle === "ring" && (
            <MiniProgressRing
              percent={visualPct}
              strokeColor={palette.stroke}
            />
          )}
        </div>
      </div>

      {visualPct !== null && (
        <div className="h-1 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/[0.08]">
          <div
            className="h-full rounded-full transition-all duration-300"
            style={{
              width: `${Math.max(visualPct > 0 ? 3 : 0, Math.min(100, visualPct))}%`,
              backgroundColor: palette.barColor,
            }}
          />
        </div>
      )}
    </div>
  );
};

const CompactPlatformSection: React.FC<{
  card: PlatformQuotaCard;
  nowSecs: number;
  isDark: boolean;
  isFrosted: boolean;
}> = ({ card, nowSecs, isDark, isFrosted }) => {
  const grouped = useMemo(() => groupWindows(card.windows), [card.windows]);

  return (
    <div
      className={`rounded-xl border px-3 py-2.5 ${
        isDark
          ? isFrosted
            ? "border-white/[0.09] bg-white/[0.04]"
            : "border-white/[0.07] bg-white/[0.03]"
          : isFrosted
            ? "border-slate-200/75 bg-white/75"
            : "border-slate-200/80 bg-slate-50/85"
      }`}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: card.accentColor }}
          />
          <span className="truncate text-xs font-semibold text-slate-900 dark:text-white">
            {card.name}
          </span>
        </div>
        <span className="shrink-0 rounded-full border border-slate-200/80 bg-white/80 px-2 py-0.5 text-[10px] font-medium text-slate-500 dark:border-white/[0.09] dark:bg-white/[0.05] dark:text-zinc-300">
          {shortenPlanBadge(card.planBadge)}
        </span>
      </div>

      {card.windows.length === 0 ? (
        <div className="py-1 text-[11px] text-slate-400 dark:text-zinc-500">
          暂无数据
        </div>
      ) : (
        <div className="space-y-2">
          {grouped.map((g, gi) => (
            <div key={g.group ?? `g-${gi}`} className="space-y-1.5">
              {g.group && (
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-semibold text-slate-500 dark:text-zinc-400">
                    {shortenGroupName(g.group)}
                  </span>
                  <div className="h-px flex-1 bg-slate-200/70 dark:bg-white/[0.06]" />
                </div>
              )}
              <div className="space-y-2">
                {g.items.map((item) => (
                  <CompactQuotaRow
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
    </div>
  );
};

export const FloatingQuotaCard: React.FC = () => {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [quotas, setQuotas] = useState<QuotasPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [themePref, setThemePref] = useState<ThemePreference>("system");
  const [systemDark, setSystemDark] = useState<boolean>(getSystemDark);
  const [appearanceStyle, setAppearanceStyle] =
    useState<AppearanceStyle>("minimal");
  const [frostIntensity, setFrostIntensity] = useState<number>(60);
  const [nowSecs, setNowSecs] = useState(() => Math.floor(Date.now() / 1000));

  const [userMaxHeight, setUserMaxHeight] = useState<number>(
    DEFAULT_CARD_MAX_HEIGHT
  );
  const [naturalHeight, setNaturalHeight] = useState<number>(300);
  const [monitorMaxHeight, setMonitorMaxHeight] = useState<number>(960);
  const [resizing, setResizing] = useState(false);

  const headerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<HTMLDivElement | null>(null);
  const configRef = useRef<AppConfig | null>(null);
  const lastFetchedMsRef = useRef<number>(0);
  const loadingRef = useRef(false);
  const resizeDragRef = useRef<{
    startScreenY: number;
    startHeight: number;
    latestHeight: number;
  } | null>(null);

  const isDark = themePref === "system" ? systemDark : themePref === "dark";
  const isFrosted = appearanceStyle === "frosted";

  useEffect(() => {
    configRef.current = config;
  }, [config]);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    setSystemDark(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) root.classList.add("dark");
    else root.classList.remove("dark");
    applyAppearanceToDocument(
      appearanceStyle,
      frostIntensity,
      isDark ? "dark" : "light"
    );
  }, [isDark, appearanceStyle, frostIntensity]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowSecs(Math.floor(Date.now() / 1000));
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const refreshQuotas = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    try {
      const payload = await invoke<QuotasPayload>("fetch_quotas");
      setQuotas(payload);
      lastFetchedMsRef.current = Date.now();
    } catch {
      // Keep last known quotas visible
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;

    const applyCfg = (cfg: AppConfig) => {
      setConfig(cfg);
      setThemePref(
        cfg.theme === "light" || cfg.theme === "dark" || cfg.theme === "system"
          ? cfg.theme
          : "system"
      );
      setAppearanceStyle(normalizeAppearanceStyle(cfg.appearanceStyle));
      setFrostIntensity(normalizeFrostIntensity(cfg.frostIntensity));
      if (
        typeof cfg.floatingCardMaxHeight === "number" &&
        cfg.floatingCardMaxHeight >= MIN_CARD_HEIGHT
      ) {
        setUserMaxHeight(cfg.floatingCardMaxHeight);
      }
    };

    (async () => {
      try {
        const cfg = await invoke<AppConfig>("get_config");
        if (!active) return;
        applyCfg(cfg);
      } catch {
        // Defaults
      }
      try {
        const isPinned = await invoke<boolean>("get_floating_card_pinned");
        if (active) setPinned(Boolean(isPinned));
      } catch {
        // Ignore
      }
      try {
        const cached = await invoke<QuotasPayload | null>("get_cached_quotas");
        if (!active) return;
        if (cached) {
          setQuotas(cached);
          lastFetchedMsRef.current = Date.now();
        } else {
          void refreshQuotas();
        }
      } catch {
        void refreshQuotas();
      }
    })();

    const unlistenCfg = listen<AppConfig>("config-updated", (event) => {
      applyCfg(event.payload);
    });
    const unlistenQuotas = listen<QuotasPayload>("quotas-updated", (event) => {
      setQuotas(event.payload);
      lastFetchedMsRef.current = Date.now();
    });
    const unlistenPinned = listen<boolean>(
      "floating-card-pinned-changed",
      (event) => {
        setPinned(Boolean(event.payload));
      }
    );
    const unlistenOpened = listen("floating-card-opened", () => {
      setNowSecs(Math.floor(Date.now() / 1000));
      void invoke<boolean>("get_floating_card_pinned")
        .then((val) => setPinned(Boolean(val)))
        .catch(() => {});
      if (Date.now() - lastFetchedMsRef.current > 120_000) {
        void refreshQuotas();
      }
    });

    return () => {
      active = false;
      void unlistenCfg.then((fn) => fn());
      void unlistenQuotas.then((fn) => fn());
      void unlistenPinned.then((fn) => fn());
      void unlistenOpened.then((fn) => fn());
    };
  }, [refreshQuotas]);

  const enabledPlatforms = useMemo(
    () => (config?.platforms ?? []).filter((p) => p.enabled),
    [config]
  );

  const selectedIds = useMemo<string[]>(() => {
    const enabledIds = enabledPlatforms.map((p) => p.id);
    if (
      config?.floatingQuotaPlatforms === undefined ||
      config?.floatingQuotaPlatforms === null
    ) {
      return enabledIds;
    }
    return config.floatingQuotaPlatforms.filter((id) =>
      enabledIds.includes(id)
    );
  }, [config?.floatingQuotaPlatforms, enabledPlatforms]);

  const visibleCards = useMemo(() => {
    const list = quotas?.platforms ?? [];
    return list.filter((c) => selectedIds.includes(c.id));
  }, [quotas, selectedIds]);

  const persistConfig = useCallback(async (nextCfg: AppConfig) => {
    setConfig(nextCfg);
    try {
      await invoke<AppConfig>("save_config", { config: nextCfg });
    } catch {
      // Keep optimistic state
    }
  }, []);

  const handleTogglePin = async () => {
    const next = !pinned;
    setPinned(next);
    try {
      await invoke<boolean>("set_floating_card_pinned", { pinned: next });
    } catch {
      // Keep optimistic state
    }
  };

  const handleToggleCardPlatform = async (platformId: string) => {
    if (!config) return;
    const isSelected = selectedIds.includes(platformId);
    const nextIds = isSelected
      ? selectedIds.filter((id) => id !== platformId)
      : [...selectedIds, platformId];
    await persistConfig({
      ...config,
      floatingQuotaPlatforms: nextIds,
    });
  };

  const handleSelectAllPlatforms = async () => {
    if (!config) return;
    await persistConfig({
      ...config,
      floatingQuotaPlatforms: enabledPlatforms.map((p) => p.id),
    });
  };

  const measureNaturalHeight = useCallback(() => {
    const hHeader = headerRef.current?.offsetHeight ?? 44;
    const hEditor = editorRef.current?.offsetHeight ?? 0;
    const hContent = contentRef.current?.scrollHeight ?? 120;
    const hHandle = handleRef.current?.offsetHeight ?? 14;
    const total = Math.ceil(hHeader + hEditor + hContent + hHandle + 2);
    setNaturalHeight(Math.max(140, total));
  }, []);

  useEffect(() => {
    measureNaturalHeight();
    const ro = new ResizeObserver(measureNaturalHeight);
    if (headerRef.current) ro.observe(headerRef.current);
    if (editorRef.current) ro.observe(editorRef.current);
    if (contentRef.current) ro.observe(contentRef.current);
    return () => ro.disconnect();
  }, [measureNaturalHeight, visibleCards.length, editing, loading, quotas]);

  const effectiveCardHeight = Math.max(
    140,
    Math.min(naturalHeight, userMaxHeight, monitorMaxHeight)
  );
  const canDragTaller =
    naturalHeight > effectiveCardHeight + 2 &&
    effectiveCardHeight < monitorMaxHeight;

  useEffect(() => {
    let rafId = 0;
    rafId = requestAnimationFrame(() => {
      const targetWinH = Math.ceil(effectiveCardHeight) + SAFE_PADDING_Y;
      void invoke<number>("resize_floating_card", { height: targetWinH })
        .then((maxWinH) => {
          if (typeof maxWinH === "number" && maxWinH > 200) {
            setMonitorMaxHeight(Math.floor(maxWinH - SAFE_PADDING_Y));
          }
        })
        .catch(() => {
          // Ignore
        });
    });
    return () => cancelAnimationFrame(rafId);
  }, [effectiveCardHeight]);

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const handleEl = e.currentTarget;
    const pointerId = e.pointerId;
    try {
      handleEl.setPointerCapture(pointerId);
    } catch {
      // Ignore
    }

    const startH = effectiveCardHeight;
    resizeDragRef.current = {
      startScreenY: e.screenY,
      startHeight: startH,
      latestHeight: startH,
    };
    setResizing(true);
    void invoke("set_floating_card_resizing", { resizing: true });

    const onMove = (ev: PointerEvent) => {
      const drag = resizeDragRef.current;
      if (!drag) return;
      const deltaY = ev.screenY - drag.startScreenY;
      const maxAllowed = Math.max(
        MIN_CARD_HEIGHT,
        Math.min(naturalHeight, monitorMaxHeight)
      );
      const nextH = Math.round(
        Math.max(MIN_CARD_HEIGHT, Math.min(maxAllowed, drag.startHeight + deltaY))
      );
      drag.latestHeight = nextH;
      setUserMaxHeight(nextH);
    };

    const finishDrag = () => {
      try {
        if (handleEl.hasPointerCapture(pointerId)) {
          handleEl.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finishDrag);
      window.removeEventListener("pointercancel", finishDrag);
      const drag = resizeDragRef.current;
      resizeDragRef.current = null;
      setResizing(false);
      void invoke("set_floating_card_resizing", { resizing: false });

      if (drag && configRef.current) {
        const savedH = Math.round(drag.latestHeight);
        setUserMaxHeight(savedH);
        void persistConfig({
          ...configRef.current,
          floatingCardMaxHeight: savedH,
        });
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finishDrag);
    window.addEventListener("pointercancel", finishDrag);
  };

  const handleResizeDoubleClick = () => {
    const targetH = Math.round(
      Math.max(MIN_CARD_HEIGHT, Math.min(naturalHeight, monitorMaxHeight))
    );
    setUserMaxHeight(targetH);
    if (configRef.current) {
      void persistConfig({
        ...configRef.current,
        floatingCardMaxHeight: targetH,
      });
    }
  };

  return (
    <div className="flex h-full w-full items-start justify-center p-3">
      <div
        style={{ height: `${effectiveCardHeight}px` }}
        className={`flex w-[324px] flex-col overflow-hidden rounded-2xl border transition-colors ${
          isDark
            ? isFrosted
              ? "border-white/16 bg-[#161822]/92 text-zinc-100 shadow-[0_2px_10px_rgba(0,0,0,0.36)]"
              : "border-white/12 bg-[#15151a]/97 text-zinc-100 shadow-[0_2px_10px_rgba(0,0,0,0.38)]"
            : isFrosted
              ? "border-white/85 bg-white/92 text-slate-900 shadow-[0_2px_10px_rgba(15,23,42,0.10)]"
              : "border-slate-200/95 bg-white/98 text-slate-900 shadow-[0_2px_10px_rgba(15,23,42,0.10)]"
        }`}
      >
        {/* Clean Header Bar */}
        <div
          ref={headerRef}
          onDoubleClick={() => void invoke("restore_main_window")}
          className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/75 px-3 py-2 dark:border-white/[0.08]"
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-600 dark:bg-sky-400/15 dark:text-sky-400">
              <Gauge className="h-3.5 w-3.5" />
            </span>
            <div className="flex min-w-0 items-baseline gap-1.5">
              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                额度
              </span>
              <span className="truncate font-mono text-[10px] tabular-nums text-slate-400 dark:text-zinc-400">
                {loading
                  ? "同步中..."
                  : quotas
                    ? quotas.generatedAt.slice(11, 16)
                    : ""}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={loading}
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={() => void refreshQuotas()}
              aria-label="刷新额度"
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-slate-200/80 bg-white/80 px-2 text-[11px] font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.05] dark:text-zinc-200 dark:hover:bg-white/[0.1]"
            >
              <RefreshCw
                className={`h-3 w-3 ${loading ? "animate-spin text-sky-500" : ""}`}
              />
              刷新
            </button>

            <button
              type="button"
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={() => void handleTogglePin()}
              aria-label={pinned ? "取消固定" : "固定窗口"}
              className={`inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border transition ${
                pinned
                  ? "border-sky-500/55 bg-sky-500/15 text-sky-600 dark:border-sky-400/55 dark:bg-sky-400/20 dark:text-sky-300"
                  : "border-slate-200/80 bg-white/80 text-slate-600 hover:border-slate-300 hover:bg-slate-50 dark:border-white/10 dark:bg-white/[0.05] dark:text-zinc-300 dark:hover:bg-white/[0.1]"
              }`}
            >
              <Pin
                className={`h-3.5 w-3.5 transition-transform duration-150 ${
                  pinned ? "rotate-0 fill-current" : "rotate-45"
                }`}
              />
            </button>

            <button
              type="button"
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={() => setEditing((v) => !v)}
              aria-label="编辑显示平台"
              className={`inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border transition ${
                editing
                  ? "border-sky-500/50 bg-sky-500/15 text-sky-600 dark:border-sky-400/50 dark:bg-sky-400/20 dark:text-sky-300"
                  : "border-slate-200/80 bg-white/80 text-slate-600 hover:border-slate-300 hover:bg-slate-50 dark:border-white/10 dark:bg-white/[0.05] dark:text-zinc-300 dark:hover:bg-white/[0.1]"
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Inline Platform Filter Editor */}
        {editing && (
          <div
            ref={editorRef}
            className="shrink-0 border-b border-slate-200/75 bg-slate-50/80 px-3 py-2 dark:border-white/[0.08] dark:bg-white/[0.03]"
          >
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="font-medium text-slate-600 dark:text-zinc-300">
                显示平台
              </span>
              {selectedIds.length < enabledPlatforms.length && (
                <button
                  type="button"
                  onClick={() => void handleSelectAllPlatforms()}
                  className="cursor-pointer text-[10px] font-medium text-sky-600 hover:text-sky-500 dark:text-sky-400"
                >
                  全选
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {enabledPlatforms.map((p) => {
                const active = selectedIds.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => void handleToggleCardPlatform(p.id)}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                      active
                        ? "border-sky-500/45 bg-sky-500/12 text-slate-900 dark:border-sky-400/45 dark:bg-sky-400/15 dark:text-white"
                        : "border-slate-200/80 bg-white/70 text-slate-400 hover:text-slate-700 dark:border-white/[0.08] dark:bg-white/[0.03] dark:text-zinc-500 dark:hover:text-zinc-300"
                    }`}
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{
                        backgroundColor: p.accentColor,
                        opacity: active ? 1 : 0.4,
                      }}
                    />
                    <span>{p.name}</span>
                    {active && (
                      <Check className="h-3 w-3 text-sky-600 dark:text-sky-400" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Scrollable Quotas Body */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div ref={contentRef} className="space-y-2 p-2.5">
            {!quotas && loading ? (
              <div className="flex flex-col items-center justify-center gap-2 py-7 text-xs text-slate-500 dark:text-zinc-400">
                <RefreshCw className="h-4 w-4 animate-spin text-sky-500" />
                <span>同步中...</span>
              </div>
            ) : visibleCards.length === 0 ? (
              <div className="py-5 text-center text-xs text-slate-500 dark:text-zinc-400">
                {enabledPlatforms.length === 0 ? "未启用平台" : "未勾选显示平台"}
              </div>
            ) : (
              visibleCards.map((card) => (
                <CompactPlatformSection
                  key={card.id}
                  card={card}
                  nowSecs={nowSecs}
                  isDark={isDark}
                  isFrosted={isFrosted}
                />
              ))
            )}
          </div>
        </div>

        {/* Bottom Drag-to-Resize Handle */}
        <div
          ref={handleRef}
          onPointerDown={handleResizePointerDown}
          onDoubleClick={handleResizeDoubleClick}
          className={`group flex h-4 shrink-0 cursor-ns-resize select-none items-center justify-center border-t transition-colors ${
            resizing
              ? "border-sky-500/35 bg-sky-500/10 dark:border-sky-400/35 dark:bg-sky-400/12"
              : "border-slate-200/60 bg-slate-50/40 hover:bg-slate-100/80 dark:border-white/[0.06] dark:bg-white/[0.02] dark:hover:bg-white/[0.06]"
          }`}
        >
          <span
            className={`h-1 rounded-full transition-all ${
              resizing
                ? "w-14 bg-sky-500 dark:bg-sky-400"
                : canDragTaller
                  ? "w-11 bg-slate-300 group-hover:w-14 group-hover:bg-sky-500 dark:bg-white/25 dark:group-hover:bg-sky-400"
                  : "w-9 bg-slate-300/80 group-hover:w-12 group-hover:bg-slate-400 dark:bg-white/15 dark:group-hover:bg-white/30"
            }`}
          />
        </div>
      </div>
    </div>
  );
};
