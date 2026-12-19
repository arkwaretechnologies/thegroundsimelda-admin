"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  membershipIsSlotsLimited,
  parsePerksText,
  perksFromJson,
  formatMembershipPerksLine,
} from "@/lib/membership/offer";
import { centsToPesosInput, pesosToCents } from "@/lib/money";
import {
  getBranchMembershipSettings,
  getMembershipSlotStatus,
  listMembershipPlans,
  updateBranchMembershipSettings,
  type MembershipPlanRow,
} from "@/services/memberships";
import { useAuthStore } from "@/store";

export function MembershipOfferPanel() {
  const { branch, isDemoMode } = useAuthStore();
  const branchId = branch?.id;

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [plans, setPlans] = useState<MembershipPlanRow[]>([]);
  const [slotLabel, setSlotLabel] = useState<string | null>(null);

  const [enabled, setEnabled] = useState(false);
  const [planId, setPlanId] = useState("");
  const [initialPesos, setInitialPesos] = useState("2000");
  const [renewalPesos, setRenewalPesos] = useState("1500");
  const [openPlayPerDay, setOpenPlayPerDay] = useState("1");
  const [shopDiscount, setShopDiscount] = useState("0");
  const [activeCap, setActiveCap] = useState("");
  const [perksText, setPerksText] = useState("");

  async function load() {
    if (!branchId) {
      setLoading(false);
      return;
    }
    if (isDemoMode) {
      setLoading(false);
      setSlotLabel("Demo mode");
      return;
    }

    setLoading(true);
    try {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      const [settings, planRows, slots] = await Promise.all([
        getBranchMembershipSettings(supabase, branchId),
        listMembershipPlans(supabase, branchId),
        getMembershipSlotStatus(supabase, branchId),
      ]);
      setPlans(planRows);
      if (settings) {
        setEnabled(Boolean(settings.membership_offer_enabled));
        setPlanId(settings.membership_monthly_plan_id ?? "");
        setInitialPesos(centsToPesosInput(settings.membership_initial_cents));
        setRenewalPesos(centsToPesosInput(settings.membership_renewal_cents));
        setOpenPlayPerDay(String(settings.membership_open_play_per_day ?? 1));
        setShopDiscount(String(settings.membership_shop_discount_percent ?? 0));
        setActiveCap(
          settings.membership_active_cap == null
            ? ""
            : String(settings.membership_active_cap)
        );
        setPerksText(
          formatMembershipPerksLine(perksFromJson(settings.membership_perks))
        );
      }
      if (slots && membershipIsSlotsLimited(slots)) {
        setSlotLabel(
          `Active members: ${slots.active_count}${slots.cap != null ? ` / ${slots.cap}` : ""}`
        );
      } else if (slots) {
        setSlotLabel(`Active members: ${slots.active_count}`);
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to load membership settings";
      toast.error(message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId, isDemoMode]);

  async function save() {
    if (!branchId) return;
    if (isDemoMode) {
      toast.success("Membership offer saved (demo)");
      return;
    }

    setSaving(true);
    try {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      await updateBranchMembershipSettings(supabase, branchId, {
        membership_offer_enabled: enabled,
        membership_monthly_plan_id: planId || null,
        membership_initial_cents: pesosToCents(initialPesos),
        membership_renewal_cents: pesosToCents(renewalPesos),
        membership_open_play_per_day: Math.max(0, Number(openPlayPerDay) || 0),
        membership_shop_discount_percent: Math.min(
          100,
          Math.max(0, Number(shopDiscount) || 0)
        ),
        membership_perks: parsePerksText(perksText),
        membership_active_cap: activeCap.trim()
          ? Math.max(0, Number(activeCap) || 0)
          : null,
      });
      toast.success("Membership offer updated");
      await load();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to save membership offer";
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <Card>
        <CardContent className="flex justify-center py-10">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Monthly membership offer</CardTitle>
        <CardDescription>
          Matches the member app and marketing page. Plans are created in
          Supabase `membership_plans` (monthly interval).
          {slotLabel ? ` · ${slotLabel}` : null}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between rounded-lg border px-3 py-2">
          <div>
            <p className="text-sm font-medium">Enable offer</p>
            <p className="text-xs text-muted-foreground">
              Show and sell the branch monthly membership
            </p>
          </div>
          <Switch checked={enabled} onCheckedChange={setEnabled} />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="membership-plan">Monthly plan</Label>
          <select
            id="membership-plan"
            className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            value={planId}
            onChange={(e) => setPlanId(e.target.value)}
          >
            <option value="">Select plan…</option>
            {plans
              .filter((p) => p.interval === "monthly")
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="initial-fee">First-time fee (₱)</Label>
            <Input
              id="initial-fee"
              value={initialPesos}
              onChange={(e) => setInitialPesos(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="renewal-fee">Renewal fee (₱)</Label>
            <Input
              id="renewal-fee"
              value={renewalPesos}
              onChange={(e) => setRenewalPesos(e.target.value)}
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="open-play-day">Open play / day</Label>
            <Input
              id="open-play-day"
              type="number"
              min={0}
              max={24}
              value={openPlayPerDay}
              onChange={(e) => setOpenPlayPerDay(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="shop-discount">Shop discount %</Label>
            <Input
              id="shop-discount"
              type="number"
              min={0}
              max={100}
              value={shopDiscount}
              onChange={(e) => setShopDiscount(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="active-cap">Active slot cap</Label>
            <Input
              id="active-cap"
              type="number"
              min={0}
              placeholder="Unlimited"
              value={activeCap}
              onChange={(e) => setActiveCap(e.target.value)}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="perks">Perks (one per line)</Label>
          <textarea
            id="perks"
            className="min-h-[100px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            value={perksText}
            onChange={(e) => setPerksText(e.target.value)}
          />
        </div>

        <Button onClick={() => void save()} disabled={saving}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          Save membership offer
        </Button>
      </CardContent>
    </Card>
  );
}