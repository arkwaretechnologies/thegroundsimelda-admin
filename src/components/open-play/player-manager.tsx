"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Loader2,
  Mail,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { OpenPlayPlayer } from "@/types";
import type { SkillLevel } from "@/lib/constants";
import {
  createPlayer,
  deletePlayer,
  permanentlyDeletePlayer,
  restorePlayer,
  searchDeletedPlayers,
  searchPlayers,
  updatePlayer,
} from "@/services/players";
import { canAccessModule, canPerform } from "@/lib/permissions";
import { ActivateMembershipDialog } from "@/components/memberships/activate-membership-dialog";
import { listActiveMemberships } from "@/services/memberships";
import {
  sendPlayerPasswordResetLink,
  sendPlayerWelcomeEmail,
} from "@/services/player-welcome";
import { canAssignPlayerKeychain } from "@/lib/player-permissions";
import { useAuthStore } from "@/store";
import { formatDate } from "@/lib/utils";
import {
  PlayerFormFields,
  emptyPlayerForm,
  playerFormFromPlayer,
  playerFormToInput,
  playerListDisplayName,
  playerListMetaLine,
  type PlayerFormState,
} from "@/components/open-play/player-form-fields";
import { AssignPlayerKeychainDialog } from "@/components/open-play/assign-player-keychain-dialog";

const PAGE_SIZES = [20, 50, 100] as const;
type PageSize = (typeof PAGE_SIZES)[number];

const selectClassName =
  "flex h-10 w-full rounded-xl border border-border/70 bg-background/50 px-3 py-2 text-sm shadow-sm backdrop-blur-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30";

const pageSizeSelectClassName =
  "flex h-8 rounded-lg border border-border/70 bg-background/50 px-2 text-xs shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30";

