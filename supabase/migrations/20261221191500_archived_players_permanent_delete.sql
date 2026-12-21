-- Archive table for permanently deleted players (worst-case recovery)
-- and super-admin-only RPC to move a soft-deleted player into it.

create table if not exists public.archived_players (
  id uuid primary key default gen_random_uuid(),
  original_player_id uuid not null,
  branch_id uuid not null,
  full_name text not null,
  nickname text,
  phone text,
  email text,
  gender public.gender,
  skill_level public.skill_level,
  address text,
  nfc_keychain_uid text,
  profile_id uuid,
  created_by uuid,
  original_created_at timestamptz,
  original_updated_at timestamptz,
  original_deleted_at timestamptz,
  raw_row jsonb not null,
  archived_at timestamptz not null default now(),
  archived_by uuid references auth.users(id) on delete set null
);

create index if not exists archived_players_branch_archived_idx
  on public.archived_players (branch_id, archived_at desc);

create index if not exists archived_players_original_id_idx
  on public.archived_players (original_player_id);

alter table public.archived_players enable row level security;

drop policy if exists "Super admins can view archived players" on public.archived_players;
create policy "Super admins can view archived players"
  on public.archived_players
  for select
  using (public.get_admin_role() = 'super_admin');

create or replace function public.permanently_delete_open_play_player(
  p_player_id uuid
)
returns uuid
language plpgsql
security definer
set search_path to public
as $function$
declare
  player public.players;
  v_archive_id uuid;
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

  insert into public.archived_players (
    original_player_id,
    branch_id,
    full_name,
    nickname,
    phone,
    email,
    gender,
    skill_level,
    address,
    nfc_keychain_uid,
    profile_id,
    created_by,
    original_created_at,
    original_updated_at,
    original_deleted_at,
    raw_row,
    archived_by
  )
  values (
    player.id,
    player.branch_id,
    player.full_name,
    player.nickname,
    player.phone,
    player.email,
    player.gender,
    player.skill_level,
    player.address,
    player.nfc_keychain_uid,
    player.profile_id,
    player.created_by,
    player.created_at,
    player.updated_at,
    player.deleted_at,
    to_jsonb(player),
    auth.uid()
  )
  returning id into v_archive_id;

  -- Detach NO ACTION foreign keys before removing from public.players
  delete from public.open_play_queue where walk_in_id = p_player_id;
  update public.open_play_match_players set walk_in_id = null where walk_in_id = p_player_id;
  update public.bookings set walk_in_id = null where walk_in_id = p_player_id;

  delete from public.players where id = p_player_id;

  return v_archive_id;
end;
$function$;
