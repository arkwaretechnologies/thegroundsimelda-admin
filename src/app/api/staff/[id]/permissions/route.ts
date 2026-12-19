import { NextResponse } from "next/server";
import { z } from "zod";
import type { StaffRole } from "@/lib/constants";
import { requireStaffManager } from "@/lib/auth/require-staff-manager";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getEffectiveModules,
  isModuleKey,
  normalizeModuleAllowList,
  parseAdminModules,
  type ModuleKey,
} from "@/lib/permissions";
import { mapProfileToStaff } from "@/services/staff";

const patchSchema = z.object({
  modules: z.array(z.string()).nullable(),
  useRoleDefaults: z.boolean().optional(),
});

function actorEffectiveModules(actor: {
  admin_role: StaffRole;
  admin_modules: string[] | null;
}): ModuleKey[] {
  return getEffectiveModules(
    actor.admin_role,
    parseAdminModules(actor.admin_modules)
  );
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const gate = await requireStaffManager();
  if ("error" in gate) return gate.error;

  const { id: targetId } = await context.params;
  const actor = gate.actor;
  const actorRole = actor.admin_role as StaffRole;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const useRoleDefaults =
    parsed.data.useRoleDefaults === true || parsed.data.modules === null;

  let allowList: ModuleKey[] | null = null;
  if (!useRoleDefaults) {
    const invalid = parsed.data.modules!.filter((m) => !isModuleKey(m));
    if (invalid.length > 0) {
      return NextResponse.json(
        { error: `Unknown modules: ${invalid.join(", ")}` },
        { status: 400 }
      );
    }
    allowList = normalizeModuleAllowList(parsed.data.modules as ModuleKey[]);
  }

  if (allowList) {
    const actorAllowed = new Set(actorEffectiveModules(actor));
    const overreach = allowList.filter((m) => !actorAllowed.has(m));
    if (overreach.length > 0) {
      return NextResponse.json(
        { error: "You cannot grant pages you do not have access to" },
        { status: 403 }
      );
    }
  }

  try {
    const admin = createAdminClient();
    const { data: target, error: loadError } = await admin
      .from("profiles")
      .select("*")
      .eq("id", targetId)
      .maybeSingle();

    if (loadError) throw loadError;
    if (!target || (target.role !== "staff" && target.role !== "admin")) {
      return NextResponse.json({ error: "Staff member not found" }, { status: 404 });
    }

    const targetRole = (target.admin_role ?? "receptionist") as StaffRole;

    if (
      actorRole === "manager" &&
      (targetRole === "super_admin" || targetRole === "manager")
    ) {
      return NextResponse.json(
        { error: "Managers cannot edit permissions for this role" },
        { status: 403 }
      );
    }

    if (
      actorRole === "manager" &&
      actor.branch_id &&
      target.branch_id !== actor.branch_id
    ) {
      return NextResponse.json(
        { error: "Managers can only edit staff in their branch" },
        { status: 403 }
      );
    }

    const { data: updated, error: updateError } = await admin
      .from("profiles")
      .update({
        admin_modules: useRoleDefaults ? null : allowList,
        updated_at: new Date().toISOString(),
      })
      .eq("id", targetId)
      .select("*")
      .single();

    if (updateError) throw updateError;

    const { data: authUser } = await admin.auth.admin.getUserById(targetId);
    const email = authUser.user?.email ?? "";

    return NextResponse.json({
      data: mapProfileToStaff(updated, email),
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to update permissions";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}