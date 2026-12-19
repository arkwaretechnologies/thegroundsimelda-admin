"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { motion } from "framer-motion";
import {
  Plus,
  Check,
  Star,
  Gift,
  CalendarClock,
  Sparkles,
  Loader2,
  AlertTriangle,
} from "lucide-react";
import { toast } from "sonner";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable } from "@/components/shared/data-table";
import { EmptyState } from "@/components/shared/empty-state";
import { ActivateMembershipDialog } from "@/components/memberships/activate-membership-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DEMO_MEMBERS, DEMO_PLANS } from "@/lib/demo-data";
import {
  membershipIsSlotsLimited,
  MEMBERSHIP_LIMITED_LABEL,
} from "@/lib/membership/offer";
import {
  getMembershipSlotStatus,
  listActiveMemberships,
  listMembershipPlans,
  planPerksList,
  type ActiveMembershipRow,
  type MembershipPlanRow,
} from "@/services/memberships";
import { formatCurrency, formatDate, getInitials } from "@/lib/utils";
import { useAuthStore } from "@/store";
import type { MemberMembership, MembershipPlan } from "@/types";
import type { Database } from "@/types/database";

const INTERVAL_LABEL: Record<
  Database["public"]["Enums"]["plan_interval"],
  string
> = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  quarterly: "Quarterly",
  annual: "Annual",
  vip: "VIP",
};

const PLAN_TYPE_LABEL: Record<MembershipPlan["plan_type"], string> = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  quarterly: "Quarterly",
  yearly: "Yearly",
  vip: "VIP",
};

function buildActiveMemberships(plans: MembershipPlan[]): MemberMembership[] {
  return DEMO_MEMBERS.filter((m) => m.status === "active").map((member, i) => {
    const plan = plans[i % plans.length];
    const start = new Date(Date.now() - (i + 1) * 5 * 86400000);
    const end = new Date(start.getTime() + plan.duration_days * 86400000);
    return {
      id: `mm-${member.id}`,
      member_id: member.id,
      plan_id: plan.id,
      branch_id: plan.branch_id ?? "branch-1",
      starts_at: start.toISOString(),
      ends_at: end.toISOString(),
      status: end.getTime() < Date.now() ? "expired" : "active",
      amount_paid: plan.price,
      created_at: start.toISOString(),
      plan,
      member,
    };
  });
}

