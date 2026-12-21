"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Banknote,
  Check,
  CheckCircle2,
  Circle,
  Loader2,
  Search,
  Users,
  Wand2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  getDemoPlayers,
  setDemoPlayers,
  subscribeDemoPlayers,
} from "@/lib/demo-players";
import { type MatchingStyle, type SkillLevel } from "@/lib/constants";
import { useAuthStore } from "@/store";
import {
  addMemberRegistration,
  cancelRegistration,
  checkInRegistration,
  undoRegistrationCheckIn,
  listSessionRegistrations,
  payRegistration,
  removeRegistrationFromQueue,
  type OpenPlayRegistrationRow,
} from "@/services/registrations";
import { addPlayerToSchedule } from "@/services/players";
import { PlayerFindModal } from "@/components/open-play/player-find-modal";
import {
  OpenPlayPaymentDialog,
  type OpenPlayPaymentResult,
} from "@/components/open-play/open-play-payment-dialog";
import type { Member, OpenPlayPlayer } from "@/types";
import type { OpenPlaySessionRow } from "@/services/sessions";
import { cn } from "@/lib/utils";

const DEMO_OPEN_PLAY_FEE_CENTS = 15000;

const CHECK_IN_EARLY_MS = 10 * 60 * 1000;

function canCheckIn(session: OpenPlaySessionRow) {
  const now = Date.now();
  const end = new Date(session.ends_at).getTime();
  return (
    (session.status === "open" || session.status === "scheduled") && now < end
  );
}

/** Check-in now only marks the player as arrived; they join the queue when the session opens. */
function isEarlyCheckIn(session: OpenPlaySessionRow) {
  return (
    session.status === "scheduled" &&
    Date.now() < new Date(session.starts_at).getTime() - CHECK_IN_EARLY_MS
  );
}

const arrivedTimeFormatter = new Intl.DateTimeFormat("en-PH", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Manila",
});

function withPaymentDefaults(
  row: Omit<
    OpenPlayRegistrationRow,
    | "fee_cents"
    | "paid"
    | "payment_method"
    | "amount_tendered_cents"
    | "change_cents"
    | "paid_at"
  > &
    Partial<
      Pick<
        OpenPlayRegistrationRow,
        | "fee_cents"
        | "paid"
        | "payment_method"
        | "amount_tendered_cents"
        | "change_cents"
        | "paid_at"
      >
    >
): OpenPlayRegistrationRow {
  const fee = row.fee_cents ?? DEMO_OPEN_PLAY_FEE_CENTS;
  const paid = row.paid ?? fee === 0;
  return {
    ...row,
    fee_cents: fee,
    paid,
    payment_method: row.payment_method ?? null,
    amount_tendered_cents: row.amount_tendered_cents ?? null,
    change_cents: row.change_cents ?? null,
    paid_at: row.paid_at ?? (paid ? new Date().toISOString() : null),
  };
}

type LaneOption = { key: string; label: string };

