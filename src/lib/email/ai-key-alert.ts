import { createAdminClient } from "@/lib/supabase/admin";
import { getResendClient } from "@/lib/email/resend";

/** At most one "key rejected" email per company in this window. */
const KEY_ALERT_COOLDOWN_HOURS = 24;
/** Expiry reminders start this many days before the key's expiry date. */
const EXPIRY_WARNING_DAYS = 30;

const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * True when the Anthropic API refused the key itself (invalid, expired or
 * revoked, no permission, or no credit left) rather than failing for a
 * passing reason such as a timeout or an overload.
 */
export function isApiKeyProblem(err: unknown): boolean {
  const status = (err as { status?: unknown } | null)?.status;
  if (status === 401 || status === 403) return true;
  const message = err instanceof Error ? err.message : String(err);
  return /invalid x-api-key|authentication_error|permission_error|credit balance is too low/i.test(message);
}

async function getCompanyAdmins(companyId: string) {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("app_users")
    .select("email, full_name")
    .eq("company_id", companyId)
    .eq("role", "admin");
  if (error) throw new Error(error.message);
  return data ?? [];
}

async function sendToAdmins(
  admins: { email: string; full_name: string | null }[],
  subject: string,
  body: string,
): Promise<{ sent: number; failed: string[] }> {
  const resend = getResendClient();
  const from = process.env.REMINDER_EMAIL_FROM ?? "AirCare Reminders <onboarding@resend.dev>";
  let sent = 0;
  const failed: string[] = [];
  for (const admin of admins) {
    const { error } = await resend.emails.send({
      from,
      to: admin.email,
      subject,
      html: `<p>Hi${admin.full_name ? ` ${escapeHtml(admin.full_name)}` : ""},</p>${body}`,
    });
    if (error) failed.push(admin.email);
    else sent++;
  }
  return { sent, failed };
}

const KEY_STEPS = `
  <ol>
    <li>Create a new key in the Anthropic Console (Settings → API Keys).</li>
    <li>In Vercel, project settings → Environment Variables, replace <code>ANTHROPIC_API_KEY</code> (Production) with the new key.</li>
    <li>Redeploy the latest production deployment so the new key is picked up.</li>
    <li>If an expiry date is set, update <code>ANTHROPIC_API_KEY_EXPIRES_AT</code> as well.</li>
  </ol>`;

/**
 * Tells the company's admins that the Anthropic API rejected the key, so AI
 * insights are running on the rule-based fallback. Returns whether an email
 * went out; the caller records that on the briefing so the next failure
 * within the cooldown does not email again. Never throws.
 */
export async function notifyAdminsOfApiKeyProblem({
  yachtId,
  reason,
}: {
  yachtId: string;
  reason: string;
}): Promise<boolean> {
  try {
    const supabase = createAdminClient();
    const { data: yacht } = await supabase.from("yachts").select("company_id").eq("id", yachtId).single();
    if (!yacht) return false;

    const { data: companyYachts } = await supabase.from("yachts").select("id").eq("company_id", yacht.company_id);
    const since = new Date(Date.now() - KEY_ALERT_COOLDOWN_HOURS * 3600_000).toISOString();
    const { count } = await supabase
      .from("ai_insights")
      .select("id", { count: "exact", head: true })
      .eq("insight_type", "executive_briefing")
      .eq("source_data_ref->>keyAlertEmailed", "true")
      .in("yacht_id", (companyYachts ?? []).map((y) => y.id))
      .gte("created_at", since);
    if ((count ?? 0) > 0) return false;

    const admins = await getCompanyAdmins(yacht.company_id);
    if (admins.length === 0) return false;

    const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/$/, "");
    const result = await sendToAdmins(
      admins,
      "Action needed: the Anthropic API key for AI insights was rejected",
      `
        <p>The Anthropic API rejected the key used for AI insights, so insights are being produced by the
        rule-based summary instead of Claude. The key has most likely expired or been revoked.</p>
        <p style="color:#6b6b6b;font-size:12px;">Error: ${escapeHtml(reason)}</p>
        <p>To restore Claude insights:</p>
        ${KEY_STEPS}
        ${appUrl ? `<p><a href="${appUrl}/ai-insights">Open AI insights</a></p>` : ""}
        <p style="color:#6b6b6b;font-size:12px;">Automated notice. Sent at most once every ${KEY_ALERT_COOLDOWN_HOURS} hours while the problem lasts.</p>
      `,
    );
    if (result.failed.length > 0) console.error("API key alert email failed for:", result.failed.join(", "));
    return result.sent > 0;
  } catch (err) {
    console.error("API key alert failed:", err);
    return false;
  }
}

/**
 * Weekly check: when ANTHROPIC_API_KEY_EXPIRES_AT (YYYY-MM-DD) is within
 * EXPIRY_WARNING_DAYS, or already past, email every admin a reminder to
 * rotate the key. Does nothing when the variable is unset or invalid.
 */
export async function sendApiKeyExpiryReminders(now = new Date()): Promise<{ sent: number; daysLeft: number | null }> {
  const raw = process.env.ANTHROPIC_API_KEY_EXPIRES_AT?.trim();
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return { sent: 0, daysLeft: null };
  const expiresAt = new Date(`${raw}T23:59:59Z`);
  if (Number.isNaN(expiresAt.getTime())) return { sent: 0, daysLeft: null };

  const daysLeft = Math.ceil((expiresAt.getTime() - now.getTime()) / 86400_000);
  if (daysLeft > EXPIRY_WARNING_DAYS) return { sent: 0, daysLeft };

  const supabase = createAdminClient();
  const { data: admins, error } = await supabase.from("app_users").select("email, full_name").eq("role", "admin");
  if (error) throw new Error(error.message);
  if (!admins || admins.length === 0) return { sent: 0, daysLeft };

  const dateLabel = expiresAt.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const expired = daysLeft <= 0;
  const result = await sendToAdmins(
    admins,
    expired
      ? `The Anthropic API key for AI insights expired on ${dateLabel}`
      : `Reminder: the Anthropic API key for AI insights expires in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`,
    `
      <p>The Anthropic API key used for AI insights ${expired ? "expired" : "expires"} on <strong>${dateLabel}</strong>.
      ${expired ? "Until it is replaced, insights use the rule-based summary instead of Claude." : "Replace it before then to keep Claude insights running."}</p>
      ${KEY_STEPS}
    `,
  );
  return { sent: result.sent, daysLeft };
}
