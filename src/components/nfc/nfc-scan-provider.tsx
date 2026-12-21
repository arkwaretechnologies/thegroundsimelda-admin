"use client";

import { useCallback } from "react";
import { usePathname } from "next/navigation";
import { useAuthStore } from "@/store";
import { useKeyboardScanner } from "@/components/nfc/use-keyboard-scanner";
import { useNfcScanStore } from "@/components/nfc/nfc-scan-store";
import { NfcPlayerDialog } from "@/components/nfc/nfc-player-dialog";

const EXCLUDED_PREFIXES = ["/login", "/tv"];

export function NfcScanProvider() {
  const staff = useAuthStore((s) => s.staff);
  const pathname = usePathname() ?? "";
  const handleScan = useNfcScanStore((s) => s.handleScan);
  const enabled =
    Boolean(staff) && !EXCLUDED_PREFIXES.some((p) => pathname.startsWith(p));

  const onScan = useCallback((uid: string) => void handleScan(uid), [handleScan]);
  useKeyboardScanner(onScan, enabled);

  if (!enabled) return null;
  return <NfcPlayerDialog />;
}
