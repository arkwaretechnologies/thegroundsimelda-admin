-- New open-play matches stay assigned (upcoming) even when a court is set.
-- Active / in-progress is only after an explicit start (or legacy rows).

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

  if p_court_id is not null then
    update public.courts set status = 'occupied' where id = p_court_id;
  end if;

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

  if p_court_id is not null then
    update public.courts set status = 'occupied' where id = p_court_id;
  end if;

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

  if p_court_id is not null then
    update public.courts set status = 'occupied' where id = p_court_id;
  end if;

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
