-- Skill-separated: cross-pool matching, skill-aware teams, unified picker.

create or replace function public.skill_level_rank(p_skill public.skill_level)
returns int
language sql
immutable
as $function$
  select case p_skill
    when 'beginner' then 0
    when 'novice' then 1
    when 'intermediate' then 2
    when 'advanced' then 3
    when 'professional' then 4
    else 2
  end;
$function$;

create or replace function public.skill_level_from_rank(p_rank int)
returns public.skill_level
language sql
immutable
as $function$
  select (array[
    'beginner'::public.skill_level,
    'novice',
    'intermediate',
    'advanced',
    'professional'
  ])[greatest(0, least(4, p_rank)) + 1];
$function$;

create or replace function public.waiting_by_skill(
  p_session_id uuid,
  p_include_called boolean default false
)
returns table (
  skill public.skill_level,
  cnt int,
  queue_ids uuid[]
)
language sql
stable
security definer
set search_path to public
as $function$
  select
    public.queue_effective_skill(q.id) as skill,
    count(*)::int as cnt,
    array_agg(
      q.id
      order by q.position asc nulls last, q.joined_at asc, q.id
    ) as queue_ids
  from public.open_play_queue q
  where q.session_id = p_session_id
    and (
      (not p_include_called and q.status = 'waiting')
      or (p_include_called and q.status in ('waiting', 'called'))
    )
    and coalesce(q.paused, false) = false
  group by public.queue_effective_skill(q.id);
$function$;

create or replace function public.pair_skill_aware_teams(p_queue_ids uuid[])
returns table (team_a uuid[], team_b uuid[])
language plpgsql
stable
security definer
set search_path to public
as $function$
declare
  v_distinct_skills int;
  v_low_rank int;
  v_high_rank int;
  low_ids uuid[];
  high_ids uuid[];
  other_ids uuid[];
  elo_sorted uuid[];
  a1 uuid;
  a2 uuid;
  b1 uuid;
  b2 uuid;
  best_a uuid[];
  best_b uuid[];
  best_spread int;
  spread int;
  v_qid uuid;
