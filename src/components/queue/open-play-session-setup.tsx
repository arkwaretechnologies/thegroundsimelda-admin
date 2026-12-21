"use client";

import { useState } from "react";
import { CalendarClock, ChevronDown, Loader2, MapPin, Shuffle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  MATCHING_STYLES,
  MATCHING_STYLE_DESCRIPTIONS,
  MATCHING_STYLE_LABELS,
  type MatchingStyle,
} from "@/lib/constants";
import type { Court } from "@/types";
import type { OpenPlaySessionRow } from "@/services/sessions";

const timeFormatter = new Intl.DateTimeFormat("en-PH", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Manila",
});

export type OpenPlaySessionSetupProps = {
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
  const [expanded, setExpanded] = useState(false);
  const subtitle = selectedSession?.title?.trim() || null;
  const notOpenNote =
    selectedSession && selectedSession.status !== "open"
      ? selectedSession.status === "closed" ||
        new Date(selectedSession.ends_at).getTime() <= Date.now()
        ? "This session has ended."
        : `Session opens at ${timeFormatter.format(new Date(selectedSession.starts_at))} — queue starts then.`
      : null;

  return (
    <Card className="mb-4">
      <CardHeader className={expanded ? "pb-3" : "py-3"}>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          className="flex w-full items-center justify-between gap-2 text-left"
        >
          <CardTitle className="flex flex-wrap items-center gap-2 text-base">
            <CalendarClock className="h-4 w-4 text-primary" />
            Session setup
            {subtitle ? (
              <span className="text-sm font-normal text-muted-foreground">
                — {subtitle}
              </span>
            ) : null}
            {!expanded && selectedSession ? (
              <span className="text-xs font-normal text-muted-foreground">
                ({assignedCourtDraft.length} court
                {assignedCourtDraft.length === 1 ? "" : "s"} ·{" "}
                {MATCHING_STYLE_LABELS[matchingStyle]})
              </span>
            ) : null}
          </CardTitle>
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${
              expanded ? "rotate-180" : ""
            }`}
          />
        </button>
      </CardHeader>
      {expanded ? (
        <CardContent className="space-y-4">
        {notOpenNote ? (
          <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-100">
            {notOpenNote}
          </p>
        ) : null}

        {!selectedSession ? (
          <p className="text-xs text-muted-foreground">
            Select a session above to set courts and matching.
          </p>
        ) : null}

        {selectedSession ? (
          <div className="space-y-2">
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
      ) : null}
    </Card>
  );
}
