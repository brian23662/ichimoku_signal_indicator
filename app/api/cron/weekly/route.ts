// Drop at: app/api/cron/weekly/route.ts
// Fires Saturday morning. Emails the broader "currently in a bull state" screen.

import { TiingoProvider } from "../../../../src/data";
import { runScreen, sendDigestEmail } from "../../../../src/digest";

export const maxDuration = 300;

export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  const provider = new TiingoProvider(process.env.TIINGO_API_KEY!);
  try {
    const hits = await runScreen(provider, "weekly");
    await sendDigestEmail(
      process.env.RESEND_API_KEY!,
      process.env.ALERT_FROM_EMAIL!,
      process.env.ALERT_TO_EMAIL!,
      hits,
      "weekly"
    );
    return Response.json({ ok: true, mode: "weekly", hits: hits.length });
  } catch (e) {
    console.error("weekly digest failed:", e);
    return Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
