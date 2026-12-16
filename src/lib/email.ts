import nodemailer from "nodemailer";
import { formatChannel, TIER_ROMAN } from "@/lib/normalize";
import { sanitizeHttpUrl } from "@/lib/security";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

let cachedTransporter: nodemailer.Transporter | null = null;

export function isEmailConfigured(): boolean {
  return Boolean(process.env.SMTP_USER && process.env.SMTP_PASS);
}

function getTransporter(): nodemailer.Transporter {
  if (cachedTransporter) return cachedTransporter;

  const host = process.env.SMTP_HOST || "smtp.gmail.com";
  const port = Number(process.env.SMTP_PORT || "465");
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (!user || !pass) {
    throw new Error(
      "SMTP_USER and SMTP_PASS are not set. Add your Gmail address and App Password to .env.local."
    );
  }

  cachedTransporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
  });

  return cachedTransporter;
}

export function getAppUrl(): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "") ||
    "http://localhost:3000"
  );
}

/**
 * Isolated email sender wrapper. Uses Gmail SMTP (Nodemailer) for €0 without
 * a custom domain; swap this function body to Resend/Brevo if you add a domain later.
 */
export async function sendEmail(msg: EmailMessage): Promise<void> {
  const from =
    process.env.EMAIL_FROM ||
    `WoT EU Tank Tracker <${process.env.SMTP_USER ?? "noreply@localhost"}>`;

  if (!isEmailConfigured()) {
    console.warn(
      `[email] SMTP not configured. Would send "${msg.subject}" to ${msg.to}`
    );
    return;
  }

  const transporter = getTransporter();
  await transporter.sendMail({
    from,
    to: msg.to,
    subject: msg.subject,
    text: msg.text,
    html: msg.html,
  });
}

export async function sendVerificationEmail(params: {
  to: string;
  tankName: string;
  tankTier: number;
  verifyToken: string;
  unsubscribeToken: string;
}): Promise<void> {
  const baseUrl = getAppUrl();
  const verifyUrl = `${baseUrl}/api/confirm?token=${encodeURIComponent(params.verifyToken)}`;
  const unsubUrl = `${baseUrl}/api/unsubscribe?token=${encodeURIComponent(params.unsubscribeToken)}`;
  const tierLabel = TIER_ROMAN[params.tankTier] ?? String(params.tankTier);

  await sendEmail({
    to: params.to,
    subject: `Confirm alert for Tier ${tierLabel} ${params.tankName} — WoT EU Tank Tracker`,
    text: [
      `Confirm your World of Tanks EU sale alert for Tier ${tierLabel} ${params.tankName}.`,
      "",
      `Click to activate notifications: ${verifyUrl}`,
      "",
      `If you didn't request this, ignore this email or cancel here: ${unsubUrl}`,
    ].join("\n"),
    html: `
      <div style="font-family:system-ui,-apple-system,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#0f172a;color:#e2e8f0;border-radius:12px;">
        <h2 style="margin:0 0 12px;color:#f59e0b;">Confirm your WoT EU Tank Alert</h2>
        <p style="margin:0 0 16px;line-height:1.5;">
          You asked to be notified when <strong>Tier ${escapeHtml(tierLabel)} ${escapeHtml(params.tankName)}</strong> goes on sale on the EU server.
        </p>
        <p style="margin:24px 0;">
          <a href="${verifyUrl}" style="display:inline-block;padding:12px 20px;background:#f59e0b;color:#0f172a;text-decoration:none;font-weight:700;border-radius:8px;">
            Confirm Alert Subscription
          </a>
        </p>
        <p style="font-size:12px;color:#94a3b8;margin-top:24px;">
          Didn't request this? You can ignore this email or <a href="${unsubUrl}" style="color:#94a3b8;">cancel it here</a>.
        </p>
      </div>
    `,
  });
}

export async function sendSaleAlertEmail(params: {
  to: string;
  tankName: string;
  tankTier: number;
  channel: string;
  priceLabel: string | null;
  startsAt: Date;
  endsAt: Date | null;
  sourceUrl: string | null;
  unsubscribeToken: string;
}): Promise<void> {
  const baseUrl = getAppUrl();
  const unsubUrl = `${baseUrl}/api/unsubscribe?token=${encodeURIComponent(params.unsubscribeToken)}`;
  const tierLabel = TIER_ROMAN[params.tankTier] ?? String(params.tankTier);
  const channelLabel = formatChannel(params.channel);
  const startStr = params.startsAt.toUTCString();
  const endStr = params.endsAt ? params.endsAt.toUTCString() : "Check official offer";
  const offerLink = sanitizeHttpUrl(params.sourceUrl) || baseUrl;

  await sendEmail({
    to: params.to,
    subject: `ON SALE NOW: Tier ${tierLabel} ${params.tankName} (WoT EU)`,
    text: [
      `Tier ${tierLabel} ${params.tankName} is available on World of Tanks EU!`,
      "",
      `Channel: ${channelLabel}`,
      params.priceLabel ? `Price: ${params.priceLabel}` : "",
      `Starts: ${startStr}`,
      `Ends: ${endStr}`,
      `Details: ${offerLink}`,
      "",
      `Unsubscribe from ${params.tankName} alerts: ${unsubUrl}`,
    ]
      .filter(Boolean)
      .join("\n"),
    html: `
      <div style="font-family:system-ui,-apple-system,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#0f172a;color:#e2e8f0;border-radius:12px;">
        <div style="display:inline-block;padding:4px 10px;background:#16a34a;color:#ffffff;font-size:12px;font-weight:700;border-radius:999px;margin-bottom:12px;">
          TANK ON SALE (EU)
        </div>
        <h2 style="margin:0 0 12px;color:#f8fafc;">Tier ${escapeHtml(tierLabel)} ${escapeHtml(params.tankName)}</h2>
        <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px;">
          <tr><td style="padding:6px 0;color:#94a3b8;">Channel</td><td style="padding:6px 0;font-weight:600;">${escapeHtml(channelLabel)}</td></tr>
          ${
            params.priceLabel
              ? `<tr><td style="padding:6px 0;color:#94a3b8;">Price</td><td style="padding:6px 0;font-weight:600;color:#f59e0b;">${escapeHtml(params.priceLabel)}</td></tr>`
              : ""
          }
          <tr><td style="padding:6px 0;color:#94a3b8;">Starts (UTC)</td><td style="padding:6px 0;">${escapeHtml(startStr)}</td></tr>
          <tr><td style="padding:6px 0;color:#94a3b8;">Ends (UTC)</td><td style="padding:6px 0;">${escapeHtml(endStr)}</td></tr>
        </table>
        <p style="margin:24px 0;">
          <a href="${offerLink}" style="display:inline-block;padding:12px 20px;background:#f59e0b;color:#0f172a;text-decoration:none;font-weight:700;border-radius:8px;">
            View Official Offer
          </a>
        </p>
        <p style="font-size:12px;color:#94a3b8;margin-top:24px;">
          You subscribed to alerts for ${escapeHtml(params.tankName)}.
          <a href="${unsubUrl}" style="color:#94a3b8;">Unsubscribe with one click</a>.
        </p>
      </div>
    `,
  });
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
