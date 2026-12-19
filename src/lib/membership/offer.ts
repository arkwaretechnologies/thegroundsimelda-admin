import { formatCurrency } from "@/lib/utils";

export const MEMBERSHIP_LIMITED_LABEL = "Limited slots only";
export const MEMBERSHIP_SLOTS_FULL_MESSAGE =
  "Sorry membership slots are full";

export const BRANCH_MEMBERSHIP_SETTINGS_SELECT =
  "membership_offer_enabled, membership_monthly_plan_id, membership_initial_cents, membership_renewal_cents, membership_open_play_per_day, membership_shop_discount_percent, membership_perks, membership_active_cap";

export type BranchMembershipSettings = {
  membership_offer_enabled: boolean | null;
  membership_monthly_plan_id: string | null;
  membership_initial_cents: number;
  membership_renewal_cents: number;
  membership_open_play_per_day: number | null;
  membership_shop_discount_percent: number | null;
  membership_perks: unknown;
  membership_active_cap: number | null;
};

export type MembershipSlotStatus = {
  cap: number | null;
  active_count: number;
  slots_remaining: number | null;
  accepting_new: boolean;
  viewer_has_active: boolean;
  viewer_can_purchase: boolean;
};

export function membershipIsSlotsLimited(
  slots: MembershipSlotStatus | null
): boolean {
  return slots != null && slots.cap != null && slots.cap > 0;
}

export function isMembershipSlotsFullError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes(MEMBERSHIP_SLOTS_FULL_MESSAGE.toLowerCase()) ||
    (lower.includes("full") && lower.includes("slot"))
  );
}

export function mapMembershipStaffActivateError(message: string): string {
  if (isMembershipSlotsFullError(message)) {
    return MEMBERSHIP_SLOTS_FULL_MESSAGE;
  }
  return message;
}

export function parseMembershipSlotStatus(raw: unknown): MembershipSlotStatus | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  return {
    cap: typeof o.cap === "number" ? o.cap : o.cap == null ? null : null,
    active_count: typeof o.active_count === "number" ? o.active_count : 0,
    slots_remaining:
      typeof o.slots_remaining === "number"
        ? o.slots_remaining
        : o.slots_remaining == null
          ? null
          : null,
    accepting_new: Boolean(o.accepting_new),
    viewer_has_active: Boolean(o.viewer_has_active),
    viewer_can_purchase: Boolean(o.viewer_can_purchase),
  };
}

export function perksFromJson(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((line): line is string => typeof line === "string");
}

export function formatMembershipPerksLine(perks: string[]): string {
  return perks.join("\n");
}

export function parsePerksText(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function formatOfferPrice(cents: number): string {
  return formatCurrency(cents / 100);
}