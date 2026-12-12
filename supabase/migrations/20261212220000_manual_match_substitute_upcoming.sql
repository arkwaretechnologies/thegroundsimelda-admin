-- Manual match: pull players from assigned upcoming (substitute), block active only.

create or replace function public.substitute_queue_id_in_assigned_matches(
  p_session_id uuid,
  p_queue_id uuid,
  p_exclude_queue_ids uuid[] default '{}'::uuid[]
)
returns void
language plpgsql
security definer
set search_path to public
as $function$
declare
  match_rec record;
  v_replacement uuid;
  v_used uuid[];
begin
  v_used := coalesce(p_exclude_queue_ids, '{}'::uuid[]);

  for match_rec in
    select om.id as match_id
    from public.open_play_match_players mp
    inner join public.open_play_matches om on om.id = mp.match_id
    where mp.queue_id = p_queue_id
      and om.session_id = p_session_id
      and om.status = 'assigned'
    order by om.started_at asc nulls last, om.id
  loop
    v_replacement := public.pick_open_play_replacement_queue_id(
      p_session_id,
      p_queue_id,
      v_used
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
        and mp.queue_id = p_queue_id;

      update public.open_play_queue
      set status = 'playing'
      where id = v_replacement;

      v_used := array_append(v_used, v_replacement);
    else
      perform public.dissolve_assigned_open_play_match(match_rec.match_id, p_queue_id);
    end if;
  end loop;

  update public.open_play_queue q
  set status = 'waiting'
  where q.id = p_queue_id
    and q.status = 'playing'
    and not exists (
      select 1
      from public.open_play_match_players mp
      inner join public.open_play_matches om on om.id = mp.match_id
      where mp.queue_id = q.id
        and om.status in ('assigned', 'active')
    );
end;
$function$;

create or replace function public.create_manual_open_play_match(
  p_session_id uuid,
  p_court_id uuid,
  p_team_a uuid[],
  p_team_b uuid[]
)
returns uuid
language plpgsql
security definer
set search_path to public
as $function$
declare
  session_row public.open_play_sessions;
  settings public.branch_settings;
  court_row public.courts;
  v_match_id uuid;
  v_all uuid[];
  v_qid uuid;
  v_count int;
  v_court_id uuid;
  v_started timestamptz;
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

  select * into settings from public.branch_settings where branch_id = session_row.branch_id;
  if coalesce(settings.queue_paused, false) then
    raise exception 'Queue is paused';
  end if;

  if array_length(p_team_a, 1) is distinct from 2
     or array_length(p_team_b, 1) is distinct from 2 then
    raise exception 'Need exactly 2 players on each team';
  end if;

  v_all := p_team_a || p_team_b;
  if cardinality(v_all) is distinct from (
    select count(distinct x) from unnest(v_all) as x
  ) then
    raise exception 'Players must be unique across both teams';
  end if;

  foreach v_qid in array v_all
  loop
    perform public.substitute_queue_id_in_assigned_matches(p_session_id, v_qid, v_all);
  end loop;

  if exists (
    select 1
    from public.open_play_match_players mp
    inner join public.open_play_matches om on om.id = mp.match_id
    where mp.queue_id = any (v_all)
      and om.status = 'active'
  ) then
    raise exception 'A player is on court — end the match first';
  end if;

  v_court_id := p_court_id;
  if v_court_id is not null then
    if exists (
      select 1
      from public.open_play_matches om
      where om.session_id = p_session_id
        and om.court_id = v_court_id
        and om.status in ('assigned', 'active')
    ) then
      v_court_id := null;
    end if;
  end if;

  if v_court_id is not null then
    select * into court_row
    from public.courts
    where id = v_court_id
    for update;
    if not found then
      raise exception 'Court not found';
    end if;
    if court_row.branch_id is distinct from session_row.branch_id then
      raise exception 'Court is not at this branch';
    end if;
    if coalesce(court_row.is_open_play, false) is not true then
      raise exception 'Court is not an open play court';
    end if;
    if court_row.status is distinct from 'available' then
      raise exception 'Court is not available';
    end if;
    if exists (
      select 1
      from public.open_play_matches om
      where om.court_id = v_court_id
        and om.status in ('assigned', 'active')
    ) then
      v_court_id := null;
    end if;
  end if;

  select count(*)::int into v_count
  from public.open_play_queue q
  where q.id = any (v_all)
    and q.session_id = p_session_id
    and q.status in ('waiting', 'called', 'playing')
    and coalesce(q.paused, false) = false;

  if v_count is distinct from 4 then
    raise exception 'All selected players must be available in this session queue';
  end if;

  select coalesce(max(om.started_at), now()) + interval '1 microsecond'
  into v_started
  from public.open_play_matches om
  where om.session_id = p_session_id
    and om.status = 'assigned';

  insert into public.open_play_matches (session_id, court_id, status, started_at)
  values (p_session_id, v_court_id, 'assigned', v_started)
  returning id into v_match_id;

  update public.open_play_queue
  set status = 'playing'
  where id = any (v_all);

  foreach v_qid in array p_team_a
  loop
    insert into public.open_play_match_players (
      match_id, queue_id, profile_id, walk_in_id, team
    )
    select
      v_match_id,
      q.id,
      q.profile_id,
      q.walk_in_id,
      'a'::public.match_team
    from public.open_play_queue q
    where q.id = v_qid;
  end loop;

  foreach v_qid in array p_team_b
  loop
    insert into public.open_play_match_players (
      match_id, queue_id, profile_id, walk_in_id, team
    )
    select
      v_match_id,
      q.id,
      q.profile_id,
      q.walk_in_id,
      'b'::public.match_team
    from public.open_play_queue q
    where q.id = v_qid;
  end loop;

  return v_match_id;
end;
$function$;