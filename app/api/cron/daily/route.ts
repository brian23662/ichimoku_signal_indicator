// Drop at: app/api/cron/daily/route.ts
// Fires Mon–Fri after US close. Emails fresh breakouts (crossed in last 5 days).

import { TiingoProvider } from "../../../../src/data";
import { runScreen, sendDigestEmail } from "../../../../src/digest";

export const maxDuration = 300;

export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  const provider = new TiingoProvider(process.env.TIINGO_API_KEY!);
  try {
    const hits = await runScreen(provider, "daily");
    await sendDigestEmail(
      process.env.RESEND_API_KEY!,
      process.env.ALERT_FROM_EMAIL!,
      process.env.ALERT_TO_EMAIL!,
      hits,
      "daily"
    );
    return Response.json({ ok: true, mode: "daily", hits: hits.length });
  } catch (e) {
    console.error("daily digest failed:", e);
    return Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
