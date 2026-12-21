-- One-time backfill: ensure auth users with emails have a member profile,
-- link existing players by email, and copy remaining non-staff auth users
-- into public.players with nickname = full_name.

DO $$
DECLARE
  v_branch_id uuid;
BEGIN
  SELECT id INTO v_branch_id
  FROM public.branches
  ORDER BY created_at ASC
  LIMIT 1;

  IF v_branch_id IS NULL THEN
    RETURN;
  END IF;

  -- 1. Ensure every auth.users row with an email has a profiles row
  INSERT INTO public.profiles (id, branch_id, role, full_name)
  SELECT
    u.id,
    v_branch_id,
    'member',
    coalesce(
      nullif(trim(u.raw_user_meta_data->>'full_name'), ''),
      nullif(trim(u.raw_user_meta_data->>'name'), ''),
      split_part(u.email, '@', 1)
    )
  FROM auth.users u
  WHERE u.email IS NOT NULL
    AND trim(u.email) <> ''
    AND NOT EXISTS (
      SELECT 1 FROM public.profiles p WHERE p.id = u.id
    )
  ON CONFLICT (id) DO NOTHING;

  -- 2. Link existing active players whose email matches an auth user
  WITH matched AS (
    SELECT DISTINCT ON (u.id)
      pl.id AS player_id,
      u.id AS profile_id
    FROM public.players pl
    INNER JOIN auth.users u ON lower(trim(u.email)) = lower(trim(pl.email))
    INNER JOIN public.profiles p ON p.id = u.id
    WHERE pl.deleted_at IS NULL
      AND pl.profile_id IS NULL
      AND pl.email IS NOT NULL
      AND trim(pl.email) <> ''
      AND NOT EXISTS (
        SELECT 1
        FROM public.players existing
        WHERE existing.profile_id = u.id
          AND existing.deleted_at IS NULL
      )
    ORDER BY u.id, pl.created_at ASC
  )
  UPDATE public.players pl
  SET profile_id = matched.profile_id,
      updated_at = now()
  FROM matched
  WHERE pl.id = matched.player_id;

  -- 3. Backfill remaining non-staff/non-admin auth users with emails into public.players
  --    setting nickname = full_name
  INSERT INTO public.players (
    branch_id,
    full_name,
    nickname,
    gender,
    skill_level,
    phone,
    email,
    profile_id
  )
  SELECT
    coalesce(p.branch_id, v_branch_id),
    name_val,
    name_val,
    coalesce(p.gender, 'male'::public.gender),
    coalesce(p.skill_level, 'intermediate'::public.skill_level),
    p.phone,
    trim(u.email),
    u.id
  FROM auth.users u
  INNER JOIN public.profiles p ON p.id = u.id
  CROSS JOIN LATERAL (
    SELECT coalesce(
      nullif(trim(p.full_name), ''),
      nullif(trim(u.raw_user_meta_data->>'full_name'), ''),
      nullif(trim(u.raw_user_meta_data->>'name'), ''),
      split_part(trim(u.email), '@', 1)
    ) AS name_val
  ) n
  WHERE u.email IS NOT NULL
    AND trim(u.email) <> ''
    AND p.role = 'member'
    AND NOT EXISTS (
      SELECT 1
      FROM public.players pl
      WHERE pl.deleted_at IS NULL
        AND (
          pl.profile_id = u.id
          OR (pl.email IS NOT NULL AND lower(trim(pl.email)) = lower(trim(u.email)))
          OR lower(trim(pl.full_name)) = lower(trim(n.name_val))
        )
    );
END $$;
