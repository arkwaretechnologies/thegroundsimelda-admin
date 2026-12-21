-- Super-admin-only archive & restore for soft-deleted players.

create or replace function public.list_deleted_open_play_players(
  p_branch_id uuid,
  p_query text default '',
  p_limit integer default 20,
  p_offset integer default 0
)
returns setof public.players
language plpgsql
security definer
set search_path to public
as $function$
declare
  q text := coalesce(trim(p_query), '');
begin
  if public.get_admin_role() is distinct from 'super_admin' then
    raise exception 'Super admin only';
  end if;

  return query
  select p.*
  from public.players p
  where p.branch_id = p_branch_id
    and p.deleted_at is not null
    and (
      q = ''
      or p.full_name ilike '%' || q || '%'
      or coalesce(p.nickname, '') ilike '%' || q || '%'
      or coalesce(p.phone, '') ilike '%' || q || '%'
      or coalesce(p.email, '') ilike '%' || q || '%'
    )
  order by p.deleted_at desc, p.full_name asc
  limit greatest(coalesce(p_limit, 20), 1)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$function$;

create or replace function public.count_deleted_open_play_players(
  p_branch_id uuid,
  p_query text default ''
)
returns bigint
language plpgsql
security definer
set search_path to public
as $function$
declare
  q text := coalesce(trim(p_query), '');
  v_count bigint;
begin
  if public.get_admin_role() is distinct from 'super_admin' then
    raise exception 'Super admin only';
  end if;

  select count(*) into v_count
  from public.players p
  where p.branch_id = p_branch_id
    and p.deleted_at is not null
    and (
      q = ''
      or p.full_name ilike '%' || q || '%'
      or coalesce(p.nickname, '') ilike '%' || q || '%'
      or coalesce(p.phone, '') ilike '%' || q || '%'
      or coalesce(p.email, '') ilike '%' || q || '%'
    );

  return coalesce(v_count, 0);
end;
$function$;

create or replace function public.restore_open_play_player(
  p_player_id uuid
)
returns public.players
language plpgsql
security definer
set search_path to public
as $function$
declare
  player public.players;
  v_uid text;
  v_clear_keychain boolean := false;
  v_clear_profile boolean := false;
begin
  if public.get_admin_role() is distinct from 'super_admin' then
    raise exception 'Super admin only';
  end if;

  select * into player
  from public.players
  where id = p_player_id
    and deleted_at is not null;

  if not found then
    raise exception 'Deleted player not found';
  end if;

  if player.nfc_keychain_uid is not null then
    v_uid := public.normalize_nfc_uid(player.nfc_keychain_uid);
    if v_uid is not null and exists (
      select 1
      from public.players other
      where other.branch_id = player.branch_id
        and other.deleted_at is null
        and other.id <> player.id
        and public.normalize_nfc_uid(other.nfc_keychain_uid) = v_uid
    ) then
      v_clear_keychain := true;
    end if;
  end if;

  if player.profile_id is not null and exists (
    select 1
    from public.players other
    where other.branch_id = player.branch_id
      and other.deleted_at is null
      and other.id <> player.id
      and other.profile_id = player.profile_id
  ) then
    v_clear_profile := true;
  end if;

  update public.players
  set
    deleted_at = null,
    nfc_keychain_uid = case when v_clear_keychain then null else nfc_keychain_uid end,
    profile_id = case when v_clear_profile then null else profile_id end,
    updated_at = now()
  where id = player.id
  returning * into player;

  return player;
end;
$function$;

grant execute on function public.list_deleted_open_play_players(uuid, text, integer, integer) to authenticated;
grant execute on function public.count_deleted_open_play_players(uuid, text) to authenticated;
grant execute on function public.restore_open_play_player(uuid) to authenticated;
