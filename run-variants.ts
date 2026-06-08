import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { TiingoProvider } from "./src/data";
import { backtestSymbol, summarize, DEFAULT_BACKTEST, Trade } from "./src/backtest";
import { detectBreakout, type Bar } from "./src/ichimoku";
import { detectBreakoutVolume, detectBreakoutRsi, detectBreakoutVolumeRsi } from "./src/variants";

function loadEnv() {
  try {
    const txt = readFileSync(".env.local", "utf8");
    for (const line of txt.split("\n")) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
      if (m && m[2]) process.env[m[1]] = m[2];
    }
  } catch {}
}
loadEnv();

const START_DATE = "2019-01-01";
const END_DATE = "2025-12-31";
const UNIVERSE_SIZE = 200;
const SLEEP_MS = 1500;
const CACHE = ".cache/bars.json";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getData(): Promise<Record<string, Bar[]>> {
  if (existsSync(CACHE)) {
    console.log(`Using cached data from ${CACHE} (delete it to refetch).`);
    return JSON.parse(readFileSync(CACHE, "utf8"));
  }
  const key = process.env.TIINGO_API_KEY;
  if (!key) { console.error("No TIINGO_API_KEY in .env.local."); process.exit(1); }
  const provider = new TiingoProvider(key);
  console.log("Fetching universe…");
  const universe = (await provider.getUniverse()).slice(0, UNIVERSE_SIZE);
  console.log(`Fetching ${universe.length} symbols (slow)…\n`);
  const data: Record<string, Bar[]> = {};
  let done = 0, rateLimited = false;
  for (const symbol of universe) {
    try {
      const bars = await provider.getDailyBars(symbol, START_DATE, END_DATE);
      if (bars.length > 100) data[symbol] = bars;
    } catch (e) {
      const msg = (e as Error).message;
      if (msg.includes("429")) { rateLimited = true; console.error(`\nRate limit after ${done} symbols.`); break; }
      console.error(`  skip ${symbol}: ${msg}`);
    }
    done++;
    if (done % 25 === 0) console.log(`  …${done}/${universe.length}`);
    await sleep(SLEEP_MS);
  }
  if (!existsSync(".cache")) mkdirSync(".cache");
  if (Object.keys(data).length >= 5) {
    writeFileSync(CACHE, JSON.stringify(data));
    console.log(`\nCached ${Object.keys(data).length} symbols.`);
  } else {
    console.log(`\nOnly ${Object.keys(data).length} fetched — NOT caching (rate-limited). Wait ~1hr.`);
  }
  if (rateLimited) console.log("(Partial — wait ~1hr and re-run, or upgrade Tiingo.)");
  return data;
}

type Detector = (b: Bar[], i: number, p: any) => { isBreakout: boolean };
function runStrategy(data: Record<string, Bar[]>, detector: Detector): Trade[] {
  let all: Trade[] = [];
  for (const [symbol, bars] of Object.entries(data)) all = all.concat(backtestSymbol(symbol, bars, DEFAULT_BACKTEST, detector));
  return all;
}
function row(name: string, trades: Trade[]): string {
  const s = summarize(trades);
  const pct = (x: number) => (x * 100).toFixed(2).padStart(7);
  return [name.padEnd(18), String(s.trades).padStart(7), pct(s.winRate), pct(s.expectancyPct),
    s.profitFactor === Infinity ? "    inf" : s.profitFactor.toFixed(3).padStart(7), pct(s.avgWinPct), pct(s.avgLossPct)].join(" | ");
}

async function main() {
  const data = await getData();
  const n = Object.keys(data).length;
  if (n === 0) { console.log("\nNo data. Likely rate-limited — wait ~1hr and re-run."); return; }
  console.log(`\nBacktesting ${n} symbols across 4 strategies…\n`);
  console.log(["Strategy".padEnd(18), "Trades".padStart(7), "Win%".padStart(7), "Expect%".padStart(7), "PF".padStart(7), "AvgWin%".padStart(7), "AvgLoss%".padStart(7)].join(" | "));
  console.log("-".repeat(80));
  console.log(row("Base (Ichimoku)", runStrategy(data, detectBreakout)));
  console.log(row("+ Volume 1.5x", runStrategy(data, detectBreakoutVolume)));
  console.log(row("+ RSI 50-70", runStrategy(data, detectBreakoutRsi)));
  console.log(row("+ Volume & RSI", runStrategy(data, detectBreakoutVolumeRsi)));
  console.log("-".repeat(80));
  console.log("\nExpect% > 0 AND PF > ~1.3 across 100+ trades = worth a closer look.");
}
main().catch((e) => { console.error(e); process.exit(1); });