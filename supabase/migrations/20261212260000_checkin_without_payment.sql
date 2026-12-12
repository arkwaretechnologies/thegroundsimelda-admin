-- Allow roster check-in and direct queue join before payment (collect fee later).

create or replace function public.check_in_open_play_registration(p_registration_id uuid)
returns open_play_registrations
language plpgsql
security definer
set search_path to public
as $function$
declare
  reg public.open_play_registrations;
  session_row public.open_play_sessions;
  queue_row public.open_play_queue;
  active_count int;
  matches_created int;
begin
  select * into reg from public.open_play_registrations where id = p_registration_id;
  if not found then raise exception 'Registration not found'; end if;

  select * into session_row from public.open_play_sessions where id = reg.session_id;
  if not public.is_staff(session_row.branch_id) then raise exception 'Staff only'; end if;

  if reg.status is distinct from 'registered' then
    raise exception 'Player is not awaiting check-in';
  end if;

  if session_row.status not in ('open', 'scheduled') then
    raise exception 'Session is not available';
  end if;

  if now() < session_row.starts_at - interval '10 minutes' then
    raise exception 'Check-in opens 10 minutes before the session starts';
  end if;

  if now() >= session_row.ends_at then
    raise exception 'Session has ended';
  end if;

  if session_row.status = 'scheduled' then
    update public.open_play_sessions
    set status = 'open',
        started_at = coalesce(started_at, now())
    where id = session_row.id
    returning * into session_row;
  end if;

  select count(*)::int into active_count
  from public.open_play_queue
  where session_id = session_row.id
    and status in ('waiting', 'playing');

  if active_count >= session_row.max_players then
    raise exception 'Session queue is full';
  end if;

  insert into public.open_play_queue (
    session_id, profile_id, walk_in_id, status, fee_charged_cents, skill_level, gender
  ) values (
    session_row.id,
    reg.profile_id,
    reg.walk_in_id,
    'waiting',
    reg.fee_cents,
    reg.skill_level,
    reg.gender
  )
  returning * into queue_row;

  update public.open_play_registrations
  set status = 'checked_in',
      checked_in_at = now(),
      queue_id = queue_row.id
  where id = reg.id
  returning * into reg;

  if coalesce(session_row.matchmaking_active, false) then
    select public.try_matchmake(session_row.id) into matches_created;
  end if;

  return reg;
end;
$function$;

create or replace function public.register_player_open_play(
  p_session_id uuid,
  p_player_id uuid,
  p_payment_method walk_in_payment_method default null,
  p_amount_tendered_cents integer default null,
  p_lane text default null
)
returns open_play_queue
language plpgsql
security definer
set search_path to public
as $function$
declare
  session_row public.open_play_sessions;
  player public.players;
  queue_row public.open_play_queue;
  active_count int;
  v_lane text := 'main';
  v_gender public.gender;
  v_skill public.skill_level;
  v_fee int := 0;
  v_tendered int;
  v_change int;
  v_method public.walk_in_payment_method;
  v_reg_id uuid;
  v_paid boolean := false;
