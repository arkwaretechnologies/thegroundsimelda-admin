"use client";

import { CalendarClock, Loader2, MapPin, Shuffle, Users } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  MATCHING_STYLES,
  MATCHING_STYLE_DESCRIPTIONS,
  MATCHING_STYLE_LABELS,
  type MatchingStyle,
} from "@/lib/constants";
import { formatDateTime } from "@/lib/utils";
import type { Court } from "@/types";
import type { OpenPlaySessionRow } from "@/services/sessions";
import type { QueueSessionCard } from "@/services/queue";

export type OpenPlaySessionSetupProps = {
  sessions: QueueSessionCard[];
  sessionId: string | null;
  onSelectSession: (sessionId: string) => void | Promise<void>;
  selectedSession: OpenPlaySessionRow | null;
  openPlayCourts: Court[];
  assignedCourtDraft: string[];
  onToggleCourt: (courtId: string) => void;
  onSaveCourts: () => void | Promise<void>;
  savingCourts: boolean;
  loadingQueue: boolean;
  matchingStyle: MatchingStyle;
  onMatchingStyleChange: (style: MatchingStyle) => void;
};

export function OpenPlaySessionSetup({
  sessions,
  sessionId,
  onSelectSession,
  selectedSession,
  openPlayCourts,
  assignedCourtDraft,
  onToggleCourt,
  onSaveCourts,
  savingCourts,
  loadingQueue,
  matchingStyle,
  onMatchingStyleChange,
}: OpenPlaySessionSetupProps) {
  const subtitle = selectedSession?.title?.trim() || null;

  return (
    <Card className="mb-4">
      <CardHeader className="pb-3">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <CalendarClock className="h-4 w-4 text-primary" />
          Session setup
          {subtitle ? (
            <span className="text-sm font-normal text-muted-foreground">
              — {subtitle}
            </span>
          ) : null}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {sessions.length === 0 ? (
          <EmptyState
            title="No open schedule sessions"
            description="Create a schedule whose time window includes now, or wait for a session to open."
            icon={<CalendarClock className="h-6 w-6" />}
            className="py-6"
          />
        ) : (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {sessions.map((session) => {
              const selected = session.id === sessionId;
              const timeLabel = `${formatDateTime(session.starts_at)} → ${formatDateTime(session.ends_at)}`;
              return (
                <button
                  key={session.id}
                  type="button"
                  title={timeLabel}
                  onClick={() => void onSelectSession(session.id)}
                  className={`min-w-[11rem] max-w-[16rem] shrink-0 rounded-xl border px-3 py-2 text-left transition-colors ${
                    selected
                      ? "border-primary/60 bg-primary/5 shadow-sm"
                      : "border-border/60 bg-background/40 hover:border-primary/30"
                  }`}
                >
                  <div className="mb-1 flex flex-wrap items-center gap-1.5">
                    <Badge
                      variant={session.status === "open" ? "success" : "warning"}
                      className="text-[10px]"
                    >
                      {session.status}
                    </Badge>
                    {selected ? (
                      <Badge variant="default" className="text-[10px]">
                        Selected
                      </Badge>
                    ) : null}
                  </div>
                  <p className="truncate text-sm font-medium leading-tight">
                    {session.title?.trim() || "Untitled session"}
                  </p>
                  <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Users className="h-3 w-3 shrink-0" />
                    {session.waiting_count} waiting
                  </p>
                </button>
              );
            })}
          </div>
        )}

        {selectedSession ? (
          <div className="space-y-2 border-t border-border/60 pt-4">
            <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center">
              <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <MapPin className="h-3.5 w-3.5" />
                Courts
              </span>
              {openPlayCourts.length === 0 ? (
                <p className="text-xs text-amber-600 dark:text-amber-300">
                  No open-play courts at this branch.
                </p>
              ) : (
                <>
                  <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                    {openPlayCourts.map((court) => {
                      const checked = assignedCourtDraft.includes(court.id);
                      return (
                        <label
                          key={court.id}
                          className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-border/60 bg-background/40 px-2 py-1.5 text-xs"
                        >
                          <input
                            type="checkbox"
                            className="h-3.5 w-3.5 rounded border-border"
                            checked={checked}
                            onChange={() => onToggleCourt(court.id)}
                          />
                          <span className="max-w-[8rem] truncate">{court.name}</span>
                          <span className="text-[10px] text-muted-foreground">
                            {court.status}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                  <Button
                    size="sm"
                    className="w-full shrink-0 md:ml-auto md:w-auto"
                    onClick={() => void onSaveCourts()}
                    disabled={
                      savingCourts ||
                      loadingQueue ||
                      assignedCourtDraft.length === 0 ||
                      openPlayCourts.length === 0
                    }
                  >
                    {savingCourts ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <MapPin className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    Save courts
                  </Button>
                </>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Open-play courts used for matches in this session.
            </p>
          </div>
        ) : null}

        <div className="space-y-2 border-t border-border/60 pt-4">
          <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Shuffle className="h-3.5 w-3.5" />
            Matching
          </span>
          <div className="flex flex-wrap gap-1.5">
            {MATCHING_STYLES.map((style) => (
              <Button
                key={style}
                size="sm"
                variant={matchingStyle === style ? "default" : "outline"}
                className="h-8 text-xs"
                onClick={() => onMatchingStyleChange(style)}
              >
                {MATCHING_STYLE_LABELS[style]}
              </Button>
            ))}
          </div>
          <p
            className="text-xs text-muted-foreground line-clamp-2"
            title={MATCHING_STYLE_DESCRIPTIONS[matchingStyle]}
          >
            {MATCHING_STYLE_DESCRIPTIONS[matchingStyle]}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}