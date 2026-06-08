// data.ts
// Market-data layer. The DataProvider interface is the seam: today it's Tiingo,
// but swapping to EODHD / Polygon means writing one new implementation, not
// touching the scanner or backtest.

import { Bar } from "./ichimoku";

export interface DataProvider {
  // All currently-listed US equity symbols (the universe to scan).
  getUniverse(excludeEtfs?: boolean): Promise<string[]>;
  // Daily OHLCV bars for one symbol, oldest-first, split/dividend adjusted.
  getDailyBars(symbol: string, startDate: string, endDate: string): Promise<Bar[]>;
}

// --- Tiingo implementation ---------------------------------------------------

const TIINGO_BASE = "https://api.tiingo.com";

export class TiingoProvider implements DataProvider {
  constructor(private apiKey: string) {}

  // Tiingo's "supported tickers" zip is the clean universe source, but for a
  // simpler dependency-free path we use the Nasdaq Trader directory files,
  // which are plain text and list essentially all US-listed symbols.
  async getUniverse(excludeEtfs = false): Promise<string[]> {
    const url =
      "https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqtraded.txt";
    const res = await fetch(url);
    const text = await res.text();
    const lines = text.split("\n");
    const symbols: string[] = [];
    for (const line of lines) {
      // Pipe-delimited; first column "Y" means it's a traded symbol row.
      // Skip header, footer ("File Creation Time"), and test issues.
      const cols = line.split("|");
      if (cols.length < 8) continue;
      if (cols[0] !== "Y") continue; // not a normal data row
      const symbol = cols[1]?.trim();
      // nasdaqtraded.txt columns:
      // 0 NasdaqTraded | 1 Symbol | 2 Name | 3 ListingExchange | 4 MarketCategory
      // 5 ETF | 6 RoundLot | 7 TestIssue | 8 FinancialStatus | ...
      const testIssue = cols[7]?.trim(); // "Y" = test issue, skip (was cols[3] — never matched)
      const etf = cols[5]?.trim(); // "Y" = ETF
      if (!symbol) continue;
      if (testIssue === "Y") continue;
      if (excludeEtfs && etf === "Y") continue; // skip ETFs when requested
      // Filter out symbols with non-standard chars (warrants, units, etc.)
      // Keep it simple: letters and dots only.
      if (!/^[A-Z.]+$/.test(symbol)) continue;
      symbols.push(symbol);
    }
    return symbols;
  }

  async getDailyBars(
    symbol: string,
    startDate: string,
    endDate: string
  ): Promise<Bar[]> {
    // adjusted prices via the daily prices endpoint
    const url =
      `${TIINGO_BASE}/tiingo/daily/${encodeURIComponent(symbol)}/prices` +
      `?startDate=${startDate}&endDate=${endDate}` +
      `&format=json&token=${this.apiKey}`;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Tiingo ${symbol} ${res.status}: ${await res.text()}`);
    }
    const rows: any[] = await res.json();
    return rows.map((r) => ({
      date: (r.date as string).slice(0, 10),
      // Use adjusted fields so splits/dividends don't create fake breakouts.
      open: r.adjOpen ?? r.open,
      high: r.adjHigh ?? r.high,
      low: r.adjLow ?? r.low,
      close: r.adjClose ?? r.close,
      volume: r.adjVolume ?? r.volume,
    }));
  }
}

// --- Local CSV / fixture provider (for backtesting offline or in tests) ------

export class CsvProvider implements DataProvider {
  // map of symbol -> bars, preloaded. Useful for deterministic backtests
  // and for running this whole thing with zero API calls during development.
  constructor(private data: Record<string, Bar[]>) {}

  async getUniverse(_excludeEtfs = false): Promise<string[]> {
    return Object.keys(this.data);
  }

  async getDailyBars(
    symbol: string,
    startDate: string,
    endDate: string
  ): Promise<Bar[]> {
    const bars = this.data[symbol] ?? [];
    return bars.filter((b) => b.date >= startDate && b.date <= endDate);
  }
}
