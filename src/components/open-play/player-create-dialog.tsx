"use client";

import { useState } from "react";
import { Loader2, Plus } from "lucide-react";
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
import {
  PlayerFormFields,
  emptyPlayerForm,
  playerFormFromPlayer,
  playerFormToInput,
  playerSelectClassName,
  type PlayerFormState,
} from "@/components/open-play/player-form-fields";
import type { OpenPlayPlayer } from "@/types";
import { createPlayer, updatePlayer } from "@/services/players";
import { sendPlayerWelcomeEmail } from "@/services/player-welcome";

export {
  emptyPlayerForm,
  playerFormFromPlayer,
  playerFormToInput,
  playerSelectClassName,
};
export type { PlayerFormState };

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
      toast.error("Full name is required");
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
                    nickname: input.nickname ?? null,
                    gender: input.gender,
                    skill_level: input.skillLevel,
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
            nickname: input.nickname ?? null,
            gender: input.gender,
            skill_level: input.skillLevel,
            address: null,
            phone: input.phone ?? null,
            email: input.email ?? null,
            nfc_keychain_uid: null,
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
        const updated = await updatePlayer(supabase, editingId, input);
        toast.success("Player updated");
        onCreated?.(updated);
      } else {
        const created = await createPlayer(supabase, branchId, input);
        toast.success("Player created");
        if (input.email?.trim()) {
          try {
            const welcome = await sendPlayerWelcomeEmail(branchId, input);
            if (welcome.sent) {
              toast.success(
                "Welcome email sent with a link to create their password"
              );
            }
          } catch (welcomeErr) {
            const welcomeMessage =
              welcomeErr instanceof Error
                ? welcomeErr.message
                : "Welcome email could not be sent";
            toast.error(welcomeMessage);
          }
        }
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
              ? "Update contact details and open-play profile."
              : "Full name, gender, and skill level are required."}
          </DialogDescription>
        </DialogHeader>
        <PlayerFormFields form={form} onChange={setForm} idPrefix="create" />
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