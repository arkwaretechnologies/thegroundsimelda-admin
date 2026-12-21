import type { PlayerInput } from "@/services/players";

export async function sendPlayerWelcomeEmail(
  branchId: string,
  input: PlayerInput
): Promise<{ sent: boolean; kind?: string; skipped?: boolean; reason?: string }> {
  if (!input.email?.trim()) {
    return { sent: false, skipped: true, reason: "no_email" };
  }

  const res = await fetch("/api/players/send-welcome", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      branchId,
      email: input.email.trim(),
      fullName: input.fullName,
      phone: input.phone,
      gender: input.gender,
      skillLevel: input.skillLevel,
    }),
  });

  const data = (await res.json()) as {
    sent?: boolean;
    kind?: string;
    skipped?: boolean;
    reason?: string;
    error?: string;
  };

  if (!res.ok) {
    throw new Error(data.error ?? "Failed to send welcome email");
  }

  return {
    sent: Boolean(data.sent),
    kind: data.kind,
    skipped: data.skipped,
    reason: data.reason,
  };
}

export async function sendPlayerPasswordResetLink(
  email: string
): Promise<void> {
  const trimmed = email.trim();
  if (!trimmed) {
    throw new Error("Player has no email on file");
  }

  const res = await fetch("/api/players/send-password-reset", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: trimmed }),
  });

  const data = (await res.json()) as { sent?: boolean; error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? "Failed to send reset link");
  }
}