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
  v_waiting jsonb := '[]'::jsonb;
  v_preview jsonb := '[]'::jsonb;
  v_remaining jsonb := '[]'::jsonb;
  v_match jsonb;
  v_match_num int := 0;
  male_pool jsonb;
  female_pool jsonb;
  pick jsonb;
  sorted jsonb;
  males_sorted jsonb;
  females_sorted jsonb;
  team_a jsonb;
  team_b jsonb;
  pick_ids text[];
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
      'preview_matches', '[]'::jsonb,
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
    left join public.courts c on c.id = om.court_id
    where om.session_id = v_session_id
      and om.status in ('assigned', 'active')
    order by
      case when om.status = 'assigned' then 0 else 1 end,
      om.started_at nulls first,
      om.id
    limit 3
  ) assigned_rows;

  select coalesce(jsonb_agg(row_to_json(q)::jsonb order by q.sort_priority desc, q.joined_at asc), '[]'::jsonb)
  into v_waiting
  from (
    select
      q.id,
      coalesce(pr.full_name, w.full_name, 'Player') as full_name,
      q.status,
      coalesce(q.priority, 0) as sort_priority,
      coalesce(q.priority, 0) as priority,
      q.position,
      q.joined_at,
      coalesce(q.gender, pr.gender)::text as gender,
      q.lane,
      coalesce(q.skill_level, pr.skill_level)::text as skill_level,
      coalesce(pr.elo_rating, 1000) as elo
    from public.open_play_queue q
    left join public.profiles pr on pr.id = q.profile_id
    left join public.players w on w.id = q.walk_in_id
    where q.session_id = v_session_id
      and q.status in ('waiting', 'called')
      and (
        v_style not in ('auto_balanced', 'mixed_doubles')
        or coalesce(q.lane, 'main') = 'main'
      )
  ) q;

  v_remaining := v_waiting;

  while v_match_num < 3 and jsonb_array_length(v_remaining) > 0 loop
    pick := '[]'::jsonb;
    team_a := '[]'::jsonb;
    team_b := '[]'::jsonb;

    if v_style = 'mixed_doubles' then
      select coalesce(jsonb_agg(p order by ord), '[]'::jsonb)
      into male_pool
      from jsonb_array_elements(v_remaining) with ordinality as t(p, ord)
      where p ->> 'gender' = 'male';

      select coalesce(jsonb_agg(p order by ord), '[]'::jsonb)
      into female_pool
      from jsonb_array_elements(v_remaining) with ordinality as t(p, ord)
      where p ->> 'gender' = 'female';

      if jsonb_array_length(male_pool) < 2 or jsonb_array_length(female_pool) < 2 then
        exit;
      end if;

      pick := jsonb_build_array(
        male_pool -> 0,
        female_pool -> 0,
        male_pool -> 1,
        female_pool -> 1
      );

      select coalesce(jsonb_agg(p order by (p ->> 'elo')::int asc, p ->> 'joined_at' asc), '[]'::jsonb)
      into males_sorted
      from jsonb_array_elements(jsonb_build_array(male_pool -> 0, male_pool -> 1)) as p;

      select coalesce(jsonb_agg(p order by (p ->> 'elo')::int asc, p ->> 'joined_at' asc), '[]'::jsonb)
      into females_sorted
      from jsonb_array_elements(jsonb_build_array(female_pool -> 0, female_pool -> 1)) as p;

      team_a := jsonb_build_array(
        males_sorted -> 0 ->> 'full_name',
        females_sorted -> 1 ->> 'full_name'
      );
      team_b := jsonb_build_array(
        males_sorted -> 1 ->> 'full_name',
        females_sorted -> 0 ->> 'full_name'
      );
    else
      if jsonb_array_length(v_remaining) < 4 then
        exit;
      end if;

      pick := jsonb_build_array(
        v_remaining -> 0,
        v_remaining -> 1,
        v_remaining -> 2,
        v_remaining -> 3
      );

      select coalesce(
        jsonb_agg(p order by (p ->> 'elo')::int asc, p ->> 'joined_at' asc, p ->> 'id' asc),
        '[]'::jsonb
      )
      into sorted
      from jsonb_array_elements(pick) as p;

      team_a := jsonb_build_array(
        sorted -> 0 ->> 'full_name',
        sorted -> 3 ->> 'full_name'
      );
      team_b := jsonb_build_array(
        sorted -> 1 ->> 'full_name',
        sorted -> 2 ->> 'full_name'
      );
    end if;

    v_match_num := v_match_num + 1;
    v_match := jsonb_build_object(
      'id', 'preview-' || v_match_num::text,
      'source', 'preview',
      'status', 'preview',
      'court_name', null,
      'started_at', null,
      'team_a', team_a,
      'team_b', team_b
    );
    v_preview := v_preview || jsonb_build_array(v_match);

    select array[
      pick -> 0 ->> 'id',
      pick -> 1 ->> 'id',
      pick -> 2 ->> 'id',
      pick -> 3 ->> 'id'
    ] into pick_ids;

    select coalesce(jsonb_agg(p), '[]'::jsonb)
    into v_remaining
    from jsonb_array_elements(v_remaining) as p
    where not ((p ->> 'id') = any (pick_ids));
  end loop;

  return jsonb_build_object(
    'session_id', v_session_id,
    'matching_style', coalesce(v_style, 'auto_balanced'),
    'next_matches', v_assigned,
    'preview_matches', v_preview,
    'waiting', v_remaining
  );
end;
$function$;
