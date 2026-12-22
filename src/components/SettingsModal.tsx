import React, { useEffect, useRef, useState } from "react";
import {
  Activity,
  Check,
  FolderSearch,
  Layers,
  LayoutTemplate,
  Monitor,
  Moon,
  PictureInPicture2,
  RefreshCw,
  RotateCcw,
  Sliders,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { AppConfig, CloseBehavior } from "../types";
import { CustomSelect } from "./CustomSelect";
import {
  normalizeAppearanceStyle,
  normalizeFrostIntensity,
} from "../utils/appearance";

type SettingsTab = "general" | "floating" | "platforms";

interface SettingsModalProps {
  config: AppConfig;
  initialTab?: SettingsTab;
  onClose: () => void;
  onUpdateConfig: (next: AppConfig, rescan?: boolean) => Promise<void>;
  onForceRebuild: () => Promise<void>;
  isScanning: boolean;
}

const CLOSE_OPTIONS: Array<{ id: CloseBehavior; label: string; desc: string }> = [
  { id: "ask", label: "每次关闭时询问", desc: "弹出选择框，自由决定最小化或退出" },
  { id: "minimize", label: "最小化到系统托盘", desc: "保留托盘图标，点击可快速恢复" },
  { id: "exit", label: "直接退出整个应用", desc: "彻底结束程序与托盘进程" },
];

const REFRESH_OPTIONS = [
  { value: 0, label: "关闭自动刷新" },
  { value: 30, label: "每 30 秒" },
  { value: 60, label: "每 1 分钟" },
  { value: 300, label: "每 5 分钟" },
];

const ToggleSwitch: React.FC<{
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel: string;
}> = ({ checked, onChange, ariaLabel }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
      checked ? "bg-sky-500" : "bg-slate-300 dark:bg-zinc-700"
    }`}
  >
    <span
      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
        checked ? "translate-x-4.5" : "translate-x-1"
      }`}
    />
  </button>
);

