import { SKILL_LEVELS, type SkillLevel } from "@/lib/constants";
import type { QueueEntry } from "@/types";

export type SkillMatchmakingCursor = {
  last_homogeneous_skill?: SkillLevel | string | null;
  last_match_was_mixed?: boolean;
};

export function skillLevelRank(skill: SkillLevel | string | null | undefined): number {
  const s = skill ?? "intermediate";
  const idx = (SKILL_LEVELS as readonly string[]).indexOf(s);
  return idx >= 0 ? idx : 2;
}

export function skillFromRank(rank: number): SkillLevel {
  const r = Math.max(0, Math.min(4, rank));
  return SKILL_LEVELS[r];
}

function effectiveSkill(entry: QueueEntry): SkillLevel {
  return (entry.skill_level ?? "intermediate") as SkillLevel;
}

function playerElo(entry: QueueEntry) {
  return entry.member?.elo_rating ?? 1000;
}

function sortWaiters(entries: QueueEntry[]) {
  return [...entries].sort(
    (a, b) =>
      (a.position ?? Number.MAX_SAFE_INTEGER) -
        (b.position ?? Number.MAX_SAFE_INTEGER) ||
      a.joined_at.localeCompare(b.joined_at) ||
      a.id.localeCompare(b.id)
  );
}

export function groupBySkill(waiting: QueueEntry[]) {
  const map = new Map<SkillLevel, QueueEntry[]>();
  for (const skill of SKILL_LEVELS) {
    map.set(skill, []);
  }
  for (const q of sortWaiters(waiting)) {
    const sk = effectiveSkill(q);
    if (!map.has(sk)) map.set(sk, []);
    map.get(sk)!.push(q);
  }
  return map;
}

/** Mirrors DB `pick_skill_separated_foursome` (read-only; does not advance cursor). */
export function pickSkillSeparatedFoursome(
  waiting: QueueEntry[],
  cursor: SkillMatchmakingCursor = {}
): { ids: string[]; nextCursor: SkillMatchmakingCursor } | null {
  const ordered = sortWaiters(waiting);
  if (ordered.length < 4) return null;

  const bySkill = groupBySkill(ordered);
  const lastRank = cursor.last_homogeneous_skill
    ? skillLevelRank(cursor.last_homogeneous_skill)
    : -1;

  const eligible: SkillLevel[] = [];
  for (const skill of SKILL_LEVELS) {
    if ((bySkill.get(skill)?.length ?? 0) >= 4) {
      eligible.push(skill);
    }
  }

  const advance = (
    picked: SkillLevel | null,
    mixed: boolean
  ): SkillMatchmakingCursor => ({
    ...cursor,
    ...(picked
      ? { last_homogeneous_skill: picked, last_match_was_mixed: false }
      : {}),
    ...(mixed ? { last_match_was_mixed: true } : {}),
  });

  if (eligible.length > 0) {
    let picked: SkillLevel | null = null;
    for (const skill of SKILL_LEVELS) {
      if (skillLevelRank(skill) <= lastRank) continue;
      if (eligible.includes(skill)) {
        picked = skill;
        break;
      }
    }
    if (!picked) {
      picked = eligible[0] ?? null;
    }
    if (picked) {
      const ids = bySkill.get(picked)!.slice(0, 4).map((q) => q.id);
      return { ids, nextCursor: advance(picked, false) };
    }
  }

  for (const skill of SKILL_LEVELS) {
    const pool = bySkill.get(skill) ?? [];
    if (pool.length === 0) continue;

    if (pool.length >= 4) {
      const ids = pool.slice(0, 4).map((q) => q.id);
      return { ids, nextCursor: advance(skill, false) };
    }

    const fill: QueueEntry[] = [...pool];
    const startRank = skillLevelRank(skill);
    for (let r = startRank + 1; r < SKILL_LEVELS.length; r++) {
      if (fill.length >= 4) break;
      const extra = bySkill.get(skillFromRank(r)) ?? [];
      fill.push(...extra);
    }

    if (fill.length >= 4) {
      const ids = fill.slice(0, 4).map((q) => q.id);
      return { ids, nextCursor: advance(null, true) };
    }
  }

  return null;
}

function sortByEloAsc(entries: QueueEntry[]) {
  return [...entries].sort(
    (a, b) =>
      playerElo(a) - playerElo(b) ||
      a.joined_at.localeCompare(b.joined_at) ||
      a.id.localeCompare(b.id)
  );
}

/** Mirrors DB `pair_skill_aware_teams` / ELO snake when same skill. */
export function pairSkillAwareTeams(
  entries: QueueEntry[]
): { team_a: QueueEntry[]; team_b: QueueEntry[] } | null {
  if (entries.length !== 4) return null;

  const skills = new Set(entries.map(effectiveSkill));
  if (skills.size <= 1) {
    const sorted = sortByEloAsc(entries);
    return {
      team_a: [sorted[0], sorted[3]],
      team_b: [sorted[1], sorted[2]],
    };
  }

  const lowRank = Math.min(...entries.map((e) => skillLevelRank(effectiveSkill(e))));
  const highRank = Math.max(...entries.map((e) => skillLevelRank(effectiveSkill(e))));

  const low = sortByEloAsc(
    entries.filter((e) => skillLevelRank(effectiveSkill(e)) === lowRank)
  );
  let high = sortByEloAsc(
    entries.filter((e) => skillLevelRank(effectiveSkill(e)) === highRank)
  );
  const mid = sortByEloAsc(
    entries.filter((e) => {
      const r = skillLevelRank(effectiveSkill(e));
      return r > lowRank && r < highRank;
    })
  );
  if (mid.length) {
    high = [...high, ...mid];
  }

  if (low.length === 2 && high.length === 2) {
    let best: { team_a: QueueEntry[]; team_b: QueueEntry[] } | null = null;
    let bestSpread = Infinity;
    for (const a1 of low) {
      for (const a2 of high) {
        const rest = entries.filter((e) => e.id !== a1.id && e.id !== a2.id);
        if (rest.length !== 2) continue;
        const [b1, b2] = rest;
        const spread = Math.abs(
          playerElo(a1) + playerElo(a2) - playerElo(b1) - playerElo(b2)
        );
        if (spread < bestSpread) {
          bestSpread = spread;
          best = { team_a: [a1, a2], team_b: [b1, b2] };
        }
      }
    }
    return best;
  }

  if (low.length === 1 && high.length === 3) {
    return {
      team_a: [low[0], high[0]],
      team_b: [high[1], high[2]],
    };
  }

  if (low.length === 3 && high.length === 1) {
    return {
      team_a: [low[0], high[0]],
      team_b: [low[1], low[2]],
    };
  }

  const sorted = sortByEloAsc(entries);
  return {
    team_a: [sorted[0], sorted[3]],
    team_b: [sorted[1], sorted[2]],
  };
}

export function parseSkillMatchmakingCursor(
  styleConfig: unknown
): SkillMatchmakingCursor {
  if (!styleConfig || typeof styleConfig !== "object") return {};
  const mm = (styleConfig as Record<string, unknown>).skill_matchmaking;
  if (!mm || typeof mm !== "object") return {};
  const o = mm as Record<string, unknown>;
  return {
    last_homogeneous_skill:
      typeof o.last_homogeneous_skill === "string"
        ? o.last_homogeneous_skill
        : null,
    last_match_was_mixed: Boolean(o.last_match_was_mixed),
  };
}