begin
  if array_length(p_queue_ids, 1) is distinct from 4 then
  raise exception 'pair_skill_aware_teams needs exactly 4 ids';
  end if;

  select count(distinct public.queue_effective_skill(q.id))
  into v_distinct_skills
  from public.open_play_queue q
  where q.id = any (p_queue_ids);

  if v_distinct_skills <= 1 then
    select array_agg(x.qid order by x.elo asc, x.joined_at asc)
    into elo_sorted
    from (
      select
        q.id as qid,
        coalesce(p.elo_rating, 1000) as elo,
        q.joined_at
      from public.open_play_queue q
      left join public.profiles p on p.id = q.profile_id
      where q.id = any (p_queue_ids)
    ) x;

    team_a := array[elo_sorted[1], elo_sorted[4]];
    team_b := array[elo_sorted[2], elo_sorted[3]];
    return next;
    return;
  end if;

  select min(public.skill_level_rank(public.queue_effective_skill(q.id)))
  into v_low_rank
  from public.open_play_queue q
  where q.id = any (p_queue_ids);

  select max(public.skill_level_rank(public.queue_effective_skill(q.id)))
  into v_high_rank
  from public.open_play_queue q
  where q.id = any (p_queue_ids);

  select coalesce(array_agg(x.qid order by x.elo asc, x.joined_at asc), '{}'::uuid[])
  into low_ids
  from (
    select q.id as qid, coalesce(p.elo_rating, 1000) as elo, q.joined_at
    from public.open_play_queue q
    left join public.profiles p on p.id = q.profile_id
    where q.id = any (p_queue_ids)
      and public.skill_level_rank(public.queue_effective_skill(q.id)) = v_low_rank
  ) x;

  select coalesce(array_agg(x.qid order by x.elo asc, x.joined_at asc), '{}'::uuid[])
  into high_ids
  from (
    select q.id as qid, coalesce(p.elo_rating, 1000) as elo, q.joined_at
    from public.open_play_queue q
    left join public.profiles p on p.id = q.profile_id
    where q.id = any (p_queue_ids)
      and public.skill_level_rank(public.queue_effective_skill(q.id)) = v_high_rank
  ) x;

  if cardinality(low_ids) = 0 or cardinality(high_ids) = 0 then
    select array_agg(x.qid order by x.elo asc, x.joined_at asc)
    into elo_sorted
    from (
      select q.id as qid, coalesce(p.elo_rating, 1000) as elo, q.joined_at
      from public.open_play_queue q
      left join public.profiles p on p.id = q.profile_id
      where q.id = any (p_queue_ids)
    ) x;
    team_a := array[elo_sorted[1], elo_sorted[4]];
    team_b := array[elo_sorted[2], elo_sorted[3]];
    return next;
    return;
  end if;

  -- Middle tiers (if any) treated as "high" pool for pairing.
  select coalesce(array_agg(x.qid order by x.elo asc, x.joined_at asc), '{}'::uuid[])
  into other_ids
  from (
    select q.id as qid, coalesce(p.elo_rating, 1000) as elo, q.joined_at
    from public.open_play_queue q
    left join public.profiles p on p.id = q.profile_id
    where q.id = any (p_queue_ids)
      and public.skill_level_rank(public.queue_effective_skill(q.id)) > v_low_rank
      and public.skill_level_rank(public.queue_effective_skill(q.id)) < v_high_rank
  ) x;

  if cardinality(other_ids) > 0 then
    high_ids := high_ids || other_ids;
  end if;

  if cardinality(low_ids) = 2 and cardinality(high_ids) = 2 then
    best_spread := null;
    foreach a1 in array low_ids loop
      foreach a2 in array high_ids loop
        b1 := null;
        b2 := null;
        foreach v_qid in array p_queue_ids loop
          if v_qid = a1 or v_qid = a2 then
            continue;
          end if;
          if b1 is null then
            b1 := v_qid;
          else
            b2 := v_qid;
          end if;
        end loop;
        spread := abs(
          (select coalesce(p.elo_rating, 1000) from open_play_queue q left join profiles p on p.id = q.profile_id where q.id = a1) +
          (select coalesce(p.elo_rating, 1000) from open_play_queue q left join profiles p on p.id = q.profile_id where q.id = a2) -
          (select coalesce(p.elo_rating, 1000) from open_play_queue q left join profiles p on p.id = q.profile_id where q.id = b1) -
          (select coalesce(p.elo_rating, 1000) from open_play_queue q left join profiles p on p.id = q.profile_id where q.id = b2)
        );
        if best_spread is null or spread < best_spread then
          best_spread := spread;
          best_a := array[a1, a2];
          best_b := array[b1, b2];
        end if;
      end loop;
    end loop;
    team_a := best_a;
    team_b := best_b;
    return next;
    return;
  end if;

  if cardinality(low_ids) = 1 and cardinality(high_ids) = 3 then
    team_a := array[low_ids[1], high_ids[1]];
    team_b := array[high_ids[2], high_ids[3]];
    return next;
    return;
  end if;

  if cardinality(low_ids) = 3 and cardinality(high_ids) = 1 then
    team_a := array[low_ids[1], high_ids[1]];
    team_b := array[low_ids[2], low_ids[3]];
    return next;
    return;
  end if;

  -- Fallback: ELO snake on all four.
  select array_agg(x.qid order by x.elo asc, x.joined_at asc)
  into elo_sorted
  from (
    select q.id as qid, coalesce(p.elo_rating, 1000) as elo, q.joined_at
    from public.open_play_queue q
    left join public.profiles p on p.id = q.profile_id
    where q.id = any (p_queue_ids)
  ) x;
  team_a := array[elo_sorted[1], elo_sorted[4]];
  team_b := array[elo_sorted[2], elo_sorted[3]];
  return next;
end;
$function$;

create or replace function public.pick_skill_separated_foursome(
  p_session_id uuid,
  p_include_called boolean default false
)
returns uuid[]
language plpgsql
security definer
set search_path to public
as $function$
declare
  session_row public.open_play_sessions;
  v_config jsonb;
  v_mm jsonb;
  v_last_skill text;
  v_last_rank int;
  v_rank int;
  v_skill public.skill_level;
  v_ids uuid[];
  v_need int;
  v_fill uuid[];
  v_total int;
  eligible_skills public.skill_level[];
  picked_skill public.skill_level;
  i int;