export function PlayerManager({
  branchId,
  isDemoMode,
  demoPlayers,
  onDemoPlayersChange,
  variant = "picker",
  actionLabel = "Add",
  onSelectPlayer,
  disabled,
  excludedPlayerIds,
  excludedActionLabel = "On schedule",
}: {
  branchId: string | null | undefined;
  isDemoMode: boolean;
  demoPlayers: OpenPlayPlayer[];
  onDemoPlayersChange: (players: OpenPlayPlayer[]) => void;
  variant?: "picker" | "directory";
  actionLabel?: string;
  onSelectPlayer?: (player: OpenPlayPlayer) => Promise<void> | void;
  disabled?: boolean;
  excludedPlayerIds?: Iterable<string>;
  excludedActionLabel?: string;
}) {
  const { role, staff } = useAuthStore();
  const adminModules = staff?.admin_modules ?? null;
  const isDirectory = variant === "directory";
  const isSuperAdmin = role === "super_admin";
  const canDelete = canPerform(role, "delete");
  const canAssignKeychain = canAssignPlayerKeychain(role);
  const canActivateMembership =
    isDirectory &&
    canAccessModule(role, "memberships", adminModules) &&
    canPerform(role, "create");
  const canSendPasswordReset =
    isDirectory && canPerform(role, "edit");
  const excludedIds = useMemo(
    () => new Set(excludedPlayerIds ?? []),
    [excludedPlayerIds]
  );
  const [query, setQuery] = useState("");
  const [viewMode, setViewMode] = useState<"active" | "deleted">("active");
  const showingDeleted = isDirectory && isSuperAdmin && viewMode === "deleted";
  const [results, setResults] = useState<OpenPlayPlayer[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSize>(20);
  const [listVersion, setListVersion] = useState(0);
  const [searching, setSearching] = useState(false);
  const [form, setForm] = useState<PlayerFormState>(emptyPlayerForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingPlayer, setEditingPlayer] = useState<OpenPlayPlayer | null>(
    null
  );
  const [formOpen, setFormOpen] = useState(false);
  const [keychainOpen, setKeychainOpen] = useState(false);
  const [keychainPlayer, setKeychainPlayer] = useState<OpenPlayPlayer | null>(
    null
  );
  const [deleteTarget, setDeleteTarget] = useState<OpenPlayPlayer | null>(null);
  const [deletePermanent, setDeletePermanent] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [membershipOpen, setMembershipOpen] = useState(false);
  const [membershipPlayer, setMembershipPlayer] =
    useState<OpenPlayPlayer | null>(null);
  const [activeMembershipProfileIds, setActiveMembershipProfileIds] = useState(
    () => new Set<string>()
  );
  const [membershipStatusVersion, setMembershipStatusVersion] = useState(0);
  const searchSeq = useRef(0);

  const filteredDemo = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = demoPlayers.filter((p) => !p.deleted_at);
    if (!q) return list;
    return list.filter(
      (p) =>
        p.full_name.toLowerCase().includes(q) ||
        (p.nickname ?? "").toLowerCase().includes(q) ||
        (p.phone ?? "").toLowerCase().includes(q) ||
        (p.email ?? "").toLowerCase().includes(q)
    );
  }, [demoPlayers, query]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const reloadList = (opts?: { page?: number }) => {
    if (opts?.page != null) setPage(opts.page);
    setListVersion((v) => v + 1);
  };

  const removeFromResults = (playerId: string) => {
    setResults((prev) => prev.filter((p) => p.id !== playerId));
    setTotal((t) => Math.max(0, t - 1));
  };

  useEffect(() => {
    setPage(1);
  }, [query, pageSize, viewMode]);

  useEffect(() => {
    if (isDemoMode) {
      if (showingDeleted) {
        setTotal(0);
        setResults([]);
        return;
      }
      const pages = Math.max(1, Math.ceil(filteredDemo.length / pageSize));
      if (page > pages) {
        setPage(pages);
        return;
      }
      const start = (page - 1) * pageSize;
      setTotal(filteredDemo.length);
      setResults(filteredDemo.slice(start, start + pageSize));
      return;
    }

    if (!branchId) {
      setResults([]);
      setTotal(0);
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
          const result = showingDeleted
            ? await searchDeletedPlayers(supabase, branchId, query, {
                page,
                pageSize,
              })
            : await searchPlayers(supabase, branchId, query, {
                page,
                pageSize,
              });
          if (!cancelled && seq === searchSeq.current) {
            setResults(result.players);
            setTotal(result.total);
            if (page > result.totalPages) setPage(result.totalPages);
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
  }, [
    isDemoMode,
    branchId,
    query,
    page,
    pageSize,
    filteredDemo,
    listVersion,
    showingDeleted,
  ]);

  useEffect(() => {
    if (!canActivateMembership || !branchId || isDemoMode) {
      setActiveMembershipProfileIds(new Set());
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const { createClient } = await import("@/lib/supabase/client");
        const supabase = createClient();
        const rows = await listActiveMemberships(supabase, branchId);
        if (cancelled) return;
        setActiveMembershipProfileIds(
          new Set(rows.map((row) => row.profile_id))
        );
      } catch {
        if (!cancelled) setActiveMembershipProfileIds(new Set());
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    canActivateMembership,
    branchId,
    isDemoMode,
    listVersion,
    membershipStatusVersion,
    membershipOpen,
  ]);

  // Welcome link until a welcome/create-password email has been sent once.
  const playerNeedsWelcome = (player: OpenPlayPlayer) =>
    !player.profile_id || !player.welcome_sent_at;

  const playerHasActiveMembership = (player: OpenPlayPlayer) => {
    return Boolean(
      player.profile_id && activeMembershipProfileIds.has(player.profile_id)
    );
  };

  const resetForm = () => {
    setForm(emptyPlayerForm());
    setEditingId(null);
    setEditingPlayer(null);
  };

  const applyPlayerUpdate = (updated: OpenPlayPlayer) => {
    setResults((prev) =>
      prev.map((p) => (p.id === updated.id ? updated : p))
    );
    if (editingId === updated.id) {
      setEditingPlayer(updated);
      setForm(playerFormFromPlayer(updated));
    }
    if (isDemoMode) {
      onDemoPlayersChange(
        demoPlayers.map((p) => (p.id === updated.id ? updated : p))
      );
    }
  };

  const openKeychain = (player: OpenPlayPlayer) => {
    setKeychainPlayer(player);
    setKeychainOpen(true);
  };

  const startActivateMembership = (player: OpenPlayPlayer) => {
    if (playerHasActiveMembership(player)) return;
    if (!isDemoMode && !branchId) {
      toast.error("Select a branch first");
      return;
    }
    setMembershipPlayer(player);
    setMembershipOpen(true);
  };

  const sendAccountEmail = async (player: OpenPlayPlayer) => {
    if (!player.email?.trim()) {
      toast.error("Add an email on the player profile first");
      return;
    }
    const needsSetup = playerNeedsWelcome(player);
    setBusyId(player.id);
    try {
      if (isDemoMode) {
        toast.success(
          needsSetup
            ? `Welcome link sent to ${player.email} (demo)`
            : `Reset link sent to ${player.email} (demo)`
        );
        return;
      }
      if (needsSetup) {
        if (!branchId) {
          toast.error("Select a branch first");
          return;
        }
        const welcome = await sendPlayerWelcomeEmail(branchId, {
          fullName: player.full_name,
          email: player.email,
          phone: player.phone,
          gender: player.gender,
          skillLevel: player.skill_level as SkillLevel,
        });
        if (welcome.sent) {
          toast.success(`Welcome link sent to ${player.email}`);
          reloadList();
        } else {
          toast.error("Could not send welcome link");
        }
      } else {
        await sendPlayerPasswordResetLink(player.email);
        toast.success(`Password reset link sent to ${player.email}`);
      }
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : needsSetup
            ? "Could not send welcome link"
            : "Could not send reset link";
      toast.error(message);
    } finally {
      setBusyId(null);
    }
  };

  const openCreate = () => {
    resetForm();
    setFormOpen(true);
  };

  const openEdit = (player: OpenPlayPlayer) => {
    setEditingId(player.id);
    setEditingPlayer(player);
    setForm(playerFormFromPlayer(player));
    setFormOpen(true);
  };

  const handleFormOpenChange = (open: boolean) => {
    setFormOpen(open);
    if (!open) resetForm();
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
        }
        handleFormOpenChange(false);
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
        await createPlayer(supabase, branchId, input);
        toast.success("Player created");
        if (input.email?.trim()) {
          try {
            const welcome = await sendPlayerWelcomeEmail(branchId, input);
            if (welcome.sent) {
              toast.success(
                "Welcome email sent with a link to create their password"
              );
            } else if (welcome.reason === "existing_account") {
              toast.message(
                "That email already has an account — password setup link was sent if applicable."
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
      }
      handleFormOpenChange(false);
      reloadList(editingId ? undefined : { page: 1 });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to save player";
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const removePlayer = async (player: OpenPlayPlayer) => {
    setBusyId(player.id);
    try {
      if (isDemoMode) {
        removeFromResults(player.id);
        onDemoPlayersChange(
          demoPlayers.filter((p) => p.id !== player.id)
        );
        toast.success("Player deleted");
        if (editingId === player.id) handleFormOpenChange(false);
        return;
      }

      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      await deletePlayer(supabase, player.id);
      removeFromResults(player.id);
      toast.success("Player deleted");
      if (editingId === player.id) handleFormOpenChange(false);
      reloadList();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to delete player";
      toast.error(message);
    } finally {
      setBusyId(null);
    }
  };

  const handleRestorePlayer = async (player: OpenPlayPlayer) => {
    setBusyId(player.id);
    try {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      await restorePlayer(supabase, player.id);
      removeFromResults(player.id);
      toast.success("Player restored");
      reloadList();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to restore player";
      toast.error(message);
    } finally {
      setBusyId(null);
    }
  };

  const handlePermanentlyDeletePlayer = async (player: OpenPlayPlayer) => {
    setBusyId(player.id);
    try {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      await permanentlyDeletePlayer(supabase, player.id);
      removeFromResults(player.id);
      toast.success("Player permanently deleted");
      reloadList();
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Failed to permanently delete player";
      toast.error(message);
    } finally {
      setBusyId(null);
    }
  };

  const selectPlayer = async (player: OpenPlayPlayer) => {
    if (!onSelectPlayer) return;
    setBusyId(player.id);
    try {
      await onSelectPlayer(player);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label htmlFor="player-search" className="flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5" />
            Players
          </Label>
          {isDirectory && isSuperAdmin ? (
            <div className="inline-flex rounded-xl bg-muted/60 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setViewMode("active")}
                className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                  viewMode === "active"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Active
              </button>
              <button
                type="button"
                onClick={() => setViewMode("deleted")}
                className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                  viewMode === "deleted"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Deleted
              </button>
            </div>
          ) : null}
        </div>
        <div className="flex items-center gap-3">
          <div className="relative min-w-0 flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id="player-search"
              className="pl-9"
              placeholder="Search by name, nickname, phone, email, or NFC ID…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <Separator orientation="vertical" className="h-8 shrink-0" />
          <Button
            type="button"
            variant="outline"
            className="shrink-0"
            onClick={openCreate}
            disabled={disabled}
          >
            <Plus className="h-4 w-4" />
            Create player
          </Button>
        </div>
        {searching ? (
          <p className="text-xs text-muted-foreground">Searching…</p>
        ) : null}
        <div
          className={
            isDirectory
              ? "space-y-1 rounded-xl border border-border/60 p-2"
              : "max-h-72 space-y-1 overflow-y-auto rounded-xl border border-border/60 p-2"
          }
        >
          {results.length === 0 ? (
            <p className="px-2 py-3 text-center text-xs text-muted-foreground">
              {showingDeleted
                ? "No deleted players."
                : "No players found. Create a new player."}
            </p>
          ) : (
            results.map((player) => (
              <div
                key={player.id}
                className="flex flex-col gap-2 rounded-lg px-2 py-1.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-medium">
                      {playerListDisplayName(player)}
                    </span>
                    <Badge variant="outline" className="text-[10px]">
                      Player
                    </Badge>
                    {player.nfc_keychain_uid ? (
                      <Badge
                        variant="secondary"
                        className="font-mono text-[10px]"
                      >
                        NFC {player.nfc_keychain_uid}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {playerListMetaLine(player)}
                    {isDirectory
                      ? showingDeleted && player.deleted_at
                        ? ` · Deleted ${formatDate(player.deleted_at)}`
                        : ` · Added ${formatDate(player.created_at)}`
                      : ""}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1">
                  {showingDeleted ? (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === player.id || disabled}
                        onClick={() => void handleRestorePlayer(player)}
                      >
                        {busyId === player.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="h-3.5 w-3.5" />
                        )}
                        Restore
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={busyId === player.id || disabled}
                        onClick={() => {
                          setDeleteTarget(player);
                          setDeletePermanent(true);
                          setDeleteConfirmText("");
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete permanently
                      </Button>
                    </>
                  ) : (
                  <>
                  {!isDirectory ? (
                    <Button
                      size="sm"
                      variant={
                        excludedIds.has(player.id) ? "outline" : "default"
                      }
                      disabled={
                        disabled ||
                        busyId === player.id ||
                        excludedIds.has(player.id)
                      }
                      onClick={() => void selectPlayer(player)}
                    >
                      {busyId === player.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <UserPlus className="h-3.5 w-3.5" />
                      )}
                      {excludedIds.has(player.id)
                        ? excludedActionLabel
                        : actionLabel}
                    </Button>
                  ) : null}
                  {canAssignKeychain && isDirectory ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === player.id || disabled}
                      onClick={() => openKeychain(player)}
                    >
                      <CreditCard className="h-3.5 w-3.5" />
                      NFC
                    </Button>
                  ) : null}
                  {canSendPasswordReset && player.email ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === player.id || disabled}
                      title={
                        playerNeedsWelcome(player)
                          ? "Send welcome email with create-password link"
                          : "Send password reset link to create a new password"
                      }
                      onClick={() => void sendAccountEmail(player)}
                    >
                      {busyId === player.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Mail className="h-3.5 w-3.5" />
                      )}
                      {playerNeedsWelcome(player) ? "Welcome link" : "Reset link"}
                    </Button>
                  ) : null}
                  {canActivateMembership ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={
                        busyId === player.id ||
                        disabled ||
                        playerHasActiveMembership(player)
                      }
                      title={
                        playerHasActiveMembership(player)
                          ? "Membership is already active for this account"
                          : undefined
                      }
                      onClick={() => void startActivateMembership(player)}
                    >
                      {busyId === player.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      Activate membership
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busyId === player.id || disabled}
                    onClick={() => openEdit(player)}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Edit
                  </Button>
                  {canDelete ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busyId === player.id || disabled}
                      onClick={() => {
                        setDeleteTarget(player);
                        setDeleteConfirmText("");
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-destructive" />
                    </Button>
                  ) : null}
                  </>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>
              {total === 0
                ? "0 players"
                : `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total}`}
            </span>
            <Separator orientation="vertical" className="h-4" />
            <label className="flex items-center gap-1.5">
              <span>Rows</span>
              <select
                className={pageSizeSelectClassName}
                value={pageSize}
                onChange={(e) =>
                  setPageSize(Number(e.target.value) as PageSize)
                }
                aria-label="Players per page"
              >
                {PAGE_SIZES.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex items-center gap-2">
            <p className="text-xs text-muted-foreground">
              Page {Math.min(page, totalPages)} of {totalPages}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1 || searching}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Prev
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages || searching}
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>

      <Dialog open={formOpen} onOpenChange={handleFormOpenChange}>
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
          <PlayerFormFields
            form={form}
            onChange={setForm}
            selectClassName={selectClassName}
            idPrefix="dir"
          />
          <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-between">
            {editingId && canAssignKeychain && editingPlayer ? (
              <Button
                type="button"
                variant="outline"
                className="w-full sm:mr-auto sm:w-auto"
                disabled={saving}
                onClick={() => openKeychain(editingPlayer)}
              >
                <CreditCard className="h-4 w-4" />
                Assign NFC keychain
              </Button>
            ) : (
              <span />
            )}
            <div className="flex w-full justify-end gap-2 sm:w-auto">
              <Button
                type="button"
                variant="ghost"
                onClick={() => handleFormOpenChange(false)}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button
                type="button"
                onClick={() => void savePlayer()}
                disabled={saving}
              >
                {saving ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                {editingId ? "Save changes" : "Create player"}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AssignPlayerKeychainDialog
        open={keychainOpen}
        onOpenChange={setKeychainOpen}
        player={keychainPlayer}
        branchId={branchId}
        isDemoMode={isDemoMode}
        onAssigned={(updated) => {
          applyPlayerUpdate(updated);
          setKeychainPlayer(updated);
        }}
      />

      <ActivateMembershipDialog
        key={membershipPlayer?.id ?? "membership-desk"}
        open={membershipOpen}
        onOpenChange={(open) => {
          setMembershipOpen(open);
          if (!open) {
            setMembershipPlayer(null);
          }
        }}
        branchId={branchId ?? undefined}
        isDemoMode={isDemoMode}
        initialPlayer={membershipPlayer}
        intent="activate"
        onActivated={() => {
          reloadList();
          setMembershipStatusVersion((v) => v + 1);
        }}
      />

      <Dialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open && busyId !== deleteTarget?.id) {
            setDeleteTarget(null);
            setDeletePermanent(false);
            setDeleteConfirmText("");
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {deletePermanent ? "Delete player permanently" : "Delete player"}
            </DialogTitle>
            <DialogDescription>
              {deletePermanent ? (
                <>
                  This will permanently remove{" "}
                  <span className="font-medium text-foreground">
                    {deleteTarget ? playerListDisplayName(deleteTarget) : ""}
                  </span>{" "}
                  from Deleted Players. Type{" "}
                  <span className="font-mono font-semibold text-foreground">
                    confirm
                  </span>{" "}
                  below to continue.
                </>
              ) : (
                <>
                  Are you sure you want to delete{" "}
                  <span className="font-medium text-foreground">
                    {deleteTarget ? playerListDisplayName(deleteTarget) : ""}
                  </span>
                  ? Type{" "}
                  <span className="font-mono font-semibold text-foreground">
                    confirm
                  </span>{" "}
                  below to continue.
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="delete-player-confirm">Type &ldquo;confirm&rdquo;</Label>
            <Input
              id="delete-player-confirm"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder="confirm"
              autoComplete="off"
              autoFocus
            />
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              disabled={busyId === deleteTarget?.id}
              onClick={() => {
                setDeleteTarget(null);
                setDeletePermanent(false);
                setDeleteConfirmText("");
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={
                !deleteTarget ||
                deleteConfirmText.trim().toLowerCase() !== "confirm" ||
                busyId === deleteTarget.id
              }
              onClick={async () => {
                if (!deleteTarget) return;
                const target = deleteTarget;
                const permanent = deletePermanent;
                if (permanent) {
                  await handlePermanentlyDeletePlayer(target);
                } else {
                  await removePlayer(target);
                }
                setDeleteTarget(null);
                setDeletePermanent(false);
                setDeleteConfirmText("");
              }}
            >
              {busyId === deleteTarget?.id ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="mr-2 h-4 w-4" />
              )}
              {deletePermanent ? "Delete permanently" : "Delete player"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
