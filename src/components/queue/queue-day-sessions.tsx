"use client";

import { CalendarDays, Users } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { manilaDateString, type QueueSessionCard } from "@/services/queue";

const timeFormatter = new Intl.DateTimeFormat("en-PH", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Manila",
});

const dayFormatter = new Intl.DateTimeFormat("en-PH", {
  weekday: "short",
  month: "short",
  day: "numeric",
  timeZone: "Asia/Manila",
});

export type SessionPhase = "open" | "upcoming" | "ended";

export function sessionPhase(session: QueueSessionCard): SessionPhase {
  if (session.status === "open") return "open";
  if (
    session.status === "closed" ||
    new Date(session.ends_at).getTime() <= Date.now()
  ) {
    return "ended";
  }
  return "upcoming";
}

const PHASE_LABEL: Record<SessionPhase, string> = {
  open: "Open",
  upcoming: "Upcoming",
  ended: "Ended",
};

const PHASE_VARIANT: Record<SessionPhase, "success" | "warning" | "secondary"> = {
  open: "success",
  upcoming: "warning",
  ended: "secondary",
};

export function QueueDaySessions({
  date,
  onDateChange,
  sessions,
  sessionId,
  onSelectSession,
  loading,
}: {
  date: string;
  onDateChange: (date: string) => void;
  sessions: QueueSessionCard[];
  sessionId: string | null;
  onSelectSession: (sessionId: string) => void | Promise<void>;
  loading?: boolean;
}) {
  const today = manilaDateString(0);
  const tomorrow = manilaDateString(1);
  const dayLabel = dayFormatter.format(new Date(`${date}T12:00:00+08:00`));

  return (
    <Card className="mb-4">
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            <CalendarDays className="h-4 w-4 text-primary" />
            Sessions
            <span className="text-sm font-normal text-muted-foreground">
              — {date === today ? "Today" : date === tomorrow ? "Tomorrow" : dayLabel}
            </span>
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={date === today ? "default" : "outline"}
              className="h-8 text-xs"
              onClick={() => onDateChange(today)}
            >
              Today
            </Button>
            <Button
              size="sm"
              variant={date === tomorrow ? "default" : "outline"}
              className="h-8 text-xs"
              onClick={() => onDateChange(tomorrow)}
            >
              Tomorrow
            </Button>
            <input
              type="date"
              aria-label="Session date"
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
              value={date}
              onChange={(e) => {
                if (e.target.value) onDateChange(e.target.value);
              }}
            />
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {sessions.length === 0 ? (
          <EmptyState
            title={loading ? "Loading sessions…" : `No sessions on ${dayLabel}`}
            description="Schedule open play from the Schedule page."
            icon={<CalendarDays className="h-6 w-6" />}
            className="py-6"
          />
        ) : (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {sessions.map((session) => {
              const selected = session.id === sessionId;
              const phase = sessionPhase(session);
              const timeLabel = `${timeFormatter.format(new Date(session.starts_at))} – ${timeFormatter.format(new Date(session.ends_at))}`;
              return (
                <button
                  key={session.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => void onSelectSession(session.id)}
                  className={`min-w-[12rem] max-w-[16rem] shrink-0 rounded-xl border-2 px-3 py-2 text-left transition-all ${
                    selected
                      ? "border-primary bg-primary/15 ring-2 ring-primary/30 shadow-sm"
                      : "border-border/60 bg-background/40 hover:border-primary/40 hover:bg-muted/40"
                  }`}
                >
                  <div className="mb-1 flex flex-wrap items-center gap-1.5">
                    <Badge variant={PHASE_VARIANT[phase]} className="text-[10px]">
                      {PHASE_LABEL[phase]}
                    </Badge>
                  </div>
                  <p className="truncate text-sm font-medium leading-tight">
                    {session.title?.trim() || "Untitled session"}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {timeLabel}
                  </p>
                  <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Users className="h-3 w-3 shrink-0" />
                    {session.registered_count ?? 0} registered ·{" "}
                    {session.waiting_count} waiting
                  </p>
                </button>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
