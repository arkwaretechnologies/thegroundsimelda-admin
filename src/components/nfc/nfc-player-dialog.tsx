"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  CalendarPlus,
  CheckCircle2,
  ChevronDown,
  Loader2,
  Nfc,
  Phone,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { createClient } from "@/lib/supabase/client";
import { SKILL_LEVEL_LABELS, type SkillLevel } from "@/lib/constants";
import { cn, formatCurrency } from "@/lib/utils";
import { useAuthStore } from "@/store";
import { useNfcScanStore } from "@/components/nfc/nfc-scan-store";
import {
  OpenPlayPaymentDialog,
  type OpenPlayPaymentResult,
} from "@/components/open-play/open-play-payment-dialog";
import { sessionPhase } from "@/components/queue/queue-day-sessions";
import {
  listQueueSessionsForDate,
  manilaDateString,
  type QueueSessionCard,
} from "@/services/queue";
import {
  addPlayerToQueue,
  bookCourtForPlayer,
  getOpenPlayFeeForPlayer,
} from "@/services/players";
import {
  addPlayerRegistration,
  checkInRegistration,
  payRegistration,
} from "@/services/registrations";
import { listCourts } from "@/services/courts";
import type { Court } from "@/types";

const selectClassName =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

const timeFormatter = new Intl.DateTimeFormat("en-PH", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Manila",
});

const dateFormatter = new Intl.DateTimeFormat("en-PH", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "Asia/Manila",
});

const DURATIONS = [
  { minutes: 60, label: "1 hour" },
  { minutes: 90, label: "1.5 hours" },
  { minutes: 120, label: "2 hours" },
];

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

function sessionLabel(session: QueueSessionCard) {
  return session.title?.trim() || "Open play";
}

function sessionTimeRange(session: QueueSessionCard) {
  return `${timeFormatter.format(new Date(session.starts_at))} – ${timeFormatter.format(
    new Date(session.ends_at)
  )}`;
}

function nextHalfHourManila() {
  const manila = new Date(Date.now() + 8 * 60 * 60 * 1000);
  const minutes = manila.getUTCHours() * 60 + manila.getUTCMinutes();
  const rounded = Math.min(Math.ceil(minutes / 30) * 30, 23 * 60 + 30);
  const h = String(Math.floor(rounded / 60)).padStart(2, "0");
  const m = String(rounded % 60).padStart(2, "0");
  return `${h}:${m}`;
}

function bookingErrorMessage(message: string) {
  if (/overlap|conflict|already booked|court_booked/i.test(message)) {
    return "That court is already booked for this time.";
  }
  if (/closed|operating|hours/i.test(message)) {
    return "The court is closed at that time.";
  }
  if (/invalid_range/i.test(message)) return "Invalid time range.";
  return message || "Couldn't book the court.";
}

type PendingPayment = {
  feeCents: number;
  confirmLabel: string;
  onPay: (result: OpenPlayPaymentResult) => Promise<void>;
  onPayLater: () => Promise<void>;
};

