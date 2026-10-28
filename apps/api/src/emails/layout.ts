import { env } from '../config/env';

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface EmailButton {
  label: string;
  url: string;
  variant?: 'primary' | 'secondary' | 'danger';
}

export interface EmailContent {
  /** Hidden inbox preview line. */
  preheader: string;
  heading: string;
  /** Paragraphs of plain text (escaped). */
  paragraphs: string[];
  /** Label/value rows shown in a details card (escaped). */
  details?: [string, string][];
  buttons?: EmailButton[];
  footnote?: string;
}

const BUTTON_COLORS: Record<NonNullable<EmailButton['variant']>, { bg: string; fg: string }> = {
  primary: { bg: '#0F766E', fg: '#FFFFFF' },
  secondary: { bg: '#E2E8F0', fg: '#0F172A' },
  danger: { bg: '#B91C1C', fg: '#FFFFFF' },
};

/** Where applyNotice() inserts a system notice; invisible when unused. */
export const NOTICE_MARKER = '<!--rx:notice-->';

/**
 * Single-column, table-based layout that renders in Outlook, Gmail and mobile
 * clients. Every style is inline. Buttons are "bulletproof" (a coloured table
 * cell wrapping a padded link, so the whole block is tappable) and full-width,
 * 48px tall: above the 44x44px minimum touch target.
 */
export function renderEmail(content: EmailContent): { html: string; text: string } {
  const details = content.details?.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F1F5F9;border-radius:12px;margin:16px 0;">
        ${content.details
          .map(
            ([label, value]) => `<tr>
          <td style="padding:10px 16px 0;font:600 12px/16px TH Sarabun New, TH SarabunPSK,sans-serif;color:#64748B;text-transform:uppercase;letter-spacing:.04em;">${escapeHtml(label)}</td>
        </tr><tr>
          <td style="padding:2px 16px 10px;font:16px/22px TH Sarabun New, TH SarabunPSK,sans-serif;color:#0F172A;">${escapeHtml(value)}</td>
        </tr>`,
          )
          .join('')}
      </table>`
    : '';

  const buttons = (content.buttons ?? [])
    .map((button) => {
      const colors = BUTTON_COLORS[button.variant ?? 'primary'];
      return `<tr><td style="padding:6px 0;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
          <td align="center" bgcolor="${colors.bg}" style="background:${colors.bg};border-radius:12px;">
            <a href="${escapeHtml(button.url)}" style="display:block;box-sizing:border-box;min-height:48px;padding:14px 20px;mso-padding-alt:14px 20px;background:${colors.bg};color:${colors.fg};text-decoration:none;text-align:center;font:700 17px/20px TH Sarabun New, TH SarabunPSK,sans-serif;border-radius:12px;">${escapeHtml(button.label)}</a>
          </td>
        </tr></table>
      </td></tr>`;
    })
    .join('');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escapeHtml(content.heading)}</title>
</head>
<body style="margin:0;padding:0;background:#F8FAFC;">
<span style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(content.preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F8FAFC;">
  <tr><td align="center" style="padding:24px 12px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFFFF;border-radius:16px;">
      <tr><td style="padding:20px 24px 0;font:700 14px/20px TH Sarabun New, TH SarabunPSK,sans-serif;color:#0F766E;">ระบบจัดการเวรปฏิบัติการร้านยา</td></tr>
      ${NOTICE_MARKER}
      <tr><td style="padding:8px 24px 0;font:700 22px/28px TH Sarabun New, TH SarabunPSK,sans-serif;color:#0F172A;">${escapeHtml(content.heading)}</td></tr>
      <tr><td style="padding:0 24px;">
        ${content.paragraphs.map((p) => `<p style="margin:12px 0;font:16px/24px TH Sarabun New, TH SarabunPSK,sans-serif;color:#334155;">${escapeHtml(p)}</p>`).join('')}
        ${details}
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${buttons}</table>
      </td></tr>
      <tr><td style="padding:16px 24px 24px;font:13px/20px TH Sarabun New, TH SarabunPSK,sans-serif;color:#64748B;">
        ${content.footnote ? `${escapeHtml(content.footnote)}<br>` : ''}
        <a href="${escapeHtml(env.APP_BASE_URL)}" style="color:#0F766E;">Open RX Shift Manager</a>
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;

  const text = [
    content.heading,
    '',
    ...content.paragraphs,
    ...(content.details?.length
      ? ['', ...content.details.map(([label, value]) => `${label}: ${value}`)]
      : []),
    ...(content.buttons?.length ? ['', ...content.buttons.map((b) => `${b.label}: ${b.url}`)] : []),
    ...(content.footnote ? ['', content.footnote] : []),
    '',
    env.APP_BASE_URL,
  ].join('\n');

  return { html, text };
}

/**
 * Add a system notice (e.g. "sent on behalf of ...") to an already rendered
 * message: a highlighted row at the top of the HTML and a first paragraph in
 * the plain-text part.
 */
export function applyNotice(
  message: { html: string; text: string },
  notice: string,
): { html: string; text: string } {
  const row = `<tr><td style="padding:12px 24px 0;"><div style="background:#FEF3C7;border-left:4px solid #D97706;border-radius:8px;padding:10px 14px;font:14px/20px TH Sarabun New, TH SarabunPSK,sans-serif;color:#78350F;">${escapeHtml(notice)}</div></td></tr>`;
  return {
    html: message.html.includes(NOTICE_MARKER)
      ? message.html.replace(NOTICE_MARKER, row)
      : message.html.replace(/<body([^>]*)>/, `<body$1><p>${escapeHtml(notice)}</p>`),
    text: `${notice}\n\n${message.text}`,
  };
}
