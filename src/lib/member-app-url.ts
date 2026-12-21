/** Public member-facing app (password setup, login). Not the admin app URL. */
export function getMemberAppUrl(fallbackOrigin?: string): string {
  const fromEnv =
    process.env.NEXT_PUBLIC_MEMBER_APP_URL?.trim() ||
    process.env.NEXT_PUBLIC_MEMBER_SITE_URL?.trim();
  if (fromEnv) return fromEnv.replace(/\/$/, "");
  if (fallbackOrigin) {
    try {
      const url = new URL(fallbackOrigin);
      if (url.hostname.startsWith("admin.")) {
        url.hostname = url.hostname.slice("admin.".length);
        return url.origin;
      }
    } catch {
      // fall through
    }
    return fallbackOrigin.replace(/\/$/, "");
  }
  return "https://thegroundsimelda.com";
}

export function memberCreatePasswordRedirect(memberAppUrl: string): string {
  const base = memberAppUrl.replace(/\/$/, "");
  return `${base}/auth/callback?next=${encodeURIComponent("/create-password")}`;
}