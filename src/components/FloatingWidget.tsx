import React, { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Activity } from "lucide-react";
import { AppConfig, AppearanceStyle, DashboardPayload, FloatingDock, ThemePreference } from "../types";
import { formatCompactTokens } from "../utils/format";
import {
  applyAppearanceToDocument,
  normalizeAppearanceStyle,
  normalizeFrostIntensity,
} from "../utils/appearance";

function getSystemDark(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

export const FloatingWidget: React.FC = () => {
  const [todayTokens, setTodayTokens] = useState<number>(0);
  const [dock, setDock] = useState<FloatingDock>("right");
  const [hovered, setHovered] = useState(false);
  const [opacity, setOpacity] = useState<number>(0.25);
  const [themePref, setThemePref] = useState<ThemePreference>("system");
  const [systemDark, setSystemDark] = useState<boolean>(getSystemDark);
  const [appearanceStyle, setAppearanceStyle] = useState<AppearanceStyle>("minimal");
  const [frostIntensity, setFrostIntensity] = useState<number>(60);

  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);
  const draggingRef = useRef(false);

  const isDark = themePref === "system" ? systemDark : themePref === "dark";
  const isTucked = dock !== "none" && !hovered;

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

  const refreshToday = useCallback(async () => {
    try {
      const payload = await invoke<DashboardPayload>("scan_dashboard", {
        forceRebuild: false,
      });
      const sum = payload.platforms
        .filter((p) => p.enabled)
        .reduce((acc, p) => acc + p.todayTokens, 0);
      setTodayTokens(sum);
    } catch {
      // Ignore transient errors
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const cfg = await invoke<AppConfig>("get_config");
        if (!active) return;
        setOpacity(Math.min(0.95, Math.max(0.05, cfg.floatingOpacity ?? 0.25)));
        setThemePref(
          cfg.theme === "light" || cfg.theme === "dark" || cfg.theme === "system"
            ? cfg.theme
            : "system"
        );
        setAppearanceStyle(normalizeAppearanceStyle(cfg.appearanceStyle));
        setFrostIntensity(normalizeFrostIntensity(cfg.frostIntensity));
      } catch {
        // Defaults
      }
      try {
        const [dockState, expandedState] = await invoke<[string, boolean]>(
          "get_floating_state"
        );
        if (!active) return;
        if (dockState === "left" || dockState === "right" || dockState === "none") {
          setDock(dockState);
        }
        setHovered(Boolean(expandedState));
      } catch {
        // Ignore
      }
      await refreshToday();
    })();

    const unlistenDock = listen<string>("floating-dock-changed", (event) => {
      const val = event.payload;
      draggingRef.current = false;
      dragOriginRef.current = null;
      if (val === "left" || val === "right" || val === "none") {
        setDock(val);
        if (val === "none") {
          setHovered(true);
        }
      }
    });

    const unlistenHover = listen<boolean>("floating-hover-changed", (event) => {
      setHovered(Boolean(event.payload));
    });

    const unlistenOpened = listen("floating-opened", () => {
      draggingRef.current = false;
      dragOriginRef.current = null;
      void refreshToday();
    });

    const unlistenCfg = listen<AppConfig>("config-updated", (event) => {
      const cfg = event.payload;
      setOpacity(Math.min(0.95, Math.max(0.05, cfg.floatingOpacity ?? 0.25)));
      setThemePref(
        cfg.theme === "light" || cfg.theme === "dark" || cfg.theme === "system"
          ? cfg.theme
          : "system"
      );
      setAppearanceStyle(normalizeAppearanceStyle(cfg.appearanceStyle));
      setFrostIntensity(normalizeFrostIntensity(cfg.frostIntensity));
      if (!cfg.floatingAutoDock) {
        setDock("none");
        setHovered(true);
        void invoke("set_floating_expanded", { expanded: true });
      }
    });

    const timer = window.setInterval(() => {
      void refreshToday();
    }, 60_000);

    return () => {
      active = false;
      window.clearInterval(timer);
      void unlistenDock.then((fn) => fn());
      void unlistenHover.then((fn) => fn());
      void unlistenOpened.then((fn) => fn());
      void unlistenCfg.then((fn) => fn());
    };
  }, [refreshToday]);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    dragOriginRef.current = { x: e.clientX, y: e.clientY };
    draggingRef.current = false;
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if ((e.buttons & 1) === 0) {
      dragOriginRef.current = null;
      draggingRef.current = false;
      return;
    }
    if (!dragOriginRef.current || draggingRef.current) return;
    const dx = Math.abs(e.clientX - dragOriginRef.current.x);
    const dy = Math.abs(e.clientY - dragOriginRef.current.y);
    if (dx > 4 || dy > 4) {
      draggingRef.current = true;
      dragOriginRef.current = null;
      setHovered(true);
      void invoke("start_floating_drag");
    }
  };

  const handlePointerUp = () => {
    dragOriginRef.current = null;
    draggingRef.current = false;
  };

  const handleRestore = (e: React.MouseEvent) => {
    e.stopPropagation();
    void invoke("restore_main_window");
  };

  const effectiveOpacity = isTucked ? opacity : 1;

  const alignClass =
    dock === "right"
      ? "justify-end py-3 pr-0 pl-5"
      : dock === "left"
        ? "justify-start py-3 pl-0 pr-5"
        : "justify-center px-3 py-3";

  const shapeClass =
    dock === "left"
      ? "rounded-l-none rounded-r-full border-l-0"
      : dock === "right"
        ? "rounded-r-none rounded-l-full border-r-0"
        : "rounded-full";

  const widthClass = isTucked ? "w-[44px]" : "w-[116px]";
  const isFrosted = appearanceStyle === "frosted";

  return (
    <div className={`flex h-full w-full items-center ${alignClass}`}>
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onDoubleClick={handleRestore}
        style={{ opacity: effectiveOpacity }}
        className={`flex h-10 shrink-0 cursor-grab items-center overflow-hidden border transition-[width,opacity] duration-200 ease-out active:cursor-grabbing ${widthClass} ${shapeClass} ${
          isTucked
            ? dock === "left"
              ? "justify-end pr-2 pl-1"
              : "justify-start pl-2 pr-1"
            : "justify-start pl-2 pr-3"
        } ${
          isDark
            ? isFrosted
              ? "border-white/18 bg-[#181a24]/88 text-white shadow-[0_2px_8px_rgba(0,0,0,0.34)]"
              : "border-white/15 bg-[#16161b]/95 text-white shadow-[0_2px_8px_rgba(0,0,0,0.36)]"
            : isFrosted
              ? "border-white/85 bg-white/88 text-slate-900 shadow-[0_2px_8px_rgba(15,23,42,0.09)]"
              : "border-slate-200/95 bg-white/95 text-slate-900 shadow-[0_2px_8px_rgba(15,23,42,0.09)]"
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-sky-500/18 text-sky-500 dark:text-sky-400">
            <Activity className="h-4 w-4" />
          </span>

          {!isTucked && (
            <div className="min-w-0 whitespace-nowrap leading-tight">
              <div className="text-[9px] text-slate-400 dark:text-zinc-500">
                今日 Token
              </div>
              <div className="truncate font-mono text-xs font-semibold">
                {formatCompactTokens(todayTokens)}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
