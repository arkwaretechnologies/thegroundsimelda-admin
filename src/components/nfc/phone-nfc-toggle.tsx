"use client";

import { useEffect, useState } from "react";
import { Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  isWebNfcSupported,
  useNfcScanStore,
} from "@/components/nfc/nfc-scan-store";

export function PhoneNfcToggle() {
  const [supported, setSupported] = useState(false);
  const phoneScanning = useNfcScanStore((s) => s.phoneScanning);
  const startPhoneScan = useNfcScanStore((s) => s.startPhoneScan);
  const stopPhoneScan = useNfcScanStore((s) => s.stopPhoneScan);

  useEffect(() => {
    setSupported(isWebNfcSupported());
  }, []);

  if (!supported) return null;

  return (
    <Button
      variant={phoneScanning ? "default" : "outline"}
      size="sm"
      className="h-8 gap-1.5 text-xs"
      aria-pressed={phoneScanning}
      onClick={() => (phoneScanning ? stopPhoneScan() : void startPhoneScan())}
    >
      <Smartphone className="h-3.5 w-3.5" />
      {phoneScanning ? "NFC on" : "Phone NFC"}
    </Button>
  );
}
