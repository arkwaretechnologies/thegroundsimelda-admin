"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import Link from "next/link";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { ActivateMembershipDialog } from "@/components/memberships/activate-membership-dialog";
import { DataTable } from "@/components/shared/data-table";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { DEMO_MEMBERS } from "@/lib/demo-data";
import {
  isMembershipCurrentlyActive,
  listBranchMemberships,
  type BranchMembershipRow,
  type MembershipListStatus,
} from "@/services/memberships";
import { formatDate, getInitials } from "@/lib/utils";

function buildDemoMemberships(): BranchMembershipRow[] {
  const now = Date.now();
  return DEMO_MEMBERS.slice(0, 4).map((m, i) => {
    const active = i % 2 === 0;
    const starts = new Date(now - 20 * 86400000);
    const ends = new Date(
      now + (active ? 10 : -5) * 86400000
    );
    return {
      id: `demo-mem-${m.id}`,
      branch_id: m.branch_id,
      profile_id: m.id,
      plan_id: "demo-plan",
      starts_at: starts.toISOString(),
      ends_at: ends.toISOString(),
      status: active ? "active" : "expired",
      created_at: starts.toISOString(),
      plan: { id: "demo-plan", name: "Monthly Vibes" },
      profile: {
        id: m.id,
        full_name: m.full_name,
        created_at: m.joined_at,
      },
    } as BranchMembershipRow;
  });
}

export function MembersTab({
  branchId,
  isDemoMode,
}: {
  branchId: string | undefined;
  isDemoMode: boolean;
}) {
  const [statusFilter, setStatusFilter] =
    useState<MembershipListStatus>("active");
  const [rows, setRows] = useState<BranchMembershipRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [activateOpen, setActivateOpen] = useState(false);
  const [activateIntent, setActivateIntent] = useState<"activate" | "renew">(
    "activate"
  );
  const [activateMember, setActivateMember] = useState<{
    id: string;
    full_name: string;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    if (isDemoMode) {
      const all = buildDemoMemberships();
      setRows(
        statusFilter === "all"
          ? all
          : all.filter((row) =>
              statusFilter === "active"
                ? isMembershipCurrentlyActive(row)
                : !isMembershipCurrentlyActive(row)
            )
      );
      setLoading(false);
      return;
    }

    if (!branchId) {
      setRows([]);
      setLoading(false);
      return;
    }

    try {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      const result = await listBranchMemberships(supabase, branchId, {
        status: statusFilter,
        pageSize: 200,
      });
      setRows(result.data);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to load memberships";
      toast.error(message);
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [branchId, isDemoMode, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const columns: ColumnDef<BranchMembershipRow, unknown>[] = useMemo(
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
        cell: ({ row }) => (
          <Badge variant="outline">{row.original.plan?.name ?? "—"}</Badge>
        ),
      },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) => {
          const active = isMembershipCurrentlyActive(row.original);
          return (
            <Badge variant={active ? "success" : "secondary"}>
              {active ? "Active" : "Expired"}
            </Badge>
          );
        },
      },
      {
        accessorKey: "ends_at",
        header: "Expiry date",
        cell: ({ row }) => formatDate(row.original.ends_at),
      },
      {
        id: "joined",
        header: "Joined date",
        cell: ({ row }) =>
          row.original.profile?.created_at
            ? formatDate(row.original.profile.created_at)
            : "—",
      },
      {
        id: "actions",
        header: "",
        cell: ({ row }) => {
          const profile = row.original.profile;
          if (!profile?.id) return null;
          const active = isMembershipCurrentlyActive(row.original);
          if (active) {
            return (
              <span className="text-xs text-muted-foreground">
                Current plan
              </span>
            );
          }
          return (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setActivateIntent("renew");
                setActivateMember({
                  id: profile.id,
                  full_name: profile.full_name ?? "Member",
                });
                setActivateOpen(true);
              }}
            >
              <Sparkles className="h-3.5 w-3.5" />
              Renew
            </Button>
          );
        },
      },
    ],
    []
  );

  const filterButtons: { value: MembershipListStatus; label: string }[] = [
    { value: "active", label: "Active" },
    { value: "expired", label: "Expired" },
    { value: "all", label: "All" },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2">
          {filterButtons.map((btn) => (
            <Button
              key={btn.value}
              size="sm"
              variant={statusFilter === btn.value ? "default" : "outline"}
              onClick={() => setStatusFilter(btn.value)}
            >
              {btn.label}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            onClick={() => {
              setActivateIntent("activate");
              setActivateMember(null);
              setActivateOpen(true);
            }}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Activate member plan
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/memberships">Membership plans</Link>
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center py-16 text-muted-foreground">
          <Loader2 className="mr-2 h-5 w-5 animate-spin" />
          Loading memberships…
        </div>
      ) : (
        <DataTable
          columns={columns}
          data={rows}
          searchPlaceholder="Search members…"
          emptyTitle="No memberships found"
          emptyDescription={
            statusFilter === "active"
              ? "Active membership holders appear here."
              : "Try another filter or activate a membership."
          }
        />
      )}

      <ActivateMembershipDialog
        open={activateOpen}
        onOpenChange={(open) => {
          setActivateOpen(open);
          if (!open) {
            setActivateMember(null);
            setActivateIntent("activate");
          }
        }}
        branchId={branchId}
        isDemoMode={isDemoMode}
        initialMember={activateMember}
        intent={activateIntent}
        onActivated={load}
      />
    </div>
  );
}