import { NextResponse } from "next/server";
import { requireStaffApiActor } from "@/lib/auth/require-staff-api";
import {
  getMemberAppUrl,
  memberCreatePasswordRedirect,
} from "@/lib/member-app-url";
import { createAdminClient } from "@/lib/supabase/admin";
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

  const memberAppUrl = getMemberAppUrl(new URL(request.url).origin);
  const redirectTo = memberCreatePasswordRedirect(memberAppUrl);

  const admin = createAdminClient();

  try {
    const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
      redirectTo,
      data: { full_name: body.fullName.trim() },
    });

    if (error) {
      if (isAlreadyRegistered(error.message)) {
        const { error: resetError } = await admin.auth.resetPasswordForEmail(
          email,
          { redirectTo }
        );
        if (resetError) {
          return NextResponse.json({
            sent: false,
            skipped: true,
            reason: "existing_account",
          });
        }
        return NextResponse.json({
          sent: true,
          kind: "password_setup_existing",
        });
      }
      throw error;
    }

    if (!data.user?.id) {
      throw new Error("Invite was not created");
    }

    await ensureMemberProfile(admin, data.user.id, body);

    return NextResponse.json({ sent: true, kind: "invite" });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to send welcome email";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}