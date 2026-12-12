"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  SKILL_LEVEL_LABELS,
  type SkillLevel,
} from "@/lib/constants";
import { cn } from "@/lib/utils";
import type { QueueEntry } from "@/types";
import { queuePlayerName } from "@/services/queue";

export function ManualMatchPlayerSelect({
  value,
  onChange,
  options,
  blockedIds,
  placeholder,
  className,
}: {
  value: string;
  onChange: (queueId: string) => void;
  options: QueueEntry[];
  blockedIds: Set<string>;
  placeholder: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.id === value);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return options.filter((o) => {
      if (blockedIds.has(o.id) && o.id !== value) return false;
      if (!needle) return true;
      const name = queuePlayerName(o).toLowerCase();
      const skill =
        o.skill_level &&
        (SKILL_LEVEL_LABELS[o.skill_level as SkillLevel] ?? o.skill_level);
      return (
        name.includes(needle) ||
        (skill ? String(skill).toLowerCase().includes(needle) : false)
      );
    });
  }, [options, query, blockedIds, value]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const formatLabel = (q: QueueEntry) => {
    const skill = q.skill_level
      ? SKILL_LEVEL_LABELS[q.skill_level as SkillLevel] ?? q.skill_level
      : null;
    return skill ? `${queuePlayerName(q)} · ${skill}` : queuePlayerName(q);
  };

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <button
        type="button"
        className={cn(
          "flex h-10 w-full items-center justify-between gap-2 rounded-xl border border-border/70 bg-background/50 px-3 py-2 text-left text-sm shadow-sm backdrop-blur-sm",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30",
          !selected && "text-muted-foreground"
        )}
        onClick={() => {
          setOpen((o) => !o);
          if (!open) setQuery("");
        }}
      >
        <span className="truncate">
          {selected ? formatLabel(selected) : placeholder}
        </span>
        <ChevronDown
          className={cn(
            "h-4 w-4 shrink-0 opacity-50 transition-transform",
            open && "rotate-180"
          )}
        />
      </button>

      {open ? (
        <div className="absolute z-50 mt-1 w-full overflow-hidden rounded-xl border border-border/70 bg-popover text-popover-foreground shadow-lg">
          <div className="border-b border-border/60 p-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search checked-in players…"
                className="h-8 pl-8 text-sm"
                autoFocus
              />
            </div>
          </div>
          <ul className="max-h-52 overflow-y-auto py-1" role="listbox">
            <li>
              <button
                type="button"
                className="w-full px-3 py-2 text-left text-sm text-muted-foreground hover:bg-muted/60"
                onClick={() => {
                  onChange("");
                  setOpen(false);
                  setQuery("");
                }}
              >
                Clear selection
              </button>
            </li>
            {filtered.length === 0 ? (
              <li className="px-3 py-3 text-center text-xs text-muted-foreground">
                No checked-in players match your search
              </li>
            ) : (
              filtered.map((q) => (
                <li key={q.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={q.id === value}
                    className={cn(
                      "w-full px-3 py-2 text-left text-sm hover:bg-muted/60",
                      q.id === value && "bg-primary/10 font-medium"
                    )}
                    onClick={() => {
                      onChange(q.id);
                      setOpen(false);
                      setQuery("");
                    }}
                  >
                    {formatLabel(q)}
                  </button>
                </li>
              ))
            )}
          </ul>
        </div>
      ) : null}
    </div>
  );
}