-- One assigned/active open-play match per court; TV shows a single "now calling" slot.

create or replace function public.pick_session_available_court(
  p_session_id uuid,
  p_skill public.skill_level default null
)
returns uuid
language plpgsql
security definer
set search_path to public
as $function$
declare
  session_row public.open_play_sessions;
  v_assigned int;
  v_court uuid;
begin
  select * into session_row from public.open_play_sessions where id = p_session_id;
  if not found then
    return null;
  end if;

  select count(*)::int
  into v_assigned
  from public.open_play_session_courts
  where session_id = p_session_id;

  if v_assigned > 0 then
    select c.id
    into v_court
    from public.courts c
    inner join public.open_play_session_courts osc on osc.court_id = c.id
    where osc.session_id = p_session_id
      and c.branch_id = session_row.branch_id
      and coalesce(c.is_open_play, false) = true
      and c.status = 'available'
      and not exists (
        select 1
        from public.open_play_matches om
        where om.court_id = c.id
          and om.status in ('assigned', 'active')
      )
      and (
        p_skill is null
        or c.skill_level is null
        or c.skill_level = p_skill
      )
    order by c.sort_order nulls last, c.name
    limit 1
    for update skip locked;

    return v_court;
  end if;

  return public.pick_available_court(
    session_row.branch_id,
    p_skill,
    session_row.court_id
  );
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
  v_primary_id uuid;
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

  select om.id into v_primary_id
  from public.open_play_matches om
  inner join public.courts c on c.id = om.court_id
  where om.session_id = v_session_id
    and om.status in ('assigned', 'active')
  order by
    case when om.status = 'active' then 0 else 1 end,
    om.started_at nulls first,
    om.id
  limit 1;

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
      and (v_primary_id is null or om.id = v_primary_id)
    order by
      case when om.status = 'active' then 0 else 1 end,
      om.started_at nulls first,
      om.id
    limit 1
  ) assigned_rows;

  select coalesce(jsonb_agg(m order by m ->> 'started_at' nulls first, m ->> 'id'), '[]'::jsonb)
  into v_upcoming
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
    left join public.courts c on c.id = om.court_id
    where om.session_id = v_session_id
      and om.status = 'assigned'
      and (v_primary_id is null or om.id <> v_primary_id)
    order by om.started_at nulls first, om.id
    limit 40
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