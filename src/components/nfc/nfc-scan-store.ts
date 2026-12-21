"use client";

import { create } from "zustand";
import { toast } from "sonner";
import { useAuthStore } from "@/store";
import { normalizeNfcUid } from "@/lib/nfc-uid";
import {
  getPlayerByKeychain,
  type KeychainPlayerProfile,
} from "@/services/players";

const REPEAT_SCAN_IGNORE_MS = 3000;

type NdefReadingEvent = Event & { serialNumber?: string };
type NdefReaderLike = EventTarget & {
  scan: (options?: { signal?: AbortSignal }) => Promise<void>;
  onreading: ((event: NdefReadingEvent) => void) | null;
  onreadingerror: ((event: Event) => void) | null;
};

let phoneAbort: AbortController | null = null;
let lastScan: { uid: string; at: number } | null = null;

export function isWebNfcSupported() {
  return typeof window !== "undefined" && "NDEFReader" in window;
}

type NfcScanState = {
  open: boolean;
  looking: boolean;
  profile: KeychainPlayerProfile | null;
  phoneScanning: boolean;
  handleScan: (rawUid: string) => Promise<void>;
  refresh: () => Promise<void>;
  close: () => void;
  startPhoneScan: () => Promise<void>;
  stopPhoneScan: () => void;
};

async function lookup(rawUid: string) {
  const { branch } = useAuthStore.getState();
  if (!branch?.id) {
    toast.error("Select a branch before scanning keychains");
    return undefined;
  }
  const { createClient } = await import("@/lib/supabase/client");
  return getPlayerByKeychain(createClient(), branch.id, rawUid);
}

export const useNfcScanStore = create<NfcScanState>((set, get) => ({
  open: false,
  looking: false,
  profile: null,
  phoneScanning: false,

  handleScan: async (rawUid) => {
    const uid = normalizeNfcUid(rawUid);
    if (!uid) return;
    const { staff, isDemoMode } = useAuthStore.getState();
    if (!staff) return;

    const now = Date.now();
    if (lastScan && lastScan.uid === uid && now - lastScan.at < REPEAT_SCAN_IGNORE_MS) {
      return;
    }
    lastScan = { uid, at: now };

    if (isDemoMode) {
      toast.message("Keychain scanned", {
        description: "Player lookup isn't available in demo mode.",
      });
      return;
    }

    set({ looking: true });
    try {
      const profile = await lookup(rawUid);
      if (profile === undefined) return;
      if (!profile) {
        toast.error("Keychain not assigned to any player", {
          description: uid,
          action: {
            label: "Assign",
            onClick: () => window.location.assign("/players"),
          },
        });
        return;
      }
      set({ profile, open: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Keychain lookup failed");
    } finally {
      set({ looking: false });
    }
  },

  refresh: async () => {
    const uid = get().profile?.player.nfc_keychain_uid;
    if (!uid) return;
    try {
      const profile = await lookup(uid);
      if (profile) set({ profile });
    } catch {
      // keep showing the last known state
    }
  },

  close: () => set({ open: false }),

  startPhoneScan: async () => {
    if (!isWebNfcSupported()) {
      toast.error("This browser can't read NFC. Use Chrome on Android.");
      return;
    }
    phoneAbort?.abort();
    phoneAbort = new AbortController();
    try {
      const Reader = (window as unknown as { NDEFReader: new () => NdefReaderLike })
        .NDEFReader;
      const reader = new Reader();
      await reader.scan({ signal: phoneAbort.signal });
      reader.onreading = (event) => {
        if (event.serialNumber) void get().handleScan(event.serialNumber);
      };
      reader.onreadingerror = () => {
        toast.error("Couldn't read that keychain. Try tapping again.");
      };
      set({ phoneScanning: true });
      toast.success("Phone NFC on — tap a keychain on the back of the phone");
    } catch (err) {
      phoneAbort = null;
      set({ phoneScanning: false });
      toast.error(
        err instanceof Error && err.name === "NotAllowedError"
          ? "NFC permission was denied"
          : "Couldn't start phone NFC"
      );
    }
  },

  stopPhoneScan: () => {
    phoneAbort?.abort();
    phoneAbort = null;
    set({ phoneScanning: false });
  },
}));