begin
  select * into session_row
  from public.open_play_sessions
  where id = p_session_id
  for update;

  if not found then
    return null;
  end if;

  select count(*)::int into v_total
  from public.open_play_queue q
  where q.session_id = p_session_id
    and (
      (not p_include_called and q.status = 'waiting')
      or (p_include_called and q.status in ('waiting', 'called'))
    )
    and coalesce(q.paused, false) = false;

  if v_total < 4 then
    return null;
  end if;

  v_config := coalesce(session_row.style_config, '{}'::jsonb);
  v_mm := coalesce(v_config -> 'skill_matchmaking', '{}'::jsonb);
  v_last_skill := nullif(v_mm ->> 'last_homogeneous_skill', '');
  if v_last_skill is not null then
    v_last_rank := public.skill_level_rank(v_last_skill::public.skill_level);
  else
    v_last_rank := -1;
  end if;

  -- Homogeneous: round-robin among tiers with >= 4 waiters.
  eligible_skills := array[]::public.skill_level[];
  for v_rank in 0..4 loop
    v_skill := public.skill_level_from_rank(v_rank);
    select w.queue_ids into v_ids
    from public.waiting_by_skill(p_session_id, p_include_called) w
    where w.skill = v_skill;
    if v_ids is not null and cardinality(v_ids) >= 4 then
      eligible_skills := array_append(eligible_skills, v_skill);
    end if;
  end loop;

  if cardinality(eligible_skills) > 0 then
    picked_skill := null;
    for v_rank in 0..4 loop
      if v_rank <= v_last_rank then
        continue;
      end if;
      v_skill := public.skill_level_from_rank(v_rank);
      if v_skill = any (eligible_skills) then
        picked_skill := v_skill;
        exit;
      end if;
    end loop;

    if picked_skill is null then
      for v_rank in 0..4 loop
        v_skill := public.skill_level_from_rank(v_rank);
        if v_skill = any (eligible_skills) then
          picked_skill := v_skill;
          exit;
        end if;
      end loop;
    end if;

    if picked_skill is not null then
      select w.queue_ids into v_ids
      from public.waiting_by_skill(p_session_id, p_include_called) w
      where w.skill = picked_skill;

      v_ids := v_ids[1:4];
      v_mm := v_mm || jsonb_build_object('last_homogeneous_skill', picked_skill::text);
      v_config := v_config || jsonb_build_object('skill_matchmaking', v_mm);
      update public.open_play_sessions
      set style_config = v_config
      where id = p_session_id;
      return v_ids;
    end if;
  end if;

  -- Mixed: lowest tier with waiters but < 4, fill from adjacent higher tiers.
  for v_rank in 0..4 loop
    v_skill := public.skill_level_from_rank(v_rank);
    select w.cnt, w.queue_ids into v_need, v_ids
    from public.waiting_by_skill(p_session_id, p_include_called) w
    where w.skill = v_skill;

    if v_need is null or v_need = 0 then
      continue;
    end if;

    if v_need >= 4 then
      -- Should have been handled above; take first 4 homogeneously as safety.
      v_ids := v_ids[1:4];
      v_mm := v_mm || jsonb_build_object('last_homogeneous_skill', v_skill::text);
      v_config := v_config || jsonb_build_object('skill_matchmaking', v_mm);
      update public.open_play_sessions
      set style_config = v_config
      where id = p_session_id;
      return v_ids;
    end if;

    v_fill := v_ids;
    for i in v_rank + 1..4 loop
      if cardinality(v_fill) >= 4 then
        exit;
      end if;
      select w.queue_ids into v_ids
      from public.waiting_by_skill(p_session_id, p_include_called) w
      where w.skill = public.skill_level_from_rank(i);
      if v_ids is not null then
        v_fill := v_fill || v_ids;
      end if;
    end loop;

    if cardinality(v_fill) >= 4 then
      v_fill := v_fill[1:4];
      v_mm := v_mm || jsonb_build_object('last_match_was_mixed', true);
      v_config := v_config || jsonb_build_object('skill_matchmaking', v_mm);
      update public.open_play_sessions
      set style_config = v_config
      where id = p_session_id;
      return v_fill;
    end if;
  end loop;

  return null;
end;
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
  v_team_a uuid[];
  v_team_b uuid[];
  v_qid uuid;
begin
  if array_length(p_queue_ids, 1) is distinct from 4 then
    raise exception 'Need exactly 4 queue entries';
  end if;

  select p.team_a, p.team_b
  into v_team_a, v_team_b
  from public.pair_skill_aware_teams(p_queue_ids) p;

  insert into public.open_play_matches (session_id, court_id, status, started_at)
  values (p_session_id, p_court_id, 'assigned', now())
  returning id into v_match_id;

  foreach v_qid in array v_team_a
  loop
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
      'a'::public.match_team
    from public.open_play_queue q
    where q.id = v_qid;
  end loop;

  foreach v_qid in array v_team_b
  loop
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
      'b'::public.match_team
    from public.open_play_queue q
    where q.id = v_qid;
  end loop;

  return v_match_id;
