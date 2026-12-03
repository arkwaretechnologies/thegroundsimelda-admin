-- Waiting picks and TV pool follow saved queue position (skip-to-bottom / drag order).

create or replace function public.generate_open_play_match(p_session_id uuid, p_court_id uuid)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  session_row public.open_play_sessions;
  settings public.branch_settings;
  style public.open_play_matching_style;
  court_row public.courts;
  v_queue_ids uuid[];
  v_male uuid[];
  v_female uuid[];
  v_match_id uuid;
  v_lane text;
  v_skill public.skill_level;
  skill_rec record;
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

  if p_court_id is not null then
    select * into court_row
    from public.courts
    where id = p_court_id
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
  end if;

  style := coalesce(session_row.matching_style, 'auto_balanced'::public.open_play_matching_style);

  if style = 'mixed_doubles' then
    select array_agg(q.id order by q.position asc nulls last, q.joined_at asc, q.id)
    into v_male
    from (
      select q.id, q.position, q.joined_at
      from public.open_play_queue q
      left join public.profiles p on p.id = q.profile_id
      where q.session_id = p_session_id
        and q.status = 'waiting'
        and coalesce(q.paused, false) = false
        and q.lane = 'main'
        and coalesce(q.gender, p.gender) = 'male'
      order by q.position asc nulls last, q.joined_at asc, q.id
      limit 2
    ) q;

    select array_agg(q.id order by q.position asc nulls last, q.joined_at asc, q.id)
    into v_female
    from (
      select q.id, q.position, q.joined_at
      from public.open_play_queue q
      left join public.profiles p on p.id = q.profile_id
      where q.session_id = p_session_id
        and q.status = 'waiting'
        and coalesce(q.paused, false) = false
        and q.lane = 'main'
        and coalesce(q.gender, p.gender) = 'female'
      order by q.position asc nulls last, q.joined_at asc, q.id
      limit 2
    ) q;

    if v_male is null or array_length(v_male, 1) < 2
       or v_female is null or array_length(v_female, 1) < 2 then
      raise exception 'Need 2 men and 2 women waiting';
    end if;

    v_match_id := public.create_mixed_doubles_match(p_session_id, p_court_id, v_male, v_female);
    return v_match_id;
  end if;

  if style = 'winner_loser' then
    v_lane := null;
    foreach v_lane in array array['main', 'winner', 'loser']
    loop
      select array_agg(q.id order by q.position asc nulls last, q.joined_at asc, q.id)
      into v_queue_ids
      from (
        select id, position, joined_at
        from public.open_play_queue
        where session_id = p_session_id
          and status = 'waiting'
          and coalesce(paused, false) = false
          and lane = v_lane
        order by position asc nulls last, joined_at asc, id
        limit 4
      ) q;
      exit when v_queue_ids is not null and array_length(v_queue_ids, 1) = 4;
    end loop;

    if v_queue_ids is null or array_length(v_queue_ids, 1) is distinct from 4 then
      raise exception 'Need 4 waiting players in a winner/loser lane';
    end if;

  elsif style = 'skill_separated' or (style = 'skill_courts' and p_court_id is null) then
    for skill_rec in
      select unnest(enum_range(null::public.skill_level)) as sk
    loop
      v_skill := skill_rec.sk;
      select array_agg(q.id order by q.position asc nulls last, q.joined_at asc, q.id)
      into v_queue_ids
      from (
        select q.id, q.position, q.joined_at
        from public.open_play_queue q
        where q.session_id = p_session_id
          and q.status = 'waiting'
          and coalesce(q.paused, false) = false
          and public.queue_effective_skill(q.id) = v_skill
        order by q.position asc nulls last, q.joined_at asc, q.id
        limit 4
      ) q;
      exit when v_queue_ids is not null and array_length(v_queue_ids, 1) = 4;
    end loop;

    if v_queue_ids is null or array_length(v_queue_ids, 1) is distinct from 4 then
      raise exception 'Need 4 waiting players of the same skill';
    end if;

  elsif style = 'skill_courts' then
    if court_row.skill_level is null then
      raise exception 'Selected court has no skill tag';
    end if;
    v_skill := court_row.skill_level;

    select array_agg(q.id order by q.position asc nulls last, q.joined_at asc, q.id)
    into v_queue_ids
    from (
      select q.id, q.position, q.joined_at
      from public.open_play_queue q
      where q.session_id = p_session_id
        and q.status = 'waiting'
        and coalesce(q.paused, false) = false
        and (
          q.lane = v_skill::text
          or (q.lane = 'main' and public.queue_effective_skill(q.id) = v_skill)
        )
      order by q.position asc nulls last, q.joined_at asc, q.id
      limit 4
    ) q;

    if v_queue_ids is null or array_length(v_queue_ids, 1) is distinct from 4 then
      raise exception 'Need 4 waiting players for this court skill';
    end if;

    update public.open_play_queue
    set lane = v_skill::text
    where id = any(v_queue_ids);

  else
    select array_agg(q.id order by q.position asc nulls last, q.joined_at asc, q.id)
    into v_queue_ids
    from (
      select id, position, joined_at
      from public.open_play_queue
      where session_id = p_session_id
        and status = 'waiting'
        and coalesce(paused, false) = false
        and lane = 'main'
      order by position asc nulls last, joined_at asc, id
      limit 4
    ) q;

    if v_queue_ids is null or array_length(v_queue_ids, 1) is distinct from 4 then
      raise exception 'Need 4 waiting players';
    end if;
  end if;

  v_match_id := public.create_balanced_match(p_session_id, p_court_id, v_queue_ids);
  return v_match_id;
