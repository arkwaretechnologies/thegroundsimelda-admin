import { NextResponse } from "next/server";
import { requireStaffApiActor } from "@/lib/auth/require-staff-api";
import {
  getMemberAppUrl,
  memberCreatePasswordRedirect,
} from "@/lib/member-app-url";
import { createAdminClient } from "@/lib/supabase/admin";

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

  const memberAppUrl = getMemberAppUrl(new URL(request.url).origin);
  const redirectTo = memberCreatePasswordRedirect(memberAppUrl);
  const admin = createAdminClient();

  const { error } = await admin.auth.resetPasswordForEmail(email, {
    redirectTo,
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ sent: true });
}