export default function MembershipsPage() {
  const { branch, isDemoMode } = useAuthStore();
  const branchId = branch?.id;

  const [demoPlans] = useState<MembershipPlan[]>(DEMO_PLANS);
  const [livePlans, setLivePlans] = useState<MembershipPlanRow[]>([]);
  const [activeRows, setActiveRows] = useState<ActiveMembershipRow[]>([]);
  const [slotCapLabel, setSlotCapLabel] = useState<string | null>(null);
  const [slotsFull, setSlotsFull] = useState(false);
  const [loading, setLoading] = useState(true);
  const [activateOpen, setActivateOpen] = useState(false);

  const demoActiveMemberships = useMemo(
    () => buildActiveMemberships(demoPlans),
    [demoPlans]
  );

  const loadLive = useCallback(async () => {
    if (!branchId || isDemoMode) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      const [plans, active, slots] = await Promise.all([
        listMembershipPlans(supabase, branchId),
        listActiveMemberships(supabase, branchId),
        getMembershipSlotStatus(supabase, branchId),
      ]);
      setLivePlans(plans);
      setActiveRows(active);
      if (slots && membershipIsSlotsLimited(slots)) {
        setSlotCapLabel(
          `${slots.active_count} / ${slots.cap} active · ${
            slots.slots_remaining ?? 0
          } slots left`
        );
        setSlotsFull(!slots.accepting_new);
      } else if (slots) {
        setSlotCapLabel(`${slots.active_count} active members`);
        setSlotsFull(false);
      } else {
        setSlotCapLabel(null);
        setSlotsFull(false);
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to load memberships";
      toast.error(message);
      setLivePlans([]);
      setActiveRows([]);
    } finally {
      setLoading(false);
    }
  }, [branchId, isDemoMode]);

  useEffect(() => {
    void loadLive();
  }, [loadLive]);

  const liveColumns: ColumnDef<ActiveMembershipRow, unknown>[] = useMemo(
    () => [
      {
        id: "member",
        header: "Member",
        accessorFn: (row) => row.profile?.full_name ?? "",
        cell: ({ row }) => {
          const name = row.original.profile?.full_name ?? "Member";
          return (
            <div className="flex items-center gap-3">
              <Avatar className="h-8 w-8">
                <AvatarFallback>{getInitials(name)}</AvatarFallback>
              </Avatar>
              <span className="font-medium">{name}</span>
            </div>
          );
        },
      },
      {
        id: "plan",
        header: "Plan",
        accessorFn: (row) => row.plan?.name ?? "",
        cell: ({ row }) => (
          <Badge variant="outline">{row.original.plan?.name ?? "—"}</Badge>
        ),
      },
      {
        accessorKey: "starts_at",
        header: "Starts",
        cell: ({ row }) => formatDate(row.original.starts_at),
      },
      {
        accessorKey: "ends_at",
        header: "Ends",
        cell: ({ row }) => formatDate(row.original.ends_at),
      },
      {
        id: "interval",
        header: "Billing",
        cell: ({ row }) =>
          row.original.plan?.interval
            ? INTERVAL_LABEL[row.original.plan.interval]
            : "—",
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: () => <Badge variant="success">active</Badge>,
      },
    ],
    []
  );

  const demoColumns: ColumnDef<MemberMembership, unknown>[] = useMemo(
    () => [
      {
        id: "member",
        header: "Member",
        accessorFn: (row) => row.member?.full_name ?? "",
        cell: ({ row }) => {
          const m = row.original.member;
          if (!m) return null;
          return (
            <div className="flex items-center gap-3">
              <Avatar className="h-8 w-8">
                <AvatarFallback>{getInitials(m.full_name)}</AvatarFallback>
              </Avatar>
              <span className="font-medium">{m.full_name}</span>
            </div>
          );
        },
      },
      {
        id: "plan",
        header: "Plan",
        accessorFn: (row) => row.plan?.name ?? "",
        cell: ({ row }) => (
          <Badge variant="outline">{row.original.plan?.name}</Badge>
        ),
      },
      {
        accessorKey: "starts_at",
        header: "Starts",
        cell: ({ row }) => formatDate(row.original.starts_at),
      },
      {
        accessorKey: "ends_at",
        header: "Ends",
        cell: ({ row }) => formatDate(row.original.ends_at),
      },
      {
        accessorKey: "amount_paid",
        header: "Paid",
        cell: ({ row }) => formatCurrency(row.original.amount_paid),
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => (
          <Badge
            variant={
              row.original.status === "active"
                ? "success"
                : row.original.status === "expired"
                  ? "destructive"
                  : "secondary"
            }
          >
            {row.original.status}
          </Badge>
        ),
      },
    ],
    []
  );

  const plansForDisplay = isDemoMode ? demoPlans : livePlans;

  return (
    <DashboardShell>
      <PageHeader
        title="Memberships"
        description="Configure membership plans and activate plans at reception."
        actions={
          <Button onClick={() => setActivateOpen(true)}>
            <Plus className="h-4 w-4" />
            Activate membership
          </Button>
        }
      />

      {!isDemoMode && slotCapLabel ? (
        <Card
          className={
            slotsFull
              ? "mb-4 border-destructive/40 bg-destructive/5"
              : "mb-4 border-primary/20 bg-primary/5"
          }
        >
          <CardContent className="flex items-center gap-3 py-3 text-sm">
            <AlertTriangle
              className={`h-4 w-4 shrink-0 ${slotsFull ? "text-destructive" : "text-primary"}`}
            />
            <div>
              <p className="font-medium">
                {slotsFull ? "Membership slots full" : MEMBERSHIP_LIMITED_LABEL}
              </p>
              <p className="text-muted-foreground">{slotCapLabel}</p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {loading && !isDemoMode ? (
        <div className="flex justify-center py-16 text-muted-foreground">
          <Loader2 className="mr-2 h-5 w-5 animate-spin" />
          Loading…
        </div>
      ) : (
        <Tabs defaultValue="plans">
          <TabsList>
            <TabsTrigger value="plans">Plans</TabsTrigger>
            <TabsTrigger value="active">Active Memberships</TabsTrigger>
          </TabsList>

          <TabsContent value="plans">
            {plansForDisplay.length === 0 ? (
              <EmptyState
                title="No plans yet"
                description="Add active membership_plans in Supabase for this branch."
                icon={<Sparkles className="h-6 w-6" />}
              />
            ) : isDemoMode ? (
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {demoPlans.map((plan, i) => (
                  <PlanCardDemo key={plan.id} plan={plan} index={i} />
                ))}
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {livePlans.map((plan, i) => (
                  <PlanCardLive key={plan.id} plan={plan} index={i} />
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="active">
            {isDemoMode ? (
              <DataTable
                columns={demoColumns}
                data={demoActiveMemberships}
                searchPlaceholder="Search active memberships…"
                emptyTitle="No active memberships"
                emptyDescription="Members with active plans will appear here."
              />
            ) : (
              <DataTable
                columns={liveColumns}
                data={activeRows}
                searchPlaceholder="Search active memberships…"
                emptyTitle="No active memberships"
                emptyDescription="Use Activate membership to grant a plan to a member."
              />
            )}
          </TabsContent>
        </Tabs>
      )}

      <ActivateMembershipDialog
        open={activateOpen}
        onOpenChange={setActivateOpen}
        branchId={branchId}
        isDemoMode={isDemoMode}
        onActivated={loadLive}
      />
    </DashboardShell>
  );
}

function PlanCardLive({
  plan,
  index,
}: {
  plan: MembershipPlanRow;
  index: number;
}) {
  const perks = planPerksList(plan.perks);
  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay: index * 0.06, ease: [0.22, 1, 0.36, 1] }}
    >
      <Card className="relative flex h-full flex-col overflow-hidden">
        <CardHeader>
          <div className="flex items-center gap-2">
            <Badge variant="outline">{INTERVAL_LABEL[plan.interval]}</Badge>
            <Badge variant={plan.active ? "success" : "secondary"}>
              {plan.active ? "active" : "inactive"}
            </Badge>
          </div>
          <CardTitle className="pt-1">{plan.name}</CardTitle>
          <div className="flex items-baseline gap-1 pt-1">
            <span className="text-3xl font-semibold tracking-tight">
              {formatCurrency(plan.price)}
            </span>
            <span className="text-sm text-muted-foreground">
              / {plan.duration_days}d
            </span>
          </div>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col gap-4">
          {perks.length > 0 ? (
            <ul className="space-y-2 text-sm">
              {perks.map((b) => (
                <li key={b} className="flex items-start gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  <span className="text-muted-foreground">{b}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No perks listed.</p>
          )}

          <div className="mt-auto space-y-2 border-t border-border/60 pt-3 text-xs text-muted-foreground">
            <div className="flex items-center gap-2">
              <CalendarClock className="h-3.5 w-3.5 text-primary" />
              Priority booking:{" "}
              <span className="font-medium text-foreground">
                {plan.priority_booking ? "Yes" : "No"}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Gift className="h-3.5 w-3.5 text-primary" />
              Open play fee:{" "}
              <span className="font-medium text-foreground">
                {formatCurrency(plan.open_play_fee)}
              </span>
            </div>
            {plan.discount_percent > 0 ? (
              <div>
                Discount:{" "}
                <span className="font-medium text-foreground">
                  {plan.discount_percent}%
                </span>
              </div>
            ) : null}
          </div>
        </CardContent>
      </Card>
    </motion.div>
  );
}

function PlanCardDemo({
  plan,
  index,
}: {
  plan: MembershipPlan;
  index: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay: index * 0.06, ease: [0.22, 1, 0.36, 1] }}
    >
      <Card className="relative flex h-full flex-col overflow-hidden">
        {plan.plan_type === "vip" ? (
          <div className="absolute right-4 top-4">
            <Star className="h-5 w-5 fill-amber-400 text-amber-400" />
          </div>
        ) : null}
        <CardHeader>
          <div className="flex items-center gap-2">
            <Badge variant="outline">{PLAN_TYPE_LABEL[plan.plan_type]}</Badge>
            <Badge variant={plan.status === "active" ? "success" : "secondary"}>
              {plan.status}
            </Badge>
          </div>
          <CardTitle className="pt-1">{plan.name}</CardTitle>
          <div className="flex items-baseline gap-1 pt-1">
            <span className="text-3xl font-semibold tracking-tight">
              {formatCurrency(plan.price)}
            </span>
            <span className="text-sm text-muted-foreground">
              / {plan.duration_days}d
            </span>
          </div>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col gap-4">
          <ul className="space-y-2 text-sm">
            {plan.benefits.map((b) => (
              <li key={b} className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                <span className="text-muted-foreground">{b}</span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </motion.div>
  );
}