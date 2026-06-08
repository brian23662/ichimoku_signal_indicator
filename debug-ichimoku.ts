// debug-ichimoku.ts — verification harness for the Ichimoku screener.
//
// Goal (per handoff): print every intermediate Ichimoku value for the latest
// bar of known-posture tickers and compare to TradingView BEFORE trusting any
// screen output. Validates: (1) the displacement index math in ichimokuAt,
// (2) the breakout/breakdown booleans, (3) the daily-vs-weekly timeframe issue,
// (4) that breakdown routing actually calls the breakdown path.
//
// Run modes:
//   npx tsx debug-ichimoku.ts selftest                 # deterministic, no network
//   npx tsx debug-ichimoku.ts dump APA CDW CIB EVRG     # real bars (needs key/cache)
//   npx tsx debug-ichimoku.ts route                     # routing smoke test (synthetic)
//
// Real data source: TIINGO_API_KEY in .env.local, or a cache file
// .cache/digest-bars.json ( { "APA": Bar[], ... } ). Daily bars, oldest-first.

import { readFileSync, existsSync } from "fs";
import {
  Bar,
  IchimokuParams,
  DEFAULT_PARAMS,
  ichimokuAt,
  detectBreakout,
  detectBreakdown,
  minBarsRequired,
} from "./src/ichimoku";
import { screenBars, screenBarsBreakdown } from "./src/screen";

// ---------------------------------------------------------------------------
// Per-bar dump: every number the handoff asked to see, side by side.
// ---------------------------------------------------------------------------
function dumpBar(label: string, bars: Bar[], i: number, p: IchimokuParams = DEFAULT_PARAMS) {
  const n = bars.length;
  if (i < 0) i = n + i; // allow -1 = last
  console.log(`\n=== ${label}  (bar ${i}/${n - 1}, date ${bars[i]?.date}) ===`);
  if (n < minBarsRequired(p) + 1) {
    console.log(`  !! only ${n} bars; need >= ${minBarsRequired(p) + 1}. Skipping.`);
    return;
  }
  const cur = ichimokuAt(bars, i, p);
  const j = i - p.displacement;
  const close = bars[i].close;

  // Raw (un-displaced) spans AT bar i — what TradingView plots 26 bars to the RIGHT.
  const rawConv = donchian(bars, i, p.conversion);
  const rawBase = donchian(bars, i, p.base);
  const rawSpanA = rawConv != null && rawBase != null ? (rawConv + rawBase) / 2 : null;
  const rawSpanB = donchian(bars, i, p.spanB);

  const cloudTop = cur.spanA != null && cur.spanB != null ? Math.max(cur.spanA, cur.spanB) : null;
  const cloudBot = cur.spanA != null && cur.spanB != null ? Math.min(cur.spanA, cur.spanB) : null;

  const f = (x: number | null) => (x == null ? "   null" : x.toFixed(4));
  console.log(`  close                 ${f(close)}`);
  console.log(`  Tenkan (conversion)   ${f(cur.conversion)}`);
  console.log(`  Kijun  (base)         ${f(cur.base)}`);
  console.log(`  raw spanA @ i         ${f(rawSpanA)}   (plotted 26 bars to the RIGHT of i)`);
  console.log(`  raw spanB @ i         ${f(rawSpanB)}   (plotted 26 bars to the RIGHT of i)`);
  console.log(`  -- displaced cloud actually sitting UNDER bar i (computed at bar j=i-${p.displacement}=${j}) --`);
  console.log(`  spanA under i         ${f(cur.spanA)}`);
  console.log(`  spanB under i         ${f(cur.spanB)}`);
  console.log(`  cloudTop under i      ${f(cloudTop)}`);
  console.log(`  cloudBottom under i   ${f(cloudBot)}`);
  console.log(`  -- booleans --`);
  console.log(`  price > cloudTop      ${cloudTop != null ? close > cloudTop : "n/a"}`);
  console.log(`  price < cloudBottom   ${cloudBot != null ? close < cloudBot : "n/a"}`);
  console.log(`  cloudBullish (A>B)    ${cur.spanA != null && cur.spanB != null ? cur.spanA > cur.spanB : "n/a"}`);
  console.log(`  tkBullish (Tenkan>Kijun) ${cur.conversion != null && cur.base != null ? cur.conversion > cur.base : "n/a"}`);

  const bo = detectBreakout(bars, i, p);
  const bd = detectBreakdown(bars, i, p);
  console.log(`  detectBreakout.isBreakout   ${bo.isBreakout}  (crossed=${bo.priceCrossedCloud}, cloudBull=${bo.cloudBullish}, tkBull=${bo.tkBullish})`);
  console.log(`  detectBreakdown.isBreakout  ${bd.isBreakout}  (crossed=${bd.priceCrossedCloud})`);
}

