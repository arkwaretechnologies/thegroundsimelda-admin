"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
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
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { ROLE_LABELS, type StaffRole } from "@/lib/constants";
import {
  HIDDEN_NAV_MODULES,
  MODULE_GROUP_LABELS,
  getDefaultModulesForRole,
  getEffectiveModules,
  getModuleNavOptions,
  normalizeModuleAllowList,
  type ModuleKey,
} from "@/lib/permissions";
import type { StaffProfile } from "@/types";

export function StaffPermissionsDialog({
  open,
  onOpenChange,
  staffMember,
  actorId,
  actorRole,
  actorModules,
  isDemoMode,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  staffMember: StaffProfile | null;
  actorId: string | undefined;
  actorRole: StaffRole | null | undefined;
  actorModules: ModuleKey[] | null | undefined;
  isDemoMode: boolean;
  onSaved: (updated: StaffProfile) => void;
}) {
  const [selected, setSelected] = useState<Set<ModuleKey>>(new Set());
  const [useRoleDefaults, setUseRoleDefaults] = useState(true);
  const [saving, setSaving] = useState(false);

  const navOptions = useMemo(() => getModuleNavOptions(), []);

  const actorAllowed = useMemo(
    () =>
      new Set(getEffectiveModules(actorRole, actorModules ?? null)),
    [actorRole, actorModules]
  );

  useEffect(() => {
    if (!open || !staffMember) return;
    const usingDefaults = staffMember.admin_modules == null;
    setUseRoleDefaults(usingDefaults);
    const effective = getEffectiveModules(
      staffMember.role,
      staffMember.admin_modules
    );
    setSelected(new Set(effective));
  }, [open, staffMember]);

  const grouped = useMemo(() => {
    const map = new Map<
      (typeof navOptions)[number]["group"],
      typeof navOptions
    >();
    for (const opt of navOptions) {
      if (!actorAllowed.has(opt.module)) continue;
      const list = map.get(opt.group) ?? [];
      list.push(opt);
      map.set(opt.group, list);
    }
    return map;
  }, [navOptions, actorAllowed]);

  function toggleModule(module: ModuleKey, on: boolean) {
    setUseRoleDefaults(false);
    setSelected((prev) => {
      const next = new Set(prev);
      if (module === "dashboard") {
        next.add("dashboard");
        return next;
      }
      if (on) next.add(module);
      else next.delete(module);
      next.add("dashboard");
      return next;
    });
  }

  function applyRoleDefaults() {
    if (!staffMember) return;
    setUseRoleDefaults(true);
    setSelected(new Set(getDefaultModulesForRole(staffMember.role)));
  }

  async function save() {
    if (!staffMember) return;

    const selectedList = [...selected].filter((m) => actorAllowed.has(m));
    const roleDefaults = new Set(getDefaultModulesForRole(staffMember.role));
    const needsCustomListForMenu =
      selectedList.some((m) => HIDDEN_NAV_MODULES.has(m)) ||
      selectedList.some((m) => !roleDefaults.has(m)) ||
      selectedList.length !== roleDefaults.size;

    const persistAsRoleTemplate =
      useRoleDefaults &&
      !needsCustomListForMenu &&
      !selectedList.some((m) => HIDDEN_NAV_MODULES.has(m));

    const modules = persistAsRoleTemplate
      ? null
      : normalizeModuleAllowList(selectedList);

    if (
      staffMember.id === actorId &&
      !persistAsRoleTemplate &&
      modules &&
      (!modules.includes("staff") || !modules.includes("settings"))
    ) {
      toast.warning(
        "You removed Staff or Settings from your own access. Save only if intentional."
      );
    }

    setSaving(true);
    try {
      if (isDemoMode) {
        onSaved({
          ...staffMember,
          admin_modules: persistAsRoleTemplate ? null : modules,
        });
        toast.success("Permissions updated (demo)");
        onOpenChange(false);
        return;
      }

      const res = await fetch(
        `/api/staff/${encodeURIComponent(staffMember.id)}/permissions`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            modules: persistAsRoleTemplate ? null : modules,
            useRoleDefaults: persistAsRoleTemplate,
          }),
        }
      );
      const json = (await res.json()) as {
        data?: StaffProfile;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error ?? "Failed to save");
      if (!json.data) throw new Error("No data returned");
      toast.success("Page access updated", {
        description:
          staffMember.id !== actorId
            ? "That user should refresh the app or sign in again to update their menu."
            : undefined,
      });
      onSaved(json.data);
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  if (!staffMember) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Page access</DialogTitle>
          <DialogDescription>
            {staffMember.full_name} ·{" "}
            <Badge variant="secondary">{ROLE_LABELS[staffMember.role]}</Badge>
            <span className="mt-1 block text-xs">
              Choose which admin pages this user can open. Saving replaces role
              defaults unless you reset to role template.
            </span>
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2">
          <PermissionHint
            title="Use role template"
            hint="Receptionist, Manager, etc. defaults"
          />
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={applyRoleDefaults}>
              Reset to role defaults
            </Button>
            <Switch
              checked={useRoleDefaults}
              onCheckedChange={(checked) => {
                setUseRoleDefaults(checked);
                if (checked) {
                  setSelected(
                    new Set(getDefaultModulesForRole(staffMember.role))
                  );
                }
              }}
            />
          </div>
        </div>

        <div className="space-y-4">
          {[...grouped.entries()].map(([group, items]) => (
            <PermissionSection key={group} title={MODULE_GROUP_LABELS[group]}>
              <ul className="space-y-2">
                {items.map((item) => {
                  const checked = selected.has(item.module);
                  const isDashboard = item.module === "dashboard";
                  return (
                    <li
                      key={item.module}
                      className="flex items-center justify-between gap-2 text-sm"
                    >
                      <span>{item.title}</span>
                      <Switch
                        checked={checked}
                        disabled={isDashboard}
                        onCheckedChange={(on) =>
                          toggleModule(item.module, on)
                        }
                      />
                    </li>
                  );
                })}
              </ul>
            </PermissionSection>
          ))}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={saving}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Save access
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PermissionSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
      </p>
      {children}
    </div>
  );
}

function PermissionHint({ title, hint }: { title: string; hint: string }) {
  return (
    <div>
      <p className="text-sm font-medium">{title}</p>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}