end;
$function$;

-- skill_separated replacements: global queue order.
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

  if style = 'skill_separated' then
    select q.id into v_replacement
    from public.open_play_queue q
    where q.session_id = p_session_id
      and q.status = 'waiting'
      and coalesce(q.paused, false) = false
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

  if style = 'skill_courts' then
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
    loop
      pipeline_count := public.count_open_play_upcoming_pipeline(p_session_id);
      if pipeline_count >= max_pipeline then
        exit;
      end if;

      v_queue_ids := public.pick_skill_separated_foursome(p_session_id, false);
      if v_queue_ids is null or cardinality(v_queue_ids) < group_size then
        exit;
      end if;

      v_court := public.pick_session_available_court(p_session_id, null);
      perform public.create_balanced_match(p_session_id, v_court, v_queue_ids);
      created_count := created_count + 1;

      if created_count >= 4 then
        exit;
      end if;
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

-- generate_open_play_match: skill_separated uses cross-pool picker.
create or replace function public.generate_open_play_match(
  p_session_id uuid,
  p_court_id uuid,
  p_queue_ids uuid[] default null
)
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
  v_ready int;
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

  if p_queue_ids is not null then
    if array_length(p_queue_ids, 1) is distinct from 4 then
      raise exception 'Need exactly 4 players from the preview';
    end if;

    perform 1
    from public.open_play_queue
    where id = any (p_queue_ids)
    for update;

    select count(*)::int
    into v_ready
    from public.open_play_queue q
    where q.id = any (p_queue_ids)
      and q.session_id = p_session_id
      and q.status in ('waiting', 'called')
      and coalesce(q.paused, false) = false;

    if v_ready is distinct from 4 then
      raise exception 'Preview players are no longer waiting';
    end if;

    if style = 'mixed_doubles' then
      select array_agg(q.id order by q.position asc nulls last, q.joined_at asc, q.id)
      into v_male
      from public.open_play_queue q
      left join public.profiles p on p.id = q.profile_id
      where q.id = any (p_queue_ids)
        and coalesce(q.gender, p.gender) = 'male';

      select array_agg(q.id order by q.position asc nulls last, q.joined_at asc, q.id)
      into v_female
      from public.open_play_queue q
      left join public.profiles p on p.id = q.profile_id
      where q.id = any (p_queue_ids)
        and coalesce(q.gender, p.gender) = 'female';

      v_match_id := public.create_mixed_doubles_match(
        p_session_id,
        p_court_id,
        v_male,
        v_female
      );
      return v_match_id;
    end if;

    v_match_id := public.create_balanced_match(p_session_id, p_court_id, p_queue_ids);
    return v_match_id;
  end if;

  if style = 'mixed_doubles' then
    select array_agg(q.id order by q.position asc nulls last, q.joined_at asc, q.id)
    into v_male
    from (
      select q.id, q.position, q.joined_at
      from public.open_play_queue q
      left join public.profiles p on p.id = q.profile_id
      where q.session_id = p_session_id
        and q.status in ('waiting', 'called')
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
        and q.status in ('waiting', 'called')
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

    v_match_id := public.create_mixed_doubles_match(
      p_session_id,
      p_court_id,
      v_male,
      v_female
    );
    return v_match_id;
  end if;

  if style = 'winner_loser' then
    for v_lane in select unnest(array['main', 'winner', 'loser']) loop
      select array_agg(q.id order by q.position asc nulls last, q.joined_at asc, q.id)
      into v_queue_ids
      from (
        select id, position, joined_at
        from public.open_play_queue
        where session_id = p_session_id
          and status in ('waiting', 'called')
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

  elsif style = 'skill_separated' then
    v_queue_ids := public.pick_skill_separated_foursome(p_session_id, true);
    if v_queue_ids is null or array_length(v_queue_ids, 1) is distinct from 4 then
      raise exception 'Need at least 4 waiting players';
    end if;

  elsif style = 'skill_courts' and p_court_id is null then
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
          and q.status in ('waiting', 'called')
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
        and q.status in ('waiting', 'called')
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
        and status in ('waiting', 'called')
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