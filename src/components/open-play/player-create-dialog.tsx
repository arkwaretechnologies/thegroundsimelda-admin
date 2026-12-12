"use client";

import { useState } from "react";
import { Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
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
import {
  SKILL_LEVELS,
  SKILL_LEVEL_LABELS,
  type SkillLevel,
} from "@/lib/constants";
import type { OpenPlayPlayer } from "@/types";
import {
  createPlayer,
  updatePlayer,
  type PlayerInput,
} from "@/services/players";

const GENDERS = ["male", "female"] as const;
export type PlayerGender = (typeof GENDERS)[number];

export const playerSelectClassName =
  "flex h-10 w-full rounded-xl border border-border/70 bg-background/50 px-3 py-2 text-sm shadow-sm backdrop-blur-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30";

type PlayerFormState = {
  fullName: string;
  gender: PlayerGender;
  skillLevel: SkillLevel;
  address: string;
  phone: string;
  email: string;
};

export const emptyPlayerForm = (): PlayerFormState => ({
  fullName: "",
  gender: "male",
  skillLevel: "intermediate",
  address: "",
  phone: "",
  email: "",
});

export function playerFormToInput(form: PlayerFormState): PlayerInput {
  return {
    fullName: form.fullName.trim(),
    gender: form.gender,
    skillLevel: form.skillLevel,
    address: form.address.trim() || null,
    phone: form.phone.trim() || null,
    email: form.email.trim() || null,
  };
}

export function playerFormFromPlayer(player: OpenPlayPlayer): PlayerFormState {
  return {
    fullName: player.full_name,
    gender: player.gender,
    skillLevel: (player.skill_level as SkillLevel) || "intermediate",
    address: player.address ?? "",
    phone: player.phone ?? "",
    email: player.email ?? "",
  };
}

export function PlayerCreateDialog({
  open,
  onOpenChange,
  branchId,
  isDemoMode,
  demoPlayers,
  onDemoPlayersChange,
  editingPlayer,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  branchId: string | null | undefined;
  isDemoMode: boolean;
  demoPlayers: OpenPlayPlayer[];
  onDemoPlayersChange: (players: OpenPlayPlayer[]) => void;
  editingPlayer?: OpenPlayPlayer | null;
  onCreated?: (player: OpenPlayPlayer) => void;
}) {
  const editingId = editingPlayer?.id ?? null;
  const [form, setForm] = useState<PlayerFormState>(() =>
    editingPlayer ? playerFormFromPlayer(editingPlayer) : emptyPlayerForm()
  );
  const [saving, setSaving] = useState(false);

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setForm(emptyPlayerForm());
    } else if (editingPlayer) {
      setForm(playerFormFromPlayer(editingPlayer));
    }
    onOpenChange(next);
  };

  const savePlayer = async () => {
    const input = playerFormToInput(form);
    if (!input.fullName) {
      toast.error("Name is required");
      return;
    }

    setSaving(true);
    try {
      if (isDemoMode) {
        if (editingId) {
          onDemoPlayersChange(
            demoPlayers.map((p) =>
              p.id === editingId
                ? {
                    ...p,
                    full_name: input.fullName,
                    gender: input.gender,
                    skill_level: input.skillLevel,
                    address: input.address ?? null,
                    phone: input.phone ?? null,
                    email: input.email ?? null,
                    updated_at: new Date().toISOString(),
                  }
                : p
            )
          );
          toast.success("Player updated");
        } else {
          const now = new Date().toISOString();
          const created: OpenPlayPlayer = {
            id: `player-${Date.now()}`,
            branch_id: branchId ?? "branch-1",
            full_name: input.fullName,
            gender: input.gender,
            skill_level: input.skillLevel,
            address: input.address ?? null,
            phone: input.phone ?? null,
            email: input.email ?? null,
            created_at: now,
            updated_at: now,
            deleted_at: null,
          };
          onDemoPlayersChange([created, ...demoPlayers]);
          toast.success("Player created");
          onCreated?.(created);
        }
        handleOpenChange(false);
        return;
      }

      if (!branchId) {
        toast.error("Select a branch first");
        return;
      }

      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      if (editingId) {
        await updatePlayer(supabase, editingId, input);
        toast.success("Player updated");
      } else {
        const created = await createPlayer(supabase, branchId, input);
        toast.success("Player created");
        onCreated?.(created);
      }
      handleOpenChange(false);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to save player";
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {editingId ? "Edit player" : "Create player"}
          </DialogTitle>
          <DialogDescription>
            {editingId
              ? "Update this player’s details."
              : "Name, gender, and skill level are required."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="player-name">Name *</Label>
            <Input
              id="player-name"
              value={form.fullName}
              onChange={(e) =>
                setForm((f) => ({ ...f, fullName: e.target.value }))
              }
              placeholder="Player full name"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="player-gender">Gender *</Label>
            <select
              id="player-gender"
              className={playerSelectClassName}
              value={form.gender}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  gender: e.target.value as PlayerGender,
                }))
              }
            >
              {GENDERS.map((g) => (
                <option key={g} value={g}>
                  {g === "male" ? "Male" : "Female"}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="player-skill">Skill level *</Label>
            <select
              id="player-skill"
              className={playerSelectClassName}
              value={form.skillLevel}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  skillLevel: e.target.value as SkillLevel,
                }))
              }
            >
              {SKILL_LEVELS.map((skill) => (
                <option key={skill} value={skill}>
                  {SKILL_LEVEL_LABELS[skill]}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="player-address">Address</Label>
            <Input
              id="player-address"
              value={form.address}
              onChange={(e) =>
                setForm((f) => ({ ...f, address: e.target.value }))
              }
              placeholder="Optional"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="player-phone">Contact No.</Label>
            <Input
              id="player-phone"
              value={form.phone}
              onChange={(e) =>
                setForm((f) => ({ ...f, phone: e.target.value }))
              }
              placeholder="Optional"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="player-email">Email Address</Label>
            <Input
              id="player-email"
              type="email"
              value={form.email}
              onChange={(e) =>
                setForm((f) => ({ ...f, email: e.target.value }))
              }
              placeholder="Optional"
            />
          </div>
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={() => handleOpenChange(false)}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button type="button" onClick={() => void savePlayer()} disabled={saving}>
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Plus className="h-4 w-4" />
            )}
            {editingId ? "Save changes" : "Create player"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}