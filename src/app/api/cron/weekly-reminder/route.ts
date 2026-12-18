import { NextResponse, type NextRequest } from "next/server";
import { sendWeeklyDownloadReminders } from "@/lib/email/weekly-reminder";
import { sendApiKeyExpiryReminders } from "@/lib/email/ai-key-alert";

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await sendWeeklyDownloadReminders();
    // Piggybacks on the Monday cron: reminds admins to rotate the Anthropic
    // key in the weeks before ANTHROPIC_API_KEY_EXPIRES_AT.
    const keyExpiry = await sendApiKeyExpiryReminders().catch((err: unknown) => ({
      error: err instanceof Error ? err.message : String(err),
    }));
    return NextResponse.json({ ok: true, ...result, keyExpiry });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Failed to send reminder emails." },
      { status: 500 },
    );
  }
}
