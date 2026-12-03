-- End match: return players to the bottom of the live wait list.
-- Do not generate or assign the next match. Existing waiter positions stay as-is.

create or replace function public.complete_open_play_match(
  p_match_id uuid,
  p_score_a integer default null::integer,
  p_score_b integer default null::integer,
  p_winner_team match_team default null::match_team
)
returns open_play_matches
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  m public.open_play_matches;
  session_row public.open_play_sessions;
  v_winner public.match_team;
  r record;
  v_new_lane text;
  v_queue_ids uuid[];
  v_ord int;
  v_tmp uuid;
  v_max_pos int;
begin
  select * into m from public.open_play_matches where id = p_match_id for update;
  if not found then
    raise exception 'Match not found';
  end if;

  if m.status = 'completed' then
    return m;
  end if;

  select * into session_row from public.open_play_sessions where id = m.session_id;
  if not public.is_staff(session_row.branch_id) then
    raise exception 'Staff only';
  end if;

  v_winner := coalesce(p_winner_team, m.winner_team);
  if p_score_a is not null and p_score_b is not null and v_winner is null then
    if p_score_a > p_score_b then
      v_winner := 'a';
    elsif p_score_b > p_score_a then
      v_winner := 'b';
    end if;
  end if;

  if session_row.matching_style = 'winner_loser' and v_winner is null then
    raise exception 'Winner/Loser sessions require a recorded winner before completing';
  end if;

  update public.open_play_matches
  set
    status = 'completed',
    ended_at = now(),
    score_a = coalesce(p_score_a, score_a),
    score_b = coalesce(p_score_b, score_b),
    winner_team = v_winner,
    duration_minutes = greatest(
      1,
      round(extract(epoch from (now() - coalesce(started_at, now()))) / 60.0)::int
    )
  where id = p_match_id
  returning * into m;

  update public.courts set status = 'available' where id = m.court_id;

  select array_agg(mp.queue_id order by mp.team, mp.ctid)
  into v_queue_ids
  from public.open_play_match_players mp
  where mp.match_id = p_match_id
    and mp.queue_id is not null;

  if v_queue_ids is not null then
    select coalesce(max(q.position), 0)
    into v_max_pos
    from public.open_play_queue q
    where q.session_id = session_row.id
      and q.status in ('waiting', 'called')
      and coalesce(q.paused, false) = false
      and not (q.id = any (v_queue_ids));

    v_ord := 0;
    if session_row.matching_style = 'winner_loser' then
      update public.open_play_queue
      set status = 'done'
      where id = any(v_queue_ids);

      foreach v_tmp in array v_queue_ids
      loop
        select mp.profile_id, mp.walk_in_id, mp.team, mp.queue_id
        into r
        from public.open_play_match_players mp
        where mp.match_id = p_match_id
          and mp.queue_id = v_tmp;

        if r.team = v_winner then
          v_new_lane := 'winner';
        else
          v_new_lane := 'loser';
        end if;

        v_ord := v_ord + 1;

        insert into public.open_play_queue (
          session_id,
          profile_id,
          walk_in_id,
          status,
          fee_charged_cents,
          priority,
          position,
          lane,
          skill_level,
          gender,
          joined_at
        )
        select
          session_row.id,
          r.profile_id,
          r.walk_in_id,
          'waiting',
          coalesce(q.fee_charged_cents, 0),
          0,
          v_max_pos + v_ord,
          v_new_lane,
          q.skill_level,
          q.gender,
          now() + ((v_ord - 1) * interval '1 second')
        from public.open_play_queue q
        where q.id = r.queue_id;
      end loop;
    else
      foreach v_tmp in array v_queue_ids
      loop
        v_ord := v_ord + 1;
        update public.open_play_queue
        set
          status = 'waiting',
          joined_at = now() + ((v_ord - 1) * interval '1 second'),
          priority = 0,
          position = v_max_pos + v_ord
        where id = v_tmp;
      end loop;
    end if;
  end if;

  return m;
end;
$function$;
