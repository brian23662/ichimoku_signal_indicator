// run-digest.ts — run from project root:
//   npx tsx run-digest.ts daily               (bullish breakouts)
//   npx tsx run-digest.ts weekly              (bullish bull-state)
//   npx tsx run-digest.ts daily breakdown     (bearish breakdowns)
//   npx tsx run-digest.ts weekly breakdown    (bearish bear-state)
// Add --email to also send. Add --refetch to ignore the cache.
//
// FIX (Bug 2): the previous version of this file ignored the `breakdown` arg
// entirely — it never parsed `direction`, so `weekly breakdown` silently ran the
// breakout screen under a "bull-state" header. Direction is now parsed and echoed
// to stderr on every run so a mis-parsed arg is impossible to miss.

import { readFileSync, existsSync } from "fs";
import { TiingoProvider, CsvProvider } from "./src/data";
import { runScreen, formatDigestText, sendDigestEmail, DigestMode, Direction } from "./src/digest";
import type { Bar } from "./src/ichimoku";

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

const CACHE = ".cache/digest-bars.json";

async function main() {
  const args = process.argv.slice(2);
  const mode = (args.find((a) => a === "daily" || a === "weekly") as DigestMode) || "daily";
  const direction: Direction = args.includes("breakdown") ? "breakdown" : "breakout";
  const doEmail = args.includes("--email");
  const refetch = args.includes("--refetch");

  // Loud startup trace — this single line makes Bug 2 self-diagnosing.
  console.error(`[run-digest] args=${JSON.stringify(args)} -> mode=${mode} direction=${direction}`);

  let provider;
  if (existsSync(CACHE) && !refetch) {
    console.log(`Using cached bars from ${CACHE} (pass --refetch to refetch).`);
    const data: Record<string, Bar[]> = JSON.parse(readFileSync(CACHE, "utf8"));
    provider = new CsvProvider(data);
  } else {
    const key = process.env.TIINGO_API_KEY;
    if (!key) { console.error("No TIINGO_API_KEY in .env.local."); process.exit(1); }
    provider = new TiingoProvider(key);
  }

  console.log(`Running ${mode} ${direction} screen…`);
  const hits = await runScreen(provider, mode, {}, direction);
  console.log("\n" + formatDigestText(hits, mode, direction) + "\n");

  if (doEmail) {
    await sendDigestEmail(
      process.env.RESEND_API_KEY!, process.env.ALERT_FROM_EMAIL!,
      process.env.ALERT_TO_EMAIL!, hits, mode, direction
    );
    console.log("✓ Emailed.");
  } else {
    console.log("(Add --email to also send the digest email.)");
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
