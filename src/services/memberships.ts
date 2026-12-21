import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { PAGE_SIZE } from "@/lib/constants";
import {
  BRANCH_MEMBERSHIP_SETTINGS_SELECT,
  type BranchMembershipSettings,
  parseMembershipSlotStatus,
  perksFromJson,
} from "@/lib/membership/offer";

type Client = SupabaseClient<Database>;

export type MembershipPlanRow =
  Database["public"]["Tables"]["membership_plans"]["Row"];

export type MembershipRow = Database["public"]["Tables"]["memberships"]["Row"];

export type ActiveMembershipRow = MembershipRow & {
  plan: Pick<MembershipPlanRow, "id" | "name" | "interval" | "price"> | null;
  profile: { id: string; full_name: string | null } | null;
};

export type BranchMembershipRow = MembershipRow & {
  plan: Pick<MembershipPlanRow, "id" | "name"> | null;
  profile: { id: string; full_name: string | null; created_at: string } | null;
};

export type MembershipListStatus = "active" | "expired" | "all";

export function isMembershipCurrentlyActive(
  row: Pick<MembershipRow, "status" | "ends_at">
): boolean {
  return row.status === "active" && new Date(row.ends_at) > new Date();
}

const BRANCH_MEMBERSHIP_SELECT = `
  *,
  plan:membership_plans!memberships_plan_id_fkey(id, name),
  profile:profiles!memberships_profile_id_fkey(id, full_name, created_at)
`;

export type StaffMembershipPaymentMode = "wallet" | "desk" | "comp";

