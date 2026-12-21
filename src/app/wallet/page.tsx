"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Check,
  X,
  FileText,
  FileSpreadsheet,
  Wallet,
  Clock,
  CheckCircle2,
  Banknote,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable } from "@/components/shared/data-table";
import { StatWidget } from "@/components/shared/stat-widget";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DEMO_WALLET } from "@/lib/demo-data";
import { formatCurrency, formatDateTime, getInitials } from "@/lib/utils";
import {
  decideWalletTopup,
  listBranchWalletTransactions,
} from "@/services/wallet";
import { useAuthStore } from "@/store";
import type { WalletTransaction } from "@/types";

const STATUS_VARIANT: Record<
  WalletTransaction["status"],
  "success" | "warning" | "destructive" | "secondary"
> = {
  pending: "warning",
  approved: "success",
  rejected: "destructive",
  completed: "success",
  cancelled: "secondary",
};

export default function WalletPage() {
  const { isDemoMode, branch } = useAuthStore();
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"all" | "pending" | "approved">("all");

  const load = useCallback(async () => {
    setLoading(true);
    if (isDemoMode) {
      setTransactions(DEMO_WALLET);
      setLoading(false);
      return;
    }
    if (!branch?.id) {
      setTransactions([]);
      setLoading(false);
      return;
    }
    try {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      const rows = await listBranchWalletTransactions(supabase, branch.id);
      setTransactions(rows);
    } catch (err) {
      console.error(err);
      toast.error("Failed to load wallet transactions");
      setTransactions([]);
    } finally {
      setLoading(false);
    }
  }, [isDemoMode, branch?.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const stats = useMemo(() => {
    const todayTopups = transactions.filter(
      (t) => t.type === "top_up" || t.type === "cash_in"
    );
    const pending = transactions.filter((t) => t.status === "pending");
    const approvedToday = transactions.filter((t) => t.status === "approved");
    const totalAmount = todayTopups.reduce((sum, t) => sum + t.amount, 0);
    return {
      count: todayTopups.length,
      pendingCount: pending.length,
      approvedCount: approvedToday.length,
      totalAmount,
    };
  }, [transactions]);

  const filtered = useMemo(() => {
    if (filter === "all") return transactions;
    if (filter === "pending")
      return transactions.filter((t) => t.status === "pending");
    return transactions.filter(
      (t) => t.status === "approved" || t.status === "completed"
    );
  }, [transactions, filter]);

  const updateStatus = async (
    id: string,
    status: WalletTransaction["status"]
  ) => {
    const tx = transactions.find((t) => t.id === id);
    if (isDemoMode) {
      setTransactions((prev) =>
        prev.map((t) => (t.id === id ? { ...t, status } : t))
      );
      if (status === "approved") {
        toast.success(
          `Approved top-up for ${tx?.member?.full_name ?? "member"}`
        );
      } else {
        toast.error(`Rejected top-up for ${tx?.member?.full_name ?? "member"}`);
      }
      return;
    }

    try {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      await decideWalletTopup(supabase, id, status === "approved");
      await load();
      if (status === "approved") {
        toast.success(
          `Approved top-up for ${tx?.member?.full_name ?? "member"}`
        );
      } else {
        toast.error(`Rejected top-up for ${tx?.member?.full_name ?? "member"}`);
      }
    } catch (err) {
      console.error(err);
      toast.error(
        err instanceof Error ? err.message : "Could not update transaction"
      );
    }
  };

  const columns: ColumnDef<WalletTransaction, unknown>[] = useMemo(
    () => [
      {
        id: "member",
        header: "Member",
        accessorFn: (row) => row.member?.full_name ?? "",
        cell: ({ row }) => {
          const m = row.original.member;
          return (
            <div className="flex items-center gap-3">
              <Avatar className="h-8 w-8">
                <AvatarFallback>
                  {getInitials(m?.full_name ?? "?")}
                </AvatarFallback>
              </Avatar>
              <span className="font-medium">{m?.full_name ?? "Unknown"}</span>
            </div>
          );
        },
      },
      {
        accessorKey: "type",
        header: "Type",
        cell: ({ row }) => (
          <Badge variant="outline" className="capitalize">
            {row.original.type.replace("_", " ")}
          </Badge>
        ),
      },
      {
        accessorKey: "amount",
        header: "Amount",
        cell: ({ row }) => (
          <span className="font-semibold">
            {formatCurrency(row.original.amount)}
          </span>
        ),
      },
      {
        accessorKey: "payment_method",
        header: "Method",
        cell: ({ row }) => (
          <span className="capitalize text-muted-foreground">
            {row.original.payment_method ?? "—"}
          </span>
        ),
      },
      {
        accessorKey: "reference",
        header: "Reference",
        cell: ({ row }) => (
          <span className="font-mono text-xs">{row.original.reference}</span>
        ),
      },
      {
        accessorKey: "created_at",
        header: "Date",
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground">
            {formatDateTime(row.original.created_at)}
          </span>
        ),
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => (
          <Badge variant={STATUS_VARIANT[row.original.status]}>
            {row.original.status}
          </Badge>
        ),
      },
      {
        id: "actions",
        header: "",
        cell: ({ row }) =>
          row.original.status === "pending" ? (
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="soft"
                onClick={() => void updateStatus(row.original.id, "approved")}
              >
                <Check className="h-3.5 w-3.5" />
                Approve
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void updateStatus(row.original.id, "rejected")}
              >
                <X className="h-3.5 w-3.5 text-destructive" />
                Reject
              </Button>
            </div>
          ) : null,
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [transactions, isDemoMode]
  );

  return (
    <DashboardShell>
      <PageHeader
        title="Wallet & Top-ups"
        description="Approve pending top-ups and monitor wallet activity across members."
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => toast.success("Wallet report exported as PDF")}
            >
              <FileText className="h-4 w-4" />
              Export PDF
            </Button>
            <Button
              variant="outline"
              onClick={() => toast.success("Wallet report exported as Excel")}
            >
              <FileSpreadsheet className="h-4 w-4" />
              Export Excel
            </Button>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatWidget
          title="Today's Top-ups"
          value={stats.count}
          icon={Wallet}
          delay={0.05}
        />
        <StatWidget
          title="Pending Approval"
          value={stats.pendingCount}
          icon={Clock}
          delay={0.1}
        />
        <StatWidget
          title="Approved"
          value={stats.approvedCount}
          icon={CheckCircle2}
          delay={0.15}
        />
        <StatWidget
          title="Total Volume"
          value={stats.totalAmount}
          currency
          icon={Banknote}
          delay={0.2}
        />
      </div>

      <div className="mt-6">
        <Tabs value={filter} onValueChange={(v) => setFilter(v as typeof filter)}>
          <TabsList>
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="pending">Pending</TabsTrigger>
            <TabsTrigger value="approved">Approved</TabsTrigger>
          </TabsList>
          <TabsContent value={filter}>
            {loading ? (
              <div className="flex items-center justify-center py-16 text-muted-foreground">
                <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                Loading transactions…
              </div>
            ) : (
              <DataTable
                columns={columns}
                data={filtered}
                searchPlaceholder="Search transactions…"
                emptyTitle="No transactions"
                emptyDescription="Wallet activity will appear here when members top up or staff record cash-ins."
              />
            )}
          </TabsContent>
        </Tabs>
      </div>
    </DashboardShell>
  );
}