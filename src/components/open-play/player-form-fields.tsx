"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  SKILL_LEVELS,
  SKILL_LEVEL_LABELS,
  type SkillLevel,
} from "@/lib/constants";
import type { OpenPlayPlayer } from "@/types";
import type { PlayerInput } from "@/services/players";

const GENDERS = ["male", "female"] as const;
export type PlayerGender = (typeof GENDERS)[number];

export const playerSelectClassName =
  "flex h-10 w-full rounded-xl border border-border/70 bg-background/50 px-3 py-2 text-sm shadow-sm backdrop-blur-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30";

export type PlayerFormState = {
  fullName: string;
  nickname: string;
  email: string;
  phone: string;
  gender: PlayerGender;
  skillLevel: SkillLevel;
};

export const emptyPlayerForm = (): PlayerFormState => ({
  fullName: "",
  nickname: "",
  email: "",
  phone: "",
  gender: "male",
  skillLevel: "intermediate",
});

export function playerFormToInput(form: PlayerFormState): PlayerInput {
  return {
    fullName: form.fullName.trim(),
    nickname: form.nickname.trim() || null,
    gender: form.gender,
    skillLevel: form.skillLevel,
    phone: form.phone.trim() || null,
    email: form.email.trim() || null,
  };
}

export function playerFormFromPlayer(player: OpenPlayPlayer): PlayerFormState {
  return {
    fullName: player.full_name,
    nickname: player.nickname ?? "",
    email: player.email ?? "",
    phone: player.phone ?? "",
    gender: player.gender,
    skillLevel: (player.skill_level as SkillLevel) || "intermediate",
  };
}

type PlayerFormFieldsProps = {
  form: PlayerFormState;
  onChange: (next: PlayerFormState) => void;
  selectClassName?: string;
  idPrefix?: string;
};

export function PlayerFormFields({
  form,
  onChange,
  selectClassName = playerSelectClassName,
  idPrefix = "player",
}: PlayerFormFieldsProps) {
  const set = (patch: Partial<PlayerFormState>) =>
    onChange({ ...form, ...patch });

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor={`${idPrefix}-full-name`}>Full name *</Label>
        <Input
          id={`${idPrefix}-full-name`}
          value={form.fullName}
          onChange={(e) => set({ fullName: e.target.value })}
          placeholder="Legal or full name"
          autoComplete="name"
        />
      </div>
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor={`${idPrefix}-nickname`}>Nickname</Label>
        <Input
          id={`${idPrefix}-nickname`}
          value={form.nickname}
          onChange={(e) => set({ nickname: e.target.value })}
          placeholder="Optional display name"
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-email`}>Email</Label>
        <Input
          id={`${idPrefix}-email`}
          type="email"
          value={form.email}
          onChange={(e) => set({ email: e.target.value })}
          placeholder="Optional"
          autoComplete="email"
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-phone`}>Phone</Label>
        <Input
          id={`${idPrefix}-phone`}
          type="tel"
          value={form.phone}
          onChange={(e) => set({ phone: e.target.value })}
          placeholder="Optional"
          autoComplete="tel"
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-gender`}>Gender *</Label>
        <select
          id={`${idPrefix}-gender`}
          className={selectClassName}
          value={form.gender}
          onChange={(e) =>
            set({ gender: e.target.value as PlayerGender })
          }
        >
          {GENDERS.map((g) => (
            <option key={g} value={g}>
              {g === "male" ? "Male" : "Female"}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-skill`}>Skill level *</Label>
        <select
          id={`${idPrefix}-skill`}
          className={selectClassName}
          value={form.skillLevel}
          onChange={(e) =>
            set({ skillLevel: e.target.value as SkillLevel })
          }
        >
          {SKILL_LEVELS.map((skill) => (
            <option key={skill} value={skill}>
              {SKILL_LEVEL_LABELS[skill]}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

export function playerListDisplayName(player: OpenPlayPlayer): string {
  return player.nickname?.trim() || player.full_name;
}

export function playerListMetaLine(player: OpenPlayPlayer): string {
  const skill =
    SKILL_LEVEL_LABELS[player.skill_level as SkillLevel] ??
    player.skill_level;
  const gender = player.gender === "male" ? "Male" : "Female";
  const parts = [gender, skill];
  if (player.nickname?.trim()) {
    parts.unshift(player.full_name);
  }
  if (player.phone) parts.push(player.phone);
  if (player.email) parts.push(player.email);
  return parts.join(" · ");
}