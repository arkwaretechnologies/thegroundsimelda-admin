-- Early (advance) check-in for scheduled open play sessions.
-- Players checked in before the session opens are marked checked_in with queue_id null
-- ("arrived") and are enqueued automatically when the session status becomes 'open'.

create or replace function public.enqueue_arrived_open_play_registrations(p_session_id uuid)
returns integer
language plpgsql
security definer
set search_path to public
as $function$
declare
  session_row public.open_play_sessions;
  reg public.open_play_registrations;
  queue_row public.open_play_queue;
  active_count int;
  enqueued int := 0;
begin
  select * into session_row from public.open_play_sessions where id = p_session_id;
  if not found or session_row.status <> 'open' then
    return 0;
  end if;

  for reg in
    select *
    from public.open_play_registrations
    where session_id = p_session_id
      and status = 'checked_in'
      and queue_id is null
    order by checked_in_at asc nulls last, created_at asc
    for update
  loop
    select count(*)::int into active_count
    from public.open_play_queue
    where session_id = p_session_id
      and status in ('waiting', 'playing');

    if active_count >= session_row.max_players then
      raise warning 'Session % is full; % arrived players were not enqueued',
        p_session_id, reg.id;
      exit;
    end if;

    insert into public.open_play_queue (
      session_id, profile_id, walk_in_id, status, fee_charged_cents, skill_level, gender
    ) values (
      p_session_id,
      reg.profile_id,
      reg.walk_in_id,
      'waiting',
      reg.fee_cents,
      reg.skill_level,
      reg.gender
    )
    returning * into queue_row;

    update public.open_play_registrations
    set queue_id = queue_row.id
    where id = reg.id;

    enqueued := enqueued + 1;
  end loop;

  return enqueued;
end;
$function$;

create or replace function public.open_play_session_opened_trigger()
returns trigger
language plpgsql
security definer
set search_path to public
as $function$
begin
  if new.status = 'open' and old.status is distinct from 'open' then
    perform public.enqueue_arrived_open_play_registrations(new.id);
    perform public.try_matchmake(new.id);
  end if;
  return new;
end;
$function$;

drop trigger if exists trg_open_play_session_opened on public.open_play_sessions;
create trigger trg_open_play_session_opened
  after update of status on public.open_play_sessions
  for each row
  execute function public.open_play_session_opened_trigger();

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

  if session_row.status not in ('open', 'scheduled') then
    raise exception 'Session is not available';
  end if;

  if now() >= session_row.ends_at then
    raise exception 'Session has ended';
  end if;

  -- Early check-in: mark arrived; enqueued when the session opens.
  if session_row.status = 'scheduled'
     and now() < session_row.starts_at - interval '10 minutes' then
    update public.open_play_registrations
    set status = 'checked_in',
        checked_in_at = now(),
        queue_id = null
    where id = reg.id
    returning * into reg;
    return reg;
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

create or replace function public.undo_open_play_checkin(p_registration_id uuid)
returns open_play_registrations
language plpgsql
security definer
set search_path to public
as $function$
declare
  reg public.open_play_registrations;
  session_row public.open_play_sessions;
begin
  select * into reg from public.open_play_registrations where id = p_registration_id;
  if not found then raise exception 'Registration not found'; end if;

  select * into session_row from public.open_play_sessions where id = reg.session_id;
  if not public.is_staff(session_row.branch_id) then raise exception 'Staff only'; end if;

  if reg.status is distinct from 'checked_in' or reg.queue_id is not null then
    raise exception 'Only early check-ins that have not joined the queue can be undone';
  end if;

  update public.open_play_registrations
  set status = 'registered',
      checked_in_at = null
  where id = reg.id
  returning * into reg;

  return reg;
end;
$function$;

grant execute on function public.undo_open_play_checkin(uuid) to authenticated;
revoke all on function public.enqueue_arrived_open_play_registrations(uuid) from public;
