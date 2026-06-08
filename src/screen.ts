// screen.ts
// A SCREEN (candidate finder), not a trading signal. Surfaces stocks currently
// in a bullish posture so YOU can research them. Two modes:
//   - daily:  crossed into the cloud-bull state within the last N days (fresh)
//   - weekly: currently in a healthy bull state (broader "what's trending" view)
//
// This is intentionally a STATE filter, not the strict single-bar event used in
// the backtest. For hand-picking research candidates you WANT to see everything
// that's currently bullish, not only today's exact cross.

import {
  Bar,
  IchimokuParams,
  DEFAULT_PARAMS,
  ichimokuAt,
  detectBreakout,
  detectBreakdown,
  minBarsRequired,
} from "./ichimoku";

export interface ScreenHit {
  symbol: string;
  date: string;
  close: number;
  cloudTop: number;
  pctAboveCloud: number; // how far price sits above the cloud top (structure)
  daysSinceCross: number; // bars since it entered the bull state (freshness)
  volVsAvg: number; // latest volume / 20-day avg (participation)
  trend20: number; // % change over last 20 bars (momentum context)
}

export interface ScreenOptions {
  params?: IchimokuParams;
  minPrice?: number;
  minAvgVolume?: number;
  maxDaysSinceCross?: number; // daily mode: only fresh crosses (e.g. 5)
  requireFreshCross?: boolean; // true = daily mode, false = weekly state mode
}

// Find the most recent bar index where a breakout EVENT occurred, scanning
// backwards from the latest bar. Returns -1 if none in range.
function lastCrossIndex(bars: Bar[], p: IchimokuParams, maxBack: number): number {
  const last = bars.length - 1;
  for (let i = last; i >= Math.max(minBarsRequired(p), last - maxBack); i--) {
    if (detectBreakout(bars, i, p).isBreakout) return i;
  }
  return -1;
}

export function screenBars(
  symbol: string,
  bars: Bar[],
  opts: ScreenOptions = {}
): ScreenHit | null {
  const p = opts.params ?? DEFAULT_PARAMS;
  if (bars.length < minBarsRequired(p) + 20) return null;

  const last = bars.length - 1;
  const px = bars[last].close;
  if (opts.minPrice && px < opts.minPrice) return null;

  // liquidity filter
  const volWindow = bars.slice(-20);
  const avgVol = volWindow.reduce((a, b) => a + b.volume, 0) / volWindow.length;
  if (opts.minAvgVolume && avgVol < opts.minAvgVolume) return null;

  // Current Ichimoku state at the latest bar
  const cur = ichimokuAt(bars, last, p);
  if (cur.spanA === null || cur.spanB === null || cur.conversion === null || cur.base === null) {
    return null;
  }
  const cloudTop = Math.max(cur.spanA, cur.spanB);
  const cloudBull = cur.spanA > cur.spanB;
  const tkBull = cur.conversion > cur.base;
  const priceAbove = px > cloudTop;

  // Must currently be in a bullish posture: price above a bullish cloud, TK bull.
  if (!(priceAbove && cloudBull && tkBull)) return null;

  // Find when it entered this state (most recent cross), scanning back far
  // enough to assign a real day-count rather than the 999 sentinel.
  const crossIdx = lastCrossIndex(bars, p, 120);
  const daysSinceCross = crossIdx >= 0 ? last - crossIdx : 999;

  // Drop names with no identifiable cross in the window (long-established trends
  // whose entry is too old to be a "recent move into" the state).
  if (daysSinceCross >= 999) return null;

  // Daily mode keeps only very fresh crosses; weekly keeps all real crosses and
  // relies on the ranking step to cap the list to the freshest N.
  if (opts.requireFreshCross) {
    const maxDays = opts.maxDaysSinceCross ?? 5;
    if (daysSinceCross > maxDays) return null;
  }

  const pctAboveCloud = ((px - cloudTop) / cloudTop) * 100;
  const trend20 = ((px - bars[last - 20].close) / bars[last - 20].close) * 100;
  const volVsAvg = bars[last].volume / avgVol;

  return {
    symbol,
    date: bars[last].date,
    close: px,
    cloudTop,
    pctAboveCloud,
    daysSinceCross,
    volVsAvg,
    trend20,
  };
}

