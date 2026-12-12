"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Loader2, CheckCircle2, AlertTriangle } from "lucide-react";
import {
  subscribePiperBoot,
  type PiperBootPhase,
} from "@/lib/tts/piper";
import { cn } from "@/lib/utils";

export function VoiceAgentDownloadIndicator({ className }: { className?: string }) {
  const [phase, setPhase] = useState<PiperBootPhase>("idle");
  const [progress, setProgress] = useState(0);
  const [fromCache, setFromCache] = useState(false);
  const [showReadyFlash, setShowReadyFlash] = useState(false);

  useEffect(() => {
    let readyTimer: ReturnType<typeof setTimeout> | undefined;
    let prevPhase: PiperBootPhase = "idle";

    const unsub = subscribePiperBoot((s) => {
      if (prevPhase !== "ready" && s.phase === "ready") {
        setShowReadyFlash(true);
        readyTimer = setTimeout(() => setShowReadyFlash(false), 3000);
      }
      prevPhase = s.phase;
      setPhase(s.phase);
      setProgress(s.progress);
      setFromCache(s.fromCache);
    });

    return () => {
      unsub();
      if (readyTimer) clearTimeout(readyTimer);
    };
  }, []);

  if (phase === "idle") return null;

  if (phase === "ready" && !showReadyFlash) return null;

  const pct =
    progress > 0 && progress < 1 ? ` ~${Math.round(progress * 100)}%` : "";

  let message: string;
  let icon: ReactNode;

  if (phase === "error") {
    message = "Voice agent unavailable — using fallback";
    icon = <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />;
  } else if (phase === "ready") {
    message = "Voice ready";
    icon = <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />;
  } else if (fromCache) {
    message = "Loading saved voice…";
    icon = <Loader2 className="h-4 w-4 shrink-0 animate-spin text-emerald-300" />;
  } else {
    message = `Downloading voice agent…${pct}`;
    icon = <Loader2 className="h-4 w-4 shrink-0 animate-spin text-emerald-300" />;
  }

  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium",
        phase === "error"
          ? "border-amber-400/30 bg-amber-500/10 text-amber-200"
          : phase === "ready"
            ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-200"
            : "border-white/15 bg-white/5 text-white/80",
        className
      )}
      role="status"
      aria-live="polite"
    >
      {icon}
      <span>{message}</span>
    </div>
  );
}