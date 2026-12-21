import { NextResponse } from "next/server";
import { requireStaffApiActor } from "@/lib/auth/require-staff-api";
import { createAdminClient } from "@/lib/supabase/admin";

type Body = {
  branchId?: string;
  email?: string | null;
  phone?: string | null;
  fullName?: string | null;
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

  const branchId = body.branchId?.trim() || undefined;
  const email = body.email?.trim().toLowerCase() || "";
  const phone = body.phone?.trim() || "";
  const fullName = body.fullName?.trim() || "";

  const admin = createAdminClient();

  if (email) {
    const { data, error } = await admin.rpc("find_member_profile_by_email", {
      p_email: email,
      p_branch_id: branchId ?? undefined,
    });
    if (!error && data && Array.isArray(data) && data.length > 0) {
      const row = data[0] as { id: string; full_name: string };
      return NextResponse.json({ member: row });
    }
  }

  if (phone) {
    let query = admin
      .from("profiles")
      .select("id, full_name")
      .eq("phone", phone)
      .or("status.eq.active,status.is.null");
    if (branchId) query = query.eq("branch_id", branchId);
    const { data, error } = await query.maybeSingle();
    if (!error && data) {
      return NextResponse.json({
        member: { id: data.id, full_name: data.full_name ?? "Member" },
      });
    }
  }

  if (fullName) {
    let query = admin
      .from("profiles")
      .select("id, full_name")
      .or("status.eq.active,status.is.null")
      .ilike("full_name", fullName);
    if (branchId) query = query.eq("branch_id", branchId);
    const { data, error } = await query.limit(2);
    if (!error && data?.length === 1) {
      return NextResponse.json({
        member: { id: data[0].id, full_name: data[0].full_name ?? "Member" },
      });
    }
  }

  return NextResponse.json({ member: null });
}