// test-email.ts — run from project root:  npx tsx test-email.ts
// Fires one test email through Resend using your real env + a few fake hits,
// so you can confirm the whole notification chain works before the scanner
// depends on it. Reads .env.local automatically.

import { readFileSync } from "fs";
import { sendEmail } from "./src/notify";
import type { ScanHit } from "./src/scanner";

function loadEnv() {
  try {
    const txt = readFileSync(".env.local", "utf8");
    for (const line of txt.split("\n")) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
      if (m && m[2]) process.env[m[1]] = m[2];
    }
  } catch {
    /* rely on shell env */
  }
}
loadEnv();

async function main() {
  const { RESEND_API_KEY, ALERT_FROM_EMAIL, ALERT_TO_EMAIL } = process.env;
  const missing = [
    ["RESEND_API_KEY", RESEND_API_KEY],
    ["ALERT_FROM_EMAIL", ALERT_FROM_EMAIL],
    ["ALERT_TO_EMAIL", ALERT_TO_EMAIL],
  ].filter(([, v]) => !v).map(([k]) => k);

  if (missing.length) {
    console.error("Missing in .env.local: " + missing.join(", "));
    process.exit(1);
  }

  // Fake hits so the email has realistic content.
  const fakeHits: ScanHit[] = [
    { symbol: "HLT", date: "2026-05-29", close: 337.55, cloudTop: 330.10 },
    { symbol: "MSCI", date: "2026-05-29", close: 626.52, cloudTop: 610.00 },
    { symbol: "FDS", date: "2026-05-29", close: 238.90, cloudTop: 235.40 },
  ];

  console.log(`Sending test email from ${ALERT_FROM_EMAIL} to ${ALERT_TO_EMAIL}…`);
  try {
    await sendEmail(RESEND_API_KEY!, ALERT_FROM_EMAIL!, ALERT_TO_EMAIL!, fakeHits);
    console.log("✓ Sent. Check your inbox (and spam folder the first time).");
  } catch (e) {
    console.error("✗ Failed:", (e as Error).message);
    process.exit(1);
  }
}

main();
