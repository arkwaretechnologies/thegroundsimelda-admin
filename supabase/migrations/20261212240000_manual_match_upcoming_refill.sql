-- Manual match: batch substitute into earliest upcoming, reconcile roster, manual sort last.

create or replace function public.seat_balanced_roster_on_assigned_match(
  p_match_id uuid,
  p_queue_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path to public
as $function$
declare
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
    where q.id = any (p_queue_ids)
  ) x;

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
      p_match_id,
      v_qid,
      q.profile_id,
      q.walk_in_id,
      v_team
    from public.open_play_queue q
    where q.id = v_qid;
  end loop;
end;
$function$;

create or replace function public.pick_four_waiting_queue_ids(
  p_session_id uuid,
  p_exclude uuid[] default '{}'::uuid[]
)
returns uuid[]
language plpgsql
security definer
set search_path to public
as $function$
declare
  session_row public.open_play_sessions;
  style public.open_play_matching_style;
  v_ids uuid[];
  v_male uuid[];
  v_female uuid[];
  v_lane text;
  skill_rec record;
begin
  select * into session_row from public.open_play_sessions where id = p_session_id;
  if not found then
    return null;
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
        and not (q.id = any (coalesce(p_exclude, '{}'::uuid[])))
        and coalesce(q.gender, p.gender) = 'male'
        and q.id not in (
          select mp.queue_id
          from public.open_play_match_players mp
          inner join public.open_play_matches om on om.id = mp.match_id
          where om.session_id = p_session_id
            and om.status in ('assigned', 'active')
        )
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
        and not (q.id = any (coalesce(p_exclude, '{}'::uuid[])))
        and coalesce(q.gender, p.gender) = 'female'
        and q.id not in (
          select mp.queue_id
          from public.open_play_match_players mp
          inner join public.open_play_matches om on om.id = mp.match_id
          where om.session_id = p_session_id
            and om.status in ('assigned', 'active')
        )
      order by q.position asc nulls last, q.joined_at asc, q.id
      limit 2
    ) q;

    if v_male is null or array_length(v_male, 1) < 2
       or v_female is null or array_length(v_female, 1) < 2 then
      return null;
    end if;

    return v_male || v_female;
  end if;

  if style = 'winner_loser' then
  select array_agg(x.id order by x.sort_position asc, x.joined_at asc, x.id)
  into v_ids
  from (
    select
      q.id,
      coalesce(q.position, 2147483647) as sort_position,
      q.joined_at
    from public.open_play_queue q
    where q.session_id = p_session_id
      and q.status = 'waiting'
      and coalesce(q.paused, false) = false
      and q.lane = 'main'
      and not (q.id = any (coalesce(p_exclude, '{}'::uuid[])))
      and q.id not in (
        select mp.queue_id
        from public.open_play_match_players mp
        inner join public.open_play_matches om on om.id = mp.match_id
        where om.session_id = p_session_id
          and om.status in ('assigned', 'active')
      )
    order by q.position asc nulls last, q.joined_at asc, q.id
    limit 4
  ) x;

  if v_ids is null or array_length(v_ids, 1) < 4 then
    return null;
  end if;

  return v_ids;
  end if;

  if style in ('skill_separated', 'skill_courts') then
    for skill_rec in
      select unnest(enum_range(null::public.skill_level)) as sk
    loop
      select array_agg(x.id order by x.sort_position asc, x.joined_at asc, x.id)
      into v_ids
      from (
        select
          q.id,
          coalesce(q.position, 2147483647) as sort_position,
          q.joined_at
        from public.open_play_queue q
        where q.session_id = p_session_id
          and q.status = 'waiting'
          and coalesce(q.paused, false) = false
          and public.queue_effective_skill(q.id) = skill_rec.sk
          and not (q.id = any (coalesce(p_exclude, '{}'::uuid[])))
          and q.id not in (
            select mp.queue_id
            from public.open_play_match_players mp
            inner join public.open_play_matches om on om.id = mp.match_id
            where om.session_id = p_session_id
              and om.status in ('assigned', 'active')
          )
        order by q.position asc nulls last, q.joined_at asc, q.id
        limit 4
      ) x;

      if v_ids is not null and array_length(v_ids, 1) = 4 then
        return v_ids;
      end if;
    end loop;

    return null;
  end if;

  select array_agg(x.id order by x.sort_position asc, x.joined_at asc, x.id)
  into v_ids
  from (
    select
      q.id,
      coalesce(q.position, 2147483647) as sort_position,
      q.joined_at
    from public.open_play_queue q
    where q.session_id = p_session_id
      and q.status = 'waiting'
      and coalesce(q.paused, false) = false
      and q.lane = 'main'
      and not (q.id = any (coalesce(p_exclude, '{}'::uuid[])))
      and q.id not in (
        select mp.queue_id
        from public.open_play_match_players mp
        inner join public.open_play_matches om on om.id = mp.match_id
        where om.session_id = p_session_id
          and om.status in ('assigned', 'active')
      )
    order by q.position asc nulls last, q.joined_at asc, q.id
    limit 4
  ) x;

  if v_ids is null or array_length(v_ids, 1) < 4 then
    return null;
  end if;

  return v_ids;