export function SessionPlayersPanel({
  session,
  onClose,
  onChanged,
  queueEnabled = false,
  matchingStyle = "auto_balanced",
  lanes = [{ key: "main", label: "Main Queue" }],
  onAddPlayerToQueue,
  onRemoveFromQueue,
  queueBusy,
  excludedQueuePlayerIds,
  matchmakingActive = false,
  queuePaused = false,
  onStartMatchmaking,
  onRunMatchmaking,
  matchmakingBusy = false,
}: {
  session: OpenPlaySessionRow;
  onClose?: () => void;
  onChanged?: () => void | Promise<void>;
  queueEnabled?: boolean;
  matchingStyle?: MatchingStyle;
  lanes?: LaneOption[];
  onAddPlayerToQueue?: (
    player: OpenPlayPlayer,
    lane: string,
    payment?: OpenPlayPaymentResult
  ) => Promise<void>;
  onRemoveFromQueue?: (queueId: string) => void | Promise<void>;
  queueBusy?: boolean;
  excludedQueuePlayerIds?: Iterable<string>;
  matchmakingActive?: boolean;
  queuePaused?: boolean;
  onStartMatchmaking?: () => void | Promise<void>;
  onRunMatchmaking?: () => void | Promise<void>;
  matchmakingBusy?: boolean;
}) {
  const { isDemoMode, branch } = useAuthStore();
  const [rows, setRows] = useState<OpenPlayRegistrationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [payingRow, setPayingRow] = useState<OpenPlayRegistrationRow | null>(
    null
  );
  const [confirmingPay, setConfirmingPay] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [demoPlayers, setDemoPlayersState] = useState<OpenPlayPlayer[]>(() =>
    getDemoPlayers()
  );

  useEffect(
    () => subscribeDemoPlayers(() => setDemoPlayersState(getDemoPlayers())),
    []
  );

  async function loadLive() {
    const { createClient } = await import("@/lib/supabase/client");
    const supabase = createClient();
    const data = await listSessionRegistrations(supabase, session.id);
    setRows(data);
  }

  useEffect(() => {
    if (isDemoMode) return;
    const onUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionId?: string | null }>).detail;
      if (detail?.sessionId && detail.sessionId !== session.id) return;
      void loadLive().catch(() => undefined);
    };
    window.addEventListener("open-play:session-updated", onUpdated);
    return () => {
      window.removeEventListener("open-play:session-updated", onUpdated);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDemoMode, session.id]);

  async function notifyChanged() {
    if (!onChanged) return;
    try {
      await onChanged();
    } catch {
      // Parent handles its own errors.
    }
  }

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      if (isDemoMode) {
        if (!cancelled) {
          setRows([]);
          setLoading(false);
        }
        return;
      }
      try {
        await loadLive();
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to load players";
        toast.error(message);
        if (!cancelled) setRows([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.id, isDemoMode]);

  const activeRows = useMemo(
    () => rows.filter((r) => r.status !== "cancelled"),
    [rows]
  );

  const rosterCounts = useMemo(() => {
    let arrived = 0;
    let inQueue = 0;
    for (const r of activeRows) {
      if (r.status !== "checked_in") continue;
      if (r.queue_id) inQueue += 1;
      else arrived += 1;
    }
    return { registered: activeRows.length, arrived, inQueue };
  }, [activeRows]);

  const excludedRosterPlayerIds = useMemo(
    () =>
      activeRows
        .map((r) => r.walk_in_id)
        .filter((id): id is string => Boolean(id)),
    [activeRows]
  );

  const maybeAutoCheckInRegistration = async (
    row: OpenPlayRegistrationRow
  ): Promise<void> => {
    if (!matchmakingActive) return;
    if (row.status !== "registered") return;
    if (!canCheckIn(session)) return;
    await checkIn(row);
  };

  const findIntents = useMemo(() => {
    const list: ("roster" | "queue")[] = ["roster"];
    if (queueEnabled && onAddPlayerToQueue) list.push("queue");
    return list;
  }, [queueEnabled, onAddPlayerToQueue]);

  const addMember = async (member: Member) => {
    if (isDemoMode) {
      if (
        rows.some(
          (r) => r.profile_id === member.id && r.status !== "cancelled"
        )
      ) {
        toast.error("Member already on this session roster");
        return;
      }
      const row = withPaymentDefaults({
        id: `reg-demo-${Date.now()}`,
        session_id: session.id,
        profile_id: member.id,
        walk_in_id: null,
        full_name: member.full_name,
        gender: (member.gender as "male" | "female" | null) ?? null,
        skill_level: null,
        status: "registered",
        checked_in_at: null,
        queue_id: null,
        created_at: new Date().toISOString(),
        created_by: null,
        profile: { id: member.id, full_name: member.full_name },
        walk_in: null,
      });
        setRows((prev) => [...prev, row]);
        toast.success(`${member.full_name} added to roster`);
        await maybeAutoCheckInRegistration(row);
        await notifyChanged();
        return;
      }

      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      const reg = await addMemberRegistration(supabase, {
        sessionId: session.id,
        profileId: member.id,
        gender: (member.gender as "male" | "female" | null) ?? null,
      });
      await loadLive();
      toast.success(`${member.full_name} added to roster`);
      const fresh =
        (await listSessionRegistrations(supabase, session.id)).find(
          (r) => r.id === reg.id
        ) ?? reg;
      await maybeAutoCheckInRegistration(fresh);
      await loadLive();
      await notifyChanged();
  };

  const addPlayer = async (player: OpenPlayPlayer) => {
    if (
      rows.some(
        (r) =>
          r.walk_in_id === player.id &&
          (r.status === "registered" || r.status === "checked_in")
      )
    ) {
      toast.error("Player already on this session roster");
      return;
    }

    if (isDemoMode) {
      const row = withPaymentDefaults({
        id: `reg-demo-player-${Date.now()}`,
        session_id: session.id,
        profile_id: null,
        walk_in_id: player.id,
        full_name: player.full_name,
        gender: player.gender,
        skill_level: player.skill_level as SkillLevel,
        status: "registered",
        checked_in_at: null,
        queue_id: null,
        created_at: new Date().toISOString(),
        created_by: null,
        profile: null,
        walk_in: { id: player.id, full_name: player.full_name },
      });
        setRows((prev) => [...prev, row]);
        toast.success(`${player.full_name} added to roster`);
        await maybeAutoCheckInRegistration(row);
        await notifyChanged();
        return;
      }

      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      await addPlayerToSchedule(supabase, session.id, player.id);
      await loadLive();
      toast.success(`${player.full_name} added to roster`);
      const added = (await listSessionRegistrations(supabase, session.id)).find(
        (r) => r.walk_in_id === player.id && r.status !== "cancelled"
      );
      if (added) await maybeAutoCheckInRegistration(added);
      await loadLive();
      await notifyChanged();
  };

  const removeRow = async (row: OpenPlayRegistrationRow) => {
    setBusyId(row.id);
    try {
      if (isDemoMode) {
        setRows((prev) =>
          prev.map((r) =>
            r.id === row.id ? { ...r, status: "cancelled" } : r
          )
        );
        toast.success("Removed from roster");
        await notifyChanged();
        return;
      }
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      await cancelRegistration(supabase, row.id);
      await loadLive();
      toast.success("Removed from roster");
      await notifyChanged();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to remove player";
      toast.error(message);
    } finally {
      setBusyId(null);
    }
  };

  const removeFromQueue = async (row: OpenPlayRegistrationRow) => {
    if (!row.queue_id && row.status !== "checked_in") {
      toast.error("Player is not in the queue");
      return;
    }
    setBusyId(row.id);
    try {
      if (isDemoMode) {
        setRows((prev) =>
          prev.map((r) =>
            r.id === row.id
              ? {
                  ...r,
                  status: "registered",
                  queue_id: null,
                  checked_in_at: null,
                }
              : r
          )
        );
        if (row.queue_id) await onRemoveFromQueue?.(row.queue_id);
        toast.success(`${row.full_name} removed from queue`);
        await notifyChanged();
        return;
      }
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      await removeRegistrationFromQueue(supabase, row.id);
      await loadLive();
      toast.success(`${row.full_name} removed from queue`);
      await notifyChanged();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to remove from queue";
      toast.error(message);
    } finally {
      setBusyId(null);
    }
  };

  const checkIn = async (row: OpenPlayRegistrationRow) => {
    if (!canCheckIn(session)) {
      toast.error("Check-in opens 10 minutes before the session starts");
      return;
    }
    setBusyId(row.id);
    const early = isEarlyCheckIn(session);
    try {
      if (isDemoMode) {
        setRows((prev) =>
          prev.map((r) =>
            r.id === row.id
              ? {
                  ...r,
                  status: "checked_in",
                  checked_in_at: new Date().toISOString(),
                  queue_id: early ? null : `q-${Date.now()}`,
                }
              : r
          )
        );
        toast.success(
          early
            ? `${row.full_name} arrived — joins the queue when the session opens`
            : `${row.full_name} checked in`
        );
        await notifyChanged();
        return;
      }
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      const updated = await checkInRegistration(supabase, row.id);
      await loadLive();
      toast.success(
        updated?.queue_id
          ? `${row.full_name} checked in`
          : `${row.full_name} arrived — joins the queue when the session opens`
      );
      await notifyChanged();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to check in";
      toast.error(message);
    } finally {
      setBusyId(null);
    }
  };

  const undoCheckIn = async (row: OpenPlayRegistrationRow) => {
    setBusyId(row.id);
    try {
      if (isDemoMode) {
        setRows((prev) =>
          prev.map((r) =>
            r.id === row.id
              ? { ...r, status: "registered", checked_in_at: null }
              : r
          )
        );
        toast.success(`Check-in undone for ${row.full_name}`);
        await notifyChanged();
        return;
      }
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      await undoRegistrationCheckIn(supabase, row.id);
      await loadLive();
      toast.success(`Check-in undone for ${row.full_name}`);
      await notifyChanged();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to undo check-in";
      toast.error(message);
    } finally {
      setBusyId(null);
    }
  };

  const collectPayment = async (result: OpenPlayPaymentResult) => {
    if (!payingRow) return;
    setConfirmingPay(true);
    try {
      if (isDemoMode) {
        setRows((prev) =>
          prev.map((r) =>
            r.id === payingRow.id
              ? {
                  ...r,
                  paid: true,
                  paid_at: new Date().toISOString(),
                  payment_method: result.method,
                  amount_tendered_cents: result.amountTenderedCents ?? null,
                  change_cents: result.changeCents ?? null,
                }
              : r
          )
        );
        toast.success(`${payingRow.full_name} marked paid`);
        setPayingRow(null);
        await notifyChanged();
        return;
      }
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      await payRegistration(supabase, payingRow.id, {
        paymentMethod: result.method,
        amountTenderedCents: result.amountTenderedCents ?? null,
      });
      await loadLive();
      toast.success(`${payingRow.full_name} marked paid`);
      setPayingRow(null);
      await notifyChanged();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to collect payment";
      toast.error(message);
    } finally {
      setConfirmingPay(false);
    }
  };

  const handleAddToQueue = async (
    player: OpenPlayPlayer,
    lane: string,
    payment?: OpenPlayPaymentResult
  ) => {
    if (!onAddPlayerToQueue) return;
    await onAddPlayerToQueue(player, lane, payment);
    await notifyChanged();
    if (!isDemoMode) await loadLive();
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div className="min-w-0">
          <CardTitle className="flex items-center gap-2 text-base">
            <Users className="h-4 w-4 text-primary" />
            Session players
          </CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">
            {session.status} · max {session.max_players} ·{" "}
            {rosterCounts.registered} registered · {rosterCounts.arrived} arrived
            · {rosterCounts.inQueue} in queue
            {!canCheckIn(session)
              ? " · check-in closed"
              : isEarlyCheckIn(session)
                ? " · early check-in (joins queue at start)"
                : " · check-in available"}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            size="sm"
            onClick={() => setFindOpen(true)}
            disabled={queueBusy}
          >
            <Search className="mr-1.5 h-3.5 w-3.5" />
            Find player
          </Button>
          {onClose ? (
            <Button variant="ghost" size="icon" onClick={onClose}>
              <X className="h-4 w-4" />
            </Button>
          ) : null}
        </div>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex items-center justify-center py-10 text-muted-foreground">
            <Loader2 className="mr-2 h-5 w-5 animate-spin" />
            Loading players…
          </div>
        ) : activeRows.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border/70 px-4 py-8 text-center text-sm text-muted-foreground">
            No players on this schedule yet. Use{" "}
            <span className="font-medium text-foreground">Find player</span> to
            add members or walk-ins.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border/60">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="border-b border-border/60 bg-muted/30 text-xs text-muted-foreground">
                  <th className="px-3 py-2 font-medium">Name</th>
                  <th className="px-3 py-2 font-medium">Type</th>
                  <th className="px-3 py-2 font-medium text-center">Paid</th>
                  <th className="px-3 py-2 font-medium text-center">
                    Checked in
                  </th>
                  <th className="px-3 py-2 font-medium text-center">Queue</th>
                  <th className="px-3 py-2 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {activeRows.map((row) => {
                  const checkedIn = row.status === "checked_in";
                  const inQueue = Boolean(row.queue_id) && checkedIn;
                  const arrived = checkedIn && !row.queue_id;
                  return (
                    <tr
                      key={row.id}
                      className="border-b border-border/40 last:border-0"
                    >
                      <td className="max-w-[12rem] truncate px-3 py-2.5 font-medium">
                        {row.full_name}
                      </td>
                      <td className="px-3 py-2.5">
                        <Badge variant="outline" className="text-[10px]">
                          {row.profile_id ? "Member" : "Player"}
                        </Badge>
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <StatusIcon ok={row.paid} label={row.paid ? "Paid" : "Unpaid"} />
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        {arrived ? (
                          <Badge variant="warning" className="text-[10px]">
                            Arrived
                            {row.checked_in_at
                              ? ` ${arrivedTimeFormatter.format(new Date(row.checked_in_at))}`
                              : ""}
                          </Badge>
                        ) : (
                          <StatusIcon
                            ok={checkedIn}
                            label={checkedIn ? "Yes" : "No"}
                          />
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        {arrived ? (
                          <span className="text-[11px] text-muted-foreground">
                            Joins at start
                          </span>
                        ) : (
                          <StatusIcon
                            ok={inQueue}
                            label={inQueue ? "Waiting" : "—"}
                          />
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap justify-end gap-1">
                          {row.status === "registered" ? (
                            <>
                              {!row.paid ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-8"
                                  disabled={busyId === row.id}
                                  onClick={() => setPayingRow(row)}
                                >
                                  <Banknote className="h-3.5 w-3.5" />
                                  Pay
                                </Button>
                              ) : null}
                              <Button
                                size="sm"
                                className="h-8"
                                disabled={busyId === row.id || !canCheckIn(session)}
                                title={
                                  !canCheckIn(session)
                                    ? "Session has ended"
                                    : isEarlyCheckIn(session)
                                      ? "Early check-in — joins the queue when the session opens"
                                      : row.paid
                                        ? undefined
                                        : "Collect payment anytime — pay before or after play"
                                }
                                onClick={() => void checkIn(row)}
                              >
                                {busyId === row.id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Check className="h-3.5 w-3.5" />
                                )}
                                Check in
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-8"
                                disabled={busyId === row.id}
                                onClick={() => void removeRow(row)}
                              >
                                Remove
                              </Button>
                            </>
                          ) : arrived ? (
                            <>
                              {!row.paid ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-8"
                                  disabled={busyId === row.id}
                                  onClick={() => setPayingRow(row)}
                                >
                                  <Banknote className="h-3.5 w-3.5" />
                                  Pay
                                </Button>
                              ) : null}
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-8"
                                disabled={busyId === row.id}
                                onClick={() => void undoCheckIn(row)}
                              >
                                {busyId === row.id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : null}
                                Undo check-in
                              </Button>
                            </>
                          ) : checkedIn && row.queue_id ? (
                            <>
                              {!row.paid ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-8"
                                  disabled={busyId === row.id}
                                  onClick={() => setPayingRow(row)}
                                >
                                  <Banknote className="h-3.5 w-3.5" />
                                  Pay
                                </Button>
                              ) : null}
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-8"
                                disabled={busyId === row.id}
                                onClick={() => void removeFromQueue(row)}
                              >
                              {busyId === row.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : null}
                              Remove from queue
                            </Button>
                            </>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              —
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {queueEnabled ? (
          <div className="mt-4 flex flex-col gap-3 border-t border-border/60 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 text-xs text-muted-foreground">
              {matchmakingActive ? (
                <p className="font-medium text-emerald-600 dark:text-emerald-400">
                  Matchmaking active — late check-ins join the queue automatically.
                </p>
              ) : session.status !== "open" ? (
                <p>Session must be open before matchmaking can start.</p>
              ) : null}
            </div>
            <div className="flex shrink-0 justify-end gap-2">
              {matchmakingActive && onRunMatchmaking ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={queuePaused || matchmakingBusy || queueBusy}
                  onClick={() => void onRunMatchmaking()}
                >
                  {matchmakingBusy ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Generate matches now
                </Button>
              ) : null}
              {!matchmakingActive && onStartMatchmaking ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={
                    queuePaused ||
                    matchmakingBusy ||
                    queueBusy ||
                    session.status !== "open"
                  }
                  onClick={() => void onStartMatchmaking()}
                >
                  {matchmakingBusy ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Start generating matches
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </CardContent>

      <PlayerFindModal
        open={findOpen}
        onOpenChange={setFindOpen}
        branchId={branch?.id}
        isDemoMode={isDemoMode}
        demoPlayers={demoPlayers}
        onDemoPlayersChange={(next) => {
          setDemoPlayers(next);
          setDemoPlayersState(next);
        }}
        intents={findIntents}
        matchingStyle={matchingStyle}
        lanes={lanes}
        excludedRosterPlayerIds={excludedRosterPlayerIds}
        excludedQueuePlayerIds={excludedQueuePlayerIds}
        disabled={queueBusy}
        onAddMemberToRoster={addMember}
        onAddPlayerToRoster={addPlayer}
        onAddPlayerToQueue={handleAddToQueue}
      />

      <OpenPlayPaymentDialog
        open={!!payingRow}
        onOpenChange={(open) => {
          if (!open) setPayingRow(null);
        }}
        playerName={payingRow?.full_name ?? ""}
        playerId={payingRow?.walk_in_id ?? null}
        profileId={payingRow?.profile_id ?? null}
        feeCents={payingRow?.fee_cents ?? 0}
        confirming={confirmingPay}
        onConfirm={collectPayment}
      />
    </Card>
  );
}

function StatusIcon({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center justify-center gap-1 text-xs",
        ok ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"
      )}
      title={label}
    >
      {ok ? (
        <CheckCircle2 className="h-4 w-4" aria-hidden />
      ) : (
        <Circle className="h-4 w-4 opacity-40" aria-hidden />
      )}
      <span className="sr-only">{label}</span>
    </span>
  );
}