// Rank hits freshest-first, then by smallest distance above cloud (so the
// just-crossed, not-yet-extended names lead). Cap to `limit` so the list is
// always a reviewable size regardless of how strong the market is.
export function rankHits(hits: ScreenHit[], limit?: number): ScreenHit[] {
  const sorted = [...hits].sort((a, b) => {
    if (a.daysSinceCross !== b.daysSinceCross) return a.daysSinceCross - b.daysSinceCross;
    return a.pctAboveCloud - b.pctAboveCloud;
  });
  return limit ? sorted.slice(0, limit) : sorted;
}

// --- BREAKDOWN screen (mirror of the bullish screen) -------------------------
// Surfaces names currently in a BEARISH posture: price below a bearish cloud,
// Tenkan below Kijun. For avoiding/exiting weak names (or researching shorts).
// pctAboveCloud here is NEGATIVE (price is below the cloud bottom).

function lastBreakdownIndex(bars: Bar[], p: IchimokuParams, maxBack: number): number {
  const last = bars.length - 1;
  for (let i = last; i >= Math.max(minBarsRequired(p), last - maxBack); i--) {
    if (detectBreakdown(bars, i, p).isBreakout) return i;
  }
  return -1;
}

export function screenBarsBreakdown(
  symbol: string,
  bars: Bar[],
  opts: ScreenOptions = {}
): ScreenHit | null {
  const p = opts.params ?? DEFAULT_PARAMS;
  if (bars.length < minBarsRequired(p) + 20) return null;

  const last = bars.length - 1;
  const px = bars[last].close;
  if (opts.minPrice && px < opts.minPrice) return null;

  const volWindow = bars.slice(-20);
  const avgVol = volWindow.reduce((a, b) => a + b.volume, 0) / volWindow.length;
  if (opts.minAvgVolume && avgVol < opts.minAvgVolume) return null;

  const cur = ichimokuAt(bars, last, p);
  if (cur.spanA === null || cur.spanB === null || cur.conversion === null || cur.base === null) {
    return null;
  }
  const cloudBottom = Math.min(cur.spanA, cur.spanB);
  const cloudBear = cur.spanA < cur.spanB;
  const tkBear = cur.conversion < cur.base;
  const priceBelow = px < cloudBottom;

  // Must currently be bearish: price below a bearish cloud, TK bearish.
  if (!(priceBelow && cloudBear && tkBear)) return null;

  const crossIdx = lastBreakdownIndex(bars, p, 120);
  const daysSinceCross = crossIdx >= 0 ? last - crossIdx : 999;

  if (daysSinceCross >= 999) return null;

  if (opts.requireFreshCross) {
    const maxDays = opts.maxDaysSinceCross ?? 5;
    if (daysSinceCross > maxDays) return null;
  }

  // Negative: how far BELOW the cloud bottom price sits.
  const pctAboveCloud = ((px - cloudBottom) / cloudBottom) * 100;
  const trend20 = ((px - bars[last - 20].close) / bars[last - 20].close) * 100;
  const volVsAvg = bars[last].volume / avgVol;

  return {
    symbol,
    date: bars[last].date,
    close: px,
    cloudTop: cloudBottom, // holds the cloud bottom for breakdowns
    pctAboveCloud,
    daysSinceCross,
    volVsAvg,
    trend20,
  };
}

// Rank breakdowns freshest-first (symmetric with longs), capped to `limit`.
export function rankBreakdownHits(hits: ScreenHit[], limit?: number): ScreenHit[] {
  const sorted = [...hits].sort((a, b) => {
    if (a.daysSinceCross !== b.daysSinceCross) return a.daysSinceCross - b.daysSinceCross;
    return a.pctAboveCloud - b.pctAboveCloud; // more negative = more broken down
  });
  return limit ? sorted.slice(0, limit) : sorted;
}
