// ichimoku.ts
// Single source of truth for Ichimoku math + breakout detection.
// Both the scanner (today's bar) and the backtest (every historical bar)
// import from here, so the two CANNOT drift apart. This matters: a backtest
// that uses different logic than your live scanner is worse than no backtest.

export interface Bar {
  date: string; // ISO date "YYYY-MM-DD"
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface IchimokuParams {
  conversion: number; // Tenkan, default 9
  base: number; // Kijun, default 26
  spanB: number; // Senkou Span B, default 52
  displacement: number; // forward shift, default 26
}

export const DEFAULT_PARAMS: IchimokuParams = {
  conversion: 9,
  base: 26,
  spanB: 52,
  displacement: 26,
};

// Donchian midpoint: average of highest-high and lowest-low over `len` bars
// ending at index `i`. Returns null if not enough history yet.
function donchianMid(bars: Bar[], i: number, len: number): number | null {
  if (i < len - 1) return null;
  let hi = -Infinity;
  let lo = Infinity;
  for (let k = i - len + 1; k <= i; k++) {
    if (bars[k].high > hi) hi = bars[k].high;
    if (bars[k].low < lo) lo = bars[k].low;
  }
  return (hi + lo) / 2;
}

export interface IchimokuPoint {
  conversion: number | null; // Tenkan at bar i
  base: number | null; // Kijun at bar i
  // Cloud values plotted UNDER bar i. These are the spans computed
  // `displacement` bars ago (the standard Ichimoku forward-projection,
  // read from the perspective of the current bar). This is the #1 thing
  // people get wrong — comparing today's price to a cloud value that
  // won't actually sit under the price until `displacement` bars later.
  spanA: number | null;
  spanB: number | null;
}

// Compute Ichimoku values as they should be READ at bar i
// (i.e. cloud already projected to sit under bar i).
export function ichimokuAt(
  bars: Bar[],
  i: number,
  p: IchimokuParams = DEFAULT_PARAMS
): IchimokuPoint {
  const conversion = donchianMid(bars, i, p.conversion);
  const base = donchianMid(bars, i, p.base);

  // Raw spans at bar i (not yet projected forward)
  const rawSpanA =
    conversion !== null && base !== null ? (conversion + base) / 2 : null;
  const rawSpanB = donchianMid(bars, i, p.spanB);

  // The cloud sitting under bar i is the raw span from `displacement` bars ago.
  const j = i - p.displacement;
  let spanA: number | null = null;
  let spanB: number | null = null;
  if (j >= 0) {
    const convPast = donchianMid(bars, j, p.conversion);
    const basePast = donchianMid(bars, j, p.base);
    spanA =
      convPast !== null && basePast !== null
        ? (convPast + basePast) / 2
        : null;
    spanB = donchianMid(bars, j, p.spanB);
  }

  // rawSpanA / rawSpanB are returned via closure only when needed elsewhere;
  // we keep the read-at-i interpretation as the public contract.
  void rawSpanA;
  void rawSpanB;

  return { conversion, base, spanA, spanB };
}

export interface BreakoutResult {
  isBreakout: boolean;
  // Diagnostics so you can see WHY (or why not) — useful for trust + debugging.
  priceCrossedCloud: boolean; // close crossed above cloud top THIS bar
  cloudBullish: boolean; // spanA > spanB (green cloud)
  tkBullish: boolean; // conversion > base
  close: number;
  cloudTop: number | null;
}

// Detect a breakout EVENT at bar i. This is the exact MIRROR of detectBreakdown.
//
// The displaced cloud LAGS a rising price: during a recovery, price pushes above
// the plotted cloud top well before the cloud itself turns bullish, so a literal
// same-bar crossover that ALSO requires cloudBullish (the previous implementation)
// almost never fires on a fresh breakout out of a downtrend — those crosses were
// silently dropped (daysSinceCross stuck at 999). Instead, detect the TRANSITION:
// this bar is above the cloud top, and within a short lookback there was a bar
// at/below it. Confirm with Tenkan above Kijun (the momentum flip). We do NOT
// require the displaced cloud to be bullish at the crossover instant, because it
// structurally cannot be yet. (cloudBullish is still reported for diagnostics.)
export function detectBreakout(
  bars: Bar[],
  i: number,
  p: IchimokuParams = DEFAULT_PARAMS
): BreakoutResult {
  const fail: BreakoutResult = {
    isBreakout: false,
    priceCrossedCloud: false,
    cloudBullish: false,
    tkBullish: false,
    close: bars[i]?.close ?? NaN,
    cloudTop: null,
  };
  if (i < 1) return fail;

  const cur = ichimokuAt(bars, i, p);
  if (
    cur.spanA === null ||
    cur.spanB === null ||
    cur.conversion === null ||
    cur.base === null
  ) {
    return fail;
  }

  const cloudTop = Math.max(cur.spanA, cur.spanB);
  const aboveNow = bars[i].close > cloudTop;

  // Look back up to `window` bars for the last time price was at/below the cloud
  // top plotted under THAT bar — i.e. the crossover happened recently.
  const window = 5;
  let crossedRecently = false;
  for (let k = 1; k <= window && i - k >= 1; k++) {
    const past = ichimokuAt(bars, i - k, p);
    if (past.spanA === null || past.spanB === null) continue;
    const pastCloudTop = Math.max(past.spanA, past.spanB);
    if (bars[i - k].close <= pastCloudTop) {
      crossedRecently = true;
      break;
    }
  }

  const priceCrossedCloud = aboveNow && crossedRecently;
  const cloudBullish = cur.spanA > cur.spanB;
  const tkBullish = cur.conversion > cur.base;

  return {
    // Breakout = price just moved above the cloud, with bullish TK momentum.
    // Cloud-colour is reported for diagnostics but not required (see above).
    isBreakout: priceCrossedCloud && tkBullish,
    priceCrossedCloud,
    cloudBullish,
    tkBullish,
    close: bars[i].close,
    cloudTop,
  };
}

// Detect a BREAKDOWN event at bar i: the mirror image of a breakout. Price
// crossed BELOW the cloud bottom on this bar, while the cloud is bearish
// (spanA < spanB) and Tenkan is below Kijun. Same logic as detectBreakout with
// the comparisons flipped.
export function detectBreakdown(
  bars: Bar[],
  i: number,
  p: IchimokuParams = DEFAULT_PARAMS
): BreakoutResult {
  const fail: BreakoutResult = {
    isBreakout: false, // reusing the same shape; isBreakout = "is breakdown" here
    priceCrossedCloud: false,
    cloudBullish: false,
    tkBullish: false,
    close: bars[i]?.close ?? NaN,
    cloudTop: null,
  };
  if (i < 1) return fail;

  const cur = ichimokuAt(bars, i, p);
  const prev = ichimokuAt(bars, i - 1, p);
  if (
    cur.spanA === null || cur.spanB === null ||
    prev.spanA === null || prev.spanB === null ||
    cur.conversion === null || cur.base === null
  ) {
    return fail;
  }

  // The displaced cloud LAGS a falling price: during a decline, price drops
  // below the plotted cloud bottom well before the cloud itself turns bearish,
  // so a literal mirror of the breakout (same-bar crossunder + bearish cloud)
  // never fires. Instead, detect the TRANSITION: this bar is below the cloud
  // bottom, and within a short lookback there was a bar at/above it. Confirm
  // with Tenkan below Kijun (the momentum flip). We do NOT require the displaced
  // cloud to be bearish at the crossunder instant, because it structurally
  // cannot be yet.
  const cloudBottom = Math.min(cur.spanA, cur.spanB);
  const belowNow = bars[i].close < cloudBottom;

  // Look back up to `window` bars for the last time price was at/above the
  // cloud bottom plotted under THAT bar — i.e. the crossunder happened recently.
  const window = 5;
  let crossedRecently = false;
  for (let k = 1; k <= window && i - k >= 1; k++) {
    const past = ichimokuAt(bars, i - k, p);
    if (past.spanA === null || past.spanB === null) continue;
    const pastCloudBottom = Math.min(past.spanA, past.spanB);
    if (bars[i - k].close >= pastCloudBottom) {
      crossedRecently = true;
      break;
    }
  }

  const priceCrossedCloud = belowNow && crossedRecently;
  const cloudBearish = cur.spanA < cur.spanB;
  const tkBearish = cur.conversion < cur.base;

  return {
    // Breakdown = price just moved below the cloud, with bearish TK momentum.
    // Cloud-colour is reported for diagnostics but not required (see above).
    isBreakout: priceCrossedCloud && tkBearish,
    priceCrossedCloud,
    cloudBullish: !cloudBearish,
    tkBullish: !tkBearish,
    close: bars[i].close,
    cloudTop: cloudBottom, // here this field holds the cloud BOTTOM
  };
}

// Minimum bars needed before a breakout can be evaluated at all:
// spanB lookback + displacement + 1 for the crossover comparison.
export function minBarsRequired(p: IchimokuParams = DEFAULT_PARAMS): number {
  return p.spanB + p.displacement + 1;
}
