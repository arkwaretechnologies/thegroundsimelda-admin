"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  formatOfferPrice,
  mapMembershipStaffActivateError,
  MEMBERSHIP_SLOTS_FULL_MESSAGE,
  membershipIsSlotsLimited,
  type MembershipSlotStatus,
} from "@/lib/membership/offer";
import { pesosToCents } from "@/lib/money";
import {
  getBranchMembershipSettings,
  getMembershipOfferPriceCents,
  getMembershipSlotStatus,
  listMembershipPlans,
  staffActivateMembership,
  staffActivateMembershipForPlayer,
  type MembershipPlanRow,
  type StaffMembershipPaymentMode,
} from "@/services/memberships";
import type { BranchMembershipSettings } from "@/lib/membership/offer";
import { listPlayersForMembership } from "@/services/players";
import { playerListDisplayName } from "@/components/open-play/player-form-fields";
import type { Member, OpenPlayPlayer } from "@/types";
import type { Database } from "@/types/database";

type PaymentMethod = Database["public"]["Enums"]["walk_in_payment_method"];

const PAYMENT_METHODS: { value: PaymentMethod; label: string }[] = [
  { value: "cash", label: "Cash" },
  { value: "card", label: "Card" },
  { value: "gcash", label: "GCash" },
  { value: "other", label: "Other" },
];

