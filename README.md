# Ichimoku Breakout Scanner + Backtest

A daily scanner that detects Ichimoku cloud breakouts across the full US equity
universe and alerts you by email/SMS — plus a backtest so you can decide whether
the signal is worth trading **before** you trade it.

## The honest framing

This tool does two things and is honest about the difference:

1. **Detects a known signal.** The Ichimoku cloud breakout is a popular, public
   setup. Popularity is not edge. A daily-bar scan acts on stale information
   (you enter the next morning, not at the close you detected).
2. **Measures whether the signal pays.** The backtest enters at next-day open,
   subtracts slippage + commission, and reports expectancy. If that number is
   ~0, this setup is a coinflip after costs — which is a real possibility — and
   the responsible move is to NOT trade it, or to find a less crowded variant.

There is no options trade suggestion in here, on purpose. A daily equity
breakout can't responsibly tell you which call to buy (strike/expiry/IV/theta
are their own problem). What's included instead: a fixed-fractional position
**sizer** that's pure risk management.

## Files

- `src/ichimoku.ts` — the math + breakout detection. Shared by scanner AND
  backtest so live signals can't diverge from tested ones.
- `src/data.ts` — `DataProvider` interface; Tiingo + CSV implementations.
  Swap providers (EODHD/Polygon) by writing one new class.
- `src/scanner.ts` — runs detection on the latest bar across the universe.
- `src/backtest.ts` — the part that answers "does this make money."
- `src/notify.ts` — Resend email, Twilio SMS, position sizer.
- `src/route.ts` — Vercel cron handler.
- `verify.ts` — sanity tests (run with `npx tsx verify.ts`).

## Data provider

Use a **bulk EOD** provider so one daily run isn't 5,000 API calls:
- **Tiingo** (~$10–30/mo) — wired up here.
- **EODHD** — has a single "bulk EOD" endpoint returning the whole market.
- **Polygon.io** — clean, slightly pricier.

Universe (which tickers exist) comes free from the Nasdaq Trader directory file.

⚠️ Robinhood has no official data API; don't build a daily job on unofficial
login-based libraries (ToS + breakage risk). "Everything Robinhood lists" ≈
"the broad US equity universe," which you get from the providers above.

## Run the REAL backtest (the important step)

`verify.ts` proves the engine is honest on synthetic data. To judge the actual
signal, point the backtest at several years of real bars:

```ts
import { TiingoProvider } from "./src/data";
import { backtestUniverse, DEFAULT_BACKTEST } from "./src/backtest";

const p = new TiingoProvider(process.env.TIINGO_API_KEY!);
const universe = (await p.getUniverse()).slice(0, 500); // start with S&P-ish
const data: Record<string, any> = {};
for (const s of universe) data[s] = await p.getDailyBars(s, "2019-01-01", "2025-12-31");

const { stats } = backtestUniverse(data, DEFAULT_BACKTEST);
console.log(stats);
```

Read the output like this:
- `expectancyPct` near 0 and `profitFactor` near 1.0 → **coinflip, don't trade it.**
- `expectancyPct` clearly positive and `profitFactor` > ~1.3 across hundreds of
  trades → there may be something; tune exits and re-test out-of-sample.

### Backtest caveats (don't skip)
- **Survivorship bias:** the Nasdaq directory lists *current* symbols. Delisted
  losers are missing, which flatters results. For rigor, use a point-in-time
  universe.
- **Overfitting:** if you tune `holdBars`/`stopLossPct` until it looks great,
  you've fit noise. Tune on one period, validate on another you didn't touch.
- **Slippage is a guess.** 0.1%/side is optimistic for thin names.
- A good backtest raises confidence; it never guarantees the future.

## Env vars

```
TIINGO_API_KEY=
RESEND_API_KEY=
ALERT_FROM_EMAIL=
ALERT_TO_EMAIL=
CRON_SECRET=
```
# ichimoku_signal_indicator
