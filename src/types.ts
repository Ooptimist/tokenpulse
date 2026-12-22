export type ActivityViewMode = "daily" | "weekly" | "cumulative";
export type ActivePage = "consumption" | "quotas";
export type ThemeMode = "dark" | "light";
export type ThemePreference = "system" | "dark" | "light";
export type AppearanceStyle = "minimal" | "frosted";
export type CloseBehavior = "ask" | "minimize" | "exit";
export type FloatingDock = "none" | "left" | "right";

export interface PlatformConfig {
  id: string;
  name: string;
  enabled: boolean;
  path: string;
  defaultPath: string;
  includeSqliteHistory: boolean;
  accentColor: string;
  description: string;
}

export interface AppConfig {
  platforms: PlatformConfig[];
  autoRefreshSecs: number;
  theme: ThemePreference;
  closeBehavior: CloseBehavior;
  floatingOpacity: number;
  floatingAutoDock: boolean;
  appearanceStyle: AppearanceStyle;
  frostIntensity: number;
  workbuddyMonthlyCreditLimit: number;
  floatingQuotaPlatforms?: string[] | null;
  floatingCardMaxHeight?: number;
  windowWidth?: number | null;
  windowHeight?: number | null;
  windowMaximized?: boolean;
}

export interface TokenCounts {
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  totalTokens: number;
  turns: number;
}

export interface DailyPlatformRow {
  date: string; // YYYY-MM-DD
  platform: string;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  totalTokens: number;
  turns: number;
}

export interface ModelUsageRow {
  platform: string;
  model: string;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  totalTokens: number;
  turns: number;
}

export interface PlatformSummary {
  id: string;
  name: string;
  enabled: boolean;
  path: string;
  pathExists: boolean;
  accentColor: string;
  filesScanned: number;
  total: TokenCounts;
  todayTokens: number;
  last7dTokens: number;
  thisMonthTokens: number;
  lastActiveDate: string | null;
  error: string | null;
}

export interface DashboardPayload {
  generatedAt: string;
  scanDurationMs: number;
  availableYears: number[];
  platforms: PlatformSummary[];
  daily: DailyPlatformRow[];
  models: ModelUsageRow[];
}

export type QuotaStatus = "ok" | "warn" | "critical" | "neutral";
export type QuotaSourceKind =
  | "live_cli"
  | "local_snapshot"
  | "local_ledger"
  | "local_estimate"
  | "unavailable";

export interface QuotaSparkPoint {
  label: string;
  value: number;
  displayValue: string;
}

export interface QuotaWindowItem {
  id: string;
  group: string | null;
  label: string;
  remainingPercent: number | null;
  visualPercent: number | null;
  visualStyle: "ring" | "bar" | "none";
  displayValue: string;
  subLabel: string;
  resetsAt: number | null;
  status: QuotaStatus;
}

export interface QuotaExtraMetric {
  label: string;
  value: string;
}

export interface PlatformQuotaCard {
  id: string;
  name: string;
  enabled: boolean;
  accentColor: string;
  planBadge: string;
  sourceKind: QuotaSourceKind;
  sourceLabel: string;
  updatedAt: string | null;
  windows: QuotaWindowItem[];
  extras: QuotaExtraMetric[];
  sparklineTitle: string | null;
  sparkline: QuotaSparkPoint[];
  note: string | null;
}

export interface QuotasPayload {
  generatedAt: string;
  fetchDurationMs: number;
  platforms: PlatformQuotaCard[];
}