export async function listMembershipPlans(client: Client, branchId: string) {
  const { data, error } = await client
    .from("membership_plans")
    .select("*")
    .eq("branch_id", branchId)
    .eq("active", true)
    .order("name", { ascending: true });

  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function listBranchMemberships(
  client: Client,
  branchId: string,
  opts: {
    status?: MembershipListStatus;
    search?: string;
    page?: number;
    pageSize?: number;
  } = {}
): Promise<{
  data: BranchMembershipRow[];
  count: number;
  page: number;
  pageSize: number;
  totalPages: number;
}> {
  const status = opts.status ?? "active";
  const page = Math.max(1, opts.page ?? 1);
  const pageSize = opts.pageSize ?? PAGE_SIZE;
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  const now = new Date().toISOString();
  const search = opts.search?.trim().toLowerCase() ?? "";

  let query = client
    .from("memberships")
    .select(BRANCH_MEMBERSHIP_SELECT, { count: "exact" })
    .eq("branch_id", branchId);

  if (status === "active") {
    query = query.eq("status", "active").gt("ends_at", now).order("ends_at", {
      ascending: true,
    });
  } else if (status === "expired") {
    query = query
      .or(
        `status.eq.expired,status.eq.cancelled,and(status.eq.active,ends_at.lte.${now})`
      )
      .order("ends_at", { ascending: false });
  } else {
    query = query.order("ends_at", { ascending: false });
  }

  const { data, error, count } = await query.range(from, to);
  if (error) throw new Error(error.message);

  let rows = (data ?? []) as unknown as BranchMembershipRow[];
  if (search) {
    rows = rows.filter((row) =>
      (row.profile?.full_name ?? "").toLowerCase().includes(search)
    );
  }

  const total = search ? rows.length : (count ?? 0);
  return {
    data: rows,
    count: total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function listActiveMemberships(
  client: Client,
  branchId: string
): Promise<ActiveMembershipRow[]> {
  const { data, error } = await client
    .from("memberships")
    .select(
      `
      *,
      plan:membership_plans!memberships_plan_id_fkey(id, name, interval, price),
      profile:profiles!memberships_profile_id_fkey(id, full_name)
    `
    )
    .eq("branch_id", branchId)
    .eq("status", "active")
    .gt("ends_at", new Date().toISOString())
    .order("ends_at", { ascending: true });

  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as ActiveMembershipRow[];
}

export async function getMemberMembershipStatus(
  client: Client,
  profileId: string,
  branchId: string
) {
  const { data, error } = await client
    .from("memberships")
    .select(
      `
      *,
      plan:membership_plans!memberships_plan_id_fkey(id, name, interval)
    `
    )
    .eq("profile_id", profileId)
    .eq("branch_id", branchId)
    .eq("status", "active")
    .gt("ends_at", new Date().toISOString())
    .order("ends_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return data;
}

export async function getBranchMembershipSettings(
  client: Client,
  branchId: string
): Promise<BranchMembershipSettings | null> {
  const { data, error } = await client
    .from("branch_settings")
    .select(BRANCH_MEMBERSHIP_SETTINGS_SELECT)
    .eq("branch_id", branchId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) return null;

  return {
    membership_offer_enabled: data.membership_offer_enabled ?? false,
    membership_monthly_plan_id: data.membership_monthly_plan_id ?? null,
    membership_initial_cents: Number(data.membership_initial_cents ?? 200000),
    membership_renewal_cents: Number(data.membership_renewal_cents ?? 150000),
    membership_open_play_per_day: data.membership_open_play_per_day ?? 1,
    membership_shop_discount_percent:
      data.membership_shop_discount_percent ?? 0,
    membership_perks: data.membership_perks ?? [],
    membership_active_cap: data.membership_active_cap ?? null,
  };
}

export async function updateBranchMembershipSettings(
  client: Client,
  branchId: string,
  input: {
    membership_offer_enabled: boolean;
    membership_monthly_plan_id: string | null;
    membership_initial_cents: number;
    membership_renewal_cents: number;
    membership_open_play_per_day: number;
    membership_shop_discount_percent: number;
    membership_perks: string[];
    membership_active_cap: number | null;
  }
) {
  const { data, error } = await client
    .from("branch_settings")
    .update({
      membership_offer_enabled: input.membership_offer_enabled,
      membership_monthly_plan_id: input.membership_monthly_plan_id,
      membership_initial_cents: input.membership_initial_cents,
      membership_renewal_cents: input.membership_renewal_cents,
      membership_open_play_per_day: input.membership_open_play_per_day,
      membership_shop_discount_percent: input.membership_shop_discount_percent,
      membership_perks: input.membership_perks,
      membership_active_cap: input.membership_active_cap,
      updated_at: new Date().toISOString(),
    })
    .eq("branch_id", branchId)
    .select(BRANCH_MEMBERSHIP_SETTINGS_SELECT)
    .single();

  if (error) throw new Error(error.message);
  return data;
}

export async function getMembershipSlotStatus(
  client: Client,
  branchId: string
) {
  const { data, error } = await client.rpc("membership_slot_status", {
    p_branch_id: branchId,
  });

  if (error) throw new Error(error.message);
  return parseMembershipSlotStatus(data);
}

export async function getMembershipOfferPriceCents(
  client: Client,
  profileId: string,
  branchId: string
) {
  const { data, error } = await client.rpc("membership_offer_price_cents", {
    p_profile_id: profileId,
    p_branch_id: branchId,
  });

  if (error) throw new Error(error.message);
  return typeof data === "number" ? data : null;
}

export async function staffActivateMembership(
  client: Client,
  input: {
    profileId: string;
    planId: string;
    paymentMode: StaffMembershipPaymentMode;
    paymentMethod?: Database["public"]["Enums"]["walk_in_payment_method"];
    amountTenderedCents?: number | null;
    bypassCap?: boolean;
    notes?: string | null;
  }
) {
  const { data, error } = await client.rpc("staff_activate_membership", {
    p_profile_id: input.profileId,
    p_plan_id: input.planId,
    p_payment_mode: input.paymentMode,
    p_payment_method: input.paymentMethod ?? undefined,
    p_amount_tendered_cents: input.amountTenderedCents ?? undefined,
    p_bypass_cap: input.bypassCap ?? false,
    p_notes: input.notes ?? undefined,
  });

  if (error) throw new Error(error.message);
  return data as MembershipRow;
}

export async function staffActivateMembershipForPlayer(
  client: Client,
  input: {
    playerId: string;
    planId: string;
    paymentMode: StaffMembershipPaymentMode;
    paymentMethod?: Database["public"]["Enums"]["walk_in_payment_method"];
    amountTenderedCents?: number | null;
    bypassCap?: boolean;
    notes?: string | null;
  }
) {
  const res = await fetch("/api/players/ensure-profile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ playerId: input.playerId }),
  });
  const payload = (await res.json()) as {
    profileId?: string;
    error?: string;
  };
  if (!res.ok || !payload.profileId) {
    throw new Error(payload.error ?? "Could not prepare player profile");
  }

  return staffActivateMembership(client, {
    profileId: payload.profileId,
    planId: input.planId,
    paymentMode: input.paymentMode,
    paymentMethod: input.paymentMethod,
    amountTenderedCents: input.amountTenderedCents,
    bypassCap: input.bypassCap,
    notes: input.notes,
  });
}

export function planPerksList(perks: unknown): string[] {
  return perksFromJson(perks);
}