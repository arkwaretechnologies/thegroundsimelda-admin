alter table public.open_play_sessions
  add column if not exists matchmaking_active boolean not null default false;

create or replace function public.start_open_play_matchmaking(p_session_id uuid)
returns integer
language plpgsql
security definer
set search_path to public
as $function$
declare
  session_row public.open_play_sessions;
  created_count int;
begin
  select * into session_row from public.open_play_sessions where id = p_session_id;
  if not found then
    raise exception 'Session not found';
  end if;
  if not public.is_staff(session_row.branch_id) then
    raise exception 'Staff only';
  end if;
  if session_row.status <> 'open' then
    raise exception 'Session is not open';
  end if;

  update public.open_play_sessions
  set matchmaking_active = true
  where id = p_session_id;

  select public.try_matchmake(p_session_id) into created_count;
  return coalesce(created_count, 0);
end;
$function$;

create or replace function public.check_in_open_play_registration(p_registration_id uuid)
returns open_play_registrations
language plpgsql
security definer
set search_path to public
as $function$
declare
  reg public.open_play_registrations;
  session_row public.open_play_sessions;
  queue_row public.open_play_queue;
  active_count int;
  matches_created int;
begin
  select * into reg from public.open_play_registrations where id = p_registration_id;
  if not found then raise exception 'Registration not found'; end if;

  select * into session_row from public.open_play_sessions where id = reg.session_id;
  if not public.is_staff(session_row.branch_id) then raise exception 'Staff only'; end if;

  if reg.status is distinct from 'registered' then
    raise exception 'Player is not awaiting check-in';
  end if;

  if not reg.paid then
    raise exception 'Player must pay before check-in';
  end if;

  if session_row.status not in ('open', 'scheduled') then
    raise exception 'Session is not available';
  end if;

  if now() < session_row.starts_at - interval '10 minutes' then
    raise exception 'Check-in opens 10 minutes before the session starts';
  end if;

  if now() >= session_row.ends_at then
    raise exception 'Session has ended';
  end if;

  if session_row.status = 'scheduled' then
    update public.open_play_sessions
    set status = 'open',
        started_at = coalesce(started_at, now())
    where id = session_row.id
    returning * into session_row;
  end if;

  select count(*)::int into active_count
  from public.open_play_queue
  where session_id = session_row.id
    and status in ('waiting', 'playing');

  if active_count >= session_row.max_players then
    raise exception 'Session queue is full';
  end if;

  insert into public.open_play_queue (
    session_id, profile_id, walk_in_id, status, fee_charged_cents, skill_level, gender
  ) values (
    session_row.id,
    reg.profile_id,
    reg.walk_in_id,
    'waiting',
    reg.fee_cents,
    reg.skill_level,
    reg.gender
  )
  returning * into queue_row;

  update public.open_play_registrations
  set status = 'checked_in',
      checked_in_at = now(),
      queue_id = queue_row.id
  where id = reg.id
  returning * into reg;

  if coalesce(session_row.matchmaking_active, false) then
    select public.try_matchmake(session_row.id) into matches_created;
  end if;

  return reg;
end;
$function$;