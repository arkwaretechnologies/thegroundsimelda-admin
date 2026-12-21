import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import type { Member, WalletTransaction } from "@/types";
import type { TxStatus, WalletTxType } from "@/lib/constants";

type Client = SupabaseClient<Database>;

type WalletTxRow = Database["public"]["Tables"]["wallet_transactions"]["Row"];

type ProfileSnippet = {
  id: string;
  full_name: string | null;
  branch_id: string | null;
  phone: string | null;
  avatar_url: string | null;
  created_at: string;
  updated_at: string;
  elo_rating: number | null;
  gender: string | null;
};

function mapTxType(
  dbType: WalletTxRow["type"],
  paymentMethod: string | null
): WalletTxType {
  if (dbType === "topup") {
    return paymentMethod === "cash" ? "cash_in" : "top_up";
  }
  if (dbType === "refund") return "refund";
  if (dbType === "payment") return "purchase";
  return "adjustment";
}

function mapStatus(status: WalletTxRow["status"]): TxStatus {
  return status as TxStatus;
}

function profileToMember(profile: ProfileSnippet, branchId: string): Member {
  return {
    id: profile.id,
    branch_id: profile.branch_id ?? branchId,
    member_code: profile.id.slice(0, 8).toUpperCase(),
    full_name: profile.full_name ?? "Unknown",
    email: null,
    phone: profile.phone,
    avatar_url: profile.avatar_url,
    date_of_birth: null,
    gender: profile.gender,
    status: "active",
    rfid_tag: null,
    elo_rating: profile.elo_rating ?? 0,
    wallet_balance: 0,
    notes: null,
    joined_at: profile.created_at,
    created_at: profile.created_at,
    updated_at: profile.updated_at,
  };
}

function mapRow(
  row: WalletTxRow & {
    wallets: { profiles: ProfileSnippet | null } | null;
  },
  branchId: string
): WalletTransaction | null {
  const profile = row.wallets?.profiles;
  if (!profile?.id) return null;

  const paymentMethod =
    row.payment_method as WalletTransaction["payment_method"];

  return {
    id: row.id,
    branch_id: profile.branch_id ?? branchId,
    member_id: profile.id,
    type: mapTxType(row.type, row.payment_method),
    amount: row.amount_cents / 100,
    balance_before: (row.balance_before_cents ?? 0) / 100,
    balance_after: (row.balance_after_cents ?? 0) / 100,
    payment_method: paymentMethod,
    status: mapStatus(row.status),
    reference: row.reference,
    notes: row.notes,
    approved_by: row.approved_by,
    created_at: row.created_at,
    member: profileToMember(profile, branchId),
  };
}

export async function listBranchWalletTransactions(
  client: Client,
  branchId: string
): Promise<WalletTransaction[]> {
  const { data, error } = await client
    .from("wallet_transactions")
    .select(
      `
      *,
      wallets (
        profile_id,
        profiles (
          id,
          full_name,
          branch_id,
          phone,
          avatar_url,
          created_at,
          updated_at,
          elo_rating,
          gender
        )
      )
    `
    )
    .order("created_at", { ascending: false })
    .limit(500);

  if (error) throw error;

  return (data ?? [])
    .filter((row) => row.wallets?.profiles?.branch_id === branchId)
    .map((row) => mapRow(row, branchId))
    .filter((tx): tx is WalletTransaction => tx !== null);
}

export async function decideWalletTopup(
  client: Client,
  txId: string,
  approve: boolean,
  notes?: string
) {
  const { data, error } = await client.rpc("admin_wallet_topup_decide", {
    p_tx_id: txId,
    p_approve: approve,
    p_notes: notes,
  });
  if (error) throw error;
  return data;
}