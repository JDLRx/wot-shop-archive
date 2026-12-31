import { sanitizeNotificationError } from "@/lib/notification-error";
import nodemailer from "nodemailer";
import {
  formatChannel,
  formatNation,
  formatTankType,
  TIER_ROMAN,
} from "@/lib/normalize";
import { sanitizeHttpUrl } from "@/lib/security";
import { getHostedTankImageUrl } from "@/lib/tank-images";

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
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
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
      "[email] SMTP not configured. Skipping delivery:",
      sanitizeNotificationError(msg.subject)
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
  tankNation?: string | null;
  tankType?: string | null;
  tankId: number;
  tankBigIcon?: string | null;
  verifyToken: string;
  unsubscribeToken: string;
}): Promise<void> {
  const baseUrl = getAppUrl();
  const verifyUrl = `${baseUrl}/api/confirm?token=${encodeURIComponent(params.verifyToken)}`;
  const unsubUrl = `${baseUrl}/api/unsubscribe?token=${encodeURIComponent(params.unsubscribeToken)}`;
  const tierLabel = TIER_ROMAN[params.tankTier] ?? String(params.tankTier);
  const logoUrl = `${baseUrl}/favicon-96x96.png`;
  const tankIconUrl = getHostedTankImageUrl(baseUrl, params.tankId, params.tankBigIcon);
  const metaParts = [
    `Tier ${tierLabel}`,
    params.tankNation ? formatNation(params.tankNation) : null,
    params.tankType ? formatTankType(params.tankType) : null,
  ].filter(Boolean);
  const metaLine = metaParts.join(" &middot; ");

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
      `Once confirmed, WoTAlerts checks official World of Tanks EU offers every 2 hours, emails you automatically when ${params.tankName} returns, and sends a reminder 24 hours before the sale ends.`,
      "",
      `If you did not request this, you can ignore this message or cancel it here:`,
      unsubUrl,
      "",
      `— WoTAlerts (${baseUrl})`,
    ].join("\n"),
    html: `
      <div style="margin:0;padding:24px 12px;background:#0d0e11;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
        <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="max-width:540px;margin:0 auto;background:#16181d;border:1px solid #272a33;border-radius:14px;overflow:hidden;">
          <tr>
            <td style="padding:20px 24px 16px;border-bottom:1px solid #242730;">
              <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
                <tr>
                  <td valign="middle">
                    <table cellpadding="0" cellspacing="0" role="presentation">
                      <tr>
                        <td style="padding-right:10px;">
                          <img src="${logoUrl}" alt="WoTAlerts" width="32" height="32" style="display:block;width:32px;height:32px;border-radius:8px;" />
                        </td>
                        <td>
                          <div style="font-size:16px;font-weight:700;color:#f4f4f5;line-height:1.15;">WoTAlerts</div>
                          <div style="font-size:11px;color:#8b8f9c;margin-top:2px;">World of Tanks EU</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" valign="middle">
                    <span style="display:inline-block;background:#132c24;color:#34d399;border:1px solid #1d5c45;font-size:10px;font-weight:700;letter-spacing:0.06em;padding:3px 9px;border-radius:999px;">ALERT VERIFICATION</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;">
              <h1 style="margin:0 0 8px;font-size:21px;font-weight:700;color:#ffffff;letter-spacing:-0.01em;line-height:1.3;">
                Confirm your ${escapeHtml(params.tankName)} alert
              </h1>
              <p style="margin:0 0 18px;font-size:14px;color:#a1a1aa;line-height:1.6;">
                Click below to confirm. We check official World of Tanks EU offers every 2 hours, notify you automatically when this tank returns, and send a reminder 24 hours before the sale ends.
              </p>
              <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background:#1e2028;border:1px solid #2e323d;border-radius:10px;margin:0 0 22px;">
                <tr>
                  <td style="padding:14px 16px;">
                    <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
                      <tr>
                        ${
                          tankIconUrl
                            ? `<td width="104" valign="middle" style="padding-right:14px;">
                                 <div style="background:#13151a;border:1px solid #2a2e38;border-radius:8px;padding:6px;text-align:center;">
                                   <img src="${tankIconUrl}" alt="${escapeHtml(params.tankName)}" width="90" height="56" style="display:block;width:90px;height:56px;object-fit:contain;margin:0 auto;" />
                                 </div>
                               </td>`
                            : ""
                        }
                        <td valign="middle">
                          <div style="font-size:16px;font-weight:700;color:#ffffff;line-height:1.3;">${escapeHtml(params.tankName)}</div>
                          <div style="font-size:12px;color:#9ca3af;margin-top:3px;">${metaLine}</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
              <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
                <tr>
                  <td>
                    <a href="${verifyUrl}" style="display:inline-block;padding:12px 24px;background:#10b981;color:#052e16;text-decoration:none;font-size:14px;font-weight:700;border-radius:8px;">
                      Confirm Alert Subscription &rarr;
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:18px 0 0;font-size:11px;color:#71717a;line-height:1.5;word-break:break-all;">
                Button not working? Open this link directly:<br />
                <a href="${verifyUrl}" style="color:#a1a1aa;text-decoration:underline;">${escapeHtml(verifyUrl)}</a>
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:14px 24px;background:#121318;border-top:1px solid #242730;font-size:11px;color:#71717a;line-height:1.5;">
              Didn&apos;t request this? Ignore this email or <a href="${unsubUrl}" style="color:#a1a1aa;text-decoration:underline;">cancel the request</a>.
            </td>
          </tr>
        </table>
      </div>
    `,
  });
}

