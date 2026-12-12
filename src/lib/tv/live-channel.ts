import type { SupabaseClient } from "@supabase/supabase-js";

export const TV_LIVE_CHANNEL = "tv-display-live";
export const TV_LIVE_EVENT = "open-play-updated";
export const TV_RECALL_EVENT = "open-play-recall";

export type TvOpenPlayUpdateReason =
  | "generate_match"
  | "manual_match"
  | "reorder_queue"
  | "skip_queue"
  | "end_match";

export type TvOpenPlayUpdatePayload = {
  reason: TvOpenPlayUpdateReason;
  branchId?: string | null;
  /** When true, TV refreshes only (no auto voice for this update). */
  suppressAnnounce?: boolean;
};

export type TvRecallPayload = {
  matchId: string;
  courtName: string;
  teamA: string[];
  teamB: string[];
  branchId?: string | null;
};

const SUBSCRIBE_TIMEOUT_MS = 2500;

async function broadcastOnLiveChannel(
  supabase: SupabaseClient,
  event: string,
  payload: Record<string, unknown>
): Promise<boolean> {
  const channel = supabase.channel(TV_LIVE_CHANNEL, {
    config: { broadcast: { ack: true } },
  });

  try {
    const subscribed = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), SUBSCRIBE_TIMEOUT_MS);
      void channel.subscribe((status) => {
        if (status === "SUBSCRIBED") {
          clearTimeout(timer);
          resolve(true);
        }
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          clearTimeout(timer);
          resolve(false);
        }
      });
    });

    if (!subscribed) return false;

    await channel.send({
      type: "broadcast",
      event,
      payload,
    });
    return true;
  } catch {
    return false;
  } finally {
    void supabase.removeChannel(channel);
  }
}

/**
 * Notify lobby TVs to refetch queue/court boards after a match is created.
 * Failures are ignored so staff flow is never blocked by a missed broadcast.
 */
export async function broadcastTvOpenPlayUpdate(
  supabase: SupabaseClient,
  payload: TvOpenPlayUpdatePayload
): Promise<void> {
  await broadcastOnLiveChannel(
    supabase,
    TV_LIVE_EVENT,
    payload as unknown as Record<string, unknown>
  );
}

/**
 * Staff Recall from Open Play Queue — TV speaks and pins Now Calling.
 */
export async function broadcastTvRecall(
  supabase: SupabaseClient,
  payload: TvRecallPayload
): Promise<boolean> {
  return broadcastOnLiveChannel(
    supabase,
    TV_RECALL_EVENT,
    payload as unknown as Record<string, unknown>
  );
}
