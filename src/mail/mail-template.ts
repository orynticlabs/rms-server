/**
 * Single global HTML shell every transactional email in this app renders through — adapted from
 * ../orynticlabs-web/orycms/email/email.template.ts's `renderOryCMSEmail()` (same colors, same
 * card/accent-stripe structure), which the catalog (via its own orycms-mail.ts)
 * and OryCMS already share. This app had never been wired into that shared sender, so its one
 * email (password reset) was sending ad-hoc inline HTML instead — this file closes that gap.
 * Add a new transactional email with one `renderOrynticLabsEmail()` call, never a one-off template.
 *
 * Header uses the real Oryntic Labs logo (`public/orynticlabs-logo.png` — byte-identical to
 * ../../catalog/public/logo.png) full-width on a white banner, not a text/icon lockup: the real
 * logo file is dark-colored (built for light surfaces, inverted via CSS on dark ones elsewhere in
 * the product family), so it needs a light background here rather than the OryCMS template's
 * black header bar. Requires `NEXT_PUBLIC_APP_URL` to be set to an absolute origin the recipient's
 * mail client can reach; falls back to a plain text wordmark otherwise.
 *
 * Light theme deliberately, not the dark admin UI: transactional email is read in inboxes with
 * images-off-by-default and dark-mode auto-inversion quirks, and a plain white card with black
 * text is the most reliable rendering across Gmail/Outlook/Apple Mail.
 */

const BRAND_ORANGE = "#FF5500";
const WHITE = "#FFFFFF";
const PAGE_BG = "#F4F4F5";
const BORDER = "#E4E4E7";
const TEXT = "#18181B";
const MUTED = "#71717A";

export interface OrynticLabsEmailTemplateOptions {
  /** Short heading shown above the body copy, e.g. "Reset your password". */
  heading: string;
  /** Body paragraph(s), plain text — one <p> per array entry. */
  paragraphs: string[];
  /** Primary call-to-action button. Omit for emails with nothing to click (e.g. a one-time code) — pass `code` instead. */
  cta?: { label: string; url: string };
  /** A one-time code to show as a large, monospaced block (e.g. a 6-digit verification code). */
  code?: string;
  /** Small print under the button/code, e.g. an expiry notice. */
  footnote?: string;
}

/**
 * The real Oryntic Labs logo file — same asset as `../../catalog/public/logo.png` (confirmed
 * byte-identical, sha256 90ee863a…), copied into this app's own `public/` so it's served from
 * this app's own origin rather than reaching across to another product at send time.
 */
function getOrynticLabsLogoUrl(): string | null {
  const origin = process.env.NEXT_PUBLIC_APP_URL;
  if (!origin) return null;
  return `${origin.replace(/\/$/, "")}/orynticlabs-logo.png`;
}

/** Full-width logo banner — falls back to a plain text wordmark if NEXT_PUBLIC_APP_URL isn't set. */
function orynticLabsLogoBannerHtml(): string {
  const logoUrl = getOrynticLabsLogoUrl();
  if (!logoUrl) {
    return `<span style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-weight:800;font-size:22px;letter-spacing:-0.02em;color:${TEXT};">OrynticLabs</span>`;
  }
  return `<img src="${escapeAttr(logoUrl)}" alt="Oryntic Labs" width="220" style="display:block;width:220px;max-width:70%;height:auto;margin:0 auto;" />`;
}

export function renderOrynticLabsEmail({
  heading,
  paragraphs,
  cta,
  code,
  footnote,
}: OrynticLabsEmailTemplateOptions): string {
  const paragraphsHtml = paragraphs
    .map((p) => `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:${TEXT};">${escapeHtml(p)}</p>`)
    .join("");

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light" />
    <meta name="supported-color-schemes" content="light" />
    <title>${escapeHtml(heading)}</title>
  </head>
  <body style="margin:0;padding:0;background:${PAGE_BG};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAGE_BG};padding:40px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="width:100%;max-width:480px;">
            <tr>
              <td style="background:${WHITE};border:1px solid ${BORDER};border-bottom:none;border-radius:12px 12px 0 0;padding:36px 0;" align="center">
                ${orynticLabsLogoBannerHtml()}
              </td>
            </tr>
            <tr>
              <td style="height:3px;line-height:3px;font-size:0;background:${BRAND_ORANGE};">&nbsp;</td>
            </tr>
            <tr>
              <td style="background:${WHITE};border:1px solid ${BORDER};border-top:none;border-radius:0 0 12px 12px;padding:32px 32px 28px;">
                <h1 style="margin:0 0 16px;font-size:20px;line-height:1.3;color:${TEXT};font-weight:700;">${escapeHtml(heading)}</h1>
                ${paragraphsHtml}
                ${
                  code
                    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 4px;"><tr><td style="border-radius:8px;background:${PAGE_BG};border:1px solid ${BORDER};padding:16px 28px;"><span style="font-family:'SF Mono',Consolas,Menlo,monospace;font-size:28px;font-weight:700;letter-spacing:6px;color:${TEXT};">${escapeHtml(code)}</span></td></tr></table>`
                    : ""
                }
                ${
                  cta
                    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 4px;">
                  <tr>
                    <td style="border-radius:8px;background:${BRAND_ORANGE};">
                      <a href="${escapeAttr(cta.url)}" style="display:inline-block;padding:12px 24px;font-size:15px;font-weight:600;color:${WHITE};text-decoration:none;border-radius:8px;">
                        ${escapeHtml(cta.label)}
                      </a>
                    </td>
                  </tr>
                </table>`
                    : ""
                }
                ${footnote ? `<p style="margin:20px 0 0;font-size:13px;line-height:1.5;color:${MUTED};">${escapeHtml(footnote)}</p>` : ""}
                ${
                  cta
                    ? `<p style="margin:20px 0 0;font-size:12px;line-height:1.5;color:${MUTED};word-break:break-all;">
                  Or paste this link into your browser:<br />
                  <a href="${escapeAttr(cta.url)}" style="color:${BRAND_ORANGE};">${escapeHtml(cta.url)}</a>
                </p>`
                    : ""
                }
              </td>
            </tr>
            <tr>
              <td style="padding:24px 8px 0;" align="center">
                <p style="margin:0;font-size:12px;color:${MUTED};">
                  Oryntic Labs Private Limited · This is an automated message from Restaurant &amp; Café OS.<br />
                  Need help? <a href="mailto:support@orynticlabs.com" style="color:${MUTED};">support@orynticlabs.com</a>
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(value: string): string {
  return escapeHtml(value).replace(/'/g, "&#39;");
}
