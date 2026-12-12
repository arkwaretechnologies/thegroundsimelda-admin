-- When staff removes a registration from queue, substitute next waiter into assigned matches.

create or replace function public.pick_open_play_replacement_queue_id(
  p_session_id uuid,
  p_slot_queue_id uuid,
  p_exclude_queue_ids uuid[] default '{}'::uuid[]
)
returns uuid
language plpgsql
security definer
set search_path to public
as $function$
declare
  session_row public.open_play_sessions;
  slot_row public.open_play_queue;
  style public.open_play_matching_style;
  slot_gender public.gender;
  v_replacement uuid;
  excluded uuid[];
begin
  select * into session_row from public.open_play_sessions where id = p_session_id;
  if not found then
    return null;
  end if;

  select * into slot_row from public.open_play_queue where id = p_slot_queue_id;
  if not found then
    return null;
  end if;

  style := coalesce(session_row.matching_style, 'auto_balanced'::public.open_play_matching_style);
  excluded := array_append(coalesce(p_exclude_queue_ids, '{}'::uuid[]), p_slot_queue_id);

  if style = 'mixed_doubles' then
    select coalesce(slot_row.gender, p.gender)
    into slot_gender
    from public.open_play_queue q
    left join public.profiles p on p.id = q.profile_id
    where q.id = p_slot_queue_id;

    select q.id into v_replacement
    from public.open_play_queue q
    left join public.profiles p on p.id = q.profile_id
    where q.session_id = p_session_id
      and q.status = 'waiting'
      and coalesce(q.paused, false) = false
      and q.lane = 'main'
      and not (q.id = any (excluded))
      and coalesce(q.gender, p.gender) is not distinct from slot_gender
      and q.id not in (
        select mp.queue_id
        from public.open_play_match_players mp
        inner join public.open_play_matches om on om.id = mp.match_id
        where om.session_id = p_session_id
          and om.status in ('assigned', 'active')
      )
    order by q.position asc nulls last, q.joined_at asc, q.id
    limit 1;

    return v_replacement;
  end if;

  if style = 'winner_loser' then
    select q.id into v_replacement
    from public.open_play_queue q
    where q.session_id = p_session_id
      and q.status = 'waiting'
      and coalesce(q.paused, false) = false
      and q.lane = coalesce(slot_row.lane, 'main')
      and not (q.id = any (excluded))
      and q.id not in (
        select mp.queue_id
        from public.open_play_match_players mp
        inner join public.open_play_matches om on om.id = mp.match_id
        where om.session_id = p_session_id
          and om.status in ('assigned', 'active')
      )
    order by q.position asc nulls last, q.joined_at asc, q.id
    limit 1;

    return v_replacement;
  end if;

  if style in ('skill_separated', 'skill_courts') then
    select q.id into v_replacement
    from public.open_play_queue q
    where q.session_id = p_session_id
      and q.status = 'waiting'
      and coalesce(q.paused, false) = false
      and public.queue_effective_skill(q.id) = public.queue_effective_skill(p_slot_queue_id)
      and not (q.id = any (excluded))
      and q.id not in (
        select mp.queue_id
        from public.open_play_match_players mp
        inner join public.open_play_matches om on om.id = mp.match_id
        where om.session_id = p_session_id
          and om.status in ('assigned', 'active')
      )
    order by q.position asc nulls last, q.joined_at asc, q.id
    limit 1;

    return v_replacement;
  end if;

  -- auto_balanced and default
  select q.id into v_replacement
  from public.open_play_queue q
  where q.session_id = p_session_id
    and q.status = 'waiting'
    and coalesce(q.paused, false) = false
    and q.lane = 'main'
    and not (q.id = any (excluded))
    and q.id not in (
      select mp.queue_id
      from public.open_play_match_players mp
      inner join public.open_play_matches om on om.id = mp.match_id
      where om.session_id = p_session_id
        and om.status in ('assigned', 'active')
    )
  order by q.position asc nulls last, q.joined_at asc, q.id
  limit 1;

  return v_replacement;
end;
$function$;

create or replace function public.dissolve_assigned_open_play_match(
  p_match_id uuid,
  p_leaver_queue_id uuid default null
)
returns void
language plpgsql
security definer
set search_path to public
as $function$
declare
  m public.open_play_matches;
  session_row public.open_play_sessions;
  r record;
begin
  select * into m from public.open_play_matches where id = p_match_id for update;
  if not found then
    return;
  end if;

  if m.status is distinct from 'assigned' then
    return;
  end if;

  select * into session_row from public.open_play_sessions where id = m.session_id;
  if not public.is_staff(session_row.branch_id) then
    raise exception 'Staff only';
  end if;

  update public.open_play_matches
  set
    status = 'completed',
    ended_at = now(),
    duration_minutes = greatest(
      1,
      round(extract(epoch from (now() - coalesce(started_at, now()))) / 60.0)::int
    )
  where id = p_match_id;

  if m.court_id is not null then
    update public.courts set status = 'available' where id = m.court_id;
  end if;

  for r in
    select mp.queue_id
    from public.open_play_match_players mp
    where mp.match_id = p_match_id
      and mp.queue_id is not null
      and (p_leaver_queue_id is null or mp.queue_id is distinct from p_leaver_queue_id)
  loop
    update public.open_play_queue
    set status = 'waiting'
    where id = r.queue_id
      and status = 'playing';
  end loop;
end;
$function$;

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
  match_rec record;
  v_replacement uuid;
  v_used_replacements uuid[] := '{}'::uuid[];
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

  select * into queue_row from public.open_play_queue where id = reg.queue_id for update;
  if not found then
    update public.open_play_registrations
    set status = 'registered', queue_id = null, checked_in_at = null
    where id = reg.id
    returning * into reg;
    return reg;
  end if;

  if exists (
    select 1
    from public.open_play_match_players mp
    inner join public.open_play_matches om on om.id = mp.match_id
    where mp.queue_id = queue_row.id
      and om.status = 'active'
  ) then
    raise exception 'Player is on court — end the match first';
  end if;

  for match_rec in
    select om.id as match_id
    from public.open_play_match_players mp
    inner join public.open_play_matches om on om.id = mp.match_id
    where mp.queue_id = queue_row.id
      and om.status = 'assigned'
    order by om.started_at asc nulls last, om.id
  loop
    v_replacement := public.pick_open_play_replacement_queue_id(
      session_row.id,
      queue_row.id,
      v_used_replacements
    );

    if v_replacement is not null then
      update public.open_play_match_players mp
      set
        queue_id = v_replacement,
        profile_id = (
          select q.profile_id from public.open_play_queue q where q.id = v_replacement
        ),
        walk_in_id = (
          select q.walk_in_id from public.open_play_queue q where q.id = v_replacement
        )
      where mp.match_id = match_rec.match_id
        and mp.queue_id = queue_row.id;

      update public.open_play_queue
      set status = 'playing'
      where id = v_replacement;

      v_used_replacements := array_append(v_used_replacements, v_replacement);
    else
      perform public.dissolve_assigned_open_play_match(match_rec.match_id, queue_row.id);
    end if;
  end loop;

  if queue_row.status in ('waiting', 'called', 'playing') then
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