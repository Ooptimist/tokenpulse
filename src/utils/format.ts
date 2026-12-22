export function formatCompactTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  if (value >= 1_000_000_000) {
    return `${(value / 1_000_000_000).toFixed(2)}B`;
  }
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(value >= 100_000_000 ? 1 : 2)}M`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(value >= 100_000 ? 0 : 1)}K`;
  }
  return Math.round(value).toLocaleString("en-US");
}

export function formatExactTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  return Math.round(value).toLocaleString("en-US");
}

export function formatPercent(part: number, total: number): string {
  if (!total || total <= 0) return "0%";
  const pct = (part / total) * 100;
  if (pct > 0 && pct < 0.1) return "<0.1%";
  return `${pct.toFixed(1)}%`;
}

const WEEKDAYS_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

export function formatDateZh(isoDate: string): string {
  const parts = isoDate.split("-").map(Number);
  if (parts.length !== 3) return isoDate;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  const wd = WEEKDAYS_ZH[d.getDay()] ?? "";
  return `${parts[0]}年${parts[1]}月${parts[2]}日 ${wd}`;
}

export function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export interface CalendarCell {
  date: string;
  inYear: boolean;
  col: number;
  row: number;
}

export interface YearGrid {
  weeks: number;
  cells: CalendarCell[];
  monthLabels: Array<{ month: number; label: string; col: number }>;
}

/**
 * Builds a 7-row (Sun..Sat) x ~53-col calendar matrix for the given year,
 * matching the Codex / GitHub yearly activity heatmap layout.
 */
export function buildYearGrid(year: number): YearGrid {
  const jan1 = new Date(year, 0, 1);
  const dec31 = new Date(year, 11, 31);

  const start = new Date(jan1);
  start.setDate(jan1.getDate() - jan1.getDay()); // back to Sunday

  const end = new Date(dec31);
  end.setDate(dec31.getDate() + (6 - dec31.getDay())); // forward to Saturday

  const cells: CalendarCell[] = [];
  const monthCols = new Map<number, number>();

  const cursor = new Date(start);
  let idx = 0;
  while (cursor <= end) {
    const col = Math.floor(idx / 7);
    const row = idx % 7;
    const inYear = cursor.getFullYear() === year;
    const date = toIsoDate(cursor);

    if (inYear) {
      const m = cursor.getMonth();
      if (!monthCols.has(m)) {
        monthCols.set(m, col);
      }
    }

    cells.push({ date, inYear, col, row });
    cursor.setDate(cursor.getDate() + 1);
    idx++;
  }

  const weeks = Math.ceil(idx / 7);
  const monthLabels = Array.from({ length: 12 }, (_, m) => ({
    month: m + 1,
    label: `${m + 1}月`,
    col: monthCols.get(m) ?? Math.floor((m * weeks) / 12),
  }));

  return { weeks, cells, monthLabels };
}

export function getHeatmapPalette(
  platformFilter: string,
  theme: "dark" | "light" = "dark"
): [string, string, string, string, string] {
  if (theme === "light") {
    switch (platformFilter) {
      case "antigravity":
        return ["#ebedf0", "#ddd6fe", "#a78bfa", "#7c3aed", "#5b21b6"];
      case "workbuddy":
        return ["#ebedf0", "#bbf7d0", "#34d399", "#059669", "#065f46"];
      case "deepseek_harness":
        return ["#ebedf0", "#fde68a", "#fbbf24", "#d97706", "#b45309"];
      case "codex":
      default:
        return ["#ebedf0", "#bfdbfe", "#60a5fa", "#2563eb", "#1d4ed8"];
    }
  }

  switch (platformFilter) {
    case "antigravity":
      return ["#25252a", "#312066", "#5335b8", "#7c5cf6", "#b69eff"];
    case "workbuddy":
      return ["#25252a", "#0d4433", "#0e7555", "#10b981", "#6ee7b7"];
    case "deepseek_harness":
      return ["#25252a", "#5c3409", "#9a550c", "#d97706", "#fbbf24"];
    case "codex":
    default:
      // Exact Codex Token Activity blue luminance ramp from reference screenshot
      return ["#26262a", "#0b3b68", "#0e5db0", "#1387fa", "#67b7ff"];
  }
}

export function computeIntensityLevel(value: number, positiveSorted: number[]): 0 | 1 | 2 | 3 | 4 {
  if (value <= 0 || positiveSorted.length === 0) return 0;
  if (positiveSorted.length === 1) return 4;

  const q = (p: number) => {
    const pos = (positiveSorted.length - 1) * p;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    if (lo === hi) return positiveSorted[lo];
    return positiveSorted[lo] + (positiveSorted[hi] - positiveSorted[lo]) * (pos - lo);
  };

  const p25 = q(0.25);
  const p55 = q(0.55);
  const p85 = q(0.85);

  if (value <= p25) return 1;
  if (value <= p55) return 2;
  if (value <= p85) return 3;
  return 4;
}
