import type { MatchingStyle } from "@/lib/constants";
import type { QueueEntry } from "@/types";

export type ManualTeamSwap = {
  from: string;
  to: string;
  fromName: string;
  toName: string;
};

function playerName(entry: QueueEntry) {
  return entry.member?.full_name ?? "Player";
}

function canReplace(
  candidate: QueueEntry,
  replaced: QueueEntry,
  style: MatchingStyle
) {
  if (style === "mixed_doubles") {
    return candidate.gender === replaced.gender;
  }
  if (style === "skill_courts") {
    return (
      (candidate.skill_level ?? "intermediate") ===
      (replaced.skill_level ?? "intermediate")
    );
  }
  if (style === "skill_separated") {
    return true;
  }
  if (style === "winner_loser") {
    return (candidate.lane ?? "main") === (replaced.lane ?? "main");
  }
  return (candidate.lane ?? "main") === "main";
}

function replaceInTeam(
  team: [string, string],
  fromId: string,
  toId: string
): [string, string] {
  return team.map((id) => (id === fromId ? toId : id)) as [string, string];
}

export function substituteManualTeams({
  teamA,
  teamB,
  waitingAll,
  matchingStyle,
  blockedIds,
}: {
  teamA: [string, string];
  teamB: [string, string];
  waitingAll: QueueEntry[];
  matchingStyle: MatchingStyle;
  blockedIds: Set<string>;
}): {
  teamA: [string, string];
  teamB: [string, string];
  swaps: ManualTeamSwap[];
  warnings: string[];
} {
  const used = new Set([...teamA, ...teamB]);
  const byId = new Map(waitingAll.map((q) => [q.id, q]));
  let nextA = [...teamA] as [string, string];
  let nextB = [...teamB] as [string, string];
  const swaps: ManualTeamSwap[] = [];
  const warnings: string[] = [];

  const pickReplacement = (replacedId: string): string | null => {
    const replaced = byId.get(replacedId);
    if (!replaced) return null;
    for (const candidate of waitingAll) {
      if (used.has(candidate.id)) continue;
      if (!canReplace(candidate, replaced, matchingStyle)) continue;
      return candidate.id;
    }
    return null;
  };

  for (const id of [...teamA, ...teamB]) {
    if (!blockedIds.has(id)) continue;
    const replacement = pickReplacement(id);
    if (!replacement) {
      warnings.push(
        `No replacement found for ${byId.get(id)?.member?.full_name ?? "player"} in the next lineup.`
      );
      continue;
    }
    used.add(replacement);
    const fromName = playerName(byId.get(id)!);
    const toName = playerName(byId.get(replacement)!);
    swaps.push({ from: id, to: replacement, fromName, toName });
    if (teamA.includes(id)) {
      nextA = replaceInTeam(nextA, id, replacement);
    } else {
      nextB = replaceInTeam(nextB, id, replacement);
    }
  }

  return { teamA: nextA, teamB: nextB, swaps, warnings };
}

export function collectManualMatchBlockedIds(
  nextPreviewQueueIds: string[] | undefined,
  earliestUpcoming: { team_a: string[]; team_b: string[] } | null,
  waitingIds: Set<string>
): Set<string> {
  const blocked = new Set<string>();
  for (const id of nextPreviewQueueIds ?? []) {
    blocked.add(id);
  }
  if (earliestUpcoming) {
    for (const id of [...earliestUpcoming.team_a, ...earliestUpcoming.team_b]) {
      if (waitingIds.has(id)) blocked.add(id);
    }
  }
  return blocked;
}