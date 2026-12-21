"use client";

import { useEffect, useState } from "react";
import { Check, Loader2, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { createClient } from "@/lib/supabase/client";
import { SKILL_LEVEL_LABELS, type SkillLevel } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { searchPlayers } from "@/services/players";
import { playerListDisplayName } from "@/components/open-play/player-form-fields";
import type { OpenPlayPlayer } from "@/types";

type BookingMode = "guest" | "player";

export function WalkInReservationDialog({
  open,
  onOpenChange,
  slotLabel,
  courtId,
  startsAt,
  endsAt,
  branchId,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  slotLabel: string | null;
  courtId: string;
  startsAt: string | null;
  endsAt: string | null;
  branchId: string | null;
  onSuccess: () => void;
}) {
  const [mode, setMode] = useState<BookingMode>("guest");
  const [walkInLabel, setWalkInLabel] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<OpenPlayPlayer[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedPlayer, setSelectedPlayer] = useState<OpenPlayPlayer | null>(
    null
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) {
      setMode("guest");
      setWalkInLabel("");
      setQuery("");
      setResults([]);
      setSelectedPlayer(null);
      setSaving(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open || mode !== "player") return;
    if (!branchId) {
      setResults([]);
      return;
    }

    let cancelled = false;
    const handle = setTimeout(() => {
      setSearching(true);
      void searchPlayers(createClient(), branchId, query.trim(), {
        page: 1,
        pageSize: 20,
      })
        .then((res) => {
          if (!cancelled) setResults(res.players);
        })
        .catch(() => {
          if (!cancelled) setResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [open, mode, branchId, query]);

  async function handleConfirm() {
    if (!startsAt || !endsAt) return;
    if (mode === "player" && !selectedPlayer) return;

    setSaving(true);
    try {
      const payload =
        mode === "player" && selectedPlayer
          ? {
              court_id: courtId,
              starts_at: startsAt,
              ends_at: endsAt,
              player_id: selectedPlayer.id,
            }
          : {
              court_id: courtId,
              starts_at: startsAt,
              ends_at: endsAt,
              walk_in_label: walkInLabel.trim() || undefined,
            };

      const res = await fetch("/api/reservations/walk-in", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Reservation failed");
        return;
      }

      toast.success(
        mode === "player" && selectedPlayer
          ? `Court booked for ${playerListDisplayName(selectedPlayer)}`
          : "Walk-in reservation saved"
      );
      onOpenChange(false);
      onSuccess();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Reservation failed");
    } finally {
      setSaving(false);
    }
  }

  const canConfirm =
    Boolean(startsAt && endsAt) &&
    !saving &&
    (mode === "guest" || Boolean(selectedPlayer));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Walk-in reservation</DialogTitle>
          <DialogDescription>
            {slotLabel
              ? `Reserve ${slotLabel}.`
              : "Select consecutive open hours on one day."}
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={mode}
          onValueChange={(v) => setMode(v as BookingMode)}
          className="space-y-4"
        >
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="guest">Guest walk-in</TabsTrigger>
            <TabsTrigger value="player">Search player</TabsTrigger>
          </TabsList>

          <TabsContent value="guest" className="mt-0 space-y-2">
            <Label htmlFor="walk-in-label">Guest name (optional)</Label>
            <Input
              id="walk-in-label"
              value={walkInLabel}
              onChange={(e) => setWalkInLabel(e.target.value)}
              placeholder="Guest name"
              autoFocus
            />
          </TabsContent>

          <TabsContent value="player" className="mt-0 space-y-3">
            {!branchId ? (
              <p className="text-sm text-muted-foreground">
                Select a branch to search existing players.
              </p>
            ) : (
              <>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    className="pl-9"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search player name or phone…"
                    autoFocus
                  />
                </div>

                <div className="max-h-56 space-y-1 overflow-y-auto rounded-xl border border-border/60 p-1.5">
                  {searching && results.length === 0 ? (
                    <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Searching…
                    </div>
                  ) : results.length === 0 ? (
                    <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                      {query.trim()
                        ? "No matching players found."
                        : "Type a player name to search."}
                    </p>
                  ) : (
                    results.map((player) => {
                      const isSelected = selectedPlayer?.id === player.id;
                      const skill =
                        SKILL_LEVEL_LABELS[player.skill_level as SkillLevel] ??
                        player.skill_level;
                      return (
                        <button
                          key={player.id}
                          type="button"
                          onClick={() => setSelectedPlayer(player)}
                          className={cn(
                            "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors",
                            isSelected
                              ? "bg-primary/15 text-foreground ring-1 ring-primary/40"
                              : "hover:bg-accent"
                          )}
                        >
                          <div className="min-w-0">
                            <p className="truncate font-medium">
                              {playerListDisplayName(player)}
                            </p>
                            <p className="truncate text-xs text-muted-foreground">
                              {skill}
                              {player.phone ? ` · ${player.phone}` : ""}
                            </p>
                          </div>
                          {isSelected ? (
                            <Check className="h-4 w-4 shrink-0 text-primary" />
                          ) : null}
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </TabsContent>
        </Tabs>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!canConfirm}
            onClick={() => void handleConfirm()}
          >
            {saving ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Saving…
              </>
            ) : mode === "player" ? (
              "Book for player"
            ) : (
              "Confirm walk-in"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