export const SettingsModal: React.FC<SettingsModalProps> = ({
  config,
  initialTab = "general",
  onClose,
  onUpdateConfig,
  onForceRebuild,
  isScanning,
}) => {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [pathDrafts, setPathDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(config.platforms.map((p) => [p.id, p.path]))
  );
  const [savedFlash, setSavedFlash] = useState(false);
  const flashTimerRef = useRef<number | null>(null);
  const opacityTimerRef = useRef<number | null>(null);
  const frostTimerRef = useRef<number | null>(null);
  const [localOpacity, setLocalOpacity] = useState<number>(config.floatingOpacity);
  const [localFrost, setLocalFrost] = useState<number>(() =>
    normalizeFrostIntensity(config.frostIntensity)
  );

  const appearanceStyle = normalizeAppearanceStyle(config.appearanceStyle);

  useEffect(() => {
    setPathDrafts(Object.fromEntries(config.platforms.map((p) => [p.id, p.path])));
  }, [config.platforms]);

  useEffect(() => {
    setLocalOpacity(config.floatingOpacity);
  }, [config.floatingOpacity]);

  useEffect(() => {
    setLocalFrost(normalizeFrostIntensity(config.frostIntensity));
  }, [config.frostIntensity]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
      if (opacityTimerRef.current) window.clearTimeout(opacityTimerRef.current);
      if (frostTimerRef.current) window.clearTimeout(frostTimerRef.current);
    };
  }, [onClose]);

  const triggerSavedBadge = () => {
    setSavedFlash(true);
    if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => setSavedFlash(false), 1600);
  };

  const applyChange = (next: AppConfig, rescan = false) => {
    triggerSavedBadge();
    void onUpdateConfig(next, rescan);
  };

  const updatePlatform = (
    id: string,
    patch: Partial<AppConfig["platforms"][number]>,
    rescan = true
  ) => {
    const next: AppConfig = {
      ...config,
      platforms: config.platforms.map((p) =>
        p.id === id ? { ...p, ...patch } : p
      ),
    };
    applyChange(next, rescan);
  };

  const commitPathDraft = (id: string) => {
    const current = config.platforms.find((p) => p.id === id);
    const nextPath = (pathDrafts[id] ?? "").trim();
    if (!current || nextPath === current.path) return;
    updatePlatform(id, { path: nextPath }, true);
  };

  const handleBrowse = async (id: string, currentPath: string) => {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        defaultPath: currentPath || undefined,
        title: "选择平台本地日志根目录",
      });
      if (typeof selected === "string" && selected.trim()) {
        setPathDrafts((prev) => ({ ...prev, [id]: selected }));
        updatePlatform(id, { path: selected }, true);
      }
    } catch {
      // Ignored outside Tauri runtime
    }
  };

  const handleOpacitySlide = (pct: number) => {
    const val = pct / 100;
    setLocalOpacity(val);
    if (opacityTimerRef.current) window.clearTimeout(opacityTimerRef.current);
    opacityTimerRef.current = window.setTimeout(() => {
      applyChange({ ...config, floatingOpacity: val }, false);
    }, 90);
  };

  const handleFrostSlide = (val: number) => {
    setLocalFrost(val);
    // Live immediate preview via CSS vars + debounced config persist
    if (frostTimerRef.current) window.clearTimeout(frostTimerRef.current);
    frostTimerRef.current = window.setTimeout(() => {
      applyChange({ ...config, frostIntensity: val }, false);
    }, 50);
  };

  const opacityPercent = Math.round(
    Math.min(0.95, Math.max(0.05, localOpacity)) * 100
  );

  const navItems: Array<{ id: SettingsTab; label: string; icon: typeof Sliders }> = [
    { id: "general", label: "常规与外观", icon: Sliders },
    { id: "floating", label: "悬浮球", icon: PictureInPicture2 },
    { id: "platforms", label: "平台接入", icon: Layers },
  ];

  return (
    <div
      onClick={onClose}
      className="tp-scrim fixed inset-x-0 top-9 bottom-0 z-50 flex items-center justify-center bg-slate-950/30 p-4 dark:bg-black/55"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="tp-modal flex w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-white/10 dark:bg-[#16161a]"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200/80 px-6 py-4 dark:border-white/[0.08]">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              设置
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
              所有修改实时生效并自动保存，无需手动确认
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tab Strip */}
        <div className="tp-subcard flex items-center gap-1 border-b border-slate-200/80 bg-slate-50/70 px-6 py-2 dark:border-white/[0.06] dark:bg-[#131317]">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs transition ${
                  active
                    ? "bg-slate-900 font-medium text-white dark:bg-white/[0.12]"
                    : "text-slate-500 hover:bg-slate-200/60 hover:text-slate-800 dark:text-zinc-400 dark:hover:bg-white/[0.05] dark:hover:text-zinc-200"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="h-[60vh] space-y-4 overflow-y-auto px-6 py-5">
          {tab === "general" && (
            <>
              {/* Theme Mode (Instant Apply) */}
              <div className="tp-subcard flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/90 bg-slate-50/80 px-4 py-3.5 dark:border-white/[0.08] dark:bg-[#1c1c21]">
                <div>
                  <div className="text-xs font-medium text-slate-800 dark:text-zinc-200">
                    深浅色主题
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-500">
                    点击立即生效，窗口标题栏与热力图同步变色
                  </div>
                </div>
                <div className="flex items-center rounded-xl border border-slate-200 bg-white p-0.5 text-xs dark:border-white/10 dark:bg-[#121215]">
                  <button
                    type="button"
                    onClick={() =>
                      applyChange({ ...config, theme: "system" }, false)
                    }
                    className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 transition ${
                      config.theme === "system"
                        ? "bg-sky-500 font-medium text-white"
                        : "text-slate-500 hover:text-slate-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                    }`}
                  >
                    <Monitor className="h-3 w-3" />
                    跟随系统
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      applyChange({ ...config, theme: "light" }, false)
                    }
                    className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 transition ${
                      config.theme === "light"
                        ? "bg-sky-500 font-medium text-white"
                        : "text-slate-500 hover:text-slate-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                    }`}
                  >
                    <Sun className="h-3 w-3" />
                    浅色
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      applyChange({ ...config, theme: "dark" }, false)
                    }
                    className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 transition ${
                      config.theme === "dark"
                        ? "bg-slate-900 font-medium text-white dark:bg-white/14"
                        : "text-slate-500 hover:text-slate-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                    }`}
                  >
                    <Moon className="h-3 w-3" />
                    深色
                  </button>
                </div>
              </div>

              {/* Appearance Style: Minimal vs Frosted Glass + Frost Intensity */}
              <div className="tp-subcard rounded-xl border border-slate-200/90 bg-slate-50/80 p-4 dark:border-white/[0.08] dark:bg-[#1c1c21]">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-medium text-slate-800 dark:text-zinc-200">
                      界面外观风格
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-500">
                      在干净利落的简约风格与通透毛玻璃磨砂风格间自由切换
                    </div>
                  </div>
                  <div className="flex items-center rounded-xl border border-slate-200 bg-white p-0.5 text-xs dark:border-white/10 dark:bg-[#121215]">
                    <button
                      type="button"
                      onClick={() =>
                        applyChange(
                          { ...config, appearanceStyle: "minimal" },
                          false
                        )
                      }
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 transition ${
                        appearanceStyle === "minimal"
                          ? "bg-slate-900 font-medium text-white dark:bg-white/14"
                          : "text-slate-500 hover:text-slate-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                      }`}
                    >
                      <LayoutTemplate className="h-3 w-3" />
                      简约外观
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        applyChange(
                          { ...config, appearanceStyle: "frosted" },
                          false
                        )
                      }
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 transition ${
                        appearanceStyle === "frosted"
                          ? "bg-sky-500 font-medium text-white"
                          : "text-slate-500 hover:text-slate-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                      }`}
                    >
                      <Sparkles className="h-3 w-3" />
                      磨砂外观
                    </button>
                  </div>
                </div>

                {appearanceStyle === "frosted" && (
                  <div className="mt-4 border-t border-slate-200/80 pt-3.5 dark:border-white/[0.08]">
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-slate-600 dark:text-zinc-300">
                        磨砂浓度（透出桌面/背后窗口的亚克力磨砂程度）
                      </span>
                      <span className="rounded-md bg-sky-500/15 px-2 py-0.5 font-mono text-xs font-semibold text-sky-600 dark:text-sky-400">
                        {localFrost}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      step={5}
                      value={localFrost}
                      onChange={(e) => handleFrostSlide(Number(e.target.value))}
                      className="tp-range mt-3 w-full cursor-pointer"
                    />
                    <div className="mt-1.5 flex justify-between text-[10px] text-slate-400 dark:text-zinc-500">
                      <span>10%（高透清玻璃）</span>
                      <span>55%（经典亚克力）</span>
                      <span>100%（浓郁重磨砂）</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Close Button Behavior */}
              <div className="tp-subcard rounded-xl border border-slate-200/90 bg-slate-50/80 p-4 dark:border-white/[0.08] dark:bg-[#1c1c21]">
                <div className="text-xs font-medium text-slate-800 dark:text-zinc-200">
                  点击关闭按钮时的行为
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-500">
                  如果之前勾选了「不再提示」，可在这里随时恢复弹窗或更改默认动作
                </div>
                <div className="mt-3 space-y-2">
                  {CLOSE_OPTIONS.map((opt) => {
                    const active = config.closeBehavior === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          applyChange({ ...config, closeBehavior: opt.id }, false)
                        }
                        className={`flex w-full cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition ${
                          active
                            ? "border-sky-500/60 bg-sky-50/70 dark:border-sky-400/50 dark:bg-sky-500/12"
                            : "border-slate-200/80 bg-white/80 hover:border-slate-300 dark:border-white/[0.06] dark:bg-[#141418]/80 dark:hover:border-white/15"
                        }`}
                      >
                        <span
                          className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition ${
                            active
                              ? "border-sky-500 bg-sky-500"
                              : "border-slate-300 dark:border-white/25"
                          }`}
                        >
                          {active && (
                            <span className="h-1.5 w-1.5 rounded-full bg-white" />
                          )}
                        </span>
                        <div>
                          <div className="text-xs font-medium text-slate-800 dark:text-zinc-100">
                            {opt.label}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-zinc-500">
                            {opt.desc}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Auto Refresh Interval (CustomSelect) */}
              <div className="tp-subcard flex items-center justify-between rounded-xl border border-slate-200/90 bg-slate-50/80 px-4 py-3.5 dark:border-white/[0.08] dark:bg-[#1c1c21]">
                <div>
                  <div className="text-xs font-medium text-slate-800 dark:text-zinc-200">
                    自动增量刷新间隔
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-500">
                    仅重新解析有变动的文件，几乎零 CPU 开销
                  </div>
                </div>
                <CustomSelect
                  ariaLabel="自动增量刷新间隔"
                  value={config.autoRefreshSecs}
                  options={REFRESH_OPTIONS}
                  onChange={(secs) =>
                    applyChange({ ...config, autoRefreshSecs: secs }, false)
                  }
                  minWidthClass="min-w-[122px]"
                />
              </div>
            </>
          )}

          {tab === "floating" && (
            <>
              {/* Auto Dock Toggle */}
              <div className="tp-subcard flex items-center justify-between rounded-xl border border-slate-200/90 bg-slate-50/80 px-4 py-3.5 dark:border-white/[0.08] dark:bg-[#1c1c21]">
                <div>
                  <div className="text-xs font-medium text-slate-800 dark:text-zinc-200">
                    侧边自动吸附并隐形
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-500">
                    将悬浮球拖动至屏幕左/右边缘松手后自动吸附贴边并降低透明度
                  </div>
                </div>
                <ToggleSwitch
                  checked={config.floatingAutoDock}
                  onChange={(checked) =>
                    applyChange({ ...config, floatingAutoDock: checked }, false)
                  }
                  ariaLabel="侧边自动吸附并隐形"
                />
              </div>

              {/* Stealth Opacity Slider + Live Preview */}
              <div className="tp-subcard rounded-xl border border-slate-200/90 bg-slate-50/80 p-4 dark:border-white/[0.08] dark:bg-[#1c1c21]">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-medium text-slate-800 dark:text-zinc-200">
                      贴边隐形透明度
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-500">
                      数值越低越隐形（鼠标移到悬浮球上时会自动恢复 100% 清晰显示）
                    </div>
                  </div>
                  <span className="rounded-md bg-sky-500/15 px-2 py-0.5 font-mono text-xs font-semibold text-sky-600 dark:text-sky-400">
                    {opacityPercent}%
                  </span>
                </div>

                <input
                  type="range"
                  min={5}
                  max={90}
                  step={5}
                  value={opacityPercent}
                  onChange={(e) => handleOpacitySlide(Number(e.target.value))}
                  className="tp-range mt-4 w-full cursor-pointer"
                />
                <div className="mt-1.5 flex justify-between text-[10px] text-slate-400 dark:text-zinc-500">
                  <span>5%（近乎隐形）</span>
                  <span>30%（推荐）</span>
                  <span>90%（清晰可见）</span>
                </div>

                {/* Live Visual Preview (tucked icon tab) */}
                <div className="mt-4 flex items-center justify-between rounded-xl border border-dashed border-slate-300 bg-gradient-to-r from-slate-200/70 to-slate-100/70 py-3 pl-4 pr-0 dark:border-white/10 dark:from-[#121216] dark:to-[#18181f]">
                  <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                    贴边收起效果预览（悬停时自动伸出完整胶囊）
                  </span>
                  <div
                    style={{ opacity: opacityPercent / 100 }}
                    className="flex h-10 w-11 items-center justify-start rounded-l-full rounded-r-none border border-r-0 border-slate-300 bg-white pl-2 pr-1 shadow-sm transition-opacity dark:border-white/15 dark:bg-[#1a1a20]"
                  >
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-sky-500/20 text-sky-500">
                      <Activity className="h-4 w-4" />
                    </span>
                  </div>
                </div>
              </div>

              {/* Floating Hover Card Platforms Selection */}
              <div className="tp-subcard rounded-xl border border-slate-200/90 bg-slate-50/80 p-4 dark:border-white/[0.08] dark:bg-[#1c1c21]">
                <div className="text-xs font-medium text-slate-800 dark:text-zinc-200">
                  悬浮卡片显示的平台
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-500">
                  鼠标悬停在悬浮球上时，额度小卡片将只展示已勾选的平台（也可在浮窗卡片内直接编辑）
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {config.platforms
                    .filter((p) => p.enabled)
                    .map((p) => {
                      const enabledIds = config.platforms
                        .filter((x) => x.enabled)
                        .map((x) => x.id);
                      const currentIds =
                        config.floatingQuotaPlatforms === undefined ||
                        config.floatingQuotaPlatforms === null
                          ? enabledIds
                          : config.floatingQuotaPlatforms.filter((id) =>
                              enabledIds.includes(id)
                            );
                      const active = currentIds.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            const nextIds = active
                              ? currentIds.filter((id) => id !== p.id)
                              : [...currentIds, p.id];
                            applyChange(
                              { ...config, floatingQuotaPlatforms: nextIds },
                              false
                            );
                          }}
                          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                            active
                              ? "border-sky-500/50 bg-sky-500/12 text-slate-900 dark:border-sky-400/50 dark:bg-sky-400/15 dark:text-white"
                              : "border-slate-200/80 bg-white/80 text-slate-400 hover:text-slate-700 dark:border-white/[0.08] dark:bg-[#141418]/80 dark:text-zinc-500 dark:hover:text-zinc-300"
                          }`}
                        >
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{
                              backgroundColor: p.accentColor,
                              opacity: active ? 1 : 0.4,
                            }}
                          />
                          <span>{p.name}</span>
                          {active && (
                            <Check className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                          )}
                        </button>
                      );
                    })}
                </div>
              </div>

              <div className="tp-subcard rounded-xl border border-slate-200/70 bg-white/80 px-4 py-3 text-[11px] leading-relaxed text-slate-500 dark:border-white/[0.06] dark:bg-[#141418]/80 dark:text-zinc-400">
                操作提示：主界面顶部的「悬浮」按钮独立控制桌面悬浮球的显示与隐藏，不会关闭主窗口；鼠标悬停悬浮球即可弹出实时额度卡片，支持图钉固定、刷新与平台筛选。
              </div>
            </>
          )}

          {tab === "platforms" && (
            <>
              {config.platforms.map((p) => (
                <div
                  key={p.id}
                  className="tp-subcard rounded-xl border border-slate-200/90 bg-slate-50/80 p-4 dark:border-white/[0.08] dark:bg-[#1c1c21]"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: p.accentColor }}
                      />
                      <span className="text-sm font-semibold text-slate-900 dark:text-white">
                        {p.name}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-zinc-300">
                      <span>{p.enabled ? "已接入" : "未接入"}</span>
                      <ToggleSwitch
                        checked={p.enabled}
                        onChange={(checked) =>
                          updatePlatform(p.id, { enabled: checked }, true)
                        }
                        ariaLabel={`接入 ${p.name}`}
                      />
                    </div>
                  </div>

                  <p className="mt-1 text-xs text-slate-500 dark:text-zinc-500">
                    {p.description}
                  </p>

                  <div className="mt-3 flex items-center gap-2">
                    <input
                      type="text"
                      value={pathDrafts[p.id] ?? p.path}
                      onChange={(e) =>
                        setPathDrafts((prev) => ({
                          ...prev,
                          [p.id]: e.target.value,
                        }))
                      }
                      onBlur={() => commitPathDraft(p.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          commitPathDraft(p.id);
                          (e.target as HTMLInputElement).blur();
                        }
                      }}
                      className="flex-1 rounded-xl border border-slate-200 bg-white/90 px-3 py-1.5 font-mono text-xs text-slate-800 outline-none focus:border-sky-500/60 dark:border-white/10 dark:bg-[#121215]/90 dark:text-zinc-200"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        handleBrowse(p.id, pathDrafts[p.id] ?? p.path)
                      }
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white/90 px-3 py-1.5 text-xs text-slate-700 transition hover:bg-slate-100 dark:border-white/10 dark:bg-white/[0.05] dark:text-zinc-200 dark:hover:bg-white/[0.1]"
                    >
                      <FolderSearch className="h-3.5 w-3.5" />
                      浏览
                    </button>
                    <button
                      type="button"
                      title="恢复默认路径"
                      onClick={() => {
                        setPathDrafts((prev) => ({
                          ...prev,
                          [p.id]: p.defaultPath,
                        }));
                        updatePlatform(p.id, { path: p.defaultPath }, true);
                      }}
                      className="cursor-pointer rounded-xl border border-slate-200 bg-white/90 p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 dark:border-white/10 dark:bg-white/[0.04] dark:text-zinc-400 dark:hover:bg-white/[0.1] dark:hover:text-zinc-200"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {p.id === "codex" && (
                    <div className="mt-3 flex items-center justify-between border-t border-slate-200/70 pt-2.5 dark:border-white/[0.06]">
                      <span className="text-xs text-slate-500 dark:text-zinc-400">
                        同时补全{" "}
                        <code className="text-slate-700 dark:text-zinc-300">
                          state_5.sqlite
                        </code>{" "}
                        中已删除本地日志的历史线程用量（自动去重）
                      </span>
                      <ToggleSwitch
                        checked={p.includeSqliteHistory}
                        onChange={(checked) =>
                          updatePlatform(
                            p.id,
                            { includeSqliteHistory: checked },
                            true
                          )
                        }
                        ariaLabel="补全 Codex SQLite 历史用量"
                      />
                    </div>
                  )}
                </div>
              ))}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200/80 px-6 py-3.5 dark:border-white/[0.08]">
          <button
            type="button"
            disabled={isScanning}
            onClick={() => void onForceRebuild()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50/90 px-3 py-1.5 text-xs text-slate-700 transition hover:bg-slate-100 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04] dark:text-zinc-300 dark:hover:bg-white/[0.1]"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isScanning ? "animate-spin" : ""}`}
            />
            清空缓存并全量重扫
          </button>

          <div className="flex items-center gap-3">
            <span
              className={`inline-flex items-center gap-1 text-[11px] transition-opacity duration-200 ${
                savedFlash
                  ? "text-emerald-600 opacity-100 dark:text-emerald-400"
                  : "text-slate-400 opacity-80 dark:text-zinc-500"
              }`}
            >
              {savedFlash && <Check className="h-3 w-3" />}
              {savedFlash ? "已自动生效" : "修改即时生效"}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded-xl bg-slate-900 px-4 py-1.5 text-xs font-medium text-white transition hover:bg-slate-800 dark:bg-white/14 dark:hover:bg-white/22"
            >
              完成
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
