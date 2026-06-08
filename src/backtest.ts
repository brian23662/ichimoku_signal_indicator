// backtest.ts
// Answers the only question that matters: does this signal make money after
// realistic entry timing and costs? It deliberately does NOT flatter the
// strategy — entry is next-day OPEN (you can't trade the close you detected on),
// and slippage + commission are subtracted.

import { Bar, IchimokuParams, DEFAULT_PARAMS, detectBreakout, minBarsRequired } from "./ichimoku";

export interface BacktestConfig {
  params?: IchimokuParams;
  // Exit rules. A breakout entry needs a defined exit or the test is meaningless.
  holdBars: number; // exit after N bars (time stop) if nothing else hits first
  stopLossPct: number; // e.g. 0.05 = exit if price drops 5% below entry
  takeProfitPct?: number; // optional fixed target; omit to let winners run to time/stop
  // Costs — be honest here. Retail round-trip is rarely zero.
  slippagePct: number; // per side, e.g. 0.001 = 0.1% worse fill than quoted
  commissionPerTrade: number; // flat $ per round trip; usually 0 at modern brokers
}

export const DEFAULT_BACKTEST: BacktestConfig = {
  params: DEFAULT_PARAMS,
  holdBars: 20,
  stopLossPct: 0.05,
  takeProfitPct: undefined,
  slippagePct: 0.001,
  commissionPerTrade: 0,
};

export interface Trade {
  symbol: string;
  entryDate: string;
  entryPrice: number;
  exitDate: string;
  exitPrice: number;
  returnPct: number; // net of slippage + commission, as a fraction
  barsHeld: number;
  exitReason: "stop" | "target" | "time" | "data-end";
}

export interface BacktestStats {
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  avgReturnPct: number; // mean net return per trade
  medianReturnPct: number;
  avgWinPct: number;
  avgLossPct: number;
  expectancyPct: number; // winRate*avgWin + lossRate*avgLoss — the headline number
  profitFactor: number; // gross gains / gross losses
  bestPct: number;
  worstPct: number;
  // A coinflip after costs shows up as expectancy near 0 and profitFactor near 1.
}

