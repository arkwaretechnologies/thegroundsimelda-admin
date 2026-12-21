import { NextResponse } from "next/server";
import { requireStaffApiActor } from "@/lib/auth/require-staff-api";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/types/database";

type Body = {
  playerId?: string;
};

/**
 * Ensures a branch player row has a linked `profiles` row (`players.profile_id`).
 * - If already linked and profile exists, returns it.
 * - If player has an email matching an existing auth/profile, links and returns it.
 * - Otherwise creates an auth user (real email if present, or desk-only synthetic email)
 *   + member profile and links `players.profile_id`.
 */
export async function POST(request: Request) {
  const gate = await requireStaffApiActor();
  if ("error" in gate) return gate.error;

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const playerId = body.playerId?.trim();
  if (!playerId) {
    return NextResponse.json(
      { error: "playerId is required" },
      { status: 400 }
    );
  }

  const admin = createAdminClient();

  const { data: player, error: playerErr } = await admin
    .from("players")
    .select("*")
    .eq("id", playerId)
    .is("deleted_at", null)
    .maybeSingle();

  if (playerErr) {
    return NextResponse.json({ error: playerErr.message }, { status: 500 });
  }
  if (!player) {
    return NextResponse.json({ error: "Player not found" }, { status: 404 });
  }

  // 1. Already linked?
  if (player.profile_id) {
    const { data: existingProfile } = await admin
      .from("profiles")
      .select("id")
      .eq("id", player.profile_id)
      .maybeSingle();
    if (existingProfile) {
      return NextResponse.json({ profileId: existingProfile.id });
    }
  }

  // 2. Match existing auth/profile by real email
  const email = player.email?.trim().toLowerCase() || "";
  if (email) {
    const { data: matched, error: matchErr } = await admin.rpc(
      "find_member_profile_by_email",
      {
        p_email: email,
        p_branch_id: player.branch_id ?? undefined,
      }
    );
    if (!matchErr && Array.isArray(matched) && matched.length > 0) {
      const profileId = (matched[0] as { id: string }).id;
      await admin
        .from("players")
        .update({ profile_id: profileId, updated_at: new Date().toISOString() })
        .eq("id", player.id);
      return NextResponse.json({ profileId });
    }
  }

  // 3. Create auth user (real email or synthetic desk-only email) + member profile
  const authEmail =
    email || `desk+${player.id}@thegroundsimelda.internal`;

  const { data: created, error: createErr } =
    await admin.auth.admin.createUser({
      email: authEmail,
      email_confirm: true,
      user_metadata: {
        full_name: player.full_name,
        desk_only: !email,
      },
    });

  let userId: string | null = created.user?.id ?? null;

  if (createErr || !userId) {
    // If email already exists in auth.users (e.g. without branch match), try RPC without branch filter
    if (email) {
      const { data: fallback } = await admin.rpc(
        "find_member_profile_by_email",
        { p_email: email }
      );
      if (Array.isArray(fallback) && fallback.length > 0) {
        userId = (fallback[0] as { id: string }).id;
      }
    }
    if (!userId) {
      return NextResponse.json(
        { error: createErr?.message ?? "Could not create member profile" },
        { status: 500 }
      );
    }
  }

  const profilePayload: Database["public"]["Tables"]["profiles"]["Insert"] = {
    id: userId,
    full_name: player.full_name.trim(),
    phone: player.phone?.trim() || null,
    branch_id: player.branch_id,
    role: "member",
    status: "active",
    gender: player.gender ?? undefined,
    skill_level: player.skill_level ?? undefined,
    updated_at: new Date().toISOString(),
  };

  const { data: existingRole } = await admin
    .from("profiles")
    .select("id, role")
    .eq("id", userId)
    .maybeSingle();

  if (!existingRole || existingRole.role === "member") {
    const { error: upsertErr } = await admin
      .from("profiles")
      .upsert(profilePayload, { onConflict: "id" });
    if (upsertErr) {
      return NextResponse.json({ error: upsertErr.message }, { status: 500 });
    }
  }

  const { error: linkErr } = await admin
    .from("players")
    .update({ profile_id: userId, updated_at: new Date().toISOString() })
    .eq("id", player.id);

  if (linkErr) {
    return NextResponse.json({ error: linkErr.message }, { status: 500 });
  }

  return NextResponse.json({ profileId: userId });
}
