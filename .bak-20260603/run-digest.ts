// run-digest.ts — run from project root:
//   npx tsx run-digest.ts daily
//   npx tsx run-digest.ts weekly
// Runs the screen locally and PRINTS the digest (and emails it if --email passed).
// Caches fetched bars to .cache/digest-bars.json so repeated runs don't refetch.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { TiingoProvider, CsvProvider } from "./src/data";
import { runScreen, formatDigestText, sendDigestEmail, DigestMode } from "./src/digest";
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
  const doEmail = process.argv.includes("--email");
  if (mode !== "daily" && mode !== "weekly") {
    console.error("Usage: npx tsx run-digest.ts [daily|weekly] [--email]");
    process.exit(1);
  }

  // Use cache if present (lets you iterate on formatting without refetching).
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

  console.log(`Running ${mode} screen…`);
  const hits = await runScreen(provider, mode);
  console.log("\n" + formatDigestText(hits, mode) + "\n");

  if (doEmail) {
    await sendDigestEmail(
      process.env.RESEND_API_KEY!, process.env.ALERT_FROM_EMAIL!,
      process.env.ALERT_TO_EMAIL!, hits, mode
    );
    console.log("✓ Emailed.");
  } else {
    console.log("(Add --email to also send the digest email.)");
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