// Run the strategy over one symbol's history, returning the trades it would
// have taken. Non-overlapping: once in a trade, ignore new signals until flat.
export function backtestSymbol(
  symbol: string,
  bars: Bar[],
  cfg: BacktestConfig = DEFAULT_BACKTEST,
  // Optional pluggable signal. Defaults to the base Ichimoku breakout, so
  // existing callers are unaffected. Variants pass their own detector here.
  detector: (b: Bar[], idx: number, p: IchimokuParams) => { isBreakout: boolean } = detectBreakout
): Trade[] {
  const p = cfg.params ?? DEFAULT_PARAMS;
  const trades: Trade[] = [];
  const start = minBarsRequired(p);
  let i = start;

  while (i < bars.length - 1) {
    const sig = detector(bars, i, p);
    if (!sig.isBreakout) {
      i++;
      continue;
    }

    // Signal fires on bar i's CLOSE. You realistically enter at bar i+1's OPEN.
    const entryIdx = i + 1;
    if (entryIdx >= bars.length) break;
    const rawEntry = bars[entryIdx].open;
    const entryPrice = rawEntry * (1 + cfg.slippagePct); // pay up to get in

    const stopPrice = entryPrice * (1 - cfg.stopLossPct);
    const targetPrice = cfg.takeProfitPct
      ? entryPrice * (1 + cfg.takeProfitPct)
      : Infinity;

    let exitIdx = entryIdx;
    let exitPrice = bars[entryIdx].close;
    let exitReason: Trade["exitReason"] = "time";

    for (let k = entryIdx; k < bars.length; k++) {
      const bar = bars[k];
      const barsHeld = k - entryIdx;
      // Stop checked against the low; target against the high (intrabar).
      // NOTE: with only daily OHLC we can't know the intrabar path. If a stop
      // and target are both touched on the same bar we resolve the stop first
      // (conservative). On the entry bar itself a stop can trigger; we accept
      // that rather than assume the open-fill always preceded the low.
      if (bar.low <= stopPrice) {
        exitIdx = k;
        // A stop guarantees exit at-or-worse-than the stop level. If the bar
        // GAPPED below the stop, you fill near the open, not at the stop.
        // Take the worse (lower) of the two, then apply exit slippage.
        const fill = Math.min(stopPrice, bar.open);
        exitPrice = fill * (1 - cfg.slippagePct);
        exitReason = "stop";
        break;
      }
      if (bar.high >= targetPrice) {
        exitIdx = k;
        // Mirror of the stop logic: a gap UP through the target fills better
        // than the target. Take the better (higher) of the two.
        const fill = Math.max(targetPrice, bar.open);
        exitPrice = fill * (1 - cfg.slippagePct);
        exitReason = "target";
        break;
      }
      if (barsHeld >= cfg.holdBars) {
        exitIdx = k;
        exitPrice = bar.close * (1 - cfg.slippagePct);
        exitReason = "time";
        break;
      }
      if (k === bars.length - 1) {
        exitIdx = k;
        exitPrice = bar.close * (1 - cfg.slippagePct);
        exitReason = "data-end";
      }
    }

    const gross = (exitPrice - entryPrice) / entryPrice;
    const commissionDrag = cfg.commissionPerTrade / (entryPrice || 1);
    const net = gross - commissionDrag;

    trades.push({
      symbol,
      entryDate: bars[entryIdx].date,
      entryPrice,
      exitDate: bars[exitIdx].date,
      exitPrice,
      returnPct: net,
      barsHeld: exitIdx - entryIdx,
      exitReason,
    });

    // Resume scanning AFTER the exit (no overlapping positions).
    i = exitIdx + 1;
  }

  return trades;
}

export function summarize(trades: Trade[]): BacktestStats {
  const n = trades.length;
  if (n === 0) {
    return {
      trades: 0, wins: 0, losses: 0, winRate: 0, avgReturnPct: 0,
      medianReturnPct: 0, avgWinPct: 0, avgLossPct: 0, expectancyPct: 0,
      profitFactor: 0, bestPct: 0, worstPct: 0,
    };
  }
  const rets = trades.map((t) => t.returnPct).sort((a, b) => a - b);
  const wins = trades.filter((t) => t.returnPct > 0);
  const losses = trades.filter((t) => t.returnPct <= 0);
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const mean = (xs: number[]) => (xs.length ? sum(xs) / xs.length : 0);

  const grossGain = sum(wins.map((t) => t.returnPct));
  const grossLoss = Math.abs(sum(losses.map((t) => t.returnPct)));
  const winRate = wins.length / n;
  const avgWin = mean(wins.map((t) => t.returnPct));
  const avgLoss = mean(losses.map((t) => t.returnPct));

  return {
    trades: n,
    wins: wins.length,
    losses: losses.length,
    winRate,
    avgReturnPct: mean(rets),
    medianReturnPct: rets[Math.floor(n / 2)],
    avgWinPct: avgWin,
    avgLossPct: avgLoss,
    expectancyPct: winRate * avgWin + (1 - winRate) * avgLoss,
    profitFactor: grossLoss === 0 ? Infinity : grossGain / grossLoss,
    bestPct: rets[n - 1],
    worstPct: rets[0],
  };
}

// Run across many symbols and pool the trades. Pooling matters: per-symbol
// samples are tiny and noisy; the edge (if any) only shows up in aggregate.
export function backtestUniverse(
  data: Record<string, Bar[]>,
  cfg: BacktestConfig = DEFAULT_BACKTEST
): { stats: BacktestStats; trades: Trade[] } {
  let all: Trade[] = [];
  for (const [symbol, bars] of Object.entries(data)) {
    all = all.concat(backtestSymbol(symbol, bars, cfg));
  }
  return { stats: summarize(all), trades: all };
}
