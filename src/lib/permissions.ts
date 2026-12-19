import type { StaffRole } from "@/lib/constants";

export type ModuleKey =
  | "dashboard"
  | "members"
  | "players"
  | "memberships"
  | "wallet"
  | "rfid"
  | "attendance"
  | "courts"
  | "reservations"
  | "queue"
  | "matches"
  | "tournaments"
  | "rankings"
  | "tv"
  | "reports"
  | "inventory"
  | "shop"
  | "services"
  | "promotions"
  | "notifications"
  | "staff"
  | "settings"
  | "analytics"
  | "ai";

export type PermissionAction =
  | "view"
  | "create"
  | "edit"
  | "delete"
  | "export"
  | "approve"
  | "manage";

const ALL_MODULES: ModuleKey[] = [
  "dashboard",
  "members",
  "players",
  "memberships",
  "wallet",
  "rfid",
  "attendance",
  "courts",
  "reservations",
  "queue",
  "matches",
  "tournaments",
  "rankings",
  "tv",
  "reports",
  "inventory",
  "shop",
  "services",
  "promotions",
  "notifications",
  "staff",
  "settings",
  "analytics",
  "ai",
];

const ROLE_MODULES: Record<StaffRole, ModuleKey[]> = {
  super_admin: ALL_MODULES,
  manager: [
    "dashboard",
    "members",
    "players",
    "memberships",
    "wallet",
    "rfid",
    "attendance",
    "courts",
    "reservations",
    "queue",
    "matches",
    "tournaments",
    "rankings",
    "tv",
    "reports",
    "inventory",
    "shop",
    "services",
    "promotions",
    "notifications",
    "staff",
    "settings",
    "analytics",
    "ai",
  ],
  cashier: [
    "dashboard",
    "members",
    "players",
    "memberships",
    "wallet",
    "inventory",
    "shop",
    "services",
    "promotions",
    "reports",
  ],
  receptionist: [
    "dashboard",
    "members",
    "players",
    "memberships",
    "rfid",
    "attendance",
    "reservations",
    "queue",
    "matches",
    "services",
    "notifications",
  ],
  coach: [
    "dashboard",
    "members",
    "players",
    "attendance",
    "courts",
    "matches",
    "tournaments",
    "rankings",
    "queue",
  ],
};

const ROLE_ACTIONS: Record<StaffRole, PermissionAction[]> = {
  super_admin: ["view", "create", "edit", "delete", "export", "approve", "manage"],
  manager: ["view", "create", "edit", "delete", "export", "approve", "manage"],
  cashier: ["view", "create", "edit", "export", "approve"],
  receptionist: ["view", "create", "edit"],
  coach: ["view", "create", "edit"],
};

const MODULE_KEY_SET = new Set<ModuleKey>(ALL_MODULES);

export function isModuleKey(value: string): value is ModuleKey {
  return MODULE_KEY_SET.has(value as ModuleKey);
}

export function parseAdminModules(
  raw: string[] | null | undefined
): ModuleKey[] | null {
  if (raw == null) return null;
  const seen = new Set<ModuleKey>();
  for (const item of raw) {
    if (isModuleKey(item)) seen.add(item);
  }
  return [...seen];
}

export function getDefaultModulesForRole(
  role: StaffRole | null | undefined
): ModuleKey[] {
  if (!role) return ["dashboard"];
  return [...(ROLE_MODULES[role] ?? ["dashboard"])];
}

export function normalizeModuleAllowList(modules: ModuleKey[]): ModuleKey[] {
  const set = new Set<ModuleKey>(modules.filter((m) => isModuleKey(m)));
  set.add("dashboard");
  return ALL_MODULES.filter((m) => set.has(m));
}

export function getEffectiveModules(
  role: StaffRole | null | undefined,
  adminModules: ModuleKey[] | null | undefined
): ModuleKey[] {
  if (adminModules == null) {
    return getDefaultModulesForRole(role);
  }
  return normalizeModuleAllowList(adminModules);
}

export function canAccessModule(
  role: StaffRole | null | undefined,
  module: ModuleKey,
  adminModules?: ModuleKey[] | null
) {
  return getEffectiveModules(role, adminModules ?? null).includes(module);
}

export function shouldShowNavItem(
  module: ModuleKey,
  role: StaffRole | null | undefined,
  adminModules: ModuleKey[] | null | undefined
): boolean {
  if (!canAccessModule(role, module, adminModules)) return false;
  if (!HIDDEN_NAV_MODULES.has(module)) return true;
  // Hidden-from-default-nav pages only appear when explicitly allowed on a custom list
  return adminModules != null && adminModules.includes(module);
}

