"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Search,
  UserPlus,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PlayerCreateDialog } from "@/components/open-play/player-create-dialog";
import {
  OpenPlayPaymentDialog,
  type OpenPlayPaymentResult,
} from "@/components/open-play/open-play-payment-dialog";
import { DEMO_MEMBERS } from "@/lib/demo-data";
import {
  SKILL_LEVEL_LABELS,
  type MatchingStyle,
  type SkillLevel,
} from "@/lib/constants";
import { listMembers } from "@/services/members";
import { searchPlayers } from "@/services/players";
import { getBranchFeeDefaults } from "@/services/branch-services";
import type { Member, OpenPlayPlayer } from "@/types";

export type PlayerFindIntent = "roster" | "queue";

type PageSize = 20 | 50;

type LaneOption = { key: string; label: string };

function defaultLaneForStyle(
  style: MatchingStyle,
  skill: SkillLevel,
  lanes: LaneOption[]
): string {
  if (style === "skill_separated" || style === "skill_courts") {
    return skill;
  }
  return lanes[0]?.key ?? "main";
}

type SearchHit =
  | { kind: "member"; member: Member }
  | { kind: "player"; player: OpenPlayPlayer };

export function PlayerFindModal({
  open,
  onOpenChange,
  branchId,
  isDemoMode,
  demoPlayers,
  onDemoPlayersChange,
  intents,
  matchingStyle,
  lanes,
  excludedRosterPlayerIds,
  excludedQueuePlayerIds,
  disabled,
  onAddMemberToRoster,
  onAddPlayerToRoster,
  onAddPlayerToQueue,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  branchId: string | null | undefined;
  isDemoMode: boolean;
  demoPlayers: OpenPlayPlayer[];
  onDemoPlayersChange: (players: OpenPlayPlayer[]) => void;
  intents: PlayerFindIntent[];
  matchingStyle: MatchingStyle;
  lanes: LaneOption[];
  excludedRosterPlayerIds?: Iterable<string>;
  excludedQueuePlayerIds?: Iterable<string>;
  disabled?: boolean;
  onAddMemberToRoster: (member: Member) => Promise<void>;
  onAddPlayerToRoster: (player: OpenPlayPlayer) => Promise<void>;
  onAddPlayerToQueue: (
    player: OpenPlayPlayer,
    lane: string,
    payment?: OpenPlayPaymentResult
  ) => Promise<void>;
}) {
  const rosterExcluded = useMemo(
    () => new Set(excludedRosterPlayerIds ?? []),
    [excludedRosterPlayerIds]
  );
  const queueExcluded = useMemo(
    () => new Set(excludedQueuePlayerIds ?? []),
    [excludedQueuePlayerIds]
  );

  const defaultIntent = intents[0] ?? "roster";
  const [intent, setIntent] = useState<PlayerFindIntent>(defaultIntent);
  const [query, setQuery] = useState("");
  const [memberResults, setMemberResults] = useState<Member[]>([]);
  const [playerResults, setPlayerResults] = useState<OpenPlayPlayer[]>([]);
  const [playerTotal, setPlayerTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize: PageSize = 20;
  const [searching, setSearching] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [pendingQueuePlayer, setPendingQueuePlayer] =
    useState<OpenPlayPlayer | null>(null);
  const [pendingLane, setPendingLane] = useState<string>("main");
  const [queueFeeCents, setQueueFeeCents] = useState(0);
  const [confirmingQueuePay, setConfirmingQueuePay] = useState(false);
  const [lanePickerPlayer, setLanePickerPlayer] =
    useState<OpenPlayPlayer | null>(null);
  const searchSeq = useRef(0);

  const showRosterIntent = intents.includes("roster");
  const showQueueIntent = intents.includes("queue");
  const multiLane = lanes.length > 1;

  const filteredDemo = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = demoPlayers.filter((p) => !p.deleted_at);
    if (!q) return list;
    return list.filter(
      (p) =>
        p.full_name.toLowerCase().includes(q) ||
        (p.phone ?? "").toLowerCase().includes(q) ||
        (p.email ?? "").toLowerCase().includes(q)
    );
  }, [demoPlayers, query]);

  const playerTotalPages = Math.max(1, Math.ceil(playerTotal / pageSize));

  const resetModalState = () => {
    setIntent(defaultIntent);
    setQuery("");
    setMemberResults([]);
    setPlayerResults([]);
    setPage(1);
    setLanePickerPlayer(null);
    setPendingQueuePlayer(null);
  };

  const handleOpenChange = (next: boolean) => {
    if (!next) resetModalState();
    onOpenChange(next);
  };

  useEffect(() => {
    if (open) setIntent(defaultIntent);
  }, [open, defaultIntent]);

  useEffect(() => {
    setPage(1);
  }, [query, pageSize, intent]);

  useEffect(() => {
    let cancelled = false;
    const q = query.trim();

    async function searchMembers() {
      if (intent !== "roster" || q.length < 1) {
        setMemberResults([]);
        return;
      }
      try {
        if (isDemoMode) {
          const filtered = DEMO_MEMBERS.filter((m) =>
            m.full_name.toLowerCase().includes(q.toLowerCase())
          ).slice(0, 8);
          if (!cancelled) setMemberResults(filtered);
          return;
        }
        const { createClient } = await import("@/lib/supabase/client");
        const supabase = createClient();
        const result = await listMembers(supabase, {
          branchId: branchId ?? undefined,
          search: q,
          pageSize: 8,
        });
        if (!cancelled) setMemberResults(result.data);
      } catch {
        if (!cancelled) setMemberResults([]);
      }
    }

    void searchMembers();
    return () => {
      cancelled = true;
    };
  }, [query, intent, isDemoMode, branchId]);

  useEffect(() => {
    if (isDemoMode) {
      const pages = Math.max(1, Math.ceil(filteredDemo.length / pageSize));
      const safePage = Math.min(page, pages);
      const start = (safePage - 1) * pageSize;
      setPlayerTotal(filteredDemo.length);
      setPlayerResults(filteredDemo.slice(start, start + pageSize));
      setSearching(false);
      return;
    }

    if (!branchId) {
      setPlayerResults([]);
      setPlayerTotal(0);
      return;
    }

    let cancelled = false;
    const seq = ++searchSeq.current;
    const handle = window.setTimeout(() => {
      void (async () => {
        setSearching(true);
        try {
          const { createClient } = await import("@/lib/supabase/client");
          const supabase = createClient();
          const result = await searchPlayers(supabase, branchId, query, {
            page,
            pageSize,
          });
          if (!cancelled && seq === searchSeq.current) {
            setPlayerResults(result.players);
            setPlayerTotal(result.total);
          }
        } catch (err) {
          if (!cancelled && seq === searchSeq.current) {
            const message =
              err instanceof Error ? err.message : "Failed to search players";
            toast.error(message);
          }
        } finally {
          if (!cancelled && seq === searchSeq.current) setSearching(false);
        }
      })();
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [isDemoMode, branchId, query, page, pageSize, filteredDemo]);

  const startQueueAdd = async (player: OpenPlayPlayer) => {
    if (queueExcluded.has(player.id)) {
      toast.error("Player already in queue");
      return;
    }
    const skill = (player.skill_level as SkillLevel) || "intermediate";
    const lane = defaultLaneForStyle(matchingStyle, skill, lanes);
    if (multiLane) {
      setLanePickerPlayer(player);
      setPendingLane(lane);
      return;
    }
    await finishQueueAdd(player, lane);
  };

  const finishQueueAdd = async (
    player: OpenPlayPlayer,
    lane: string,
    payment?: OpenPlayPaymentResult
  ) => {
    setBusyId(player.id);
    try {
      if (!payment) {
        let feeCents = 15000;
        if (isDemoMode) {
          feeCents = 15000;
        } else if (branchId) {
          const { createClient } = await import("@/lib/supabase/client");
          const supabase = createClient();
          const fees = await getBranchFeeDefaults(supabase, branchId);
          feeCents =
            fees.walk_in_open_play_fee_cents ||
            fees.default_open_play_fee_cents ||
            0;
        }
        if (feeCents > 0 && !payment) {
          setQueueFeeCents(feeCents);
          setPendingQueuePlayer(player);
          setPendingLane(lane);
          return;
        }
      }
      await onAddPlayerToQueue(player, lane, payment);
      handleOpenChange(false);
    } catch {
      // Parent shows errors.
    } finally {
      setBusyId(null);
    }
  };

  const onQueuePaymentConfirm = async (result: OpenPlayPaymentResult) => {
    if (!pendingQueuePlayer) return;
    setConfirmingQueuePay(true);
    try {
      await onAddPlayerToQueue(pendingQueuePlayer, pendingLane, result);
      setPendingQueuePlayer(null);
      handleOpenChange(false);
    } catch {
      // Parent shows errors.
    } finally {
      setConfirmingQueuePay(false);
    }
  };

  const selectHit = async (hit: SearchHit) => {
    if (disabled) return;
    if (hit.kind === "member") {
      if (intent !== "roster") {
        toast.message("Add members from the roster flow", {
          description:
            "Choose “Add to session roster”, add the member, then check them in from the table.",
        });
        return;
      }
      setBusyId(hit.member.id);
      try {
        await onAddMemberToRoster(hit.member);
        handleOpenChange(false);
      } finally {
        setBusyId(null);
      }
      return;
    }

    const player = hit.player;
    if (intent === "roster") {
      if (rosterExcluded.has(player.id)) {
        toast.error("Player already on session roster");
        return;
      }
      setBusyId(player.id);
      try {
        await onAddPlayerToRoster(player);
        handleOpenChange(false);
      } finally {
        setBusyId(null);
      }
      return;
    }

    await startQueueAdd(player);
  };

  const linkedProfileIds = useMemo(
    () =>
      new Set(
        playerResults
          .map((p) => p.profile_id)
          .filter((id): id is string => Boolean(id))
      ),
    [playerResults]
  );

  const memberHits =
    intent === "roster"
      ? memberResults
          .filter((m) => !linkedProfileIds.has(m.id))
          .map((m) => ({ kind: "member" as const, member: m }))
      : ([] as { kind: "member"; member: Member }[]);
  const playerHits = playerResults.map((p) => ({
    kind: "player" as const,
    player: p,
  }));

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="flex max-h-[90vh] max-w-lg flex-col overflow-hidden">
          <DialogHeader>
            <DialogTitle>Find player</DialogTitle>
            <DialogDescription>
              Search members and walk-in players, or create a new player.
            </DialogDescription>
          </DialogHeader>

          {showRosterIntent && showQueueIntent ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant={intent === "roster" ? "default" : "outline"}
                onClick={() => setIntent("roster")}
              >
                Add to session roster
              </Button>
              <Button
                type="button"
                size="sm"
                variant={intent === "queue" ? "default" : "outline"}
                onClick={() => setIntent("queue")}
              >
                Add to live queue
              </Button>
            </div>
          ) : null}

          <div className="space-y-2">
            <div className="flex gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="pl-9"
                  placeholder={
                    intent === "queue"
                      ? "Search walk-in players…"
                      : "Search members or players…"
                  }
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  autoFocus
                />
              </div>
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => setCreateOpen(true)}
                disabled={disabled}
                title="Create player"
              >
                <Plus className="h-4 w-4" />
              </Button>
            </div>
            {searching ? (
              <p className="text-xs text-muted-foreground">Searching…</p>
            ) : null}
          </div>

          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto rounded-xl border border-border/60 p-2">
            {memberHits.length === 0 && playerHits.length === 0 ? (
              <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                {query.trim()
                  ? "No matches. Create a player or try another search."
                  : "Type to search or create a new player."}
              </p>
            ) : (
              <>
                {memberHits.map((hit) => (
                  <button
                    key={`m-${hit.member.id}`}
                    type="button"
                    disabled={disabled || busyId === hit.member.id}
                    onClick={() => void selectHit(hit)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left hover:bg-accent"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium">
                          {hit.member.full_name}
                        </span>
                        <Badge variant="outline" className="text-[10px]">
                          Member
                        </Badge>
                      </div>
                    </div>
                    <UserPlus className="h-4 w-4 shrink-0 text-muted-foreground" />
                  </button>
                ))}
                {playerHits.map((hit) => {
                  const p = hit.player;
                  const excluded =
                    intent === "queue"
                      ? queueExcluded.has(p.id)
                      : rosterExcluded.has(p.id);
                  return (
                    <button
                      key={`p-${p.id}`}
                      type="button"
                      disabled={disabled || busyId === p.id || excluded}
                      onClick={() => void selectHit(hit)}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left hover:bg-accent disabled:opacity-60"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-medium">
                            {p.full_name}
                          </span>
                          <Badge variant="outline" className="text-[10px]">
                            {p.profile_id ? "Member" : "Player"}
                          </Badge>
                          {excluded ? (
                            <span className="text-[10px] text-muted-foreground">
                              {intent === "queue" ? "In queue" : "On roster"}
                            </span>
                          ) : null}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {SKILL_LEVEL_LABELS[p.skill_level as SkillLevel] ??
                            p.skill_level}
                          {p.phone ? ` · ${p.phone}` : ""}
                        </p>
                      </div>
                      <UserPlus className="h-4 w-4 shrink-0 text-muted-foreground" />
                    </button>
                  );
                })}
              </>
            )}
          </div>

          {intent === "queue" && playerTotal > pageSize ? (
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>
                {(page - 1) * pageSize + 1}–
                {Math.min(page * pageSize, playerTotal)} of {playerTotal}
              </span>
              <div className="flex gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={page >= playerTotalPages}
                  onClick={() =>
                    setPage((p) => Math.min(playerTotalPages, p + 1))
                  }
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          ) : null}

          <DialogFooter className="text-left sm:justify-start">
            <p className="text-[11px] text-muted-foreground">
              {intent === "queue"
                ? "Walk-in players join the live queue (and session roster when needed)."
                : "Members and walk-in players can be added to this session’s schedule."}
            </p>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={lanePickerPlayer !== null}
        onOpenChange={(o) => {
          if (!o) setLanePickerPlayer(null);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Queue section</DialogTitle>
            <DialogDescription>
              Where should {lanePickerPlayer?.full_name} wait?
            </DialogDescription>
          </DialogHeader>
          <LanePicker
            lanes={lanes}
            value={pendingLane}
            onChange={setPendingLane}
          />
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setLanePickerPlayer(null)}
            >
              Back
            </Button>
            <Button
              onClick={() => {
                const player = lanePickerPlayer;
                if (!player) return;
                setLanePickerPlayer(null);
                void finishQueueAdd(player, pendingLane);
              }}
            >
              Continue
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PlayerCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        branchId={branchId}
        isDemoMode={isDemoMode}
        demoPlayers={demoPlayers}
        onDemoPlayersChange={onDemoPlayersChange}
        onCreated={(player) => {
          if (intent === "queue") {
            void startQueueAdd(player);
          } else {
            void onAddPlayerToRoster(player).then(() => handleOpenChange(false));
          }
        }}
      />

      <OpenPlayPaymentDialog
        open={!!pendingQueuePlayer}
        onOpenChange={(o) => {
          if (!o) setPendingQueuePlayer(null);
        }}
        playerName={pendingQueuePlayer?.full_name ?? ""}
        playerId={pendingQueuePlayer?.id ?? null}
        profileId={pendingQueuePlayer?.profile_id ?? null}
        feeCents={queueFeeCents}
        confirming={confirmingQueuePay}
        onConfirm={onQueuePaymentConfirm}
        onPayLater={async () => {
          if (!pendingQueuePlayer) return;
          setConfirmingQueuePay(true);
          try {
            await onAddPlayerToQueue(pendingQueuePlayer, pendingLane);
            setPendingQueuePlayer(null);
            handleOpenChange(false);
          } catch {
            // Parent shows errors.
          } finally {
            setConfirmingQueuePay(false);
          }
        }}
      />
    </>
  );
}

function LanePicker({
  lanes,
  value,
  onChange,
}: {
  lanes: LaneOption[];
  value: string;
  onChange: (lane: string) => void;
}) {
  return (
    <div className="space-y-2">
      <Label className="text-xs text-muted-foreground">Section</Label>
      <div className="flex flex-col gap-1.5">
        {lanes.map((lane) => (
          <label
            key={lane.key}
            className="flex cursor-pointer items-center gap-2 rounded-lg border border-border/60 px-3 py-2 text-sm"
          >
            <input
              type="radio"
              name="queue-lane"
              className="h-4 w-4"
              checked={value === lane.key}
              onChange={() => onChange(lane.key)}
            />
            {lane.label}
          </label>
        ))}
      </div>
    </div>
  );
}