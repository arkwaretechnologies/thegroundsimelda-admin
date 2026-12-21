-- NFC player popup: keychain lookup, member desk pricing, player court booking.

create or replace function public.normalize_nfc_uid(p_uid text)
returns text
language sql
immutable
as $$
  select nullif(regexp_replace(upper(coalesce(p_uid, '')), '[^0-9A-Z]', '', 'g'), '');
$$;

-- Fee a staff member should charge this player for an open play session.
-- Active members get `membership_open_play_per_day` free plays per Manila day
-- (counting other sessions only, so re-pricing the same session stays free).
create or replace function public.staff_open_play_fee_for_player(
  p_session_id uuid,
  p_player_id uuid
)
returns integer
language plpgsql
stable
security definer
set search_path to public
as $function$
declare
  session_row public.open_play_sessions;
  player public.players;
  settings public.branch_settings;
  v_fee int;
  v_used int;
  v_day date := (timezone('Asia/Manila', now()))::date;
begin
  select * into session_row from public.open_play_sessions where id = p_session_id;
  if not found then raise exception 'Session not found'; end if;

  v_fee := public.get_default_service_price(session_row.branch_id, 'open_play');

  select * into player from public.players where id = p_player_id;
  if not found or player.profile_id is null then
    return v_fee;
  end if;

  select * into settings from public.branch_settings where branch_id = session_row.branch_id;
  if not coalesce(settings.membership_offer_enabled, false) then
    return v_fee;
  end if;

  if not exists (
    select 1 from public.memberships m
    where m.profile_id = player.profile_id
      and m.branch_id = session_row.branch_id
      and m.status = 'active'
      and m.ends_at > now()
  ) then
    return v_fee;
  end if;

  select count(*)::int into v_used
  from public.open_play_registrations r
  join public.open_play_sessions s on s.id = r.session_id
  where s.branch_id = session_row.branch_id
    and r.session_id <> p_session_id
    and (r.walk_in_id = player.id or r.profile_id = player.profile_id)
    and r.status in ('registered', 'checked_in')
    and (timezone('Asia/Manila', coalesce(r.checked_in_at, r.created_at)))::date = v_day;

  if v_used < coalesce(settings.membership_open_play_per_day, 1) then
    return 0;
  end if;

  return v_fee;
end;
$function$;

create or replace function public.get_player_by_keychain(
  p_branch_id uuid,
  p_candidates text[]
)
returns jsonb
language plpgsql
stable
security definer
set search_path to public
as $function$
declare
  player public.players;
  settings public.branch_settings;
  v_membership jsonb := null;
  v_status text := 'none';
  v_per_day int := 0;
  v_used int := 0;
  v_day date := (timezone('Asia/Manila', now()))::date;
  v_regs jsonb;
begin
  if not public.is_staff(p_branch_id) then
    raise exception 'Staff only';
  end if;

  select w.* into player
  from public.players w
  where w.branch_id = p_branch_id
    and w.deleted_at is null
    and w.nfc_keychain_uid is not null
    and public.normalize_nfc_uid(w.nfc_keychain_uid) in (
      select public.normalize_nfc_uid(c) from unnest(p_candidates) c
    )
  limit 1;

  if not found then
    return null;
  end if;

  select * into settings from public.branch_settings where branch_id = p_branch_id;

  if player.profile_id is not null then
    select jsonb_build_object(
      'id', m.id,
      'plan_name', mp.name,
      'starts_at', m.starts_at,
      'ends_at', m.ends_at
    )
    into v_membership
    from public.memberships m
    left join public.membership_plans mp on mp.id = m.plan_id
    where m.profile_id = player.profile_id
      and m.branch_id = p_branch_id
      and m.status = 'active'
      and m.ends_at > now()
    order by m.ends_at desc
    limit 1;

    if v_membership is not null then
      v_status := 'active';
    else
      select jsonb_build_object(
        'id', m.id,
        'plan_name', mp.name,
        'starts_at', m.starts_at,
        'ends_at', m.ends_at
      )
      into v_membership
      from public.memberships m
      left join public.membership_plans mp on mp.id = m.plan_id
      where m.profile_id = player.profile_id
        and m.branch_id = p_branch_id
      order by m.ends_at desc
      limit 1;

      if v_membership is not null then
        v_status := 'expired';
      end if;
    end if;
  end if;

  select count(*)::int into v_used
  from public.open_play_registrations r
  join public.open_play_sessions s on s.id = r.session_id
  where s.branch_id = p_branch_id
    and (r.walk_in_id = player.id or (player.profile_id is not null and r.profile_id = player.profile_id))
    and r.status in ('registered', 'checked_in')
    and (timezone('Asia/Manila', coalesce(r.checked_in_at, r.created_at)))::date = v_day;

  if v_status = 'active' and coalesce(settings.membership_offer_enabled, false) then
    v_per_day := coalesce(settings.membership_open_play_per_day, 1);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'registration_id', r.id,
    'session_id', r.session_id,
    'status', r.status,
    'in_queue', r.queue_id is not null,
    'paid', r.paid,
    'fee_cents', r.fee_cents
  )), '[]'::jsonb)
  into v_regs
  from public.open_play_registrations r
  join public.open_play_sessions s on s.id = r.session_id
  where s.branch_id = p_branch_id
    and r.walk_in_id = player.id
    and r.status in ('registered', 'checked_in')
    and (timezone('Asia/Manila', s.starts_at))::date = v_day;

  return jsonb_build_object(
    'player', to_jsonb(player),
    'membership_status', v_status,
    'membership', v_membership,
    'free_plays_per_day', v_per_day,
    'free_plays_used_today', v_used,
    'free_plays_left_today', greatest(v_per_day - v_used, 0),
    'today_registrations', v_regs
  );
