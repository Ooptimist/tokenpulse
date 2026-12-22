import React, { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Activity,
  BarChart3,
  Gauge,
  PictureInPicture2,
  RefreshCw,
  Settings,
} from "lucide-react";
import {
  ActivePage,
  ActivityViewMode,
  AppConfig,
  AppearanceStyle,
  DashboardPayload,
  QuotasPayload,
  ThemeMode,
  ThemePreference,
} from "./types";
import {
  applyAppearanceToDocument,
  normalizeAppearanceStyle,
  normalizeFrostIntensity,
} from "./utils/appearance";
import { ActivityHeatmapCard } from "./components/ActivityHeatmapCard";
import { KpiStrip } from "./components/KpiStrip";
import { PlatformCards } from "./components/PlatformCards";
import { BreakdownPanel } from "./components/BreakdownPanel";
import { QuotaPage } from "./components/QuotaPage";
import { CustomSelect, SelectOption } from "./components/CustomSelect";
import { SettingsModal } from "./components/SettingsModal";
import { CloseConfirmModal } from "./components/CloseConfirmModal";
import { TitleBar } from "./components/TitleBar";

function normalizeThemePref(raw?: string): ThemePreference {
  if (raw === "light" || raw === "dark" || raw === "system") return raw;
  return "system";
}