export interface SaleAlertEmailParams {
  to: string;
  tankName: string;
  tankTier: number;
  tankNation?: string | null;
  tankType?: string | null;
  tankId: number;
  tankBigIcon?: string | null;
  channel: string;
  priceLabel: string | null;
  startsAt: Date;
  endsAt: Date | null;
  sourceUrl: string | null;
  unsubscribeToken: string;
}

export interface SaleEndingSoonEmailParams
  extends Omit<SaleAlertEmailParams, "endsAt"> {
  endsAt: Date;
  now?: Date;
}

function formatEndingSoonRemaining(
  endsAt: Date,
  now = new Date()
): { short: string; long: string } {
  const remainingMs = Math.max(0, endsAt.getTime() - now.getTime());
  const hourMs = 60 * 60 * 1000;
  if (remainingMs < hourMs) {
    return { short: "< 1h", long: "less than 1 hour" };
  }
  const hours = Math.min(24, Math.max(1, Math.round(remainingMs / hourMs)));
  return {
    short: `~${hours}h`,
    long: hours === 1 ? "about 1 hour" : `about ${hours} hours`,
  };
}

function buildSaleEmailLayout(options: {
  params: SaleAlertEmailParams;
  subject: string;
  badgeStyle: string;
  badgeText: string;
  headline: string;
  intro: string;
  priceAccentColor: string;
  ctaStyle: string;
  extraRowsHtml?: string;
  textIntro: string;
  textExtraLines?: string[];
}): EmailMessage {
  const { params } = options;
  const baseUrl = getAppUrl();
  const unsubUrl = `${baseUrl}/api/unsubscribe?token=${encodeURIComponent(params.unsubscribeToken)}`;
  const tierLabel = TIER_ROMAN[params.tankTier] ?? String(params.tankTier);
  const channelLabel = formatChannel(params.channel);
  const logoUrl = `${baseUrl}/favicon-96x96.png`;
  const tankIconUrl = getHostedTankImageUrl(baseUrl, params.tankId, params.tankBigIcon);
  const metaParts = [
    `Tier ${tierLabel}`,
    params.tankNation ? formatNation(params.tankNation) : null,
    params.tankType ? formatTankType(params.tankType) : null,
  ].filter(Boolean);
  const metaLine = metaParts.join(" &middot; ");

  const startStr = params.startsAt.toUTCString();
  const endStr = params.endsAt
    ? params.endsAt.toUTCString()
    : "Check official offer";
  const offerLink = sanitizeHttpUrl(params.sourceUrl) || baseUrl;

  return {
    to: params.to,
    subject: options.subject,
    headers: {
      "List-Unsubscribe": `<${unsubUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      "Auto-Submitted": "auto-generated",
    },
    text: [
      options.textIntro,
      "",
      ...(options.textExtraLines ?? []),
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
      <div style="margin:0;padding:24px 12px;background:#0d0e11;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
        <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="max-width:540px;margin:0 auto;background:#16181d;border:1px solid #272a33;border-radius:14px;overflow:hidden;">
          <tr>
            <td style="padding:20px 24px 16px;border-bottom:1px solid #242730;">
              <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
                <tr>
                  <td valign="middle">
                    <table cellpadding="0" cellspacing="0" role="presentation">
                      <tr>
                        <td style="padding-right:10px;">
                          <img src="${logoUrl}" alt="WoTAlerts" width="32" height="32" style="display:block;width:32px;height:32px;border-radius:8px;" />
                        </td>
                        <td>
                          <div style="font-size:16px;font-weight:700;color:#f4f4f5;line-height:1.15;">WoTAlerts</div>
                          <div style="font-size:11px;color:#8b8f9c;margin-top:2px;">World of Tanks EU</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" valign="middle">
                    <span style="display:inline-block;${options.badgeStyle}font-size:10px;font-weight:700;letter-spacing:0.06em;padding:3px 9px;border-radius:999px;">${options.badgeText}</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;">
              <h1 style="margin:0 0 8px;font-size:21px;font-weight:700;color:#ffffff;letter-spacing:-0.01em;line-height:1.3;">
                ${options.headline}
              </h1>
              <p style="margin:0 0 18px;font-size:14px;color:#a1a1aa;line-height:1.6;">
                ${options.intro}
              </p>
              <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background:#1e2028;border:1px solid #2e323d;border-radius:10px;margin:0 0 18px;">
                <tr>
                  <td style="padding:14px 16px;">
                    <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
                      <tr>
                        ${
                          tankIconUrl
                            ? `<td width="104" valign="middle" style="padding-right:14px;">
                                 <div style="background:#13151a;border:1px solid #2a2e38;border-radius:8px;padding:6px;text-align:center;">
                                   <img src="${tankIconUrl}" alt="${escapeHtml(params.tankName)}" width="90" height="56" style="display:block;width:90px;height:56px;object-fit:contain;margin:0 auto;" />
                                 </div>
                               </td>`
                            : ""
                        }
                        <td valign="middle">
                          <div style="font-size:16px;font-weight:700;color:#ffffff;line-height:1.3;">${escapeHtml(params.tankName)}</div>
                          <div style="font-size:12px;color:#9ca3af;margin-top:2px;">${metaLine}</div>
                          ${
                            params.priceLabel
                              ? `<div style="font-size:14px;font-weight:700;color:${options.priceAccentColor};margin-top:6px;">${escapeHtml(params.priceLabel)} <span style="font-size:11px;font-weight:500;color:#9ca3af;">&middot; ${escapeHtml(channelLabel)}</span></div>`
                              : `<div style="font-size:12px;font-weight:600;color:${options.priceAccentColor};margin-top:6px;">${escapeHtml(channelLabel)}</div>`
                          }
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
              <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:0 0 22px;border-top:1px solid #242730;font-size:13px;">
                ${options.extraRowsHtml ?? ""}
                <tr>
                  <td style="padding:8px 0;border-bottom:1px solid #20232b;color:#8b8f9c;">Channel</td>
                  <td align="right" style="padding:8px 0;border-bottom:1px solid #20232b;font-weight:600;color:#f4f4f5;">${escapeHtml(channelLabel)}</td>
                </tr>
                <tr>
                  <td style="padding:8px 0;border-bottom:1px solid #20232b;color:#8b8f9c;">Starts (UTC)</td>
                  <td align="right" style="padding:8px 0;border-bottom:1px solid #20232b;color:#d4d4d8;">${escapeHtml(startStr)}</td>
                </tr>
                <tr>
                  <td style="padding:8px 0;border-bottom:1px solid #20232b;color:#8b8f9c;">Ends (UTC)</td>
                  <td align="right" style="padding:8px 0;border-bottom:1px solid #20232b;color:#d4d4d8;">${escapeHtml(endStr)}</td>
                </tr>
              </table>
              <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
                <tr>
                  <td>
                    <a href="${offerLink}" style="display:inline-block;padding:12px 24px;${options.ctaStyle}text-decoration:none;font-size:14px;font-weight:700;border-radius:8px;">
                      View Official Offer &rarr;
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:18px 0 0;font-size:11px;color:#71717a;line-height:1.5;word-break:break-all;">
                Official link: <a href="${offerLink}" style="color:#a1a1aa;text-decoration:underline;">${escapeHtml(offerLink)}</a>
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:14px 24px;background:#121318;border-top:1px solid #242730;font-size:11px;color:#71717a;line-height:1.5;">
              WoTAlerts (${escapeHtml(baseUrl.replace(/^https?:\/\//, ""))}) &middot; Subscribed for ${escapeHtml(params.tankName)} &middot; <a href="${unsubUrl}" style="color:#a1a1aa;text-decoration:underline;">One-click unsubscribe</a>
            </td>
          </tr>
        </table>
      </div>
    `,
  };
}

export async function sendSaleAlertEmail(
  params: SaleAlertEmailParams
): Promise<void> {
  const tierLabel = TIER_ROMAN[params.tankTier] ?? String(params.tankTier);
  const isLootBoxes = params.channel === "loot_boxes";

  const subject = isLootBoxes
    ? `In Loot Boxes now: Tier ${tierLabel} ${params.tankName} (WoT EU) — WoTAlerts`
    : `On sale now: Tier ${tierLabel} ${params.tankName} (WoT EU) — WoTAlerts`;

  const badgeStyle = isLootBoxes
    ? "background:#2b1630;color:#e879f9;border:1px solid #6b21a8;"
    : "background:#132c24;color:#34d399;border:1px solid #1d5c45;";
  const badgeText = isLootBoxes ? "&#9679; IN LOOT BOXES" : "&#9679; ON SALE NOW";
  const headline = isLootBoxes
    ? `${escapeHtml(params.tankName)} is in Loot Boxes`
    : `${escapeHtml(params.tankName)} is back in the shop`;

  await sendEmail(
    buildSaleEmailLayout({
      params,
      subject,
      badgeStyle,
      badgeText,
      headline,
      intro: "Your watched vehicle was just spotted on World of Tanks EU.",
      priceAccentColor: "#34d399",
      ctaStyle: "background:#10b981;color:#052e16;",
      textIntro: `Tier ${tierLabel} ${params.tankName} is available on World of Tanks EU.`,
    })
  );
}

export async function sendSaleEndingSoonEmail(
  params: SaleEndingSoonEmailParams
): Promise<void> {
  const tierLabel = TIER_ROMAN[params.tankTier] ?? String(params.tankTier);
  const isLootBoxes = params.channel === "loot_boxes";
  const remaining = formatEndingSoonRemaining(params.endsAt, params.now);

  const subject = isLootBoxes
    ? `Loot Boxes ending soon: Tier ${tierLabel} ${params.tankName} (${remaining.short} left, WoT EU) — WoTAlerts`
    : `Ending soon: Tier ${tierLabel} ${params.tankName} (${remaining.short} left, WoT EU) — WoTAlerts`;

  const badgeStyle = "background:#2f2110;color:#fbbf24;border:1px solid #92400e;";
  const badgeText = "&#9679; ENDING SOON";
  const headline = isLootBoxes
    ? `Last chance: ${escapeHtml(params.tankName)} Loot Boxes end soon`
    : `Last chance: ${escapeHtml(params.tankName)} leaves the shop soon`;

  const extraRowsHtml = `
                <tr>
                  <td style="padding:8px 0;border-bottom:1px solid #20232b;color:#8b8f9c;">Time Left</td>
                  <td align="right" style="padding:8px 0;border-bottom:1px solid #20232b;font-weight:700;color:#fbbf24;">${escapeHtml(remaining.long)}</td>
                </tr>`;

  await sendEmail(
    buildSaleEmailLayout({
      params,
      subject,
      badgeStyle,
      badgeText,
      headline,
      intro: `Heads up — your watched vehicle&apos;s World of Tanks EU offer ends in <strong style="color:#ffffff;">${escapeHtml(remaining.long)}</strong>.`,
      priceAccentColor: "#fbbf24",
      ctaStyle: "background:#f59e0b;color:#1c1917;",
      extraRowsHtml,
      textIntro: `Reminder: Tier ${tierLabel} ${params.tankName} leaves World of Tanks EU in ${remaining.long}.`,
      textExtraLines: [`Time left: ${remaining.long}`],
    })
  );
}

export async function sendManageAlertsEmail(params: {
  to: string;
  activeCount: number;
  manageToken: string;
  unsubscribeAllToken: string;
}): Promise<void> {
  const baseUrl = getAppUrl();
  const manageUrl = `${baseUrl}/api/alerts/magic?action=manage&token=${encodeURIComponent(params.manageToken)}`;
  const unsubAllUrl = `${baseUrl}/api/alerts/magic?action=unsubscribe_all&token=${encodeURIComponent(params.unsubscribeAllToken)}`;
  const logoUrl = `${baseUrl}/favicon-96x96.png`;
  const plural = params.activeCount === 1 ? "tank" : "tanks";

  await sendEmail({
    to: params.to,
    subject: "Manage or unsubscribe your WoTAlerts notifications",
    headers: {
      "List-Unsubscribe": `<${unsubAllUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      "Auto-Submitted": "auto-generated",
    },
    text: [
      `Hi,`,
      "",
      `You requested access to manage your World of Tanks EU sale alerts on WoTAlerts (${params.activeCount} active ${plural}).`,
      "",
      `Open your Alert Manager (lets you remove individual tanks or unlock 1-click alerts on this device):`,
      manageUrl,
      "",
      `Or unsubscribe from ALL tanks immediately in one click:`,
      unsubAllUrl,
      "",
      `These links expire in 24 hours. If you did not request this, you can safely ignore this email.`,
      "",
      `— WoTAlerts (${baseUrl})`,
    ].join("\n"),
    html: `
      <div style="margin:0;padding:24px 12px;background:#0d0e11;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
        <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="max-width:540px;margin:0 auto;background:#16181d;border:1px solid #272a33;border-radius:14px;overflow:hidden;">
          <tr>
            <td style="padding:20px 24px 16px;border-bottom:1px solid #242730;">
              <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
                <tr>
                  <td valign="middle">
                    <table cellpadding="0" cellspacing="0" role="presentation">
                      <tr>
                        <td style="padding-right:10px;">
                          <img src="${logoUrl}" alt="WoTAlerts" width="32" height="32" style="display:block;width:32px;height:32px;border-radius:8px;" />
                        </td>
                        <td>
                          <div style="font-size:16px;font-weight:700;color:#f4f4f5;line-height:1.15;">WoTAlerts</div>
                          <div style="font-size:11px;color:#8b8f9c;margin-top:2px;">World of Tanks EU</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" valign="middle">
                    <span style="display:inline-block;background:#132c24;color:#34d399;border:1px solid #1d5c45;font-size:10px;font-weight:700;letter-spacing:0.06em;padding:3px 9px;border-radius:999px;">MANAGE ALERTS</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;">
              <h1 style="margin:0 0 8px;font-size:21px;font-weight:700;color:#ffffff;letter-spacing:-0.01em;line-height:1.3;">
                Manage your tank alerts
              </h1>
              <p style="margin:0 0 18px;font-size:14px;color:#a1a1aa;line-height:1.6;">
                You currently have <strong style="color:#ffffff;">${params.activeCount} active ${plural}</strong> subscribed for <strong style="color:#ffffff;">${escapeHtml(params.to)}</strong>. Use the link below to view and remove individual alerts — or unsubscribe from everything in one click.
              </p>
              <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:0 0 14px;">
                <tr>
                  <td>
                    <a href="${manageUrl}" style="display:inline-block;padding:12px 24px;background:#10b981;color:#052e16;text-decoration:none;font-size:14px;font-weight:700;border-radius:8px;">
                      Open My Alerts &rarr;
                    </a>
                  </td>
                </tr>
              </table>
              <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background:#1e2028;border:1px solid #3b2227;border-radius:10px;margin:18px 0 0;">
                <tr>
                  <td style="padding:14px 16px;">
                    <div style="font-size:13px;font-weight:600;color:#fca5a5;margin-bottom:4px;">Want to stop all WoTAlerts emails?</div>
                    <div style="font-size:12px;color:#a1a1aa;line-height:1.5;margin-bottom:10px;">
                      Click below to immediately unsubscribe <strong>${escapeHtml(params.to)}</strong> from all ${params.activeCount} ${plural}.
                    </div>
                    <a href="${unsubAllUrl}" style="display:inline-block;padding:8px 16px;background:#7f1d1d;color:#fee2e2;border:1px solid #991b1b;text-decoration:none;font-size:12px;font-weight:700;border-radius:6px;">
                      Unsubscribe From All Tanks
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:18px 0 0;font-size:11px;color:#71717a;line-height:1.5;">
                These links are valid for 24 hours.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:14px 24px;background:#121318;border-top:1px solid #242730;font-size:11px;color:#71717a;line-height:1.5;">
              Didn&apos;t request this? You can safely ignore this email — your alerts will remain unchanged.
            </td>
          </tr>
        </table>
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
