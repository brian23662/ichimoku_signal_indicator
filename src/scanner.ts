// scanner.ts
// Runs the breakout check across the universe on the most recent bar.
// Shares ichimoku.ts with the backtest so live signals == tested signals.

import { Bar, IchimokuParams, DEFAULT_PARAMS, detectBreakout, minBarsRequired } from "./ichimoku";
import { DataProvider } from "./data";

export interface ScanHit {
  symbol: string;
  date: string;
  close: number;
  cloudTop: number;
}

export interface ScanOptions {
  params?: IchimokuParams;
  minPrice?: number; // skip penny stocks (default $5)
  minAvgVolume?: number; // skip illiquid names (default 200k shares)
  lookbackDays?: number; // how many calendar days of history to pull
}

// Scan one symbol's bars: was the MOST RECENT completed bar a breakout?
export function scanBars(
  symbol: string,
  bars: Bar[],
  opts: ScanOptions = {}
): ScanHit | null {
  const p = opts.params ?? DEFAULT_PARAMS;
  if (bars.length < minBarsRequired(p)) return null;

  const last = bars.length - 1;
  const px = bars[last].close;
  if (opts.minPrice && px < opts.minPrice) return null;

  if (opts.minAvgVolume) {
    const window = bars.slice(-20);
    const avgVol = window.reduce((a, b) => a + b.volume, 0) / window.length;
    if (avgVol < opts.minAvgVolume) return null;
  }

  const sig = detectBreakout(bars, last, p);
  if (!sig.isBreakout || sig.cloudTop === null) return null;

  return { symbol, date: bars[last].date, close: sig.close, cloudTop: sig.cloudTop };
}

// Full universe scan. Pulls bars per symbol with a small concurrency limit so
// you don't hammer the API. For a true bulk provider you'd swap getDailyBars
// loop for a single bulk call — left as a per-symbol loop for provider-neutrality.
export async function runScan(
  provider: DataProvider,
  opts: ScanOptions = {}
): Promise<ScanHit[]> {
  const {
    minPrice = 5,
    minAvgVolume = 200_000,
    lookbackDays = 200,
  } = opts;

  const universe = await provider.getUniverse();
  const end = new Date();
  const start = new Date(end.getTime() - lookbackDays * 86400_000);
  const startStr = start.toISOString().slice(0, 10);
  const endStr = end.toISOString().slice(0, 10);

  const hits: ScanHit[] = [];
  const CONCURRENCY = 8;
  let idx = 0;

  async function worker() {
    while (idx < universe.length) {
      const myIdx = idx++;
      const symbol = universe[myIdx];
      try {
        const bars = await provider.getDailyBars(symbol, startStr, endStr);
        const hit = scanBars(symbol, bars, { ...opts, minPrice, minAvgVolume });
        if (hit) hits.push(hit);
      } catch (e) {
        // Don't let one bad symbol kill the whole run; log and move on.
        console.error(`scan failed for ${symbol}:`, (e as Error).message);
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  hits.sort((a, b) => a.symbol.localeCompare(b.symbol));
  return hits;
}