function getSystemDark(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

export const App: React.FC = () => {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [quotas, setQuotas] = useState<QuotasPayload | null>(null);
  const [quotasLoading, setQuotasLoading] = useState(false);
  const [activePage, setActivePage] = useState<ActivePage>("consumption");
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [themePref, setThemePref] = useState<ThemePreference>("system");
  const [systemDark, setSystemDark] = useState<boolean>(getSystemDark);
  const [appearanceStyle, setAppearanceStyle] =
    useState<AppearanceStyle>("minimal");
  const [frostIntensity, setFrostIntensity] = useState<number>(60);
  const [selectedYear, setSelectedYear] = useState<number>(() =>
    new Date().getFullYear()
  );
  const [viewMode, setViewMode] = useState<ActivityViewMode>("daily");
  const [platformFilter, setPlatformFilter] = useState<string>("all");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<
    "general" | "floating" | "platforms"
  >("general");
  const [closeDialogOpen, setCloseDialogOpen] = useState(false);
  const [floatingActive, setFloatingActive] = useState(false);

  const resolvedTheme: ThemeMode =
    themePref === "system" ? (systemDark ? "dark" : "light") : themePref;

  // Listen for live OS dark/light mode changes
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    setSystemDark(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // Sync HTML dark class, frosted glass CSS vars, AND native Windows title bar theme
  useEffect(() => {
    const root = document.documentElement;
    if (resolvedTheme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    applyAppearanceToDocument(appearanceStyle, frostIntensity, resolvedTheme);
    void invoke("set_window_appearance", {
      theme: themePref,
      resolved: resolvedTheme,
      appearanceStyle,
      frostIntensity,
    }).catch(() => {
      // Safe no-op outside Tauri runtime
    });
  }, [themePref, resolvedTheme, appearanceStyle, frostIntensity]);

  // Listen for native close button requests and config updates
  useEffect(() => {
    const unlistenClose = listen("close-requested", () => {
      setCloseDialogOpen(true);
    });
    const unlistenFloating = listen<boolean>(
      "floating-visibility-changed",
      (event) => {
        setFloatingActive(Boolean(event.payload));
      }
    );
    void invoke<boolean>("get_floating_visible")
      .then((v) => setFloatingActive(Boolean(v)))
      .catch(() => {});
    const unlistenCfg = listen<AppConfig>("config-updated", (event) => {
      const cfg = event.payload;
      const normalizedPref = normalizeThemePref(cfg.theme);
      const nextStyle = normalizeAppearanceStyle(cfg.appearanceStyle);
      const nextFrost = normalizeFrostIntensity(cfg.frostIntensity);
      setConfig({
        ...cfg,
        theme: normalizedPref,
        appearanceStyle: nextStyle,
        frostIntensity: nextFrost,
      });
      setThemePref(normalizedPref);
      setAppearanceStyle(nextStyle);
      setFrostIntensity(nextFrost);
    });
    return () => {
      void unlistenClose.then((fn) => fn());
      void unlistenFloating.then((fn) => fn());
      void unlistenCfg.then((fn) => fn());
    };
  }, []);

  const loadQuotas = useCallback(async () => {
    setQuotasLoading(true);
    try {
      const payload = await invoke<QuotasPayload>("fetch_quotas");
      setQuotas(payload);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setQuotasLoading(false);
    }
  }, []);

  const loadDashboard = useCallback(
    async (forceRebuild = false) => {
      setScanning(true);
      setError(null);
      try {
        const payload = await invoke<DashboardPayload>("scan_dashboard", {
          forceRebuild,
        });
        setData(payload);
        if (
          payload.availableYears.length > 0 &&
          !payload.availableYears.includes(selectedYear)
        ) {
          setSelectedYear(payload.availableYears[0]);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setScanning(false);
        setLoading(false);
      }
    },
    [selectedYear]
  );

  // Initial load
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const cfg = await invoke<AppConfig>("get_config");
        if (!active) return;
        const normalizedPref = normalizeThemePref(cfg.theme);
        const nextStyle = normalizeAppearanceStyle(cfg.appearanceStyle);
        const nextFrost = normalizeFrostIntensity(cfg.frostIntensity);
        setConfig({
          ...cfg,
          theme: normalizedPref,
          appearanceStyle: nextStyle,
          frostIntensity: nextFrost,
        });
        setThemePref(normalizedPref);
        setAppearanceStyle(nextStyle);
        setFrostIntensity(nextFrost);
        // Reveal main window cleanly only after theme & appearance are applied and painted
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            void invoke("show_main_ready").catch(() => {});
          });
        });
        await Promise.all([loadDashboard(false), loadQuotas()]);
      } catch (e) {
        if (!active) return;
        requestAnimationFrame(() => {
          void invoke("show_main_ready").catch(() => {});
        });
        setError(
          `初始化失败（请通过 Tauri 桌面客户端启动）：${
            e instanceof Error ? e.message : String(e)
          }`
        );
        setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto refresh interval
  useEffect(() => {
    const secs = config?.autoRefreshSecs ?? 0;
    if (secs <= 0) return;
    const timer = window.setInterval(() => {
      void loadDashboard(false);
      void loadQuotas();
    }, secs * 1000);
    return () => window.clearInterval(timer);
  }, [config?.autoRefreshSecs, loadDashboard, loadQuotas]);

  const handleTogglePlatform = async (id: string, enabled: boolean) => {
    if (!config) return;
    const next: AppConfig = {
      ...config,
      platforms: config.platforms.map((p) =>
        p.id === id ? { ...p, enabled } : p
      ),
    };
    setConfig(next);
    if (!enabled && platformFilter === id) {
      setPlatformFilter("all");
    }
    await invoke<AppConfig>("save_config", { config: next });
    await Promise.all([loadDashboard(false), loadQuotas()]);
  };

  const handleUpdateConfig = async (next: AppConfig, rescan = false) => {
    const normalizedPref = normalizeThemePref(next.theme);
    const nextStyle = normalizeAppearanceStyle(next.appearanceStyle);
    const nextFrost = normalizeFrostIntensity(next.frostIntensity);
    const optimistic: AppConfig = {
      ...next,
      theme: normalizedPref,
      appearanceStyle: nextStyle,
      frostIntensity: nextFrost,
    };

    setConfig(optimistic);
    setThemePref(normalizedPref);
    setAppearanceStyle(nextStyle);
    setFrostIntensity(nextFrost);
    if (
      platformFilter !== "all" &&
      !optimistic.platforms.some((p) => p.id === platformFilter && p.enabled)
    ) {
      setPlatformFilter("all");
    }

    try {
      const saved = await invoke<AppConfig>("save_config", { config: optimistic });
      const savedPref = normalizeThemePref(saved.theme);
      const savedStyle = normalizeAppearanceStyle(saved.appearanceStyle);
      const savedFrost = normalizeFrostIntensity(saved.frostIntensity);
      setConfig({
        ...saved,
        theme: savedPref,
        appearanceStyle: savedStyle,
        frostIntensity: savedFrost,
      });
      setThemePref(savedPref);
      setAppearanceStyle(savedStyle);
      setFrostIntensity(savedFrost);
    } catch {
      // Keep UI responsive
    }

    if (rescan) {
      await Promise.all([loadDashboard(false), loadQuotas()]);
    }
  };

  const handleUpdateWorkbuddyLimit = async (limit: number) => {
    if (!config) return;
    const next: AppConfig = {
      ...config,
      workbuddyMonthlyCreditLimit: limit,
    };
    await handleUpdateConfig(next, false);
    await loadQuotas();
  };

  const handleCloseAction = async (
    action: "minimize" | "exit",
    remember: boolean
  ) => {
    setCloseDialogOpen(false);
    await invoke("handle_close_action", { action, remember });
  };

  const openSettings = (
    tab: "general" | "floating" | "platforms" = "general"
  ) => {
    setSettingsInitialTab(tab);
    setSettingsOpen(true);
  };

  const kpiSummary = useMemo(() => {
    if (!data) {
      return {
        today: 0,
        last7d: 0,
        thisMonth: 0,
        total: 0,
        input: 0,
        cache: 0,
        turns: 0,
        scopeLabel: "全部平台",
      };
    }

    const targets = data.platforms.filter(
      (p) => p.enabled && (platformFilter === "all" || p.id === platformFilter)
    );

    const scopeLabel =
      platformFilter === "all"
        ? "全部平台"
        : targets[0]?.name ?? platformFilter;

    return targets.reduce(
      (acc, p) => ({
        today: acc.today + p.todayTokens,
        last7d: acc.last7d + p.last7dTokens,
        thisMonth: acc.thisMonth + p.thisMonthTokens,
        total: acc.total + p.total.totalTokens,
        input: acc.input + p.total.inputTokens,
        cache: acc.cache + p.total.cacheReadTokens,
        turns: acc.turns + p.total.turns,
        scopeLabel,
      }),
      {
        today: 0,
        last7d: 0,
        thisMonth: 0,
        total: 0,
        input: 0,
        cache: 0,
        turns: 0,
        scopeLabel,
      }
    );
  }, [data, platformFilter]);

  const enabledPlatforms = useMemo(
    () => (data?.platforms ?? []).filter((p) => p.enabled),
    [data]
  );

  const platformFilterOptions = useMemo<Array<SelectOption<string>>>(
    () => [
      { value: "all", label: "全部平台" },
      ...enabledPlatforms.map((p) => ({
        value: p.id,
        label: p.name,
        dotColor: p.accentColor,
      })),
    ],
    [enabledPlatforms]
  );

  const quotaAlertLevel = useMemo<"none" | "warn" | "critical">(() => {
    if (!quotas) return "none";
    const now = Math.floor(Date.now() / 1000);
    let level: "none" | "warn" | "critical" = "none";
    for (const p of quotas.platforms) {
      for (const w of p.windows) {
        if (w.resetsAt !== null && w.resetsAt <= now && w.remainingPercent !== null) {
          continue;
        }
        if (w.status === "critical") return "critical";
        if (w.status === "warn") level = "warn";
      }
    }
    return level;
  }, [quotas]);

  const isFrosted = appearanceStyle === "frosted";
  const anyModalOpen = settingsOpen || closeDialogOpen;
  const isRefreshingCurrentPage =
    activePage === "consumption" ? scanning : quotasLoading;

  return (
    <div
      className={`relative flex h-screen flex-col overflow-hidden transition-colors duration-200 ${
        isFrosted
          ? "bg-transparent text-slate-900 dark:text-[#f4f4f6]"
          : "bg-[#f4f6f9] text-slate-900 dark:bg-[#0e0e11] dark:text-[#f4f4f6]"
      }`}
    >
      <TitleBar isFrosted={isFrosted} />

      <div className="relative flex-1 overflow-y-auto">
        <div
          style={
            anyModalOpen
              ? {
                  filter: isFrosted
                    ? "blur(14px) saturate(115%)"
                    : "blur(6px)",
                }
              : undefined
          }
          className={`relative z-10 mx-auto max-w-[1320px] space-y-5 px-6 py-5 transition-[filter,transform] duration-200 ${
            anyModalOpen ? "pointer-events-none select-none" : ""
          }`}
        >
        {/* Unified Single-Row Top Bar */}
        <header
          className={`flex flex-wrap items-center justify-between gap-3 ${
            isFrosted
              ? "tp-card rounded-2xl border px-4 py-3"
              : ""
          }`}
        >
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex w-[216px] shrink-0 items-center gap-3">
              <div className="tp-control flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-500/25 bg-gradient-to-br from-sky-500/15 to-blue-600/10 text-sky-600 dark:border-sky-400/25 dark:from-sky-500/20 dark:to-blue-600/10 dark:text-sky-400">
                <Activity className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h1 className="text-base font-semibold tracking-tight text-slate-900 dark:text-white">
                  TokenPulse
                </h1>
                <p className="truncate text-xs tabular-nums text-slate-500 dark:text-zinc-500">
                  {activePage === "consumption"
                    ? data
                      ? `更新于 ${data.generatedAt.slice(11)} (${data.scanDurationMs}ms)`
                      : "正在扫描..."
                    : quotas
                      ? `同步于 ${quotas.generatedAt.slice(11)} (${quotas.fetchDurationMs}ms)`
                      : "正在同步..."}
                </p>
              </div>
            </div>

            {/* Top-Level Page Switcher (Consumption vs Quotas) */}
            <nav
              aria-label="页面切换"
              className="tp-control inline-flex shrink-0 items-center rounded-xl border border-slate-200 bg-white p-1 text-xs shadow-xs dark:border-white/[0.08] dark:bg-[#151518] dark:shadow-none"
            >
              <button
                type="button"
                onClick={() => setActivePage("consumption")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                  activePage === "consumption"
                    ? "bg-slate-900 font-medium text-white dark:bg-white/[0.14]"
                    : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                }`}
              >
                <BarChart3 className="h-3.5 w-3.5" />
                Token 消耗
              </button>
              <button
                type="button"
                onClick={() => {
                  setActivePage("quotas");
                  if (!quotas && !quotasLoading) {
                    void loadQuotas();
                  }
                }}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                  activePage === "quotas"
                    ? "bg-slate-900 font-medium text-white dark:bg-white/[0.14]"
                    : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                }`}
              >
                <Gauge className="h-3.5 w-3.5" />
                额度监控
                {quotaAlertLevel !== "none" && (
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      quotaAlertLevel === "critical"
                        ? "bg-rose-500"
                        : "bg-amber-500"
                    }`}
                  />
                )}
              </button>
            </nav>
          </div>

          {/* Right-Anchored Unified Controls */}
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {/* Compact Platform Filter Dropdown (Consumption page only) */}
            {activePage === "consumption" && (
              <CustomSelect
                value={platformFilter}
                options={platformFilterOptions}
                onChange={setPlatformFilter}
                ariaLabel="按平台筛选 Token 消耗"
                align="right"
                minWidthClass="min-w-[126px]"
              />
            )}

            {/* Floating Widget Toggle (independent of main window) */}
            <button
              type="button"
              onClick={() => {
                void invoke<boolean>("toggle_floating_mode")
                  .then((visible) => setFloatingActive(Boolean(visible)))
                  .catch((e) => {
                    setError(
                      `切换悬浮球失败：${e instanceof Error ? e.message : String(e)}`
                    );
                  });
              }}
              className={`tp-control inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs shadow-xs transition dark:shadow-none ${
                floatingActive
                  ? "border-sky-500/50 bg-sky-500/12 font-medium text-sky-700 hover:bg-sky-500/18 dark:border-sky-400/50 dark:bg-sky-400/15 dark:text-sky-300 dark:hover:bg-sky-400/20"
                  : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 dark:border-white/[0.08] dark:bg-[#151518] dark:text-zinc-200 dark:hover:border-white/20 dark:hover:bg-[#1c1c21]"
              }`}
            >
              <PictureInPicture2 className="h-3.5 w-3.5 text-sky-500 dark:text-sky-400" />
              悬浮
              {floatingActive && (
                <span className="h-1.5 w-1.5 rounded-full bg-sky-500 dark:bg-sky-400" />
              )}
            </button>

            <button
              type="button"
              disabled={isRefreshingCurrentPage}
              onClick={() => {
                if (activePage === "consumption") {
                  void loadDashboard(false);
                } else {
                  void loadQuotas();
                }
              }}
              className="tp-control inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 shadow-xs transition hover:border-slate-300 hover:bg-slate-50 disabled:opacity-50 dark:border-white/[0.08] dark:bg-[#151518] dark:text-zinc-200 dark:shadow-none dark:hover:border-white/20 dark:hover:bg-[#1c1c21]"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isRefreshingCurrentPage ? "animate-spin" : ""}`}
              />
              刷新
            </button>

            <button
              type="button"
              onClick={() => openSettings("general")}
              className="tp-control inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 shadow-xs transition hover:border-slate-300 hover:bg-slate-50 dark:border-white/[0.08] dark:bg-[#151518] dark:text-zinc-200 dark:shadow-none dark:hover:border-white/20 dark:hover:bg-[#1c1c21]"
            >
              <Settings className="h-3.5 w-3.5" />
              设置
            </button>
          </div>
        </header>

        {error && (
          <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
            {error}
          </div>
        )}

        {activePage === "quotas" ? (
          <QuotaPage
            quotas={quotas}
            loading={quotasLoading}
            config={config}
            onOpenPlatformSettings={() => openSettings("platforms")}
            onUpdateWorkbuddyLimit={(limit) =>
              void handleUpdateWorkbuddyLimit(limit)
            }
          />
        ) : loading ? (
          <div className="flex h-[65vh] flex-col items-center justify-center gap-3 text-sm text-slate-500 dark:text-zinc-400">
            <RefreshCw className="h-6 w-6 animate-spin text-sky-500 dark:text-sky-400" />
            <span>正在并发扫描本机 AI 平台日志...</span>
          </div>
        ) : (
          data && (
            <>
              <KpiStrip
                todayTokens={kpiSummary.today}
                last7dTokens={kpiSummary.last7d}
                thisMonthTokens={kpiSummary.thisMonth}
                totalTokens={kpiSummary.total}
                totalInput={kpiSummary.input}
                totalCache={kpiSummary.cache}
                totalTurns={kpiSummary.turns}
                scopeLabel={kpiSummary.scopeLabel}
              />

              <ActivityHeatmapCard
                year={selectedYear}
                availableYears={data.availableYears}
                onYearChange={setSelectedYear}
                viewMode={viewMode}
                onViewModeChange={setViewMode}
                platformFilter={platformFilter}
                daily={data.daily}
                platforms={data.platforms}
                theme={resolvedTheme}
              />

              <PlatformCards
                platforms={data.platforms}
                platformFilter={platformFilter}
                onSelectFilter={setPlatformFilter}
                onTogglePlatform={handleTogglePlatform}
                onOpenSettings={() => openSettings("platforms")}
              />

              <BreakdownPanel
                platforms={data.platforms}
                models={data.models}
                platformFilter={platformFilter}
              />
            </>
          )
        )}
        </div>
      </div>

      {settingsOpen && config && (
        <SettingsModal
          config={config}
          initialTab={settingsInitialTab}
          onClose={() => setSettingsOpen(false)}
          onUpdateConfig={handleUpdateConfig}
          onForceRebuild={async () => {
            await loadDashboard(true);
          }}
          isScanning={scanning}
        />
      )}

      {closeDialogOpen && (
        <CloseConfirmModal
          onCancel={() => setCloseDialogOpen(false)}
          onConfirm={handleCloseAction}
        />
      )}
    </div>
  );
};

export default App;
