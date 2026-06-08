// run-digest.ts — run from project root:
//   npx tsx run-digest.ts daily               (bullish breakouts)
//   npx tsx run-digest.ts weekly              (bullish bull-state)
//   npx tsx run-digest.ts daily breakdown     (bearish breakdowns)
//   npx tsx run-digest.ts weekly breakdown    (bearish bear-state)
// Add --email to also send the digest. Caches bars to .cache/digest-bars.json.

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
  const mode = (process.argv[2] as DigestMode) || "daily";
  const direction: Direction = process.argv.includes("breakdown") ? "breakdown" : "breakout";
  const doEmail = process.argv.includes("--email");
  if (mode !== "daily" && mode !== "weekly") {
    console.error("Usage: npx tsx run-digest.ts [daily|weekly] [breakdown] [--email]");
    process.exit(1);
  }

  let provider;
  if (existsSync(CACHE)) {
    console.log(`Using cached bars from ${CACHE} (delete to refetch).`);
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
