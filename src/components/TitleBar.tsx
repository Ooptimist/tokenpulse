import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Activity, Copy, Minus, Square, X } from "lucide-react";

interface TitleBarProps {
  isFrosted: boolean;
}

export const TitleBar: React.FC<TitleBarProps> = ({ isFrosted }) => {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    const syncMax = () => {
      void invoke<boolean>("window_is_maximized")
        .then(setMaximized)
        .catch(() => {});
    };
    syncMax();
    window.addEventListener("resize", syncMax);
    return () => window.removeEventListener("resize", syncMax);
  }, []);

  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    // Double-click toggles maximize; single press starts native OS drag
    if (e.detail === 2) {
      void invoke<boolean>("window_toggle_maximize")
        .then(setMaximized)
        .catch(() => {});
      return;
    }
    void invoke("window_start_drag").catch(() => {});
  };

  return (
    <div
      className={`z-40 flex h-9 shrink-0 select-none items-center justify-between border-b transition-colors duration-200 ${
        isFrosted
          ? "border-white/40 bg-white/35 text-slate-900 dark:border-white/[0.08] dark:bg-black/25 dark:text-zinc-100"
          : "border-slate-200/80 bg-[#eef1f6] text-slate-800 dark:border-white/[0.06] dark:bg-[#111115] dark:text-zinc-200"
      }`}
    >
      {/* Draggable Title Region */}
      <div
        onMouseDown={handleMouseDown}
        className="flex h-full flex-1 cursor-default items-center gap-2 pl-3.5"
      >
        <span className="flex h-5 w-5 items-center justify-center rounded-md bg-sky-500/18 text-sky-600 dark:text-sky-400">
          <Activity className="h-3.5 w-3.5" />
        </span>
        <span className="text-xs font-medium tracking-tight">
          TokenPulse
        </span>
      </div>

      {/* Windows 11 Style Caption Controls */}
      <div className="flex h-full items-center">
        <button
          type="button"
          aria-label="最小化"
          title="最小化"
          onClick={() => void invoke("window_minimize").catch(() => {})}
          className="flex h-full w-11 cursor-pointer items-center justify-center text-slate-600 transition hover:bg-black/[0.06] hover:text-slate-950 dark:text-zinc-300 dark:hover:bg-white/[0.08] dark:hover:text-white"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          aria-label={maximized ? "还原窗口" : "最大化窗口"}
          title={maximized ? "还原" : "最大化"}
          onClick={() => {
            void invoke<boolean>("window_toggle_maximize")
              .then(setMaximized)
              .catch(() => {});
          }}
          className="flex h-full w-11 cursor-pointer items-center justify-center text-slate-600 transition hover:bg-black/[0.06] hover:text-slate-950 dark:text-zinc-300 dark:hover:bg-white/[0.08] dark:hover:text-white"
        >
          {maximized ? (
            <Copy className="h-3 w-3 -scale-x-100" />
          ) : (
            <Square className="h-3 w-3" />
          )}
        </button>

        <button
          type="button"
          aria-label="关闭"
          title="关闭"
          onClick={() => void invoke("request_close_main").catch(() => {})}
          className="flex h-full w-11 cursor-pointer items-center justify-center text-slate-600 transition hover:bg-[#e81123] hover:text-white dark:text-zinc-300 dark:hover:bg-[#e81123] dark:hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
};
