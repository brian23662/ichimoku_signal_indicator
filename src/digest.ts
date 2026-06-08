// digest.ts
// Builds and sends the daily / weekly research digest. The email is a RESEARCH
// STARTING POINT — a list of names currently in a bull posture for you to
// investigate on fundamentals and structure. It is not a buy list.

import { Bar } from "./ichimoku";
import { DataProvider } from "./data";
import { toWeekly } from "./weekly";
import {
  screenBars,
  screenBarsBreakdown,
  rankHits,
  rankBreakdownHits,
  ScreenHit,
  ScreenOptions,
} from "./screen";

export type DigestMode = "daily" | "weekly";
export type Direction = "breakout" | "breakdown";

export async function runScreen(
  provider: DataProvider,
  mode: DigestMode,
  opts: ScreenOptions = {},
  direction: Direction = "breakout"
): Promise<ScreenHit[]> {
  const base: ScreenOptions = {
    minPrice: 5,
    minAvgVolume: 200_000,
    ...opts,
  };
  // Daily = fresh crosses in last 5 days. Weekly = anything currently in-state.
  const screenOpts: ScreenOptions =
    mode === "daily"
      ? { ...base, requireFreshCross: true, maxDaysSinceCross: 5 }
      : { ...base, requireFreshCross: false };

  const screenFn = direction === "breakout" ? screenBars : screenBarsBreakdown;
  const rankFn = direction === "breakout" ? rankHits : rankBreakdownHits;

  const universe = await provider.getUniverse(true); // exclude ETFs — research operating companies, not funds
  const end = new Date();
  // Weekly mode computes Ichimoku on WEEKLY candles, so it needs far more history:
  // spanB(52) + displacement(26) + ~20 buffer ≈ 98 WEEKLY bars ≈ ~2 years of dailies.
  const lookbackDays = mode === "weekly" ? 1200 : 250;
  const start = new Date(end.getTime() - lookbackDays * 86400_000);
  const startStr = start.toISOString().slice(0, 10);
  const endStr = end.toISOString().slice(0, 10);

  const hits: ScreenHit[] = [];
  const CONCURRENCY = 8;
  let idx = 0;
  async function worker() {
    while (idx < universe.length) {
      const symbol = universe[idx++];
      try {
        let bars = await provider.getDailyBars(symbol, startStr, endStr);
        if (mode === "weekly") bars = toWeekly(bars); // screen the WEEKLY cloud, not the daily one
        const hit = screenFn(symbol, bars, screenOpts);
        if (hit) hits.push(hit);
      } catch (e) {
        // swallow per-symbol errors (rate limits, missing data)
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  // Cap to a reviewable size: daily ~25, weekly ~30, freshest crosses first.
  const limit = mode === "daily" ? 25 : 30;
  return rankFn(hits, limit);
}

// --- Email formatting --------------------------------------------------------

function disclaimerLine(direction: Direction = "breakout"): string {
  if (direction === "breakdown") {
    return "RESEARCH STARTING POINT ONLY — names that recently crossed below the cloud. A breakdown is NOT a sell/short signal: it shows price that already fell, not price that will keep falling. Shorting carries risks long positions don't — losses are theoretically unlimited, you pay borrow costs, and beaten-down names like these are prone to violent short squeezes. Before shorting anything here, research borrow availability, short interest, and a concrete thesis for continued decline. Not investment advice.";
  }
  return "Research starting point only — names currently in a bullish posture. Not a buy list. Do your own fundamental and structural analysis.";
}

export function formatDigestHtml(hits: ScreenHit[], mode: DigestMode, direction: Direction = "breakout"): string {
  const dirWord = direction === "breakout" ? "breakouts" : "breakdowns";
  const stateWord = direction === "breakout" ? "bull-state" : "bear-state";
  const relWord = direction === "breakout" ? "above" : "below";
  const title =
    mode === "daily" ? `Daily ${dirWord} (fresh crosses)` : `Weekly ${stateWord} screen`;
  if (hits.length === 0) {
    return `<div style="font-family:system-ui,sans-serif">
      <h2 style="margin:0 0 4px">${title}</h2>
      <p style="color:#666">No names matched today.</p>
      <p style="color:#999;font-size:12px">${disclaimerLine(direction)}</p>
    </div>`;
  }
  const rows = hits
    .map((h) => {
      const distLabel = `${h.pctAboveCloud >= 0 ? "+" : ""}${h.pctAboveCloud.toFixed(1)}%`;
      return `<tr style="border-bottom:1px solid #eee">
        <td style="padding:6px 12px;font-weight:600">${h.symbol}</td>
        <td style="padding:6px 12px;text-align:right">$${h.close.toFixed(2)}</td>
        <td style="padding:6px 12px;text-align:right">${distLabel}</td>
        <td style="padding:6px 12px;text-align:right">${h.daysSinceCross}d</td>
        <td style="padding:6px 12px;text-align:right">${h.trend20 >= 0 ? "+" : ""}${h.trend20.toFixed(1)}%</td>
        <td style="padding:6px 12px;text-align:right">${h.volVsAvg.toFixed(2)}x</td>
      </tr>`;
    })
    .join("");
  return `<div style="font-family:system-ui,sans-serif">
    <h2 style="margin:0 0 4px">${title} — ${hits.length}</h2>
    <p style="margin:0 0 12px;color:#666">Sorted freshest first. Columns: price, % ${relWord} cloud, days since cross, 20-day trend, volume vs avg.</p>
    <table style="border-collapse:collapse;font-size:14px">
      <thead><tr style="border-bottom:2px solid #ccc">
        <th style="padding:6px 12px;text-align:left">Symbol</th>
        <th style="padding:6px 12px;text-align:right">Close</th>
        <th style="padding:6px 12px;text-align:right">${relWord === "above" ? "Above" : "Below"} cloud</th>
        <th style="padding:6px 12px;text-align:right">Since cross</th>
        <th style="padding:6px 12px;text-align:right">20d trend</th>
        <th style="padding:6px 12px;text-align:right">Vol/avg</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p style="color:#999;font-size:12px;margin-top:14px">${disclaimerLine(direction)}</p>
  </div>`;
}

export function formatDigestText(hits: ScreenHit[], mode: DigestMode, direction: Direction = "breakout"): string {
  const dirWord = direction === "breakout" ? "breakouts" : "breakdowns";
  const stateWord = direction === "breakout" ? "bull-state" : "bear-state";
  const relWord = direction === "breakout" ? "above" : "below";
  const title = mode === "daily" ? `Daily ${dirWord}` : `Weekly ${stateWord} screen`;
  if (hits.length === 0) return `${title}: no names matched today.\n${disclaimerLine(direction)}`;
  const lines = hits.map(
    (h) =>
      `${h.symbol.padEnd(6)} $${h.close.toFixed(2).padStart(9)}  ${h.pctAboveCloud >= 0 ? "+" : ""}${h.pctAboveCloud.toFixed(1)}% ${relWord}  ${h.daysSinceCross}d since cross  20d ${h.trend20 >= 0 ? "+" : ""}${h.trend20.toFixed(1)}%`
  );
  return `${title} (${hits.length}):\n${lines.join("\n")}\n\n${disclaimerLine(direction)}`;
}

export async function sendDigestEmail(
  resendApiKey: string,
  from: string,
  to: string,
  hits: ScreenHit[],
  mode: DigestMode,
  direction: Direction = "breakout"
): Promise<void> {
  const dirWord = direction === "breakout" ? "breakouts" : "breakdowns";
  const stateWord = direction === "breakout" ? "bull" : "bear";
  const subject =
    mode === "daily"
      ? `Daily ${dirWord} — ${hits.length} to research`
      : `Weekly ${stateWord} screen — ${hits.length} to research`;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${resendApiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to,
      subject,
      text: formatDigestText(hits, mode, direction),
      html: formatDigestHtml(hits, mode, direction),
    }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
}
