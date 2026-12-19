import { NextResponse } from "next/server";
import type { StaffRole } from "@/lib/constants";
import { requireStaffApiActor } from "@/lib/auth/require-staff-api";

export type StaffManagerActor = {
  admin_role: StaffRole;
  role: "member" | "staff" | "admin";
  branch_id: string | null;
  status: string;
  admin_modules: string[] | null;
};

export async function requireStaffManager(): Promise<
  | { error: NextResponse }
  | { actor: StaffManagerActor; userId: string }
> {
  const gate = await requireStaffApiActor({
    allowRoles: ["super_admin", "manager"],
  });
  if ("error" in gate) {
    return { error: gate.error as NextResponse };
  }

  const adminRole = gate.profile.admin_role as StaffRole;
  if (!["super_admin", "manager"].includes(adminRole)) {
    return {
      error: NextResponse.json(
        { error: "Only Super Admin or Manager can manage staff" },
        { status: 403 }
      ),
    };
  }

  return {
    actor: {
      admin_role: adminRole,
      role: gate.profile.role as StaffManagerActor["role"],
      branch_id: gate.profile.branch_id,
      status: gate.profile.status,
      admin_modules: gate.profile.admin_modules ?? null,
    },
    userId: gate.user.id,
  };
}