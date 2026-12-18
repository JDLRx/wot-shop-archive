import nodemailer from "nodemailer";
import { formatChannel, TIER_ROMAN } from "@/lib/normalize";
import { sanitizeHttpUrl } from "@/lib/security";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  headers?: Record<string, string>;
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
    pool: true,
    maxConnections: 3,
    maxMessages: 100,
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
 * Isolated email sender wrapper using SMTP (Nodemailer).
 */
export async function sendEmail(msg: EmailMessage): Promise<void> {
  const from =
    process.env.EMAIL_FROM ||
    `WoTAlerts <${process.env.SMTP_USER ?? "noreply@localhost"}>`;

  if (!isEmailConfigured()) {
    console.warn(
      `[email] SMTP not configured. Would send "${msg.subject}" to ${msg.to}`
    );
    return;
  }

  const explicitReplyTo = process.env.EMAIL_REPLY_TO?.trim();
  const smtpUser = process.env.SMTP_USER?.trim();
  const replyTo =
    explicitReplyTo || (smtpUser && smtpUser.includes("@") ? smtpUser : undefined);

  const transporter = getTransporter();
  await transporter.sendMail({
    from,
    ...(replyTo ? { replyTo } : {}),
    to: msg.to,
    subject: msg.subject,
    text: msg.text,
    html: msg.html,
    headers: msg.headers,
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
    subject: `Confirm your Tier ${tierLabel} ${params.tankName} alert on WoTAlerts`,
    headers: {
      "List-Unsubscribe": `<${unsubUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      "Auto-Submitted": "auto-generated",
    },
    text: [
      `Hi,`,
      "",
      `You requested an email alert on WoTAlerts for Tier ${tierLabel} ${params.tankName} (World of Tanks EU).`,
      "",
      `Confirm your alert here:`,
      verifyUrl,
      "",
      `Once confirmed, you will receive an email when ${params.tankName} appears in the EU shop or in-game offers.`,
      "",
      `If you did not request this, you can ignore this message or cancel it here:`,
      unsubUrl,
      "",
      `— WoTAlerts (${baseUrl})`,
    ].join("\n"),
    html: `
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#171717;background:#ffffff;line-height:1.6;">
        <p style="margin:0 0 16px;font-size:13px;font-weight:600;color:#525252;letter-spacing:0.02em;">WoTAlerts &middot; World of Tanks EU</p>
        <h1 style="margin:0 0 12px;font-size:20px;font-weight:700;color:#0a0a0a;">Confirm your alert for Tier ${escapeHtml(tierLabel)} ${escapeHtml(params.tankName)}</h1>
        <p style="margin:0 0 16px;font-size:15px;color:#262626;">
          You asked to be notified when <strong>Tier ${escapeHtml(tierLabel)} ${escapeHtml(params.tankName)}</strong> goes on sale on the World of Tanks EU server.
        </p>
        <p style="margin:20px 0;">
          <a href="${verifyUrl}" style="display:inline-block;padding:10px 18px;background:#171717;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;border-radius:6px;">
            Confirm alert subscription
          </a>
        </p>
        <p style="margin:0 0 16px;font-size:13px;color:#525252;word-break:break-all;">
          Or open this link directly:<br />
          <a href="${verifyUrl}" style="color:#171717;">${escapeHtml(verifyUrl)}</a>
        </p>
        <hr style="border:none;border-top:1px solid #e5e5e5;margin:24px 0 16px;" />
        <p style="margin:0;font-size:12px;color:#737373;">
          Didn&apos;t request this? Ignore this email or <a href="${unsubUrl}" style="color:#525252;">cancel the request</a>.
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
  const endStr = params.endsAt
    ? params.endsAt.toUTCString()
    : "Check official offer";
  const offerLink = sanitizeHttpUrl(params.sourceUrl) || baseUrl;

  await sendEmail({
    to: params.to,
    subject: `On sale now: Tier ${tierLabel} ${params.tankName} (WoT EU) — WoTAlerts`,
    headers: {
      "List-Unsubscribe": `<${unsubUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      "Auto-Submitted": "auto-generated",
    },
    text: [
      `Tier ${tierLabel} ${params.tankName} is available on World of Tanks EU.`,
      "",
      `Channel: ${channelLabel}`,
      params.priceLabel ? `Price: ${params.priceLabel}` : "",
      `Starts: ${startStr}`,
      `Ends: ${endStr}`,
      `Details: ${offerLink}`,
      "",
      `Unsubscribe from ${params.tankName} alerts:`,
      unsubUrl,
      "",
      `— WoTAlerts (${baseUrl})`,
    ]
      .filter(Boolean)
      .join("\n"),
    html: `
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#171717;background:#ffffff;line-height:1.6;">
        <p style="margin:0 0 12px;font-size:13px;font-weight:600;color:#525252;letter-spacing:0.02em;">WoTAlerts &middot; World of Tanks EU</p>
        <h1 style="margin:0 0 12px;font-size:20px;font-weight:700;color:#0a0a0a;">Tier ${escapeHtml(tierLabel)} ${escapeHtml(params.tankName)} is on sale</h1>
        <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px;border-top:1px solid #e5e5e5;">
          <tr style="border-bottom:1px solid #f0f0f0;"><td style="padding:8px 0;color:#525252;">Channel</td><td style="padding:8px 0;font-weight:600;color:#171717;">${escapeHtml(channelLabel)}</td></tr>
          ${
            params.priceLabel
              ? `<tr style="border-bottom:1px solid #f0f0f0;"><td style="padding:8px 0;color:#525252;">Price</td><td style="padding:8px 0;font-weight:700;color:#171717;">${escapeHtml(params.priceLabel)}</td></tr>`
              : ""
          }
          <tr style="border-bottom:1px solid #f0f0f0;"><td style="padding:8px 0;color:#525252;">Starts (UTC)</td><td style="padding:8px 0;color:#171717;">${escapeHtml(startStr)}</td></tr>
          <tr style="border-bottom:1px solid #f0f0f0;"><td style="padding:8px 0;color:#525252;">Ends (UTC)</td><td style="padding:8px 0;color:#171717;">${escapeHtml(endStr)}</td></tr>
        </table>
        <p style="margin:20px 0;">
          <a href="${offerLink}" style="display:inline-block;padding:10px 18px;background:#171717;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;border-radius:6px;">
            View official offer
          </a>
        </p>
        <p style="margin:0 0 16px;font-size:13px;color:#525252;word-break:break-all;">
          Offer link: <a href="${offerLink}" style="color:#171717;">${escapeHtml(offerLink)}</a>
        </p>
        <hr style="border:none;border-top:1px solid #e5e5e5;margin:24px 0 16px;" />
        <p style="margin:0;font-size:12px;color:#737373;">
          You subscribed to WoTAlerts for ${escapeHtml(params.tankName)}.
          <a href="${unsubUrl}" style="color:#525252;">Unsubscribe with one click</a>.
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
