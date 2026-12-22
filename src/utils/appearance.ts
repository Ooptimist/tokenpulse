import { AppearanceStyle, ThemeMode } from "../types";

export function normalizeAppearanceStyle(raw?: string): AppearanceStyle {
  return raw === "frosted" ? "frosted" : "minimal";
}

export function normalizeFrostIntensity(raw?: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 60;
  return Math.round(Math.min(100, Math.max(10, raw)));
}

export function applyAppearanceToDocument(
  style: AppearanceStyle,
  intensity: number,
  resolvedTheme: ThemeMode
) {
  const root = document.documentElement;
  root.setAttribute("data-appearance", style);

  const clamped = normalizeFrostIntensity(intensity);
  const t = (clamped - 10) / 90; // 0 .. 1

  // Plain pixel values (NO CSS calc() inside blur() which breaks Chromium backdrop-filter!)
  const cardBlurPx = Math.round(14 + t * 24); // 14px .. 38px
  const modalBlurPx = Math.round(24 + t * 32); // 24px .. 56px
  const scrimBlurPx = Math.round(6 + t * 14); // 6px .. 20px
  const satPct = Math.round(150 + t * 50); // 150% .. 200%

  root.style.setProperty("--frost-blur", `${cardBlurPx}px`);
  root.style.setProperty("--frost-modal-blur", `${modalBlurPx}px`);
  root.style.setProperty("--frost-scrim-blur", `${scrimBlurPx}px`);
  root.style.setProperty("--frost-sat", `${satPct}%`);

  if (resolvedTheme === "dark") {
    const cardAlpha = (0.48 + t * 0.34).toFixed(2); // 0.48 .. 0.82
    const subAlpha = (0.42 + t * 0.28).toFixed(2);
    const modalAlpha = (0.80 + t * 0.14).toFixed(2); // 0.80 .. 0.94 (crisp frosted modal)
    const borderAlpha = (0.14 + t * 0.08).toFixed(2);
    root.style.setProperty("--frost-card-bg", `rgba(18, 20, 28, ${cardAlpha})`);
    root.style.setProperty("--frost-sub-bg", `rgba(28, 31, 44, ${subAlpha})`);
    root.style.setProperty("--frost-modal-bg", `rgba(20, 22, 30, ${modalAlpha})`);
    root.style.setProperty(
      "--frost-card-border",
      `rgba(255, 255, 255, ${borderAlpha})`
    );
  } else {
    const cardAlpha = (0.58 + t * 0.28).toFixed(2); // 0.58 .. 0.86
    const subAlpha = (0.68 + t * 0.22).toFixed(2);
    const modalAlpha = (0.84 + t * 0.12).toFixed(2); // 0.84 .. 0.96 (crisp creamy frosted modal)
    const borderAlpha = (0.68 + t * 0.24).toFixed(2);
    root.style.setProperty("--frost-card-bg", `rgba(255, 255, 255, ${cardAlpha})`);
    root.style.setProperty("--frost-sub-bg", `rgba(255, 255, 255, ${subAlpha})`);
    root.style.setProperty("--frost-modal-bg", `rgba(255, 255, 255, ${modalAlpha})`);
    root.style.setProperty(
      "--frost-card-border",
      `rgba(255, 255, 255, ${borderAlpha})`
    );
  }
}