end;
$function$;

create or replace function public.assign_player_keychain(p_player_id uuid, p_card_uid text, p_branch_id uuid)
returns players
language plpgsql
security definer
set search_path to public
as $function$
declare
  player public.players;
  uid text := public.normalize_nfc_uid(p_card_uid);
begin
  if not public.is_staff(p_branch_id) then
    raise exception 'Staff only';
  end if;
  if uid is null then
    raise exception 'NFC keychain UID is required';
  end if;

  select * into player
  from public.players
  where id = p_player_id
    and branch_id = p_branch_id
    and deleted_at is null;

  if not found then
    raise exception 'Player not found';
  end if;

  if exists (
    select 1
    from public.players w
    where w.branch_id = p_branch_id
      and w.deleted_at is null
      and public.normalize_nfc_uid(w.nfc_keychain_uid) = uid
      and w.id <> p_player_id
  ) then
    raise exception 'NFC keychain already assigned to another player';
  end if;

  update public.players
  set
    nfc_keychain_uid = uid,
    updated_at = now()
  where id = p_player_id
  returning * into player;

  return player;
end;
$function$;

create or replace function public.add_open_play_registration_player(p_session_id uuid, p_player_id uuid)
returns open_play_registrations
language plpgsql
security definer
set search_path to public
as $function$
declare
  session_row public.open_play_sessions;
  player public.players;
  reg public.open_play_registrations;
  active_count int;
  v_gender public.gender;
  v_skill public.skill_level;
  v_fee int;
begin
  select * into session_row from public.open_play_sessions where id = p_session_id;
  if not found then raise exception 'Session not found'; end if;
  if not public.is_staff(session_row.branch_id) then raise exception 'Staff only'; end if;
  if session_row.status = 'closed' then raise exception 'Session is closed'; end if;

  select * into player
  from public.players
  where id = p_player_id
    and deleted_at is null;
  if not found then raise exception 'Player not found'; end if;
  if player.branch_id is distinct from session_row.branch_id then
    raise exception 'Player belongs to another branch';
  end if;

  v_gender := coalesce(player.gender, 'male'::public.gender);
  v_skill := coalesce(player.skill_level, 'intermediate'::public.skill_level);

  if player.gender is null or player.skill_level is null then
    update public.players
    set
      gender = v_gender,
      skill_level = v_skill,
      updated_at = now()
    where id = player.id;
  end if;

  if exists (
    select 1
    from public.open_play_registrations
    where session_id = p_session_id
      and walk_in_id = p_player_id
      and status in ('registered', 'checked_in')
  ) then
    raise exception 'Player already on this session roster';
  end if;

  select count(*)::int into active_count
  from public.open_play_registrations
  where session_id = p_session_id
    and status in ('registered', 'checked_in');

  if active_count >= session_row.max_players then
    raise exception 'Session roster is full';
  end if;

  v_fee := public.staff_open_play_fee_for_player(p_session_id, player.id);

  insert into public.open_play_registrations (
    session_id, profile_id, walk_in_id, full_name, gender, skill_level, status, created_by,
    fee_cents, paid, paid_at
  ) values (
    p_session_id,
    null,
    player.id,
    player.full_name,
    v_gender,
    v_skill,
    'registered',
    auth.uid(),
    v_fee,
    v_fee = 0,
    case when v_fee = 0 then now() else null end
  )
  returning * into reg;

  perform public._insert_schedule_open_play_charge(reg, session_row.branch_id);

  return reg;
exception
  when unique_violation then
    raise exception 'Player already on this session roster';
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

  v_fee := public.staff_open_play_fee_for_player(p_session_id, player.id);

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

create or replace function public.staff_create_booking_for_player(
  p_court_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_player_id uuid
)
returns bookings
language plpgsql
security definer
set search_path to public
as $function$
declare
  player public.players;
  v_court public.courts;
  v_row public.bookings;
begin
  select * into v_court from public.courts where id = p_court_id;
  if not found then raise exception 'court_not_found'; end if;

  select * into player
  from public.players
  where id = p_player_id
    and deleted_at is null;
  if not found then raise exception 'Player not found'; end if;
  if player.branch_id is distinct from v_court.branch_id then
    raise exception 'Player belongs to another branch';
  end if;

  v_row := public.staff_create_booking(
    p_court_id,
    p_starts_at,
    p_ends_at,
    coalesce(nullif(trim(player.nickname), ''), player.full_name)
  );

  update public.bookings
  set walk_in_id = player.id,
      profile_id = player.profile_id,
      gender = coalesce(gender, player.gender),
      skill_level = coalesce(skill_level, player.skill_level)
  where id = v_row.id
  returning * into v_row;

  return v_row;
end;
$function$;

grant execute on function public.staff_open_play_fee_for_player(uuid, uuid) to authenticated;
grant execute on function public.get_player_by_keychain(uuid, text[]) to authenticated;
grant execute on function public.staff_create_booking_for_player(uuid, timestamptz, timestamptz, uuid) to authenticated;
