import type { SupabaseClient } from "@supabase/supabase-js";

export const TV_LIVE_CHANNEL = "tv-display-live";
export const TV_LIVE_EVENT = "open-play-updated";

export type TvOpenPlayUpdateReason = "generate_match" | "manual_match";

export type TvOpenPlayUpdatePayload = {
  reason: TvOpenPlayUpdateReason;
  branchId?: string | null;
};

const SUBSCRIBE_TIMEOUT_MS = 2500;

/**
 * Notify lobby TVs to refetch queue/court boards after a match is created.
 * Failures are ignored so staff flow is never blocked by a missed broadcast.
 */
export async function broadcastTvOpenPlayUpdate(
  supabase: SupabaseClient,
  payload: TvOpenPlayUpdatePayload
): Promise<void> {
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

    if (!subscribed) return;

    await channel.send({
      type: "broadcast",
      event: TV_LIVE_EVENT,
      payload,
    });
  } catch {
    // TV poll fallback still refreshes the board.
  } finally {
    void supabase.removeChannel(channel);
  }
}