export function pathnameToModule(pathname: string): ModuleKey | null {
  const sorted = [...NAV_ITEMS].sort((a, b) => b.href.length - a.href.length);
  for (const item of sorted) {
    if (
      pathname === item.href ||
      pathname.startsWith(`${item.href}/`)
    ) {
      return item.module;
    }
  }
  if (pathname.startsWith("/tournaments/")) return "tournaments";
  if (pathname.startsWith("/tv/display")) return "tv";
  return null;
}

export type ModuleNavOption = {
  module: ModuleKey;
  title: string;
  group: (typeof NAV_ITEMS)[number]["group"];
};

/** One checklist row per module (deduped); prefer first nav label per module. */
export function getModuleNavOptions(): ModuleNavOption[] {
  const byModule = new Map<ModuleKey, ModuleNavOption>();
  for (const item of NAV_ITEMS) {
    if (!byModule.has(item.module)) {
      byModule.set(item.module, {
        module: item.module,
        title: item.title,
        group: item.group,
      });
    }
  }
  for (const key of ALL_MODULES) {
    if (!byModule.has(key)) {
      byModule.set(key, {
        module: key,
        title: key,
        group: "system",
      });
    }
  }
  return ALL_MODULES.map((m) => byModule.get(m)!);
}

export const MODULE_GROUP_LABELS: Record<
  ModuleNavOption["group"],
  string
> = {
  overview: "Overview",
  operations: "Operations",
  engagement: "Engagement",
  commerce: "Commerce",
  system: "System",
};

export function canPerform(
  role: StaffRole | null | undefined,
  action: PermissionAction
) {
  if (!role) return false;
  return ROLE_ACTIONS[role]?.includes(action) ?? false;
}

export function getAccessibleModules(
  role: StaffRole | null | undefined,
  adminModules?: ModuleKey[] | null
): ModuleKey[] {
  return getEffectiveModules(role, adminModules ?? null);
}

/** Temporarily hidden from sidebar navigation. */
export const HIDDEN_NAV_MODULES: ReadonlySet<ModuleKey> = new Set([
  "members",
  "memberships",
  "rfid",
  "rankings",
  "promotions",
  "notifications",
]);

export const NAV_ITEMS: {
  title: string;
  href: string;
  module: ModuleKey;
  icon: string;
  group: "overview" | "operations" | "engagement" | "commerce" | "system";
}[] = [
  { title: "Dashboard", href: "/dashboard", module: "dashboard", icon: "LayoutDashboard", group: "overview" },
  { title: "Analytics", href: "/analytics", module: "analytics", icon: "BarChart3", group: "overview" },
  { title: "AI Insights", href: "/ai", module: "ai", icon: "Sparkles", group: "overview" },
  { title: "Members", href: "/members", module: "members", icon: "Users", group: "operations" },
  { title: "Memberships", href: "/memberships", module: "memberships", icon: "BadgeCheck", group: "operations" },
  { title: "RFID", href: "/rfid", module: "rfid", icon: "CreditCard", group: "operations" },
  { title: "Attendance", href: "/attendance", module: "attendance", icon: "UserCheck", group: "operations" },
  { title: "Players", href: "/players", module: "players", icon: "UserRound", group: "operations" },
  { title: "Courts", href: "/courts", module: "courts", icon: "Map", group: "operations" },
  { title: "Reservations", href: "/reservations", module: "reservations", icon: "CalendarDays", group: "operations" },
  { title: "Open Play Queue", href: "/queue", module: "queue", icon: "ListOrdered", group: "operations" },
  { title: "Open Play Schedule", href: "/queue/schedule", module: "queue", icon: "CalendarClock", group: "operations" },
  { title: "Matches", href: "/matches", module: "matches", icon: "Swords", group: "operations" },
  { title: "Tournaments", href: "/tournaments", module: "tournaments", icon: "Trophy", group: "engagement" },
  { title: "Rankings", href: "/rankings", module: "rankings", icon: "Medal", group: "engagement" },
  { title: "TV Displays", href: "/tv", module: "tv", icon: "Monitor", group: "engagement" },
  { title: "Notifications", href: "/notifications", module: "notifications", icon: "Bell", group: "engagement" },
  { title: "Promotions", href: "/promotions", module: "promotions", icon: "TicketPercent", group: "engagement" },
  { title: "Wallet", href: "/wallet", module: "wallet", icon: "Wallet", group: "commerce" },
  { title: "Services", href: "/services", module: "services", icon: "Tags", group: "commerce" },
  { title: "Shop", href: "/shop", module: "shop", icon: "ShoppingBag", group: "commerce" },
  { title: "Inventory", href: "/inventory", module: "inventory", icon: "Package", group: "commerce" },
  { title: "Reports", href: "/reports", module: "reports", icon: "FileBarChart", group: "commerce" },
  { title: "Staff", href: "/staff", module: "staff", icon: "Shield", group: "system" },
  { title: "Settings", href: "/settings", module: "settings", icon: "Settings", group: "system" },
];
