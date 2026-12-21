import type { StaffRole } from "@/lib/constants";

const KEYCHAIN_ASSIGN_ROLES: StaffRole[] = [
  "super_admin",
  "manager",
  "receptionist",
];

export function canAssignPlayerKeychain(
  role: StaffRole | null | undefined
): boolean {
  if (!role) return false;
  return KEYCHAIN_ASSIGN_ROLES.includes(role);
}