// route.ts — drop into a Next.js app at app/api/cron/scan/route.ts
// Vercel Cron hits this once a day after US market close.
//
// vercel.json:
// { "crons": [{ "path": "/api/cron/scan", "schedule": "30 21 * * 1-5" }] }
// (21:30 UTC ≈ 5:30pm ET, after close. Adjust for DST as needed.)

import { TiingoProvider } from "../../../../src/data";
import { runScan } from "../../../../src/scanner";
import { sendEmail } from "../../../../src/notify";

export const maxDuration = 300; // give the scan room (Vercel Pro allows longer)

export async function GET(req: Request) {
  // Protect the endpoint so randoms can't trigger your scan / burn API quota.
  const auth = req.headers.get("authorization");
  if (auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return new Response("Unauthorized", { status: 401 });
  }

  const provider = new TiingoProvider(process.env.TIINGO_API_KEY!);

  try {
    const hits = await runScan(provider, {
      minPrice: 5,
      minAvgVolume: 200_000,
      lookbackDays: 200,
    });

    await sendEmail(
      process.env.RESEND_API_KEY!,
      process.env.ALERT_FROM_EMAIL!,
      process.env.ALERT_TO_EMAIL!,
      hits
    );

    return Response.json({ ok: true, hits: hits.length, symbols: hits.map((h) => h.symbol) });
  } catch (e) {
    console.error("scan cron failed:", e);
    return Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
