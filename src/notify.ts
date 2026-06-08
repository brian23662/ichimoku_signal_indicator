// notify.ts
// Alerting (Resend email / Twilio SMS) + position-size math.
// Position sizing here is RISK MANAGEMENT, not a profit prediction: it tells
// you how many shares to buy so a stop-out costs a fixed % of your account.

import { ScanHit } from "./scanner";

// --- Position sizing (fixed-fractional risk) ---------------------------------

export interface SizingInput {
  accountValue: number; // total account $
  riskPctPerTrade: number; // e.g. 0.01 = risk 1% of account on this trade
  entryPrice: number;
  stopPrice: number; // your exit-if-wrong level (must be below entry for longs)
}

export interface SizingResult {
  shares: number;
  dollarRisk: number; // $ you lose if stopped out
  positionValue: number; // $ deployed
  pctOfAccount: number; // how much of the account this position represents
  warning?: string;
}

export function positionSize(input: SizingInput): SizingResult {
  const { accountValue, riskPctPerTrade, entryPrice, stopPrice } = input;
  const perShareRisk = entryPrice - stopPrice;
  if (perShareRisk <= 0) {
    return {
      shares: 0, dollarRisk: 0, positionValue: 0, pctOfAccount: 0,
      warning: "Stop must be below entry for a long. No position sized.",
    };
  }
  const dollarRisk = accountValue * riskPctPerTrade;
  const shares = Math.floor(dollarRisk / perShareRisk);
  const positionValue = shares * entryPrice;
  const pctOfAccount = positionValue / accountValue;

  let warning: string | undefined;
  if (positionValue > accountValue) {
    warning =
      "Position exceeds account value — your stop is very tight relative to risk %. " +
      "This would require margin. Consider a wider stop or smaller risk %.";
  }
  return {
    shares,
    dollarRisk: shares * perShareRisk,
    positionValue,
    pctOfAccount,
    warning,
  };
}

// --- Notifications -----------------------------------------------------------

export function formatDigest(hits: ScanHit[]): string {
  if (hits.length === 0) return "Ichimoku scan: no breakouts today.";
  const lines = hits.map(
    (h) => `${h.symbol}  $${h.close.toFixed(2)}  (cloud top $${h.cloudTop.toFixed(2)})`
  );
  return `Ichimoku breakouts (${hits.length}):\n` + lines.join("\n");
}

// HTML version — email has no length limit, so send the full list as a table.
export function formatDigestHtml(hits: ScanHit[]): string {
  if (hits.length === 0) {
    return `<p style="font-family:system-ui,sans-serif">Ichimoku scan: <strong>no breakouts today.</strong></p>`;
  }
  const rows = hits
    .map(
      (h) => `<tr>
        <td style="padding:6px 14px;font-weight:600">${h.symbol}</td>
        <td style="padding:6px 14px;text-align:right">$${h.close.toFixed(2)}</td>
        <td style="padding:6px 14px;text-align:right;color:#666">$${h.cloudTop.toFixed(2)}</td>
      </tr>`
    )
    .join("");
  return `<div style="font-family:system-ui,sans-serif">
    <h2 style="margin:0 0 4px">Ichimoku breakouts — ${hits.length}</h2>
    <p style="margin:0 0 12px;color:#666">Fresh cloud breakouts on the latest completed daily bar.</p>
    <table style="border-collapse:collapse;font-size:14px">
      <thead><tr style="border-bottom:1px solid #ddd">
        <th style="padding:6px 14px;text-align:left">Symbol</th>
        <th style="padding:6px 14px;text-align:right">Close</th>
        <th style="padding:6px 14px;text-align:right">Cloud top</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}

export async function sendEmail(
  resendApiKey: string,
  from: string,
  to: string,
  hits: ScanHit[]
): Promise<void> {
  const body = formatDigest(hits);
  const html = formatDigestHtml(hits);
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to,
      subject: `Ichimoku breakouts — ${hits.length} hit${hits.length === 1 ? "" : "s"}`,
      text: body,
      html,
    }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
}
