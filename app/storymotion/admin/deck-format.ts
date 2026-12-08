/**
 * Formatting for the back-office Decks tab (pure, no React, so node --test can import it).
 */
import type { DeckFigure } from "./api.ts";

/** The minutes to make one slide by hand when the admin has not set them (the server's default too). */
export const DEFAULT_MINUTES = 20;
export const validMinutes = (n: number) => Number.isInteger(n) && n >= 1 && n <= 240;

/** "45 s", "2 min", "2 min 30 s". */
export function formatDuration(seconds: number): string {
  const s = Math.round(Math.abs(seconds));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return rest ? `${m} min ${rest} s` : `${m} min`;
}

/** "≈ 40 min", "≈ 12.5 h", "≈ 1,240 h". */
export function formatHours(hours: number): string {
  if (hours > 0 && hours < 1) return `≈ ${Math.round(hours * 60)} min`;
  return `≈ ${hours.toLocaleString(undefined, { maximumFractionDigits: hours >= 100 ? 0 : 1 })} h`;
}

/** "+3 vs previous", "−2 min 5 s vs previous", "no previous data". */
export function changeText(f: DeckFigure): string {
  if (f.value === null || f.previous === null) return "no previous data";
  const d = Math.round((f.value - f.previous) * 10) / 10;
  if (d === 0) return "±0 vs previous";
  const sign = d > 0 ? "+" : "−";
  const amount =
    f.key === "generation_seconds" ? formatDuration(d) : f.key === "hours_saved" ? `${Math.abs(d).toLocaleString(undefined, { maximumFractionDigits: Math.abs(d) >= 100 ? 0 : 1 })} h` : Math.abs(d).toLocaleString(undefined, { maximumFractionDigits: 1 });
  return `${sign}${amount} vs previous`;
}

/** Whole-number axis ticks from 0 to at least `max`, in steps of 1, 2 or 5 × 10ⁿ (0 / 5 / 10 / 15). */
export function niceTicks(max: number, steps = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / steps;
  const mag = 10 ** Math.max(0, Math.floor(Math.log10(raw)));
  const unit = [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= raw) ?? mag * 10;
  const top = Math.ceil(max / unit) * unit;
  const ticks: number[] = [];
  for (let t = 0; t <= top + 1e-9; t += unit) ticks.push(t);
  return ticks;
}
