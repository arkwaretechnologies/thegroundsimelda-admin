import { NextResponse } from "next/server";
import { requireStaffApiActor } from "@/lib/auth/require-staff-api";
import { getMemberAppUrl } from "@/lib/member-app-url";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildWelcomeEmail, sendResendEmail } from "@/lib/email/resend";
import type { Database } from "@/types/database";

type Body = {
  branchId: string;
  email: string;
  fullName: string;
  phone?: string | null;
  gender?: Database["public"]["Enums"]["gender"] | null;
  skillLevel?: Database["public"]["Enums"]["skill_level"] | null;
};

function isAlreadyRegistered(message: string): boolean {
  const m = message.toLowerCase();
  return (
    m.includes("already") ||
    m.includes("registered") ||
    m.includes("exists") ||
    m.includes("duplicate")
  );
}

async function ensureMemberProfile(
  admin: ReturnType<typeof createAdminClient>,
  userId: string,
  body: Body
) {
  const { data: existing } = await admin
    .from("profiles")
    .select("id, role")
    .eq("id", userId)
    .maybeSingle();

  if (existing && existing.role !== "member") {
    return;
  }

  const payload: Database["public"]["Tables"]["profiles"]["Insert"] = {
    id: userId,
    full_name: body.fullName.trim(),
    phone: body.phone?.trim() || null,
    branch_id: body.branchId,
    role: "member",
    status: "active",
    gender: body.gender ?? undefined,
    skill_level: body.skillLevel ?? undefined,
    updated_at: new Date().toISOString(),
  };

  const { error } = await admin
    .from("profiles")
    .upsert(payload, { onConflict: "id" });
  if (error) throw error;

  const email = body.email.trim().toLowerCase();
  if (email) {
    await admin
      .from("players")
      .update({ profile_id: userId, updated_at: new Date().toISOString() })
      .eq("branch_id", body.branchId)
      .ilike("email", email)
      .is("profile_id", null)
      .is("deleted_at", null);
  }
}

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
    return NextResponse.json({ sent: false, skipped: true, reason: "no_email" });
  }
  if (!body.branchId?.trim() || !body.fullName?.trim()) {
    return NextResponse.json(
      { error: "branchId and fullName are required" },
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
  const nextPath = `/create-password?email=${encodeURIComponent(email)}`;
  const redirectTo = `${siteUrl}/auth/callback?next=${encodeURIComponent(nextPath)}`;

  const admin = createAdminClient();

  try {
    let linkType: "invite" | "recovery" = "invite";
    let kind: "invite" | "password_setup_existing" = "invite";
    let hashedToken: string | undefined;
    let actionLink: string | undefined;
    let userId: string | undefined;

    const inviteRes = await admin.auth.admin.generateLink({
      type: "invite",
      email,
      options: {
        redirectTo,
        data: { full_name: body.fullName.trim() },
      },
    });

    if (inviteRes.error) {
      if (isAlreadyRegistered(inviteRes.error.message)) {
        const recoveryRes = await admin.auth.admin.generateLink({
          type: "recovery",
          email,
          options: { redirectTo },
        });
        if (recoveryRes.error || !recoveryRes.data?.properties) {
          return NextResponse.json({
            sent: false,
            skipped: true,
            reason: "existing_account",
          });
        }
        linkType = "recovery";
        kind = "password_setup_existing";
        hashedToken = recoveryRes.data.properties.hashed_token;
        actionLink = recoveryRes.data.properties.action_link;
        userId = recoveryRes.data.user?.id;
      } else {
        throw inviteRes.error;
      }
    } else {
      hashedToken = inviteRes.data.properties?.hashed_token;
      actionLink = inviteRes.data.properties?.action_link;
      userId = inviteRes.data.user?.id;
    }

    if (userId) {
      await ensureMemberProfile(admin, userId, body);
    }

    const createPasswordUrl = hashedToken
      ? `${siteUrl}/auth/callback?token_hash=${encodeURIComponent(hashedToken)}&type=${linkType}&next=${encodeURIComponent(nextPath)}`
      : actionLink;

    if (!createPasswordUrl) {
      throw new Error("Could not generate password setup link");
    }

    const template = buildWelcomeEmail({
      fullName: body.fullName.trim(),
      email,
      createPasswordUrl,
      siteUrl,
    });

    await sendResendEmail({
      to: email,
      ...template,
    });

    const sentAt = new Date().toISOString();
    await admin
      .from("players")
      .update({ welcome_sent_at: sentAt, updated_at: sentAt })
      .eq("branch_id", body.branchId)
      .ilike("email", email)
      .is("deleted_at", null);

    return NextResponse.json({ sent: true, kind });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to send welcome email";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
