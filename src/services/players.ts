import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import type { OpenPlayPlayer } from "@/types";
import type { SkillLevel } from "@/lib/constants";
import { nfcUidCandidates } from "@/lib/nfc-uid";

type Client = SupabaseClient<Database>;
type PlayerRow = Database["public"]["Tables"]["players"]["Row"];

export type KeychainMembership = {
  id: string;
  plan_name: string | null;
  starts_at: string;
  ends_at: string;
};

export type KeychainRegistration = {
  registration_id: string;
  session_id: string;
  status: "registered" | "checked_in";
  in_queue: boolean;
  paid: boolean;
  fee_cents: number;
};

export type KeychainPlayerProfile = {
  player: OpenPlayPlayer;
  membership_status: "active" | "expired" | "none";
  membership: KeychainMembership | null;
  free_plays_per_day: number;
  free_plays_used_today: number;
  free_plays_left_today: number;
  today_registrations: KeychainRegistration[];
};

export async function getPlayerByKeychain(
  client: Client,
  branchId: string,
  rawUid: string
): Promise<KeychainPlayerProfile | null> {
  const candidates = nfcUidCandidates(rawUid);
  if (candidates.length === 0) return null;
  const { data, error } = await client.rpc("get_player_by_keychain", {
    p_branch_id: branchId,
    p_candidates: candidates,
  });
  if (error) throw error;
  if (!data) return null;
  const result = data as unknown as Omit<KeychainPlayerProfile, "player"> & {
    player: PlayerRow;
  };
  return { ...result, player: mapPlayerRow(result.player) };
}

export async function getOpenPlayFeeForPlayer(
  client: Client,
  sessionId: string,
  playerId: string
): Promise<number> {
  const { data, error } = await client.rpc("staff_open_play_fee_for_player", {
    p_session_id: sessionId,
    p_player_id: playerId,
  });
  if (error) throw error;
  return Number(data ?? 0);
}

export async function bookCourtForPlayer(
  client: Client,
  input: { courtId: string; startsAt: string; endsAt: string; playerId: string }
) {
  const { data, error } = await client.rpc("staff_create_booking_for_player", {
    p_court_id: input.courtId,
    p_starts_at: input.startsAt,
    p_ends_at: input.endsAt,
    p_player_id: input.playerId,
  });
  if (error) throw new Error(error.message);
  return data;
}

export type PlayerInput = {
  fullName: string;
  nickname?: string | null;
  gender: "male" | "female";
  skillLevel: SkillLevel;
  phone?: string | null;
  email?: string | null;
};

export function mapPlayerRow(row: PlayerRow): OpenPlayPlayer {
  return {
    id: row.id,
    branch_id: row.branch_id,
    full_name: row.full_name,
    nickname: row.nickname ?? null,
    gender: (row.gender ?? "male") as "male" | "female",
    skill_level: row.skill_level ?? "intermediate",
    address: row.address ?? null,
    phone: row.phone ?? null,
    email: row.email ?? null,
    nfc_keychain_uid: row.nfc_keychain_uid ?? null,
    profile_id: row.profile_id ?? null,
    welcome_sent_at: row.welcome_sent_at ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    deleted_at: row.deleted_at ?? null,
  };
}

