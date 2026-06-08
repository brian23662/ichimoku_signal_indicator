// src/weekly.ts
// Resample daily OHLCV bars into weekly bars (ISO Mon–Fri weeks). Needed so the
// "weekly" screen computes Ichimoku on WEEKLY candles — matching the weekly
// TradingView charts you validate against. Without this, the screen computes a
// DAILY cloud and only the *label* says "weekly", which is the root cause of the
// "above cloud in the screen / below a red cloud on TradingView" contradiction.

import { Bar } from "./ichimoku";

export function toWeekly(daily: Bar[]): Bar[] {
  const weeks = new Map<string, Bar[]>();
  for (const b of daily) {
    const d = new Date(b.date + "T00:00:00Z");
    const dow = (d.getUTCDay() + 6) % 7; // Mon=0 … Sun=6
    const monday = new Date(d);
    monday.setUTCDate(d.getUTCDate() - dow);
    const key = monday.toISOString().slice(0, 10);
    const g = weeks.get(key);
    if (g) g.push(b);
    else weeks.set(key, [b]);
  }
  const out: Bar[] = [];
  for (const key of [...weeks.keys()].sort()) {
    const g = weeks.get(key)!;
    out.push({
      date: g[g.length - 1].date, // week stamped by its last trading day
      open: g[0].open,
      high: Math.max(...g.map((x) => x.high)),
      low: Math.min(...g.map((x) => x.low)),
      close: g[g.length - 1].close,
      volume: g.reduce((a, x) => a + x.volume, 0),
    });
  }
  return out;
}
