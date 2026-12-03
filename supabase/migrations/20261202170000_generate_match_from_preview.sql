-- Generate This Match seats the exact players shown in Next Match Preview.
-- Also treat "called" as eligible, same as the live wait list.

drop function if exists public.generate_open_play_match(uuid, uuid);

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

      if v_male is null or array_length(v_male, 1) is distinct from 2
         or v_female is null or array_length(v_female, 1) is distinct from 2 then
        raise exception 'Need 2 men and 2 women waiting';
      end if;

      return public.create_mixed_doubles_match(p_session_id, p_court_id, v_male, v_female);
    end if;

    if style = 'skill_courts' and p_court_id is not null then
      if court_row.skill_level is null then
        raise exception 'Selected court has no skill tag';
      end if;
      update public.open_play_queue
      set lane = court_row.skill_level::text
      where id = any (p_queue_ids);
    end if;

    return public.create_balanced_match(p_session_id, p_court_id, p_queue_ids);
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
