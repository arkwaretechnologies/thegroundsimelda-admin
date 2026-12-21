-- Allow searching active and deleted players by NFC keychain UID
-- (matches raw substring or normalized UID without separators).

create or replace function public.search_open_play_players(
  p_branch_id uuid,
  p_query text default ''::text,
  p_limit integer default 20,
  p_offset integer default 0
)
returns setof public.players
language plpgsql
stable security definer
set search_path to 'public'
as $function$
declare
  q text := lower(trim(coalesce(p_query, '')));
  q_nfc text := public.normalize_nfc_uid(p_query);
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
      or lower(coalesce(w.nfc_keychain_uid, '')) like '%' || q || '%'
      or (q_nfc is not null and coalesce(public.normalize_nfc_uid(w.nfc_keychain_uid), '') like '%' || q_nfc || '%')
    )
  order by w.full_name asc
  limit v_limit
  offset v_offset;
end;
$function$;

create or replace function public.count_open_play_players(
  p_branch_id uuid,
  p_query text default ''::text
)
returns bigint
language plpgsql
stable security definer
set search_path to 'public'
as $function$
declare
  q text := lower(trim(coalesce(p_query, '')));
  q_nfc text := public.normalize_nfc_uid(p_query);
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
      or lower(coalesce(w.nfc_keychain_uid, '')) like '%' || q || '%'
      or (q_nfc is not null and coalesce(public.normalize_nfc_uid(w.nfc_keychain_uid), '') like '%' || q_nfc || '%')
    );

  return coalesce(total, 0);
end;
$function$;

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
  q_nfc text := public.normalize_nfc_uid(p_query);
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
      or coalesce(p.nfc_keychain_uid, '') ilike '%' || q || '%'
      or (q_nfc is not null and coalesce(public.normalize_nfc_uid(p.nfc_keychain_uid), '') like '%' || q_nfc || '%')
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
  q_nfc text := public.normalize_nfc_uid(p_query);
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
      or coalesce(p.nfc_keychain_uid, '') ilike '%' || q || '%'
      or (q_nfc is not null and coalesce(public.normalize_nfc_uid(p.nfc_keychain_uid), '') like '%' || q_nfc || '%')
    );

  return coalesce(v_count, 0);
end;
$function$;
