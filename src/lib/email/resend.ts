const BRAND_NAME = "The Grounds";
const BRAND_VENUE_LINE = "Pickleball · Café · Bar";
const RESEND_API_URL = "https://api.resend.com/emails";

export function getResendFrom(): string {
  return (
    process.env.RESEND_FROM_EMAIL?.trim() ||
    `${BRAND_NAME} <noreply@thegroundsimelda.com>`
  );
}

export function buildPasswordResetEmail({
  resetUrl,
  siteUrl,
}: {
  resetUrl: string;
  siteUrl: string;
}): { subject: string; html: string; text: string } {
  const subject = `Reset your ${BRAND_NAME} password`;

  const text = [
    `Reset your ${BRAND_NAME} password`,
    "",
    `We received a request to reset the password for your ${BRAND_NAME} member account.`,
    "",
    `Reset your password: ${resetUrl}`,
    "",
    "This link will expire shortly. If you didn't request a password reset, you can safely ignore this email.",
    "",
    `— ${BRAND_NAME} (${BRAND_VENUE_LINE})`,
    siteUrl,
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${subject}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#0b0b0a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#f5efe2;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#0b0b0a;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background-color:#121311;border:1px solid rgba(212,168,69,0.28);border-radius:20px;overflow:hidden;">
            <tr>
              <td align="center" style="padding:28px 28px 20px;background:linear-gradient(180deg,rgba(15,61,38,0.65) 0%,rgba(18,19,17,0) 100%);border-bottom:1px solid rgba(212,168,69,0.18);">
                <div style="font-size:20px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#f3d27a;">
                  ${BRAND_NAME}
                </div>
                <div style="margin-top:4px;font-size:12px;letter-spacing:0.12em;text-transform:uppercase;color:#a8a29e;">
                  ${BRAND_VENUE_LINE}
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;color:#f5efe2;">
                  Reset your password
                </h1>
                <p style="margin:0 0 22px;font-size:15px;line-height:1.6;color:#d6d3cd;">
                  We received a request to reset the password for your ${BRAND_NAME} member account. Click the button below to choose a new password.
                </p>
                <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 24px;">
                  <tr>
                    <td align="center" style="border-radius:9999px;background-color:#d4a845;">
                      <a href="${resetUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 28px;font-size:15px;font-weight:600;color:#15110a;text-decoration:none;border-radius:9999px;">
                        Reset password
                      </a>
                    </td>
                  </tr>
                </table>
                <p style="margin:0 0 10px;font-size:13px;line-height:1.5;color:#a8a29e;">
                  Or copy and paste this link into your browser:
                </p>
                <p style="margin:0 0 22px;font-size:12px;line-height:1.5;word-break:break-all;color:#f3d27a;">
                  <a href="${resetUrl}" target="_blank" rel="noopener noreferrer" style="color:#f3d27a;text-decoration:underline;">${resetUrl}</a>
                </p>
                <p style="margin:0;font-size:13px;line-height:1.5;color:#8c877f;">
                  If you didn’t request this, you can safely ignore this email — your password will remain unchanged.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, html, text };
}

export function buildWelcomeEmail({
  fullName,
  email,
  createPasswordUrl,
  siteUrl,
}: {
  fullName: string;
  email: string;
  createPasswordUrl: string;
  siteUrl: string;
}): { subject: string; html: string; text: string } {
  const subject = `Welcome to ${BRAND_NAME}`;
  const greeting = fullName.trim() ? `Hi ${fullName.trim()},` : "Hi there,";

  const text = [
    `Welcome to ${BRAND_NAME}`,
    "",
    greeting,
    "",
    `Your ${BRAND_NAME} member account has been created (${email}). Click the link below to log in and create your password:`,
    "",
    `Create your password: ${createPasswordUrl}`,
    "",
    "This link will expire shortly. If you need a new link, ask the front desk or use Forgot Password on the login page.",
    "",
    `— ${BRAND_NAME} (${BRAND_VENUE_LINE})`,
    siteUrl,
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${subject}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#0b0b0a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#f5efe2;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#0b0b0a;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background-color:#121311;border:1px solid rgba(212,168,69,0.28);border-radius:20px;overflow:hidden;">
            <tr>
              <td align="center" style="padding:28px 28px 20px;background:linear-gradient(180deg,rgba(15,61,38,0.65) 0%,rgba(18,19,17,0) 100%);border-bottom:1px solid rgba(212,168,69,0.18);">
                <div style="font-size:20px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#f3d27a;">
                  ${BRAND_NAME}
                </div>
                <div style="margin-top:4px;font-size:12px;letter-spacing:0.12em;text-transform:uppercase;color:#a8a29e;">
                  ${BRAND_VENUE_LINE}
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;color:#f5efe2;">
                  Welcome to ${BRAND_NAME}
                </h1>
                <p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#d6d3cd;">
                  ${greeting}
                </p>
                <p style="margin:0 0 22px;font-size:15px;line-height:1.6;color:#d6d3cd;">
                  Your ${BRAND_NAME} member account is ready for <strong style="color:#f5efe2;">${email}</strong>. Click the button below to log in and create your password so you can book courts, manage your wallet, and join Open Play.
                </p>
                <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 24px;">
                  <tr>
                    <td align="center" style="border-radius:9999px;background-color:#d4a845;">
                      <a href="${createPasswordUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 28px;font-size:15px;font-weight:600;color:#15110a;text-decoration:none;border-radius:9999px;">
                        Create password
                      </a>
                    </td>
                  </tr>
                </table>
                <p style="margin:0 0 10px;font-size:13px;line-height:1.5;color:#a8a29e;">
                  Or copy and paste this link into your browser:
                </p>
                <p style="margin:0 0 22px;font-size:12px;line-height:1.5;word-break:break-all;color:#f3d27a;">
                  <a href="${createPasswordUrl}" target="_blank" rel="noopener noreferrer" style="color:#f3d27a;text-decoration:underline;">${createPasswordUrl}</a>
                </p>
                <p style="margin:0;font-size:13px;line-height:1.5;color:#8c877f;">
                  This link will expire shortly. If it expires, ask the front desk or use Forgot Password on the login page.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, html, text };
}

export async function sendResendEmail({
  to,
  subject,
  html,
  text,
}: {
  to: string;
  subject: string;
  html: string;
  text: string;
}) {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("RESEND_API_KEY is not configured");
  }

  const res = await fetch(RESEND_API_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: getResendFrom(),
      to: [to],
      subject,
      html,
      text,
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `Resend request failed (${res.status}): ${body || res.statusText}`
    );
  }

  return (await res.json()) as { id: string };
}
