// run-backtest.ts — run from project root:  npx tsx run-backtest.ts
//
// Pulls several years of real daily bars from Tiingo for a sample universe,
// runs the Ichimoku breakout strategy, and prints expectancy / profit factor.
// This is the step that tells you whether the signal is worth trading.
//
// Reads TIINGO_API_KEY from .env.local automatically.

import { readFileSync } from "fs";
import { TiingoProvider } from "./src/data";
import { backtestUniverse, DEFAULT_BACKTEST } from "./src/backtest";
import type { Bar } from "./src/ichimoku";

// --- tiny .env.local loader (no dependency needed) ---
function loadEnv() {
  try {
    const txt = readFileSync(".env.local", "utf8");
    for (const line of txt.split("\n")) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
      if (m && m[2]) process.env[m[1]] = m[2];
    }
  } catch {
    /* no .env.local — rely on shell env */
  }
}
loadEnv();

// --- config you can tweak ---
const START_DATE = "2019-01-01";
const END_DATE = "2025-12-31";
const UNIVERSE_SIZE = 200; // start small; raise once you trust the pipeline
const SLEEP_MS = 120; // gentle pacing between symbol requests

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const key = process.env.TIINGO_API_KEY;
  if (!key) {
    console.error(
      "No TIINGO_API_KEY found. Put it in .env.local then re-run.\n" +
        "Get a free/cheap key at https://www.tiingo.com/"
    );
    process.exit(1);
  }

  const provider = new TiingoProvider(key);

  console.log("Fetching universe from Nasdaq directory…");
  const fullUniverse = await provider.getUniverse();
  // Take a slice. (For a serious test, swap this for a real index membership
  // list — see survivorship-bias note in README.)
  const universe = fullUniverse.slice(0, UNIVERSE_SIZE);
  console.log(`Testing ${universe.length} symbols, ${START_DATE} → ${END_DATE}\n`);

  const data: Record<string, Bar[]> = {};
  let done = 0;
  for (const symbol of universe) {
    try {
      const bars = await provider.getDailyBars(symbol, START_DATE, END_DATE);
      if (bars.length > 100) data[symbol] = bars;
    } catch (e) {
      console.error(`  skip ${symbol}: ${(e as Error).message}`);
    }
    done++;
    if (done % 25 === 0) console.log(`  …${done}/${universe.length} fetched`);
    await sleep(SLEEP_MS);
  }

  console.log(`\nLoaded ${Object.keys(data).length} symbols with usable history.`);
  console.log("Running backtest…\n");

  const { stats, trades } = backtestUniverse(data, DEFAULT_BACKTEST);

  const pct = (x: number) => (x * 100).toFixed(2) + "%";
  console.log("================ RESULTS ================");
  console.log(`Trades:          ${stats.trades}`);
  console.log(`Win rate:        ${pct(stats.winRate)}`);
  console.log(`Avg return:      ${pct(stats.avgReturnPct)}`);
  console.log(`Median return:   ${pct(stats.medianReturnPct)}`);
  console.log(`Avg win:         ${pct(stats.avgWinPct)}`);
  console.log(`Avg loss:        ${pct(stats.avgLossPct)}`);
  console.log(`EXPECTANCY:      ${pct(stats.expectancyPct)}   <-- the headline`);
  console.log(`PROFIT FACTOR:   ${stats.profitFactor.toFixed(3)}   <-- the headline`);
  console.log(`Best / Worst:    ${pct(stats.bestPct)} / ${pct(stats.worstPct)}`);
  console.log("=========================================\n");

  // Plain-English verdict
  if (stats.trades < 100) {
    console.log("⚠️  Few trades — sample too small to trust. Widen universe/dates.");
  } else if (stats.expectancyPct <= 0.001 && stats.profitFactor < 1.1) {
    console.log("VERDICT: Coinflip after costs. This setup is NOT an edge as-is.");
    console.log("Don't build the daily alerts on this. Consider a less crowded variant.");
  } else if (stats.expectancyPct > 0.002 && stats.profitFactor > 1.3) {
    console.log("VERDICT: Possible edge. Re-test OUT-OF-SAMPLE before trusting it.");
    console.log("Mind survivorship bias (current symbol list flatters results).");
  } else {
    console.log("VERDICT: Marginal. Not clearly an edge, not clearly nothing.");
    console.log("Treat with skepticism; costs/slippage assumptions matter a lot here.");
  }

  void trades; // available if you want to dump them to CSV later
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
