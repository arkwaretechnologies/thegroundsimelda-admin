-- Pipeline upcoming matches (up to 3, null court), session-scoped courts, position order.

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

create or replace function public.count_open_play_upcoming_pipeline(p_session_id uuid)
returns integer
language sql
stable
security definer
set search_path to public
as $function$
  select count(*)::int
  from public.open_play_matches
  where session_id = p_session_id
    and status = 'assigned'
    and court_id is null;
$function$;

create or replace function public.create_balanced_match(
  p_session_id uuid,
  p_court_id uuid,
  p_queue_ids uuid[]
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_match_id uuid;
  v_sorted uuid[];
  i int;
  v_team public.match_team;
  v_qid uuid;
begin
  if array_length(p_queue_ids, 1) is distinct from 4 then
    raise exception 'Need exactly 4 queue entries';
  end if;

  select array_agg(x.qid order by x.elo asc, x.joined_at asc)
  into v_sorted
  from (
    select
      q.id as qid,
      coalesce(p.elo_rating, 1000) as elo,
      q.joined_at
    from public.open_play_queue q
    left join public.profiles p on p.id = q.profile_id
    where q.id = any(p_queue_ids)
  ) x;

  insert into public.open_play_matches (session_id, court_id, status, started_at)
  values (p_session_id, p_court_id, 'assigned', now())
  returning id into v_match_id;

  for i in 1..4 loop
    v_qid := v_sorted[i];
    if i = 1 or i = 4 then
      v_team := 'a';
    else
      v_team := 'b';
    end if;

    update public.open_play_queue
    set status = 'playing'
    where id = v_qid;

    insert into public.open_play_match_players (
      match_id, queue_id, profile_id, walk_in_id, team
    )
    select
      v_match_id,
      v_qid,
      q.profile_id,
      q.walk_in_id,
      v_team
    from public.open_play_queue q
    where q.id = v_qid;
  end loop;

  return v_match_id;
end;
$function$;

create or replace function public.create_mixed_doubles_match(
  p_session_id uuid,
  p_court_id uuid,
  p_male_ids uuid[],
  p_female_ids uuid[]
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_match_id uuid;
  v_m uuid[];
  v_f uuid[];
begin
  if array_length(p_male_ids, 1) is distinct from 2
     or array_length(p_female_ids, 1) is distinct from 2 then
    raise exception 'Mixed doubles needs 2 male and 2 female players';
  end if;

  select array_agg(x.qid order by x.elo asc)
  into v_m
  from (
    select q.id as qid, coalesce(p.elo_rating, 1000) as elo
    from public.open_play_queue q
    left join public.profiles p on p.id = q.profile_id
    where q.id = any(p_male_ids)
  ) x;

  select array_agg(x.qid order by x.elo asc)
  into v_f
  from (
    select q.id as qid, coalesce(p.elo_rating, 1000) as elo
    from public.open_play_queue q
    left join public.profiles p on p.id = q.profile_id
    where q.id = any(p_female_ids)
  ) x;

  insert into public.open_play_matches (session_id, court_id, status, started_at)
  values (p_session_id, p_court_id, 'assigned', now())
  returning id into v_match_id;

  update public.open_play_queue
  set status = 'playing'
  where id = any(p_male_ids || p_female_ids);

  insert into public.open_play_match_players (match_id, queue_id, profile_id, walk_in_id, team)
  select v_match_id, q.id, q.profile_id, q.walk_in_id, 'a'::public.match_team
  from public.open_play_queue q where q.id in (v_m[1], v_f[2]);

  insert into public.open_play_match_players (match_id, queue_id, profile_id, walk_in_id, team)
  select v_match_id, q.id, q.profile_id, q.walk_in_id, 'b'::public.match_team
  from public.open_play_queue q where q.id in (v_m[2], v_f[1]);

  return v_match_id;
end;
$function$;

create or replace function public.start_open_play_match(p_match_id uuid)
returns public.open_play_matches
language plpgsql
security definer
set search_path to public
as $function$
declare
  m public.open_play_matches;
  session_row public.open_play_sessions;
begin
  select * into m from public.open_play_matches where id = p_match_id for update;
  if not found then
    raise exception 'Match not found';
  end if;

  select * into session_row from public.open_play_sessions where id = m.session_id;
  if not public.is_staff(session_row.branch_id) then
    raise exception 'Staff only';
  end if;

  if m.status is distinct from 'assigned' then
    raise exception 'Match is not in assigned status';
  end if;

  update public.open_play_matches
  set
    status = 'active',
    started_at = coalesce(started_at, now())
  where id = p_match_id
  returning * into m;

  if m.court_id is not null then
    update public.courts
    set status = 'occupied'
    where id = m.court_id;
  end if;

  return m;
end;
$function$;

create or replace function public.try_matchmake(p_session_id uuid)
returns integer
language plpgsql
security definer
set search_path to public
as $function$
declare
  session_row public.open_play_sessions;
  settings public.branch_settings;
  group_size int := 4;
  max_pipeline int := 3;
  created_count int := 0;
  pipeline_count int;
  style public.open_play_matching_style;
  v_court uuid;
  v_queue_ids uuid[];
  v_male uuid[];
  v_female uuid[];
  v_lane text;
  v_skill public.skill_level;
  skill_rec record;
  lane_rec record;
begin
  select * into session_row from public.open_play_sessions where id = p_session_id;
  if not found or session_row.status <> 'open' then
    return 0;
  end if;

  if not coalesce(session_row.matchmaking_active, false) then
    return 0;
  end if;

  select * into settings from public.branch_settings where branch_id = session_row.branch_id;
  if coalesce(settings.queue_paused, false) then
    return 0;
  end if;

  group_size := greatest(coalesce(settings.open_play_group_size, 4), 4);
  style := coalesce(session_row.matching_style, 'auto_balanced'::public.open_play_matching_style);

  if style = 'auto_balanced' then
    loop
      pipeline_count := public.count_open_play_upcoming_pipeline(p_session_id);
      if pipeline_count >= max_pipeline then
        exit;
      end if;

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
        limit group_size
      ) q;

      if v_queue_ids is null or array_length(v_queue_ids, 1) < group_size then
        exit;
      end if;

      v_court := public.pick_session_available_court(p_session_id, null);
      perform public.create_balanced_match(p_session_id, v_court, v_queue_ids);
      created_count := created_count + 1;

      if created_count >= 4 then
        exit;
      end if;
    end loop;

  elsif style = 'skill_separated' then
    for skill_rec in
      select unnest(enum_range(null::public.skill_level)) as sk
    loop
      v_skill := skill_rec.sk;
      loop
        pipeline_count := public.count_open_play_upcoming_pipeline(p_session_id);
        if pipeline_count >= max_pipeline then
          return created_count;
        end if;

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
          limit group_size
        ) q;

        if v_queue_ids is null or array_length(v_queue_ids, 1) < group_size then
          exit;
        end if;

        v_court := public.pick_session_available_court(p_session_id, null);
        perform public.create_balanced_match(p_session_id, v_court, v_queue_ids);
        created_count := created_count + 1;

        if created_count >= 4 then
          return created_count;
        end if;
      end loop;
    end loop;

  elsif style = 'winner_loser' then
    for lane_rec in
      select unnest(array['main', 'winner', 'loser']) as ln
    loop
      v_lane := lane_rec.ln;
      loop
        pipeline_count := public.count_open_play_upcoming_pipeline(p_session_id);
        if pipeline_count >= max_pipeline then
          return created_count;
        end if;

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
          limit group_size
        ) q;

        if v_queue_ids is null or array_length(v_queue_ids, 1) < group_size then
          exit;
        end if;

        v_court := public.pick_session_available_court(p_session_id, null);
        perform public.create_balanced_match(p_session_id, v_court, v_queue_ids);
        created_count := created_count + 1;

        if created_count >= 4 then
          return created_count;
        end if;
      end loop;
    end loop;

  elsif style = 'mixed_doubles' then
    loop
      pipeline_count := public.count_open_play_upcoming_pipeline(p_session_id);
      if pipeline_count >= max_pipeline then
        exit;
      end if;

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
        exit;
      end if;

      v_court := public.pick_session_available_court(p_session_id, null);
      perform public.create_mixed_doubles_match(p_session_id, v_court, v_male, v_female);
      created_count := created_count + 1;

      if created_count >= 4 then
        exit;
      end if;
    end loop;

  elsif style = 'skill_courts' then
    for skill_rec in
      select unnest(enum_range(null::public.skill_level)) as sk
    loop
      v_skill := skill_rec.sk;
      loop
        pipeline_count := public.count_open_play_upcoming_pipeline(p_session_id);
        if pipeline_count >= max_pipeline then
          return created_count;
        end if;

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
          limit group_size
        ) q;

        if v_queue_ids is null or array_length(v_queue_ids, 1) < group_size then
          exit;
        end if;

        v_court := public.pick_session_available_court(p_session_id, v_skill);
        if v_court is not null then
          update public.open_play_queue
          set lane = v_skill::text
          where id = any(v_queue_ids);
        end if;

        perform public.create_balanced_match(p_session_id, v_court, v_queue_ids);
        created_count := created_count + 1;

        if created_count >= 4 then
          return created_count;
        end if;
      end loop;
    end loop;
  end if;

  return created_count;
end;
$function$;

-- Manual match: do not occupy court until active
create or replace function public.create_manual_open_play_match(
  p_session_id uuid,
  p_court_id uuid,
  p_team_a uuid[],
  p_team_b uuid[]
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  session_row public.open_play_sessions;
  settings public.branch_settings;
  court_row public.courts;
  v_match_id uuid;
  v_all uuid[];
  v_qid uuid;
  v_count int;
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

  select count(*)::int into v_count
  from public.open_play_queue q
  where q.id = any(v_all)
    and q.session_id = p_session_id
    and q.status = 'waiting'
    and coalesce(q.paused, false) = false;

  if v_count is distinct from 4 then
    raise exception 'All selected players must be waiting in this session';
  end if;

  insert into public.open_play_matches (session_id, court_id, status, started_at)
  values (p_session_id, p_court_id, 'assigned', now())
  returning id into v_match_id;

  update public.open_play_queue
  set status = 'playing'
  where id = any(v_all);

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

-- Courts were marked occupied on assigned create; release when no active match uses them.
update public.courts c
set status = 'available'
where c.status = 'occupied'
  and not exists (
    select 1
    from public.open_play_matches om
    where om.court_id = c.id
      and om.status = 'active'
  );