end;
$function$;

create or replace function public.reconcile_assigned_match_roster(
  p_match_id uuid,
  p_exclude uuid[] default '{}'::uuid[]
)
returns void
language plpgsql
security definer
set search_path to public
as $function$
declare
  m public.open_play_matches;
  v_count int;
  v_four uuid[];
  r record;
begin
  select * into m from public.open_play_matches where id = p_match_id for update;
  if not found or m.status is distinct from 'assigned' then
    return;
  end if;

  select count(*)::int into v_count
  from public.open_play_match_players mp
  where mp.match_id = p_match_id;

  if v_count = 4 then
    return;
  end if;

  for r in
    select mp.queue_id
    from public.open_play_match_players mp
    where mp.match_id = p_match_id
      and mp.queue_id is not null
  loop
    update public.open_play_queue
    set status = 'waiting'
    where id = r.queue_id
      and status = 'playing';
  end loop;

  delete from public.open_play_match_players
  where match_id = p_match_id;

  v_four := public.pick_four_waiting_queue_ids(m.session_id, p_exclude);

  if v_four is not null and array_length(v_four, 1) = 4 then
    perform public.seat_balanced_roster_on_assigned_match(p_match_id, v_four);
    return;
  end if;

  perform public.dissolve_assigned_open_play_match(p_match_id);
end;
$function$;

create or replace function public.substitute_for_manual_match_pull(
  p_session_id uuid,
  p_manual_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path to public
as $function$
declare
  match_rec record;
  pull_rec record;
  v_exclude uuid[];
  v_replacement uuid;
begin
  v_exclude := coalesce(p_manual_ids, '{}'::uuid[]);

  for match_rec in
    select om.id as match_id
    from public.open_play_matches om
    where om.session_id = p_session_id
      and om.status = 'assigned'
      and exists (
        select 1
        from public.open_play_match_players mp
        where mp.match_id = om.id
          and mp.queue_id = any (p_manual_ids)
      )
    order by om.started_at asc nulls last, om.id asc
  loop
    for pull_rec in
      select mp.queue_id
      from public.open_play_match_players mp
      where mp.match_id = match_rec.match_id
        and mp.queue_id = any (p_manual_ids)
      order by mp.ctid
    loop
      v_replacement := public.pick_open_play_replacement_queue_id(
        p_session_id,
        pull_rec.queue_id,
        v_exclude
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
          and mp.queue_id = pull_rec.queue_id;

        update public.open_play_queue
        set status = 'playing'
        where id = v_replacement;

        v_exclude := array_append(v_exclude, v_replacement);
      else
        delete from public.open_play_match_players mp
        where mp.match_id = match_rec.match_id
          and mp.queue_id = pull_rec.queue_id;
      end if;
    end loop;

    perform public.reconcile_assigned_match_roster(match_rec.match_id, v_exclude);
  end loop;

  update public.open_play_queue q
  set status = 'waiting'
  where q.session_id = p_session_id
    and q.id = any (p_manual_ids)
    and q.status = 'playing'
    and not exists (
      select 1
      from public.open_play_match_players mp
      inner join public.open_play_matches om on om.id = mp.match_id
      where mp.queue_id = q.id
        and om.status in ('assigned', 'active')
        and mp.match_id is distinct from om.id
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

  perform public.substitute_for_manual_match_pull(p_session_id, v_all);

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

  select coalesce(max(om.started_at), now()) + interval '1 millisecond'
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