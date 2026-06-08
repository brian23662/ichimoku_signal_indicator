import {
  Bar,
  IchimokuParams,
  DEFAULT_PARAMS,
  detectBreakout,
  minBarsRequired,
} from "./ichimoku";

function avgVolumeBefore(bars: Bar[], i: number, len: number): number | null {
  if (i < len) return null;
  let sum = 0;
  for (let k = i - len; k < i; k++) sum += bars[k].volume;
  return sum / len;
}

function rsiAt(bars: Bar[], i: number, len: number): number | null {
  if (i < len) return null;
  let gains = 0;
  let losses = 0;
  for (let k = i - len + 1; k <= i; k++) {
    const change = bars[k].close - bars[k - 1].close;
    if (change >= 0) gains += change;
    else losses -= change;
  }
  const avgGain = gains / len;
  const avgLoss = losses / len;
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export interface VariantResult {
  isBreakout: boolean;
  baseBreakout: boolean;
  filterPassed: boolean;
  filterValue: number | null;
}

export function detectBreakoutVolume(
  bars: Bar[], i: number, p: IchimokuParams = DEFAULT_PARAMS,
  volMult = 1.5, volLookback = 20
): VariantResult {
  const base = detectBreakout(bars, i, p);
  const avgVol = avgVolumeBefore(bars, i, volLookback);
  const filterValue = avgVol !== null ? bars[i].volume / avgVol : null;
  const filterPassed = avgVol !== null && bars[i].volume >= avgVol * volMult;
  return { isBreakout: base.isBreakout && filterPassed, baseBreakout: base.isBreakout, filterPassed, filterValue };
}

export function detectBreakoutRsi(
  bars: Bar[], i: number, p: IchimokuParams = DEFAULT_PARAMS,
  rsiLen = 14, rsiMin = 50, rsiMax = 70
): VariantResult {
  const base = detectBreakout(bars, i, p);
  const rsi = rsiAt(bars, i, rsiLen);
  const filterPassed = rsi !== null && rsi >= rsiMin && rsi <= rsiMax;
  return { isBreakout: base.isBreakout && filterPassed, baseBreakout: base.isBreakout, filterPassed, filterValue: rsi };
}

export function detectBreakoutVolumeRsi(
  bars: Bar[], i: number, p: IchimokuParams = DEFAULT_PARAMS
): VariantResult {
  const vol = detectBreakoutVolume(bars, i, p);
  const rsi = detectBreakoutRsi(bars, i, p);
  return { isBreakout: vol.isBreakout && rsi.isBreakout, baseBreakout: vol.baseBreakout, filterPassed: vol.filterPassed && rsi.filterPassed, filterValue: rsi.filterValue };
}

export { minBarsRequired };