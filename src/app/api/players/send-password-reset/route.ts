import { NextResponse } from "next/server";
import { requireStaffApiActor } from "@/lib/auth/require-staff-api";
import { getMemberAppUrl } from "@/lib/member-app-url";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  buildPasswordResetEmail,
  sendResendEmail,
} from "@/lib/email/resend";

type Body = {
  email: string;
};

export async function POST(request: Request) {
  const gate = await requireStaffApiActor();
  if ("error" in gate) return gate.error;

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const email = body.email?.trim().toLowerCase() ?? "";
  if (!email) {
    return NextResponse.json(
      { error: "Player has no email on file" },
      { status: 400 }
    );
  }

  if (!process.env.RESEND_API_KEY?.trim()) {
    return NextResponse.json(
      { error: "Email service is not configured" },
      { status: 500 }
    );
  }

  const siteUrl = getMemberAppUrl(new URL(request.url).origin).replace(
    /\/+$/,
    ""
  );
  const admin = createAdminClient();

  const { data, error } = await admin.auth.admin.generateLink({
    type: "recovery",
    email,
    options: {
      redirectTo: `${siteUrl}/auth/callback?next=/reset-password`,
    },
  });

  if (error || !data?.properties) {
    return NextResponse.json(
      { error: error?.message ?? "Could not generate password reset link" },
      { status: 400 }
    );
  }

  const hashedToken = data.properties.hashed_token;
  const resetUrl = hashedToken
    ? `${siteUrl}/auth/callback?token_hash=${encodeURIComponent(hashedToken)}&type=recovery&next=${encodeURIComponent("/reset-password")}`
    : data.properties.action_link;

  if (!resetUrl) {
    return NextResponse.json(
      { error: "Could not generate password reset link" },
      { status: 400 }
    );
  }

  const template = buildPasswordResetEmail({ resetUrl, siteUrl });

  try {
    await sendResendEmail({
      to: email,
      ...template,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Could not send reset email";
    return NextResponse.json({ error: message }, { status: 500 });
  }

  return NextResponse.json({ sent: true });
}
