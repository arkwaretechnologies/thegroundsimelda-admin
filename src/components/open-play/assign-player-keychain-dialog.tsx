"use client";

import { useEffect, useState } from "react";
import { CreditCard, Loader2 } from "lucide-react";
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
import {
  assignPlayerKeychain,
  clearPlayerKeychain,
} from "@/services/players";
import type { OpenPlayPlayer } from "@/types";
import { playerListDisplayName } from "@/components/open-play/player-form-fields";

function keychainErrorMessage(err: unknown, fallback: string): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "object" &&
          err !== null &&
          "message" in err &&
          typeof (err as { message: unknown }).message === "string"
        ? (err as { message: string }).message
        : fallback;
  if (/already assigned to another player/i.test(raw)) {
    return "This keychain is already assigned to another player at this branch.";
  }
  if (/nfc keychain uid is required/i.test(raw)) {
    return "Enter or scan a keychain UID first.";
  }
  if (/player not found/i.test(raw)) {
    return "Player not found for this branch.";
  }
  if (/staff only/i.test(raw)) {
    return "You need staff access for this branch to assign keychains.";
  }
  if (/unique|duplicate key/i.test(raw)) {
    return "This keychain UID is already in use.";
  }
  return raw.trim() || fallback;
}

export function AssignPlayerKeychainDialog({
  open,
  onOpenChange,
  player,
  branchId,
  isDemoMode,
  onAssigned,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  player: OpenPlayPlayer | null;
  branchId: string | null | undefined;
  isDemoMode: boolean;
  onAssigned: (updated: OpenPlayPlayer) => void;
}) {
  const [uid, setUid] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setUid(player?.nfc_keychain_uid ?? "");
    }
  }, [open, player?.nfc_keychain_uid]);

  if (!player) return null;

  const displayName = playerListDisplayName(player);
  const currentUid = player.nfc_keychain_uid;

  const close = () => onOpenChange(false);

  const save = async () => {
    const trimmed = uid.trim();
    if (!trimmed) {
      toast.error("Enter the NFC keychain number");
      return;
    }
    if (isDemoMode) {
      onAssigned({ ...player, nfc_keychain_uid: trimmed });
      toast.success(`Keychain assigned to ${displayName}`);
      close();
      return;
    }
    if (!branchId) {
      toast.error("Branch is not set");
      return;
    }
    setSaving(true);
    try {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      const updated = await assignPlayerKeychain(
        supabase,
        player.id,
        branchId,
        trimmed
      );
      onAssigned(updated);
      toast.success(`Keychain assigned to ${displayName}`);
      close();
    } catch (err) {
      toast.error(
        keychainErrorMessage(err, "Could not assign keychain")
      );
    } finally {
      setSaving(false);
    }
  };

  const clear = async () => {
    if (isDemoMode) {
      onAssigned({ ...player, nfc_keychain_uid: null });
      toast.success(`Keychain cleared for ${displayName}`);
      close();
      return;
    }
    setSaving(true);
    try {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      const updated = await clearPlayerKeychain(supabase, player.id);
      onAssigned(updated);
      toast.success(`Keychain cleared for ${displayName}`);
      close();
    } catch (err) {
      toast.error(
        keychainErrorMessage(err, "Could not clear keychain")
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Assign NFC keychain</DialogTitle>
          <DialogDescription>
            Staff-only. Scan or paste the keychain UID for{" "}
            <span className="font-medium text-foreground">{displayName}</span>.
            This is not part of the player signup form.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {currentUid ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">Current:</span>
              <Badge variant="secondary" className="font-mono text-xs">
                {currentUid}
              </Badge>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              No keychain assigned yet.
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="player-nfc-uid">NFC keychain UID</Label>
            <Input
              id="player-nfc-uid"
              value={uid}
              onChange={(e) => setUid(e.target.value)}
              placeholder="Scan or type UID"
              className="font-mono"
              autoFocus
            />
          </div>
        </div>
        <DialogFooter className="gap-2 sm:gap-0">
          {currentUid ? (
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              onClick={() => void clear()}
            >
              Clear
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            onClick={close}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button type="button" onClick={() => void save()} disabled={saving}>
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CreditCard className="h-4 w-4" />
            )}
            {currentUid ? "Replace" : "Assign"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}