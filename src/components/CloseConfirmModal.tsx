import React, { useEffect, useState } from "react";
import { Check, Minimize2, Power, X } from "lucide-react";

interface CloseConfirmModalProps {
  onCancel: () => void;
  onConfirm: (action: "minimize" | "exit", remember: boolean) => Promise<void>;
}

export const CloseConfirmModal: React.FC<CloseConfirmModalProps> = ({
  onCancel,
  onConfirm,
}) => {
  const [remember, setRemember] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  const handleAction = async (action: "minimize" | "exit") => {
    setSubmitting(true);
    try {
      await onConfirm(action, remember);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="tp-scrim fixed inset-x-0 top-9 bottom-0 z-50 flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-sm dark:bg-black/60">
      <div className="tp-modal w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-white/10 dark:bg-[#16161a]">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-white/[0.08]">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              关闭 TokenPulse
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
              请选择点击关闭按钮后的操作
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="cursor-pointer rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 px-5 py-5">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleAction("minimize")}
            className="flex w-full cursor-pointer items-center gap-3.5 rounded-xl border border-slate-200 bg-slate-50/80 px-4 py-3.5 text-left transition hover:border-sky-400/70 hover:bg-sky-50/70 disabled:opacity-60 dark:border-white/[0.08] dark:bg-[#1c1c21] dark:hover:border-sky-400/50 dark:hover:bg-[#20242e]"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-400">
              <Minimize2 className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-medium text-slate-900 dark:text-white">
                最小化到系统托盘
              </div>
              <div className="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
                隐藏主窗口并在后台保留托盘图标，点击托盘随时恢复
              </div>
            </div>
          </button>

          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleAction("exit")}
            className="flex w-full cursor-pointer items-center gap-3.5 rounded-xl border border-slate-200 bg-slate-50/80 px-4 py-3.5 text-left transition hover:border-rose-400/70 hover:bg-rose-50/70 disabled:opacity-60 dark:border-white/[0.08] dark:bg-[#1c1c21] dark:hover:border-rose-400/50 dark:hover:bg-[#2a1d21]"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-400">
              <Power className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-medium text-slate-900 dark:text-white">
                直接关闭整个应用
              </div>
              <div className="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
                彻底退出 TokenPulse（含托盘与悬浮球）
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setRemember((v) => !v)}
            className="mt-2 flex w-full cursor-pointer items-center gap-2.5 pt-1 text-left text-xs text-slate-600 select-none dark:text-zinc-400"
          >
            <span
              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                remember
                  ? "border-sky-500 bg-sky-500 text-white"
                  : "border-slate-300 bg-white dark:border-white/20 dark:bg-[#141418]"
              }`}
            >
              {remember && <Check className="h-3 w-3 stroke-[3]" />}
            </span>
            <span>不再弹出此提示，记住我的选择（可随时在「设置」中修改）</span>
          </button>
        </div>

        <div className="flex justify-end border-t border-slate-200 px-5 py-3 dark:border-white/[0.08]">
          <button
            type="button"
            onClick={onCancel}
            className="cursor-pointer rounded-lg px-3.5 py-1.5 text-xs text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 dark:text-zinc-400 dark:hover:bg-white/[0.06] dark:hover:text-zinc-200"
          >
            取消
          </button>
        </div>
      </div>
    </div>
  );
};