begin
  select * into session_row from public.open_play_sessions where id = p_session_id;
  if not found then raise exception 'Session not found'; end if;
  if not public.is_staff(session_row.branch_id) then raise exception 'Staff only'; end if;

  if session_row.status = 'scheduled' and now() >= session_row.starts_at and now() < session_row.ends_at then
    update public.open_play_sessions
    set status = 'open',
        started_at = coalesce(started_at, now())
    where id = session_row.id
    returning * into session_row;
  end if;

  if session_row.status <> 'open' then raise exception 'Session is not open'; end if;

  select * into player from public.players where id = p_player_id and deleted_at is null;
  if not found then raise exception 'Player not found'; end if;
  if player.branch_id is distinct from session_row.branch_id then
    raise exception 'Player belongs to another branch';
  end if;

  v_gender := coalesce(player.gender, 'male'::public.gender);
  v_skill := coalesce(player.skill_level, 'intermediate'::public.skill_level);

  if player.gender is null or player.skill_level is null then
    update public.players
    set gender = v_gender, skill_level = v_skill, updated_at = now()
    where id = player.id;
  end if;

  if exists (
    select 1 from public.open_play_queue q
    where q.session_id = p_session_id
      and q.walk_in_id = p_player_id
      and q.status in ('waiting', 'playing', 'called')
  ) then
    raise exception 'Player is already in the queue';
  end if;

  select count(*)::int into active_count from public.open_play_queue
  where session_id = p_session_id and status in ('waiting', 'playing');
  if active_count >= session_row.max_players then
    raise exception 'Session queue is full';
  end if;

  if session_row.matching_style in ('skill_separated', 'skill_courts') then
    v_lane := v_skill::text;
  end if;

  if p_lane is not null and btrim(p_lane) <> '' then
    if session_row.matching_style in ('skill_separated', 'skill_courts') then
      if p_lane not in ('beginner', 'intermediate', 'advanced', 'professional') then
        raise exception 'Invalid lane for skill-based matching';
      end if;
      v_lane := p_lane;
    elsif session_row.matching_style = 'winner_loser' then
      if p_lane not in ('main', 'winner', 'loser') then
        raise exception 'Invalid lane for winner/loser matching';
      end if;
      v_lane := p_lane;
    else
      if p_lane <> 'main' then
        raise exception 'Invalid lane for this matching style';
      end if;
      v_lane := 'main';
    end if;
  end if;

  v_fee := public.get_default_service_price(session_row.branch_id, 'open_play');

  if v_fee > 0 and p_payment_method is not null then
    v_method := p_payment_method;
    v_paid := true;
    if v_method = 'cash' then
      if p_amount_tendered_cents is null then
        raise exception 'Amount given is required for cash';
      end if;
      if p_amount_tendered_cents < v_fee then
        raise exception 'Amount given is less than the fee';
      end if;
      v_tendered := p_amount_tendered_cents;
      v_change := v_tendered - v_fee;
    else
      v_tendered := null;
      v_change := null;
    end if;
  else
    v_method := p_payment_method;
    v_tendered := null;
    v_change := null;
    v_paid := v_fee <= 0;
  end if;

  insert into public.open_play_queue (
    session_id, profile_id, walk_in_id, status, fee_charged_cents, skill_level, gender, lane
  ) values (
    p_session_id, null, player.id, 'waiting', v_fee, v_skill, v_gender, v_lane
  ) returning * into queue_row;

  if v_fee > 0 and v_paid then
    insert into public.walk_in_charges (
      walk_in_id, branch_id, product, amount_cents, payment_method, reference_id,
      created_by, paid, source, amount_tendered_cents, change_cents
    ) values (
      player.id, session_row.branch_id, 'open_play', v_fee, v_method, session_row.id,
      auth.uid(), true, 'queue', v_tendered, v_change
    );
  end if;

  select r.id into v_reg_id
  from public.open_play_registrations r
  where r.session_id = p_session_id
    and r.walk_in_id = player.id
    and r.status <> 'cancelled'
  limit 1;

  if v_reg_id is not null then
    update public.open_play_registrations
    set
      status = 'checked_in',
      checked_in_at = coalesce(checked_in_at, now()),
      queue_id = queue_row.id,
      fee_cents = v_fee,
      paid = v_paid or paid,
      payment_method = case when v_paid then coalesce(payment_method, v_method) else payment_method end,
      amount_tendered_cents = case when v_paid then coalesce(amount_tendered_cents, v_tendered) else amount_tendered_cents end,
      change_cents = case when v_paid then coalesce(change_cents, v_change) else change_cents end,
      paid_at = case when v_paid then coalesce(paid_at, now()) else paid_at end,
      full_name = coalesce(full_name, player.full_name),
      gender = coalesce(gender, v_gender),
      skill_level = coalesce(skill_level, v_skill)
    where id = v_reg_id;
  else
    insert into public.open_play_registrations (
      session_id,
      walk_in_id,
      full_name,
      gender,
      skill_level,
      status,
      checked_in_at,
      queue_id,
      fee_cents,
      paid,
      payment_method,
      amount_tendered_cents,
      change_cents,
      paid_at,
      created_by
    ) values (
      p_session_id,
      player.id,
      player.full_name,
      v_gender,
      v_skill,
      'checked_in',
      now(),
      queue_row.id,
      v_fee,
      v_paid,
      case when v_paid then v_method else null end,
      v_tendered,
      v_change,
      case when v_paid then now() else null end,
      auth.uid()
    );
  end if;

  if coalesce(session_row.matchmaking_active, false) then
    perform public.try_matchmake(p_session_id);
  end if;

  return queue_row;
end;
$function$;