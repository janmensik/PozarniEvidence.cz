import nodemailer from 'nodemailer';
import type { StationAssignableRole } from '../types.ts';
import { getRoleLabel } from '../utils.ts';

export interface InvitationEmailParams {
  toEmail: string;
  stationName: string;
  inviterName: string;
  role: StationAssignableRole;
  inviteUrl: string;
}

export interface InvitationEmailResult {
  sent: boolean;
  reason?: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildInvitationMailtoUrl(params: InvitationEmailParams): string {
  const roleLabel = getRoleLabel(params.role);
  const subject = `Pozvánka do jednotky ${params.stationName} – PožárníEvidence`;
  const body = [
    `Dobrý den,`,
    ``,
    `${params.inviterName} Vás pozval(a) do jednotky ${params.stationName} v aplikaci PožárníEvidence v roli ${roleLabel}.`,
    ``,
    `Pro připojení a vytvoření účtu otevřete tento odkaz:`,
    params.inviteUrl,
    ``,
    `Platnost pozvánky je 14 dní.`,
  ].join('\n');

  return `mailto:${encodeURIComponent(params.toEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export async function sendStationInvitationEmail(
  params: InvitationEmailParams
): Promise<InvitationEmailResult> {
  const host = process.env.SMTP_HOST?.trim();
  if (!host) {
    return {
      sent: false,
      reason: 'SMTP není na serveru nakonfigurováno — použijte odkaz k pozvánce nebo e-mailového klienta.',
    };
  }

  const port = Number(process.env.SMTP_PORT) || 587;
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS;
  const from = process.env.SMTP_FROM?.trim() || user || 'noreply@pozarni-evidence.local';

  const roleLabel = getRoleLabel(params.role);
  const subject = `Pozvánka do jednotky ${params.stationName} – PožárníEvidence`;
  const text = [
    `Dobrý den,`,
    ``,
    `${params.inviterName} Vás pozval(a) do jednotky ${params.stationName} v aplikaci PožárníEvidence.`,
    `Přiřazená role: ${roleLabel}`,
    ``,
    `Pro připojení k jednotce se přihlaste nebo vytvořte účet na adrese:`,
    params.inviteUrl,
    ``,
    `Platnost pozvánky je 14 dní.`,
  ].join('\n');

  const safeStation = escapeHtml(params.stationName);
  const safeInviter = escapeHtml(params.inviterName);
  const safeRole = escapeHtml(roleLabel);
  const safeUrl = escapeHtml(params.inviteUrl);

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; color: #0f172a; line-height: 1.5;">
      <div style="background: #0f172a; color: #ffffff; padding: 20px 24px; border-radius: 12px 12px 0 0;">
        <strong style="font-size: 16px;">PožárníEvidence</strong>
        <div style="font-size: 12px; color: #cbd5e1; margin-top: 2px;">Evidence a revize zásahové techniky</div>
      </div>
      <div style="border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 12px 12px; padding: 24px; background: #ffffff;">
        <h2 style="margin: 0 0 12px; font-size: 18px; color: #0f172a;">Pozvánka do jednotky ${safeStation}</h2>
        <p style="margin: 0 0 14px; font-size: 14px; color: #334155;">
          <strong>${safeInviter}</strong> Vás zve do evidence vybavení jednotky <strong>${safeStation}</strong> s rolí <strong>${safeRole}</strong>.
        </p>
        <p style="margin: 0 0 20px;">
          <a href="${safeUrl}" style="display: inline-block; background: #dc2626; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 12px 20px; border-radius: 10px;">
            Připojit se k jednotce
          </a>
        </p>
        <p style="margin: 0 0 8px; font-size: 12px; color: #64748b;">
          Pokud tlačítko nefunguje, zkopírujte tento odkaz do prohlížeče:
        </p>
        <p style="margin: 0 0 16px; font-size: 12px; word-break: break-all; color: #334155;">
          ${safeUrl}
        </p>
        <p style="margin: 0; font-size: 12px; color: #94a3b8;">
          Platnost pozvánky vyprší za 14 dní.
        </p>
      </div>
    </div>
  `;

  try {
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      ...(user && pass ? { auth: { user, pass } } : {}),
    });

    await transporter.sendMail({
      from,
      to: params.toEmail,
      subject,
      text,
      html,
    });

    return { sent: true };
  } catch (error) {
    console.error('Failed to send station invitation email:', error);
    return {
      sent: false,
      reason: 'Odeslání e-mailu přes SMTP se nezdařilo. Použijte prosím přímý odkaz k pozvánce.',
    };
  }
}
