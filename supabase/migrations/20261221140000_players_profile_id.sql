-- Link branch players to auth profiles so every player can hold a membership
-- (including desk-only players without an app login) and online members appear in players.

ALTER TABLE public.players
  ADD COLUMN IF NOT EXISTS profile_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS players_profile_id_unique
  ON public.players (profile_id)
  WHERE profile_id IS NOT NULL
    AND deleted_at IS NULL;

-- Backfill players.profile_id for existing players whose email matches an auth user + profile.
WITH matched AS (
  SELECT DISTINCT ON (p.id)
    pl.id AS player_id,
    p.id AS profile_id
  FROM public.players pl
  INNER JOIN auth.users u ON lower(u.email) = lower(trim(pl.email))
  INNER JOIN public.profiles p ON p.id = u.id
  WHERE pl.deleted_at IS NULL
    AND pl.profile_id IS NULL
    AND pl.email IS NOT NULL
    AND trim(pl.email) <> ''
    AND NOT EXISTS (
      SELECT 1
      FROM public.players existing
      WHERE existing.profile_id = p.id
        AND existing.deleted_at IS NULL
    )
  ORDER BY p.id, pl.created_at ASC
)
UPDATE public.players pl
SET profile_id = matched.profile_id,
    updated_at = now()
FROM matched
WHERE pl.id = matched.player_id;

-- Backfill players rows for online member profiles that have a branch and no linked player yet.
INSERT INTO public.players (
  branch_id,
  full_name,
  gender,
  skill_level,
  phone,
  email,
  profile_id
)
SELECT
  p.branch_id,
  coalesce(nullif(trim(p.full_name), ''), 'Member'),
  coalesce(p.gender, 'male'::public.gender),
  coalesce(p.skill_level, 'intermediate'::public.skill_level),
  p.phone,
  u.email,
  p.id
FROM public.profiles p
INNER JOIN auth.users u ON u.id = p.id
WHERE p.role = 'member'
  AND p.branch_id IS NOT NULL
  AND coalesce(p.status, 'active') = 'active'
  AND NOT EXISTS (
    SELECT 1
    FROM public.players pl
    WHERE pl.profile_id = p.id
      AND pl.deleted_at IS NULL
  );
