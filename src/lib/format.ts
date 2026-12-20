import type { Money } from "../../shared/types.ts";

/** Formats a computed amount (a total, a remaining budget) the way Steam formats prices in this region. */
export function formatMoney(amount: number, money: Money): string {
  const whole = Number.isInteger(amount) || money.decimals === 0;
  const digits = whole ? 0 : money.decimals;
  // Totals sit next to Steam's own prices, so they follow its separators: "1.105,27€" beside "17,39€".
  const text = Math.abs(amount).toLocaleString(money.comma ? "de-DE" : "en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return (amount < 0 ? "-" : "") + money.prefix + text + money.suffix;
}

export type Format = "money" | "percent" | "count" | "text";

export function formatValue(value: unknown, format: Format | undefined, money: Money): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return value == null ? "–" : String(value);
  if (format === "money") return formatMoney(value, money);
  if (format === "percent") return Math.round(value) + "%";
  return value.toLocaleString("en-US", { maximumFractionDigits: 1 });
}

export function compactCount(count: number): string {
  if (count >= 1_000_000) return (count / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M";
  if (count >= 1_000) return Math.round(count / 1_000) + "K";
  return String(count);
}

/** "17d 4h" until a Unix-seconds deadline, or "" once it has passed. */
export function timeLeft(deadline: number | null, now = Date.now()): string {
  if (!deadline) return "";
  const seconds = deadline - Math.floor(now / 1000);
  if (seconds <= 0) return "";
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  if (days > 0) return days + "d " + hours + "h";
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours > 0 ? hours + "h " + minutes + "m" : minutes + "m";
}

export function shortDate(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
  });
}