// Local copy of donchianMid so the harness can show raw spans (the module keeps it private).
function donchian(bars: Bar[], i: number, len: number): number | null {
  if (i < len - 1) return null;
  let hi = -Infinity, lo = Infinity;
  for (let k = i - len + 1; k <= i; k++) {
    if (bars[k].high > hi) hi = bars[k].high;
    if (bars[k].low < lo) lo = bars[k].low;
  }
  return (hi + lo) / 2;
}

// ---------------------------------------------------------------------------
// Daily -> weekly resampler (Mon-Fri groups, week keyed by its last bar's date).
// TradingView weekly Ichimoku is computed on WEEKLY bars; the screen uses daily.
// ---------------------------------------------------------------------------
function toWeekly(daily: Bar[]): Bar[] {
  const weeks = new Map<string, Bar[]>();
  for (const b of daily) {
    const d = new Date(b.date + "T00:00:00Z");
    const day = (d.getUTCDay() + 6) % 7; // Mon=0
    const monday = new Date(d);
    monday.setUTCDate(d.getUTCDate() - day);
    const key = monday.toISOString().slice(0, 10);
    if (!weeks.has(key)) weeks.set(key, []);
    weeks.get(key)!.push(b);
  }
  const out: Bar[] = [];
  for (const key of [...weeks.keys()].sort()) {
    const g = weeks.get(key)!;
    out.push({
      date: g[g.length - 1].date,
      open: g[0].open,
      high: Math.max(...g.map((x) => x.high)),
      low: Math.min(...g.map((x) => x.low)),
      close: g[g.length - 1].close,
      volume: g.reduce((a, x) => a + x.volume, 0),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Synthetic series with KNOWN posture (deterministic, no network).
// ---------------------------------------------------------------------------
function makeSeries(n: number, startPx: number, step: (i: number, px: number) => number): Bar[] {
  const bars: Bar[] = [];
  let px = startPx;
  for (let i = 0; i < n; i++) {
    const prev = px;
    px = step(i, px);
    const high = Math.max(prev, px) * 1.005;
    const low = Math.min(prev, px) * 0.995;
    const d = new Date(Date.UTC(2025, 0, 1) + i * 86400000).toISOString().slice(0, 10);
    bars.push({ date: d, open: prev, high, low, close: px, volume: 1_000_000 });
  }
  return bars;
}

// Uptrend with a recent re-cross: established uptrend (cloud goes green), a dip
// back into the cloud, then resumes up — so a breakout fires WHILE the displaced
// cloud is already green. This is the only shape detectBreakout (strict, same-bar
// cloudBullish) reliably catches; see findings note on breakout-from-downtrend.
const UPTREND = () =>
  makeSeries(190, 50, (i, px) =>
    i < 90 ? px * 1.012 : i < 120 ? px * 0.985 : px * 1.015
  );
// Fresh breakout straight out of a downtrend (decline, then rally) — the case
// detectBreakout MISSES because the displaced cloud is still red at the cross.
const UPTREND_FROM_DOWN = () => makeSeries(170, 120, (i, px) => (i < 100 ? px * 0.99 : px * 1.02));
// Downtrend that CROSSES DOWN recently: rally, then decline.
const DOWNTREND = () => makeSeries(170, 50, (i, px) => (i < 100 ? px * 1.01 : px * 0.98));
// "CDW trap": long weekly downtrend with a recent multi-week daily bounce.
const DAILY_BOUNCE_IN_DOWNTREND = () =>
  makeSeries(180, 200, (i, px) => (i < 150 ? px * 0.992 : px * 1.02));

// ---------------------------------------------------------------------------
// Modes
// ---------------------------------------------------------------------------
function selftest() {
  const p = DEFAULT_PARAMS;
  console.log("######## SELFTEST: displacement index math ########");
  console.log(
    "Check: the cloud under the LAST bar must equal the raw span computed 26 bars earlier."
  );
  const up = UPTREND();
  const last = up.length - 1;
  const cur = ichimokuAt(up, last, p);
  const jSpanA = (() => {
    const c = donchian(up, last - p.displacement, p.conversion);
    const b = donchian(up, last - p.displacement, p.base);
    return c != null && b != null ? (c + b) / 2 : null;
  })();
  const jSpanB = donchian(up, last - p.displacement, p.spanB);
  console.log(`  spanA under last = ${cur.spanA?.toFixed(6)}  | raw spanA @ (last-26) = ${jSpanA?.toFixed(6)}  -> ${cur.spanA === jSpanA ? "MATCH ✓" : "MISMATCH ✗"}`);
  console.log(`  spanB under last = ${cur.spanB?.toFixed(6)}  | raw spanB @ (last-26) = ${jSpanB?.toFixed(6)}  -> ${cur.spanB === jSpanB ? "MATCH ✓" : "MISMATCH ✗"}`);

  console.log("\n######## SELFTEST: posture on synthetic series ########");
  dumpBar("UPTREND (expect: above green cloud, bull)", up, -1);
  dumpBar("DOWNTREND (expect: below red cloud, bear)", DOWNTREND(), -1);

  console.log("\n######## SELFTEST: daily vs weekly divergence (CDW-style) ########");
  const daily = DAILY_BOUNCE_IN_DOWNTREND();
  const weekly = toWeekly(daily);
  dumpBar("DAILY bars (what the screen uses)", daily, -1);
  dumpBar("WEEKLY bars (what TradingView shows)", weekly, -1);

  console.log("\n######## SELFTEST: screen state filters ########");
  const opts = { minPrice: 0, minAvgVolume: 0 };
  console.log("  screenBars(UPTREND re-cross)      ->", screenBars("UP", up, opts) ? "HIT (bull)" : "no hit");
  console.log("  screenBars(UPTREND_FROM_DOWN)     ->", screenBars("UD", UPTREND_FROM_DOWN(), opts) ? "HIT (bull)" : "NO HIT  <-- detectBreakout misses fresh breakouts out of a downtrend");
  console.log("  screenBars(DOWNTREND)             ->", screenBars("DN", DOWNTREND(), opts) ? "HIT (bull)" : "no hit (correct)");
  console.log("  screenBarsBreakdown(DOWNTREND)    ->", screenBarsBreakdown("DN", DOWNTREND(), opts) ? "HIT (bear)" : "no hit");
  console.log("  screenBarsBreakdown(UPTREND)      ->", screenBarsBreakdown("UP", up, opts) ? "HIT (bear)" : "no hit (correct)");
}

function route() {
  console.log("######## ROUTING TEST: breakout vs breakdown produce DIFFERENT sets ########");
  const universe: Record<string, Bar[]> = {
    UP: UPTREND(),
    UD: UPTREND_FROM_DOWN(),
    DN: DOWNTREND(),
  };
  const opts = { minPrice: 0, minAvgVolume: 0 };
  const bull = Object.entries(universe).filter(([s, b]) => screenBars(s, b, opts)).map(([s]) => s);
  const bear = Object.entries(universe).filter(([s, b]) => screenBarsBreakdown(s, b, opts)).map(([s]) => s);
  console.log("  breakout screen hits :", bull.join(", ") || "(none)");
  console.log("  breakdown screen hits:", bear.join(", ") || "(none)");
  // Routing correctness = the two directions are wired to different functions and
  // a bear name appears ONLY under breakdown, never under breakout (and vice-versa).
  const routingOk = bear.includes("DN") && !bull.includes("DN") && !bear.includes("UP") && !bear.includes("UD");
  console.log(
    routingOk
      ? "  -> ROUTING OK: breakdown screen catches the bear name and not the bull names. ✓"
      : "  -> ROUTING BROKEN. ✗"
  );
  if (!bull.includes("UD"))
    console.log("  NOTE: UPTREND_FROM_DOWN is a real breakout but the bull screen MISSES it — detectBreakout is over-strict (see findings).");
}

async function dumpReal(tickers: string[]) {
  let data: Record<string, Bar[]> | null = null;
  const CACHE = ".cache/digest-bars.json";
  if (existsSync(CACHE)) {
    data = JSON.parse(readFileSync(CACHE, "utf8"));
    console.log(`Loaded cached bars from ${CACHE}.`);
  } else {
    try {
      const txt = readFileSync(".env.local", "utf8");
      for (const line of txt.split("\n")) {
        const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
        if (m && m[2]) process.env[m[1]] = m[2];
      }
    } catch {}
    const key = process.env.TIINGO_API_KEY;
    if (!key) {
      console.error(
        "No real data available. Provide .cache/digest-bars.json or TIINGO_API_KEY in .env.local."
      );
      process.exit(1);
    }
    const { TiingoProvider } = await import("./src/data");
    const prov = new TiingoProvider(key);
    const end = new Date();
    // ~3 years so WEEKLY resampling has enough bars for spanB(52w)+displacement.
    const start = new Date(end.getTime() - 1100 * 86400000);
    data = {};
    for (const t of tickers) {
      data[t] = await prov.getDailyBars(t, start.toISOString().slice(0, 10), end.toISOString().slice(0, 10));
    }
  }
  for (const t of tickers) {
    const daily = data![t];
    if (!daily || !daily.length) { console.log(`\n${t}: no bars.`); continue; }
    dumpBar(`${t} — DAILY (screen timeframe)`, daily, -1);
    const weekly = toWeekly(daily);
    dumpBar(`${t} — WEEKLY (TradingView timeframe)`, weekly, -1);
  }
}

// ---------------------------------------------------------------------------
// fixtest: a SYMMETRIC breakout detector (mirror of the already-fixed
// detectBreakdown) and proof it catches the fresh breakout the current
// detectBreakout misses. This is the proposed patch for ichimoku.ts.
// ---------------------------------------------------------------------------
function detectBreakoutFixed(bars: Bar[], i: number, p: IchimokuParams = DEFAULT_PARAMS) {
  if (i < 1) return { isBreakout: false };
  const cur = ichimokuAt(bars, i, p);
  if (cur.spanA == null || cur.spanB == null || cur.conversion == null || cur.base == null)
    return { isBreakout: false };
  const cloudTop = Math.max(cur.spanA, cur.spanB);
  const aboveNow = bars[i].close > cloudTop;
  const window = 5;
  let crossedRecently = false;
  for (let k = 1; k <= window && i - k >= 1; k++) {
    const past = ichimokuAt(bars, i - k, p);
    if (past.spanA == null || past.spanB == null) continue;
    const pastTop = Math.max(past.spanA, past.spanB);
    if (bars[i - k].close <= pastTop) { crossedRecently = true; break; }
  }
  const tkBullish = cur.conversion > cur.base;
  return { isBreakout: aboveNow && crossedRecently && tkBullish };
}

function fixtest() {
  console.log("######## FIXTEST: symmetric breakout detector recovers missed breakouts ########");
  const ud = UPTREND_FROM_DOWN();
  const dn = DOWNTREND();
  const last = (b: Bar[]) => b.length - 1;
  const anyCurrent = (b: Bar[], fn: (b: Bar[], i: number) => { isBreakout: boolean }) => {
    for (let i = minBarsRequired(); i <= last(b); i++) if (fn(b, i).isBreakout) return true;
    return false;
  };
  console.log("  UPTREND_FROM_DOWN: detectBreakout(current) fires? ", anyCurrent(ud, detectBreakout));
  console.log("  UPTREND_FROM_DOWN: detectBreakoutFixed fires?    ", anyCurrent(ud, detectBreakoutFixed), " <- recovered");
  console.log("  DOWNTREND: detectBreakoutFixed fires? (should be false)", anyCurrent(dn, detectBreakoutFixed));
}

const [, , mode, ...rest] = process.argv;
if (mode === "selftest") selftest();
else if (mode === "fixtest") fixtest();
else if (mode === "route") route();
else if (mode === "dump") dumpReal(rest.length ? rest : ["APA", "CDW", "CIB", "EVRG"]);
else {
  console.log("Usage: npx tsx debug-ichimoku.ts [selftest | route | dump TICKER...]");
}