end;
$function$;

create or replace function public.tv_lobby_queue_board(p_branch_id uuid default null::uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_session_id uuid;
  v_style text;
  v_assigned jsonb := '[]'::jsonb;
  v_upcoming jsonb := '[]'::jsonb;
  v_waiting jsonb := '[]'::jsonb;
begin
  select s.id, s.matching_style::text
  into v_session_id, v_style
  from public.open_play_sessions s
  where s.status = 'open'
    and (p_branch_id is null or s.branch_id = p_branch_id)
    and s.starts_at <= now()
    and s.ends_at > now()
  order by s.starts_at asc
  limit 1;

  if v_session_id is null then
    select s.id, s.matching_style::text
    into v_session_id, v_style
    from public.open_play_sessions s
    where s.status = 'open'
      and (p_branch_id is null or s.branch_id = p_branch_id)
    order by s.started_at desc nulls last
    limit 1;
  end if;

  if v_session_id is null then
    return jsonb_build_object(
      'session_id', null,
      'matching_style', 'auto_balanced',
      'next_matches', '[]'::jsonb,
      'upcoming_matches', '[]'::jsonb,
      'waiting_pool', '[]'::jsonb,
      'waiting', '[]'::jsonb
    );
  end if;

  select coalesce(jsonb_agg(m order by m ->> 'started_at' nulls first), '[]'::jsonb)
  into v_assigned
  from (
    select jsonb_build_object(
      'id', om.id,
      'source', 'assigned',
      'status', om.status,
      'court_name', c.name,
      'started_at', om.started_at,
      'team_a', coalesce((
        select array_agg(coalesce(pr.full_name, w.full_name, 'Player') order by p.ctid)
        from public.open_play_match_players p
        left join public.profiles pr on pr.id = p.profile_id
        left join public.players w on w.id = p.walk_in_id
        where p.match_id = om.id and p.team = 'a'
      ), '{}'::text[]),
      'team_b', coalesce((
        select array_agg(coalesce(pr.full_name, w.full_name, 'Player') order by p.ctid)
        from public.open_play_match_players p
        left join public.profiles pr on pr.id = p.profile_id
        left join public.players w on w.id = p.walk_in_id
        where p.match_id = om.id and p.team = 'b'
      ), '{}'::text[])
    ) as m
    from public.open_play_matches om
    inner join public.courts c on c.id = om.court_id
    where om.session_id = v_session_id
      and om.status in ('assigned', 'active')
    order by
      case when om.status = 'assigned' then 0 else 1 end,
      om.started_at nulls first,
      om.id
    limit 3
  ) assigned_rows;

  select coalesce(jsonb_agg(m order by m ->> 'started_at' nulls first), '[]'::jsonb)
  into v_upcoming
  from (
    select jsonb_build_object(
      'id', om.id,
      'source', 'assigned',
      'status', om.status,
      'court_name', null,
      'started_at', om.started_at,
      'team_a', coalesce((
        select array_agg(coalesce(pr.full_name, w.full_name, 'Player') order by p.ctid)
        from public.open_play_match_players p
        left join public.profiles pr on pr.id = p.profile_id
        left join public.players w on w.id = p.walk_in_id
        where p.match_id = om.id and p.team = 'a'
      ), '{}'::text[]),
      'team_b', coalesce((
        select array_agg(coalesce(pr.full_name, w.full_name, 'Player') order by p.ctid)
        from public.open_play_match_players p
        left join public.profiles pr on pr.id = p.profile_id
        left join public.players w on w.id = p.walk_in_id
        where p.match_id = om.id and p.team = 'b'
      ), '{}'::text[])
    ) as m
    from public.open_play_matches om
    where om.session_id = v_session_id
      and om.status = 'assigned'
      and om.court_id is null
    order by om.started_at nulls first, om.id
    limit 3
  ) upcoming_rows;

  select coalesce(
    jsonb_agg(row_to_json(q)::jsonb order by q.sort_position asc, q.joined_at asc, q.id asc),
    '[]'::jsonb
  )
  into v_waiting
  from (
    select
      q.id,
      coalesce(pr.full_name, w.full_name, 'Player') as full_name,
      q.status,
      coalesce(q.priority, 0) as sort_priority,
      coalesce(q.priority, 0) as priority,
      coalesce(q.position, 2147483647) as sort_position,
      q.position,
      q.joined_at,
      coalesce(q.gender, pr.gender)::text as gender,
      coalesce(q.lane, 'main') as lane,
      coalesce(q.skill_level, pr.skill_level)::text as skill_level,
      coalesce(pr.elo_rating, 1000) as elo
    from public.open_play_queue q
    left join public.profiles pr on pr.id = q.profile_id
    left join public.players w on w.id = q.walk_in_id
    where q.session_id = v_session_id
      and q.status in ('waiting', 'called')
      and coalesce(q.paused, false) = false
  ) q;

  return jsonb_build_object(
    'session_id', v_session_id,
    'matching_style', coalesce(v_style, 'auto_balanced'),
    'next_matches', v_assigned,
    'upcoming_matches', v_upcoming,
    'waiting_pool', v_waiting,
    'waiting', v_waiting
  );
end;
$function$;
