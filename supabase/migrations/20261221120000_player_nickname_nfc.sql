-- Walk-in players: nickname + staff-assigned NFC keychain UID.

ALTER TABLE public.players
  ADD COLUMN IF NOT EXISTS nickname text,
  ADD COLUMN IF NOT EXISTS nfc_keychain_uid text;

CREATE UNIQUE INDEX IF NOT EXISTS players_branch_nfc_keychain_uid_unique
  ON public.players (branch_id, lower(nfc_keychain_uid))
  WHERE nfc_keychain_uid IS NOT NULL
    AND deleted_at IS NULL;

CREATE OR REPLACE FUNCTION public.count_open_play_players(
  p_branch_id uuid,
  p_query text DEFAULT ''::text
)
RETURNS bigint
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO public
AS $function$
declare
  q text := lower(trim(coalesce(p_query, '')));
  total bigint;
begin
  if not public.is_staff(p_branch_id) then
    raise exception 'Staff only';
  end if;

  select count(*)::bigint
  into total
  from public.players w
  where w.branch_id = p_branch_id
    and w.deleted_at is null
    and (
      q = ''
      or lower(w.full_name) like '%' || q || '%'
      or lower(coalesce(w.nickname, '')) like '%' || q || '%'
      or lower(coalesce(w.phone, '')) like '%' || q || '%'
      or lower(coalesce(w.email, '')) like '%' || q || '%'
    );

  return coalesce(total, 0);
end;
$function$;

CREATE OR REPLACE FUNCTION public.search_open_play_players(
  p_branch_id uuid,
  p_query text DEFAULT ''::text,
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0
)
RETURNS SETOF public.players
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO public
AS $function$
declare
  q text := lower(trim(coalesce(p_query, '')));
  v_limit int := least(greatest(coalesce(p_limit, 20), 1), 100);
  v_offset int := greatest(coalesce(p_offset, 0), 0);
begin
  if not public.is_staff(p_branch_id) then
    raise exception 'Staff only';
  end if;

  return query
  select w.*
  from public.players w
  where w.branch_id = p_branch_id
    and w.deleted_at is null
    and (
      q = ''
      or lower(w.full_name) like '%' || q || '%'
      or lower(coalesce(w.nickname, '')) like '%' || q || '%'
      or lower(coalesce(w.phone, '')) like '%' || q || '%'
      or lower(coalesce(w.email, '')) like '%' || q || '%'
    )
  order by w.full_name asc
  limit v_limit
  offset v_offset;
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_open_play_player(
  p_branch_id uuid,
  p_full_name text,
  p_gender public.gender,
  p_skill_level public.skill_level,
  p_nickname text DEFAULT NULL::text,
  p_address text DEFAULT NULL::text,
  p_phone text DEFAULT NULL::text,
  p_email text DEFAULT NULL::text
)
RETURNS public.players
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public
AS $function$
declare
  player public.players;
begin
  if not public.is_staff(p_branch_id) then
    raise exception 'Staff only';
  end if;
  if trim(coalesce(p_full_name, '')) = '' then
    raise exception 'Name is required';
  end if;
  if p_gender is null then
    raise exception 'Gender is required';
  end if;
  if p_skill_level is null then
    raise exception 'Skill level is required';
  end if;

  insert into public.players (
    branch_id,
    full_name,
    nickname,
    gender,
    skill_level,
    address,
    phone,
    email,
    created_by,
    updated_at
  ) values (
    p_branch_id,
    trim(p_full_name),
    nullif(trim(coalesce(p_nickname, '')), ''),
    p_gender,
    p_skill_level,
    nullif(trim(coalesce(p_address, '')), ''),
    nullif(trim(coalesce(p_phone, '')), ''),
    nullif(trim(coalesce(p_email, '')), ''),
    auth.uid(),
    now()
  )
  returning * into player;

  return player;
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_open_play_player(
  p_player_id uuid,
  p_full_name text,
  p_gender public.gender,
  p_skill_level public.skill_level,
  p_nickname text DEFAULT NULL::text,
  p_address text DEFAULT NULL::text,
  p_phone text DEFAULT NULL::text,
  p_email text DEFAULT NULL::text
)
RETURNS public.players
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public
AS $function$
declare
  player public.players;
begin
  select * into player from public.players where id = p_player_id;
  if not found or player.deleted_at is not null then
    raise exception 'Player not found';
  end if;
  if not public.is_staff(player.branch_id) then
    raise exception 'Staff only';
  end if;
  if trim(coalesce(p_full_name, '')) = '' then
    raise exception 'Name is required';
  end if;
  if p_gender is null then
    raise exception 'Gender is required';
  end if;
  if p_skill_level is null then
    raise exception 'Skill level is required';
  end if;

  update public.players
  set
    full_name = trim(p_full_name),
    nickname = nullif(trim(coalesce(p_nickname, '')), ''),
    gender = p_gender,
    skill_level = p_skill_level,
    address = nullif(trim(coalesce(p_address, '')), ''),
    phone = nullif(trim(coalesce(p_phone, '')), ''),
    email = nullif(trim(coalesce(p_email, '')), ''),
    updated_at = now()
  where id = p_player_id
  returning * into player;

  return player;
end;
$function$;

CREATE OR REPLACE FUNCTION public.assign_player_keychain(
  p_player_id uuid,
  p_card_uid text,
  p_branch_id uuid
)
RETURNS public.players
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public
AS $function$
declare
  player public.players;
  uid text := trim(coalesce(p_card_uid, ''));
begin
  if not public.is_staff(p_branch_id) then
    raise exception 'Staff only';
  end if;
  if uid = '' then
    raise exception 'NFC keychain UID is required';
  end if;

  select * into player
  from public.players
  where id = p_player_id
    and branch_id = p_branch_id
    and deleted_at is null;

  if not found then
    raise exception 'Player not found';
  end if;

  if exists (
    select 1
    from public.players w
    where w.branch_id = p_branch_id
      and w.deleted_at is null
      and lower(w.nfc_keychain_uid) = lower(uid)
      and w.id <> p_player_id
  ) then
    raise exception 'NFC keychain already assigned to another player';
  end if;

  update public.players
  set
    nfc_keychain_uid = uid,
    updated_at = now()
  where id = p_player_id
  returning * into player;

  return player;
end;
$function$;

CREATE OR REPLACE FUNCTION public.clear_player_keychain(p_player_id uuid)
RETURNS public.players
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public
AS $function$
declare
  player public.players;
begin
  select * into player from public.players where id = p_player_id;
  if not found or player.deleted_at is not null then
    raise exception 'Player not found';
  end if;
  if not public.is_staff(player.branch_id) then
    raise exception 'Staff only';
  end if;

  update public.players
  set
    nfc_keychain_uid = null,
    updated_at = now()
  where id = p_player_id
  returning * into player;

  return player;
end;
$function$;

GRANT EXECUTE ON FUNCTION public.assign_player_keychain(uuid, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.clear_player_keychain(uuid) TO authenticated;