export function ActivateMembershipDialog({
  open,
  onOpenChange,
  branchId,
  isDemoMode,
  initialPlayer = null,
  initialMember = null,
  intent = "activate",
  onActivated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  branchId: string | undefined;
  isDemoMode: boolean;
  /** When set, pre-fills and locks this player from the branch players directory. */
  initialPlayer?: OpenPlayPlayer | null;
  /** Fallback for profile-only renew flows when no player row is linked yet. */
  initialMember?: Pick<Member, "id" | "full_name"> | null;
  intent?: "activate" | "renew";
  onActivated?: () => void | Promise<void>;
}) {
  const [players, setPlayers] = useState<OpenPlayPlayer[]>([]);
  const [plans, setPlans] = useState<MembershipPlanRow[]>([]);
  const [slots, setSlots] = useState<MembershipSlotStatus | null>(null);
  const [offerSettings, setOfferSettings] =
    useState<BranchMembershipSettings | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [playerId, setPlayerId] = useState("");
  const [planId, setPlanId] = useState("");
  const [paymentMode, setPaymentMode] =
    useState<StaffMembershipPaymentMode>("desk");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  const [amountGivenPesos, setAmountGivenPesos] = useState("");
  const [bypassCap, setBypassCap] = useState(false);
  const [notes, setNotes] = useState("");
  const [quoteCents, setQuoteCents] = useState<number | null>(null);

  const lockedDisplayName = initialPlayer
    ? playerListDisplayName(initialPlayer)
    : initialMember
      ? initialMember.full_name
      : null;
  const lockedMember = Boolean(lockedDisplayName);

  const selectedPlayer = useMemo(() => {
    const fromList = players.find((p) => p.id === playerId);
    if (fromList) return fromList;
    if (initialPlayer && playerId === initialPlayer.id) return initialPlayer;
    return null;
  }, [players, playerId, initialPlayer]);

  const resolvedProfileId =
    selectedPlayer?.profile_id ?? initialMember?.id ?? null;

  const selectedPlan = useMemo(
    () => plans.find((p) => p.id === planId) ?? null,
    [plans, planId]
  );

  useEffect(() => {
    if (!open) return;
    setPlayerId(initialPlayer?.id ?? "");
    setPlanId("");
    setPaymentMode("desk");
    setPaymentMethod("cash");
    setAmountGivenPesos("");
    setBypassCap(false);
    setNotes("");
    setQuoteCents(null);
  }, [open, initialPlayer, initialMember]);

  useEffect(() => {
    if (!open || !branchId || isDemoMode) return;
    const bid = branchId;

    let cancelled = false;

    async function load() {
      setLoading(true);
      try {
        const { createClient } = await import("@/lib/supabase/client");
        const supabase = createClient();
        const [playerRows, planRows, slotStatus, membershipSettings] =
          await Promise.all([
            lockedMember
              ? Promise.resolve<OpenPlayPlayer[]>([])
              : listPlayersForMembership(supabase, bid),
            listMembershipPlans(supabase, bid),
            getMembershipSlotStatus(supabase, bid),
            getBranchMembershipSettings(supabase, bid),
          ]);
        if (cancelled) return;
        const mergedPlayers =
          initialPlayer && !playerRows.some((p) => p.id === initialPlayer.id)
            ? [initialPlayer, ...playerRows]
            : playerRows;
        setPlayers(mergedPlayers);
        setPlans(planRows);
        setSlots(slotStatus);
        setOfferSettings(membershipSettings);
        if (initialPlayer?.id) {
          setPlayerId(initialPlayer.id);
        }
        if (planRows.length === 1) {
          setPlanId(planRows[0].id);
        }
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to load membership data";
        toast.error(message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [open, branchId, isDemoMode, initialPlayer, lockedMember]);

  useEffect(() => {
    if (!open || !branchId || isDemoMode || !planId) {
      setQuoteCents(null);
      return;
    }

    if (!resolvedProfileId) {
      if (
        offerSettings?.membership_offer_enabled &&
        offerSettings.membership_monthly_plan_id &&
        selectedPlan &&
        selectedPlan.id === offerSettings.membership_monthly_plan_id &&
        selectedPlan.interval === "monthly"
      ) {
        setQuoteCents(offerSettings.membership_initial_cents);
      } else {
        setQuoteCents(
          selectedPlan ? Math.round(Number(selectedPlan.price) * 100) : null
        );
      }
      return;
    }

    let cancelled = false;

    void (async () => {
      try {
        const { createClient } = await import("@/lib/supabase/client");
        const supabase = createClient();
        const cents = await getMembershipOfferPriceCents(
          supabase,
          resolvedProfileId,
          branchId
        );
        if (cancelled) return;
        if (cents != null) {
          setQuoteCents(cents);
        } else if (selectedPlan) {
          setQuoteCents(Math.round(Number(selectedPlan.price) * 100));
        }
      } catch {
        if (!cancelled && selectedPlan) {
          setQuoteCents(Math.round(Number(selectedPlan.price) * 100));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    open,
    branchId,
    isDemoMode,
    resolvedProfileId,
    planId,
    selectedPlan,
    offerSettings,
  ]);

  const feeCents =
    paymentMode === "comp" ? 0 : (quoteCents ?? 0);
  const tenderedCents = pesosToCents(amountGivenPesos);
  const slotsFull =
    membershipIsSlotsLimited(slots) &&
    slots != null &&
    !slots.accepting_new &&
    !bypassCap;

  const hasTarget = Boolean(playerId || initialMember?.id);

  const canSubmit =
    Boolean(hasTarget && planId && branchId) &&
    !submitting &&
    !slotsFull &&
    (paymentMode !== "desk" ||
      feeCents <= 0 ||
      (paymentMethod !== "cash" ||
        (amountGivenPesos.trim() !== "" && tenderedCents >= feeCents)));

  async function handleSubmit() {
    if (!canSubmit || !branchId) return;

    if (isDemoMode) {
      toast.success("Membership activated (demo)");
      onOpenChange(false);
      return;
    }

    setSubmitting(true);
    try {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      const targetName =
        (selectedPlayer ? playerListDisplayName(selectedPlayer) : null) ??
        lockedDisplayName ??
        "member";

      if (playerId) {
        await staffActivateMembershipForPlayer(supabase, {
          playerId,
          planId,
          paymentMode,
          paymentMethod: paymentMode === "desk" ? paymentMethod : undefined,
          amountTenderedCents:
            paymentMode === "desk" && paymentMethod === "cash"
              ? tenderedCents
              : undefined,
          bypassCap,
          notes: notes.trim() || null,
        });
      } else if (initialMember?.id) {
        await staffActivateMembership(supabase, {
          profileId: initialMember.id,
          planId,
          paymentMode,
          paymentMethod: paymentMode === "desk" ? paymentMethod : undefined,
          amountTenderedCents:
            paymentMode === "desk" && paymentMethod === "cash"
              ? tenderedCents
              : undefined,
          bypassCap,
          notes: notes.trim() || null,
        });
      }

      toast.success(`Membership activated for ${targetName}`);
      onOpenChange(false);
      await onActivated?.();
    } catch (err) {
      const raw = err instanceof Error ? err.message : "Activation failed";
      toast.error(mapMembershipStaffActivateError(raw));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {intent === "renew" ? "Renew membership" : "Activate membership"}
          </DialogTitle>
          <DialogDescription>
            Turn on a plan for a player at the desk (cash/card/GCash or comp).
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="space-y-4">
            {slots && membershipIsSlotsLimited(slots) ? (
              <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-100">
                Active slots: {slots.active_count}
                {slots.cap != null ? ` / ${slots.cap}` : ""}.
                {!slots.accepting_new
                  ? ` ${MEMBERSHIP_SLOTS_FULL_MESSAGE} — enable bypass to override.`
                  : " Spots available."}
              </p>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="activate-member">Member</Label>
              {lockedMember && lockedDisplayName ? (
                <div
                  id="activate-member"
                  className="flex h-10 items-center rounded-md border border-input bg-muted/40 px-3 text-sm font-medium"
                >
                  {lockedDisplayName}
                </div>
              ) : (
                <select
                  id="activate-member"
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  value={playerId}
                  onChange={(e) => setPlayerId(e.target.value)}
                >
                  <option value="">Select member…</option>
                  {players.map((p) => (
                    <option key={p.id} value={p.id}>
                      {playerListDisplayName(p)}
                      {p.nickname?.trim() && p.nickname.trim() !== p.full_name
                        ? ` (${p.full_name})`
                        : ""}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="activate-plan">Plan</Label>
              <select
                id="activate-plan"
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={planId}
                onChange={(e) => setPlanId(e.target.value)}
              >
                <option value="">Select plan…</option>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.interval}, {p.duration_days}d)
                  </option>
                ))}
              </select>
            </div>

            {feeCents > 0 || paymentMode === "comp" ? (
              <FeeSummary feeCents={feeCents} />
            ) : null}

            <div className="space-y-1.5">
              <Label>Payment</Label>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ["desk", "Desk"],
                    ["comp", "Comp"],
                  ] as const
                ).map(([mode, label]) => (
                  <Button
                    key={mode}
                    type="button"
                    size="sm"
                    variant={paymentMode === mode ? "default" : "outline"}
                    onClick={() => setPaymentMode(mode)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </div>

            {paymentMode === "desk" && feeCents > 0 ? (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="pay-method">Method</Label>
                  <select
                    id="pay-method"
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                    value={paymentMethod}
                    onChange={(e) =>
                      setPaymentMethod(e.target.value as PaymentMethod)
                    }
                  >
                    {PAYMENT_METHODS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                {paymentMethod === "cash" ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="amount-given">Amount given (₱)</Label>
                    <Input
                      id="amount-given"
                      type="number"
                      min={0}
                      step="1"
                      value={amountGivenPesos}
                      onChange={(e) => setAmountGivenPesos(e.target.value)}
                    />
                  </div>
                ) : null}
              </>
            ) : null}

            <div className="flex items-center justify-between rounded-lg border px-3 py-2">
              <div>
                <p className="text-sm font-medium">Bypass slot cap</p>
                <p className="text-xs text-muted-foreground">
                  Allow activation when limited slots are full
                </p>
              </div>
              <Switch checked={bypassCap} onCheckedChange={setBypassCap} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="activate-notes">Notes (optional)</Label>
              <Input
                id="activate-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Receipt #, comp reason…"
              />
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!canSubmit} onClick={() => void handleSubmit()}>
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            {intent === "renew" ? "Renew" : "Activate"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FeeSummary({ feeCents }: { feeCents: number }) {
  return (
    <div className="rounded-xl border bg-muted/30 px-4 py-3 text-sm">
      <p className="text-muted-foreground">Fee for this activation</p>
      <p className="text-xl font-semibold tabular-nums">
        {formatOfferPrice(feeCents)}
      </p>
    </div>
  );
}