export function NfcPlayerDialog() {
  const router = useRouter();
  const branchId = useAuthStore((s) => s.branch?.id ?? null);
  const open = useNfcScanStore((s) => s.open);
  const profile = useNfcScanStore((s) => s.profile);
  const close = useNfcScanStore((s) => s.close);
  const refresh = useNfcScanStore((s) => s.refresh);

  const [sessions, setSessions] = useState<QueueSessionCard[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [feeCents, setFeeCents] = useState<number | null>(null);
  const [working, setWorking] = useState(false);
  const [pendingPayment, setPendingPayment] = useState<PendingPayment | null>(null);

  const [bookOpen, setBookOpen] = useState(false);
  const [courts, setCourts] = useState<Court[]>([]);
  const [courtId, setCourtId] = useState("");
  const [bookDate, setBookDate] = useState(() => manilaDateString(0));
  const [bookTime, setBookTime] = useState(nextHalfHourManila);
  const [duration, setDuration] = useState(60);
  const [booking, setBooking] = useState(false);

  const player = profile?.player ?? null;
  const playerId = player?.id ?? null;
  const isActive = profile?.membership_status === "active";

  const loadSessions = useCallback(async () => {
    if (!branchId) return;
    setSessionsLoading(true);
    try {
      const rows = await listQueueSessionsForDate(
        createClient(),
        branchId,
        manilaDateString(0)
      );
      const live = rows.filter((s) => sessionPhase(s) !== "ended");
      setSessions(live);
      setSessionId((current) => {
        if (current && live.some((s) => s.id === current)) return current;
        const openSession = live.find((s) => sessionPhase(s) === "open");
        return (openSession ?? live[0])?.id ?? null;
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't load sessions");
    } finally {
      setSessionsLoading(false);
    }
  }, [branchId]);

  useEffect(() => {
    if (!open) return;
    void loadSessions();
  }, [open, playerId, loadSessions]);

  useEffect(() => {
    if (!open) {
      setBookOpen(false);
      setPendingPayment(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open || !bookOpen || !branchId || courts.length > 0) return;
    listCourts(createClient(), branchId)
      .then((rows) => {
        const usable = rows.filter((c) => c.status !== "maintenance");
        setCourts(usable);
        setCourtId((current) => current || usable[0]?.id || "");
      })
      .catch((err) =>
        toast.error(err instanceof Error ? err.message : "Couldn't load courts")
      );
  }, [open, bookOpen, branchId, courts.length]);

  const selectedSession = sessions.find((s) => s.id === sessionId) ?? null;
  const selectedPhase = selectedSession ? sessionPhase(selectedSession) : null;
  const registration = useMemo(
    () =>
      profile?.today_registrations.find((r) => r.session_id === sessionId) ?? null,
    [profile, sessionId]
  );

  useEffect(() => {
    if (!open || !sessionId || !playerId) {
      setFeeCents(null);
      return;
    }
    let cancelled = false;
    setFeeCents(null);
    getOpenPlayFeeForPlayer(createClient(), sessionId, playerId)
      .then((fee) => {
        if (!cancelled) setFeeCents(fee);
      })
      .catch(() => {
        if (!cancelled) setFeeCents(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, sessionId, playerId, profile]);

  const effectiveFee = registration ? registration.fee_cents : feeCents;
  const alreadyPaid = registration?.paid ?? false;

  const blockedReason = (() => {
    if (!selectedSession) return null;
    if (registration?.status === "checked_in" && registration.in_queue) {
      return "Already in queue";
    }
    if (registration?.status === "checked_in") {
      return "Checked in — joins the queue when the session opens";
    }
    return null;
  })();

  const actionLabel = selectedSession
    ? selectedPhase === "open"
      ? `Check in to ${sessionLabel(selectedSession)}`
      : `Early check-in for ${sessionLabel(selectedSession)}`
    : "Check in";

  async function finish(message: string) {
    toast.success(message);
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("open-play:session-updated", {
          detail: { sessionId: selectedSession?.id ?? null },
        })
      );
    }
    await Promise.all([refresh(), loadSessions()]);
  }

  async function runCheckIn() {
    if (!selectedSession || !player) return;
    const client = createClient();
    const name = player.nickname?.trim() || player.full_name;
    const isOpen = selectedPhase === "open";
    const doneMessage = isOpen
      ? `${name} checked in and added to the queue`
      : `${name} checked in early — joins the queue when it opens`;

    setWorking(true);
    try {
      if (!registration && isOpen) {
        const fee = feeCents ?? (await getOpenPlayFeeForPlayer(client, selectedSession.id, player.id));
        if (fee > 0) {
          setPendingPayment({
            feeCents: fee,
            confirmLabel: "Pay and check in",
            onPay: async (result) => {
              await addPlayerToQueue(client, selectedSession.id, player.id, {
                payment: {
                  paymentMethod: result.method,
                  amountTenderedCents: result.amountTenderedCents ?? null,
                },
              });
              await finish(doneMessage);
            },
            onPayLater: async () => {
              await addPlayerToQueue(client, selectedSession.id, player.id);
              await finish(doneMessage);
            },
          });
          return;
        }
        await addPlayerToQueue(client, selectedSession.id, player.id);
        await finish(doneMessage);
        return;
      }

      const reg = registration
        ? { id: registration.registration_id, fee: registration.fee_cents, paid: registration.paid }
        : await addPlayerRegistration(client, selectedSession.id, player.id).then((row) => ({
            id: row.id,
            fee: row.fee_cents ?? 0,
            paid: Boolean(row.paid_at),
          }));

      if (!reg.paid && reg.fee > 0) {
        setPendingPayment({
          feeCents: reg.fee,
          confirmLabel: "Pay and check in",
          onPay: async (result) => {
            await payRegistration(client, reg.id, {
              paymentMethod: result.method,
              amountTenderedCents: result.amountTenderedCents ?? null,
            });
            await checkInRegistration(client, reg.id);
            await finish(doneMessage);
          },
          onPayLater: async () => {
            await checkInRegistration(client, reg.id);
            await finish(doneMessage);
          },
        });
        return;
      }

      await checkInRegistration(client, reg.id);
      await finish(doneMessage);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Check-in failed");
      await refresh();
    } finally {
      setWorking(false);
    }
  }

  async function settlePayment(action: (p: PendingPayment) => Promise<void>) {
    if (!pendingPayment) return;
    setWorking(true);
    try {
      await action(pendingPayment);
      setPendingPayment(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Check-in failed");
    } finally {
      setWorking(false);
    }
  }

  async function submitBooking() {
    if (!player || !courtId || !bookDate || !bookTime) return;
    const startsAt = new Date(`${bookDate}T${bookTime}:00+08:00`);
    if (Number.isNaN(startsAt.getTime())) {
      toast.error("Enter a valid date and time");
      return;
    }
    const endsAt = new Date(startsAt.getTime() + duration * 60 * 1000);
    setBooking(true);
    try {
      await bookCourtForPlayer(createClient(), {
        courtId,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        playerId: player.id,
      });
      const court = courts.find((c) => c.id === courtId);
      toast.success(
        `${court?.name ?? "Court"} booked for ${player.full_name}, ${timeFormatter.format(
          startsAt
        )} – ${timeFormatter.format(endsAt)}`
      );
      setBookOpen(false);
    } catch (err) {
      toast.error(bookingErrorMessage(err instanceof Error ? err.message : ""));
    } finally {
      setBooking(false);
    }
  }

  if (!profile || !player) return null;

  const skillLabel =
    SKILL_LEVEL_LABELS[player.skill_level as SkillLevel] ?? player.skill_level;

  return (
    <>
      <Dialog open={open && !pendingPayment} onOpenChange={(next) => !next && close()}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary/15 text-base font-semibold text-primary">
                {initials(player.full_name)}
              </div>
              <div className="min-w-0 text-left">
                <DialogTitle className="truncate">{player.full_name}</DialogTitle>
                <DialogDescription className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span>{skillLabel}</span>
                  <span className="capitalize">· {player.gender}</span>
                  {player.phone ? (
                    <span className="inline-flex items-center gap-1">
                      · <Phone className="h-3 w-3" /> {player.phone}
                    </span>
                  ) : null}
                </DialogDescription>
              </div>
              <Nfc className="ml-auto h-5 w-5 shrink-0 text-muted-foreground" />
            </div>
          </DialogHeader>

          {isActive ? (
            <div className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  Active member
                  {profile.membership?.plan_name ? (
                    <Badge variant="success">{profile.membership.plan_name}</Badge>
                  ) : null}
                </div>
                {profile.membership ? (
                  <p className="text-muted-foreground">
                    Until {dateFormatter.format(new Date(profile.membership.ends_at))}
                  </p>
                ) : null}
                {profile.free_plays_per_day > 0 ? (
                  <p className="text-muted-foreground">
                    Free open play today: {profile.free_plays_left_today} of{" "}
                    {profile.free_plays_per_day} left
                  </p>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
              <div className="space-y-0.5">
                <p className="font-medium">
                  {profile.membership_status === "expired"
                    ? "Membership not active"
                    : "No membership"}
                </p>
                {profile.membership_status === "expired" && profile.membership ? (
                  <p className="text-muted-foreground">
                    Expired {dateFormatter.format(new Date(profile.membership.ends_at))}
                  </p>
                ) : null}
                <p className="text-muted-foreground">
                  Not eligible for free member open play. Regular fee applies.
                </p>
              </div>
            </div>
          )}

          <section className="space-y-2">
            <h3 className="text-sm font-semibold">Open play today</h3>
            {sessionsLoading && sessions.length === 0 ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading sessions…
              </div>
            ) : sessions.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No more open play sessions today.
              </p>
            ) : (
              <>
                <div className="grid gap-2">
                  {sessions.map((session) => {
                    const phase = sessionPhase(session);
                    const reg = profile.today_registrations.find(
                      (r) => r.session_id === session.id
                    );
                    const selected = session.id === sessionId;
                    return (
                      <button
                        key={session.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setSessionId(session.id)}
                        className={cn(
                          "flex items-center justify-between gap-2 rounded-lg border p-2.5 text-left text-sm transition-colors",
                          selected
                            ? "border-2 border-primary bg-primary/15 ring-2 ring-primary/30"
                            : "border-border hover:bg-muted/60"
                        )}
                      >
                        <div className="min-w-0">
                          <div className="truncate font-medium">{sessionLabel(session)}</div>
                          <div className="text-xs text-muted-foreground">
                            {sessionTimeRange(session)}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {reg ? (
                            <Badge variant="outline">
                              {reg.status === "checked_in"
                                ? reg.in_queue
                                  ? "In queue"
                                  : "Arrived"
                                : "Registered"}
                            </Badge>
                          ) : null}
                          <Badge variant={phase === "open" ? "success" : "warning"}>
                            {phase === "open" ? "Open" : "Upcoming"}
                          </Badge>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {selectedSession ? (
                  <div className="space-y-2 rounded-lg bg-muted/50 p-3">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-muted-foreground">Fee</span>
                      <span className="font-medium">
                        {alreadyPaid
                          ? "Paid"
                          : effectiveFee === null
                            ? "…"
                            : effectiveFee === 0
                              ? isActive
                                ? "Free (member)"
                                : "Free"
                              : formatCurrency(effectiveFee / 100)}
                      </span>
                    </div>
                    {blockedReason ? (
                      <Button className="w-full" variant="secondary" disabled>
                        <CheckCircle2 className="mr-2 h-4 w-4" />
                        {blockedReason}
                      </Button>
                    ) : (
                      <Button
                        className="w-full"
                        disabled={working || (!registration && feeCents === null)}
                        onClick={() => void runCheckIn()}
                      >
                        {working ? (
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        ) : (
                          <CheckCircle2 className="mr-2 h-4 w-4" />
                        )}
                        {actionLabel}
                      </Button>
                    )}
                  </div>
                ) : null}
              </>
            )}
          </section>

          <section className="space-y-2 border-t pt-3">
            <button
              type="button"
              className="flex w-full items-center justify-between text-sm font-semibold"
              aria-expanded={bookOpen}
              onClick={() => setBookOpen((v) => !v)}
            >
              <span className="inline-flex items-center gap-2">
                <CalendarPlus className="h-4 w-4" /> Book a court
              </span>
              <ChevronDown
                className={cn("h-4 w-4 transition-transform", bookOpen && "rotate-180")}
              />
            </button>
            {bookOpen ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="nfc-book-court">Court</Label>
                  <select
                    id="nfc-book-court"
                    className={selectClassName}
                    value={courtId}
                    onChange={(e) => setCourtId(e.target.value)}
                  >
                    {courts.length === 0 ? <option value="">Loading courts…</option> : null}
                    {courts.map((court) => (
                      <option key={court.id} value={court.id}>
                        {court.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="nfc-book-date">Date</Label>
                  <Input
                    id="nfc-book-date"
                    type="date"
                    value={bookDate}
                    min={manilaDateString(0)}
                    onChange={(e) => setBookDate(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="nfc-book-time">Start time</Label>
                  <Input
                    id="nfc-book-time"
                    type="time"
                    step={1800}
                    value={bookTime}
                    onChange={(e) => setBookTime(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="nfc-book-duration">Duration</Label>
                  <select
                    id="nfc-book-duration"
                    className={selectClassName}
                    value={duration}
                    onChange={(e) => setDuration(Number(e.target.value))}
                  >
                    {DURATIONS.map((d) => (
                      <option key={d.minutes} value={d.minutes}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </div>
                <Button
                  className="sm:col-span-2"
                  disabled={booking || !courtId}
                  onClick={() => void submitBooking()}
                >
                  {booking ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  Book court
                </Button>
              </div>
            ) : null}
          </section>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              variant="outline"
              onClick={() => {
                close();
                router.push("/players");
              }}
            >
              View player
            </Button>
            <Button variant="secondary" onClick={close}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {pendingPayment ? (
        <OpenPlayPaymentDialog
          open
          onOpenChange={(next) => {
            if (!next && !working) setPendingPayment(null);
          }}
          playerName={player.full_name}
          playerId={player.id}
          profileId={player.profile_id ?? null}
          feeCents={pendingPayment.feeCents}
          confirming={working}
          confirmLabel={pendingPayment.confirmLabel}
          onConfirm={(result) => settlePayment((p) => p.onPay(result))}
          onPayLater={() => settlePayment((p) => p.onPayLater())}
        />
      ) : null}
    </>
  );
}
