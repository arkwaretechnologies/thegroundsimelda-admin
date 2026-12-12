-- Staff: remove a checked-in registration from the live queue (back to roster, still paid)
create or replace function public.remove_open_play_registration_from_queue(
  p_registration_id uuid
)
returns public.open_play_registrations
language plpgsql
security definer
set search_path to public
as $function$
declare
  reg public.open_play_registrations;
  session_row public.open_play_sessions;
  queue_row public.open_play_queue;
begin
  select * into reg from public.open_play_registrations where id = p_registration_id;
  if not found then raise exception 'Registration not found'; end if;

  select * into session_row from public.open_play_sessions where id = reg.session_id;
  if not public.is_staff(session_row.branch_id) then raise exception 'Staff only'; end if;

  if reg.status is distinct from 'checked_in' then
    raise exception 'Player is not checked in to the queue';
  end if;

  if reg.queue_id is null then
    raise exception 'Player is not in the queue';
  end if;

  select * into queue_row from public.open_play_queue where id = reg.queue_id;
  if not found then
    update public.open_play_registrations
    set status = 'registered', queue_id = null, checked_in_at = null
    where id = reg.id
    returning * into reg;
    return reg;
  end if;

  if queue_row.status = 'playing' then
    raise exception 'Player is on court — end the match first';
  end if;

  if queue_row.status in ('waiting', 'called') then
    update public.open_play_queue
    set status = 'left'
    where id = queue_row.id;
  end if;

  update public.open_play_registrations
  set
    status = 'registered',
    queue_id = null,
    checked_in_at = null
  where id = reg.id
  returning * into reg;

  return reg;
end;
$function$;