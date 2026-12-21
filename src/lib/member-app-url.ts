/** Public member-facing app (password setup, login). Not the admin app URL. */
export function getMemberAppUrl(fallbackOrigin?: string): string {
  const fromEnv =
    process.env.NEXT_PUBLIC_MEMBER_APP_URL?.trim() ||
    process.env.NEXT_PUBLIC_MEMBER_SITE_URL?.trim();
  if (fromEnv) return fromEnv.replace(/\/$/, "");
  if (fallbackOrigin) return fallbackOrigin.replace(/\/$/, "");
  return "http://localhost:3000";
}

export function memberCreatePasswordRedirect(memberAppUrl: string): string {
  const base = memberAppUrl.replace(/\/$/, "");
  return `${base}/auth/callback?next=${encodeURIComponent("/create-password")}`;
}