export type SearchPlayersResult = {
  players: OpenPlayPlayer[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

export async function searchPlayers(
  client: Client,
  branchId: string,
  query = "",
  opts?: { page?: number; pageSize?: number }
): Promise<SearchPlayersResult> {
  const page = Math.max(1, opts?.page ?? 1);
  const pageSize = opts?.pageSize ?? 20;
  const offset = (page - 1) * pageSize;

  const [listRes, countRes] = await Promise.all([
    client.rpc("search_open_play_players", {
      p_branch_id: branchId,
      p_query: query,
      p_limit: pageSize,
      p_offset: offset,
    }),
    client.rpc("count_open_play_players", {
      p_branch_id: branchId,
      p_query: query,
    }),
  ]);

  if (listRes.error) throw listRes.error;
  if (countRes.error) throw countRes.error;

  const total = Number(countRes.data ?? 0);
  return {
    players: ((listRes.data ?? []) as PlayerRow[]).map(mapPlayerRow),
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function listPlayersForMembership(
  client: Client,
  branchId: string
): Promise<OpenPlayPlayer[]> {
  const { data, error } = await client.rpc("search_open_play_players", {
    p_branch_id: branchId,
    p_query: "",
    p_limit: 100,
    p_offset: 0,
  });
  if (error) throw error;
  return ((data ?? []) as PlayerRow[]).map(mapPlayerRow);
}

export async function findPlayerByProfileId(
  client: Client,
  branchId: string,
  profileId: string
): Promise<OpenPlayPlayer | null> {
  const { data, error } = await client
    .from("players")
    .select("*")
    .eq("branch_id", branchId)
    .eq("profile_id", profileId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error || !data) return null;
  return mapPlayerRow(data as PlayerRow);
}

export async function createPlayer(
  client: Client,
  branchId: string,
  input: PlayerInput
) {
  const { data, error } = await client.rpc("create_open_play_player", {
    p_branch_id: branchId,
    p_full_name: input.fullName,
    p_gender: input.gender,
    p_skill_level: input.skillLevel,
    p_nickname: input.nickname ?? undefined,
    p_phone: input.phone ?? undefined,
    p_email: input.email ?? undefined,
  });
  if (error) throw error;
  return mapPlayerRow(data as PlayerRow);
}

export async function updatePlayer(
  client: Client,
  playerId: string,
  input: PlayerInput
) {
  const { data, error } = await client.rpc("update_open_play_player", {
    p_player_id: playerId,
    p_full_name: input.fullName,
    p_gender: input.gender,
    p_skill_level: input.skillLevel,
    p_nickname: input.nickname ?? undefined,
    p_phone: input.phone ?? undefined,
    p_email: input.email ?? undefined,
  });
  if (error) throw error;
  return mapPlayerRow(data as PlayerRow);
}

export async function resolveMemberForPlayer(
  branchId: string,
  player: OpenPlayPlayer
): Promise<{ id: string; full_name: string } | null> {
  const res = await fetch("/api/players/resolve-member", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      branchId,
      email: player.email,
      phone: player.phone,
      fullName: player.full_name,
    }),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    member?: { id: string; full_name: string } | null;
  };
  return data.member ?? null;
}

/** Resolve linked member profile; uses cached profile id when API lookup misses. */
export async function resolveMemberForPlayerWithFallback(
  branchId: string,
  player: OpenPlayPlayer,
  cachedProfileId?: string | null
): Promise<{ id: string; full_name: string } | null> {
  const member = await resolveMemberForPlayer(branchId, player);
  if (member) return member;
  const profileId = cachedProfileId?.trim();
  if (!profileId) return null;

  const { createClient } = await import("@/lib/supabase/client");
  const supabase = createClient();
  const { data } = await supabase
    .from("profiles")
    .select("id, full_name")
    .eq("id", profileId)
    .maybeSingle();
  if (data) {
    return { id: data.id, full_name: data.full_name ?? "Member" };
  }
  return { id: profileId, full_name: player.full_name };
}

export async function assignPlayerKeychain(
  client: Client,
  playerId: string,
  branchId: string,
  cardUid: string
) {
  const { data, error } = await client.rpc("assign_player_keychain", {
    p_player_id: playerId,
    p_card_uid: cardUid,
    p_branch_id: branchId,
  });
  if (error) throw new Error(error.message);
  return mapPlayerRow(data as PlayerRow);
}

export async function clearPlayerKeychain(client: Client, playerId: string) {
  const { data, error } = await client.rpc("clear_player_keychain", {
    p_player_id: playerId,
  });
  if (error) throw new Error(error.message);
  return mapPlayerRow(data as PlayerRow);
}

export async function deletePlayer(client: Client, playerId: string) {
  const { data, error } = await client
    .from("players")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", playerId)
    .select()
    .single();
  if (error) throw error;
  return mapPlayerRow(data);
}

export async function searchDeletedPlayers(
  client: Client,
  branchId: string,
  query = "",
  opts?: { page?: number; pageSize?: number }
): Promise<SearchPlayersResult> {
  const page = Math.max(1, opts?.page ?? 1);
  const pageSize = opts?.pageSize ?? 20;
  const offset = (page - 1) * pageSize;

  const [listRes, countRes] = await Promise.all([
    client.rpc("list_deleted_open_play_players", {
      p_branch_id: branchId,
      p_query: query,
      p_limit: pageSize,
      p_offset: offset,
    }),
    client.rpc("count_deleted_open_play_players", {
      p_branch_id: branchId,
      p_query: query,
    }),
  ]);

  if (listRes.error) throw new Error(listRes.error.message);
  if (countRes.error) throw new Error(countRes.error.message);

  const total = Number(countRes.data ?? 0);
  return {
    players: ((listRes.data ?? []) as PlayerRow[]).map(mapPlayerRow),
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function restorePlayer(client: Client, playerId: string) {
  const { data, error } = await client.rpc("restore_open_play_player", {
    p_player_id: playerId,
  });
  if (error) throw new Error(error.message);
  return mapPlayerRow(data as PlayerRow);
}

export async function permanentlyDeletePlayer(
  client: Client,
  playerId: string
) {
  const { data, error } = await client.rpc(
    "permanently_delete_open_play_player",
    { p_player_id: playerId }
  );
  if (error) throw new Error(error.message);
  return data;
}

export async function addPlayerToSchedule(
  client: Client,
  sessionId: string,
  playerId: string
) {
  const { data, error } = await client.rpc("add_open_play_registration_player", {
    p_session_id: sessionId,
    p_player_id: playerId,
  });
  if (error) throw error;
  return data;
}

export async function addPlayerToQueue(
  client: Client,
  sessionId: string,
  playerId: string,
  options?: {
    lane?: string;
    payment?: {
      paymentMethod: Database["public"]["Enums"]["walk_in_payment_method"];
      amountTenderedCents?: number | null;
    };
  }
) {
  const { data, error } = await client.rpc("register_player_open_play", {
    p_session_id: sessionId,
    p_player_id: playerId,
    p_lane: options?.lane ?? undefined,
    p_payment_method: options?.payment?.paymentMethod,
    p_amount_tendered_cents:
      options?.payment?.amountTenderedCents ?? undefined,
  });
  if (error) throw new Error(error.message);
  return data;
}