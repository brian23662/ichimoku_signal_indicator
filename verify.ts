// verify.ts — sanity checks, not a substitute for a real-data backtest.
import { Bar, detectBreakout, minBarsRequired } from "./src/ichimoku";
import { backtestSymbol, summarize, DEFAULT_BACKTEST } from "./src/backtest";
import { scanBars } from "./src/scanner";
import { positionSize } from "./src/notify";

// Build a synthetic series: long flat base (cloud forms below), then a clean
// ramp up through the cloud. We expect exactly the breakout bar to fire.
function makeBreakoutSeries(): Bar[] {
  const bars: Bar[] = [];
  let price = 100;
  const start = new Date("2024-01-01").getTime();
  const mk = (i: number, p: number): Bar => ({
    date: new Date(start + i * 86400_000).toISOString().slice(0, 10),
    open: p, high: p + 0.5, low: p - 0.5, close: p, volume: 1_000_000,
  });
  // 90 bars flat around 100 (builds a cloud near 100)
  for (let i = 0; i < 90; i++) { bars.push(mk(i, 100 + (Math.sin(i) * 0.3))); }
  // then ramp from 100 -> 130 over 30 bars (price pushes above the cloud)
  for (let i = 0; i < 30; i++) { price = 100 + i * 1.0; bars.push(mk(90 + i, price)); }
  return bars;
}

// Pure random walk: a sound backtest should NOT show meaningful edge here.
function makeRandomWalk(seed: number, n = 1500): Bar[] {
  let s = seed; const rand = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const bars: Bar[] = []; let price = 100;
  const start = new Date("2018-01-01").getTime();
  for (let i = 0; i < n; i++) {
    const ret = (rand() - 0.5) * 0.04; price *= 1 + ret;
    const c = price, o = price * (1 + (rand() - 0.5) * 0.01);
    const hi = Math.max(o, c) * (1 + rand() * 0.01);
    const lo = Math.min(o, c) * (1 - rand() * 0.01);
    bars.push({ date: new Date(start + i * 86400_000).toISOString().slice(0, 10),
      open: o, high: hi, low: lo, close: c, volume: 1_000_000 });
  }
  return bars;
}

console.log("=== Test 1: breakout detection fires on engineered breakout ===");
const series = makeBreakoutSeries();
console.log("minBarsRequired:", minBarsRequired());
let fired: string[] = [];
for (let i = minBarsRequired(); i < series.length; i++) {
  const r = detectBreakout(series, i);
  if (r.isBreakout) fired.push(`${series[i].date} close=${r.close.toFixed(2)} cloudTop=${r.cloudTop?.toFixed(2)}`);
}
console.log("breakout bars detected:", fired.length);
fired.forEach((f) => console.log("  ", f));
console.log("scanBars on full series:", JSON.stringify(scanBars("TEST", series)));

console.log("\n=== Test 2: backtest is honest on random noise (expect ~coinflip) ===");
const noise: Record<string, Bar[]> = {};
for (let k = 0; k < 30; k++) noise["RW" + k] = makeRandomWalk(k * 7 + 1);
let allTrades: any[] = [];
for (const [sym, bars] of Object.entries(noise)) allTrades = allTrades.concat(backtestSymbol(sym, bars, DEFAULT_BACKTEST));
const stats = summarize(allTrades);
console.log("trades:", stats.trades);
console.log("winRate:", (stats.winRate * 100).toFixed(1) + "%");
console.log("expectancy/trade:", (stats.expectancyPct * 100).toFixed(3) + "%");
console.log("profitFactor:", stats.profitFactor.toFixed(3));
console.log("avgWin:", (stats.avgWinPct*100).toFixed(2)+"%", " avgLoss:", (stats.avgLossPct*100).toFixed(2)+"%");

console.log("\n=== Test 3: position sizing ===");
const size = positionSize({ accountValue: 50000, riskPctPerTrade: 0.01, entryPrice: 130, stopPrice: 123.5 });
console.log(JSON.stringify(size, null, 2));
