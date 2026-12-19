-- Reception: manually activate membership (wallet, desk, or comp).

create or replace function public.staff_activate_membership(
  p_profile_id uuid,
  p_plan_id uuid,
  p_payment_mode text,
  p_payment_method public.walk_in_payment_method default null,
  p_amount_tendered_cents integer default null,
  p_bypass_cap boolean default false,
  p_notes text default null
)
returns public.memberships
language plpgsql
security definer
set search_path to public
as $function$
declare
  plan public.membership_plans;
  settings public.branch_settings;
  m public.memberships;
  v_amount_cents integer;
  v_offer_cents integer;
  v_balance integer;
  v_wallet_id uuid;
  v_mode text := lower(trim(coalesce(p_payment_mode, '')));
  v_tendered int;
  v_change int;
begin
  if p_profile_id is null then
    raise exception 'Member is required';
  end if;

  if not exists (select 1 from public.profiles pr where pr.id = p_profile_id) then
    raise exception 'Member not found';
  end if;

  select * into plan from public.membership_plans where id = p_plan_id and active = true;
  if not found then
    raise exception 'Plan not found';
  end if;

  if not public.is_staff(plan.branch_id) then
    raise exception 'Staff only';
  end if;

  if v_mode not in ('wallet', 'desk', 'comp') then
    raise exception 'Invalid payment mode';
  end if;

  select * into settings from public.branch_settings where branch_id = plan.branch_id;

  v_amount_cents := (plan.price * 100)::integer;

  v_offer_cents := public.membership_offer_price_cents(p_profile_id, plan.branch_id);

  if coalesce(settings.membership_offer_enabled, false)
     and settings.membership_monthly_plan_id is not null
     and plan.id = settings.membership_monthly_plan_id
     and plan.interval::text = 'monthly'
     and v_offer_cents is not null then
    v_amount_cents := v_offer_cents;
  end if;

  if v_mode = 'comp' then
    v_amount_cents := 0;
  end if;

  if not coalesce(p_bypass_cap, false) then
    if settings.membership_active_cap is not null
       and settings.membership_active_cap > 0
       and not exists (
         select 1 from public.memberships ms
         where ms.profile_id = p_profile_id
           and ms.branch_id = plan.branch_id
           and ms.status = 'active'
           and ms.ends_at > now()
       )
       and public.membership_active_count(plan.branch_id) >= settings.membership_active_cap
    then
      raise exception 'Sorry membership slots are full';
    end if;
  end if;

  if v_mode = 'wallet' and v_amount_cents > 0 then
    select w.balance_cents into v_balance
    from public.wallets w
    where w.profile_id = p_profile_id
    for update;

    if v_balance is null or v_balance < v_amount_cents then
      raise exception 'Insufficient wallet balance';
    end if;

    perform public.wallet_debit(
      p_profile_id := p_profile_id,
      p_amount_cents := v_amount_cents,
      p_reference := 'membership:' || plan.id::text,
      p_metadata := jsonb_build_object(
        'plan_id', plan.id,
        'plan_name', plan.name,
        'amount_cents', v_amount_cents,
        'offer', coalesce(settings.membership_offer_enabled, false),
        'staff_activation', true,
        'payment_mode', v_mode,
        'activated_by', auth.uid(),
        'notes', p_notes
      )
    );
  elsif v_mode = 'desk' then
    if v_amount_cents > 0 and p_payment_method is null then
      raise exception 'Payment method is required for desk payment';
    end if;

    if v_amount_cents > 0 and p_payment_method = 'cash' then
      if p_amount_tendered_cents is null then
        raise exception 'Amount given is required for cash';
      end if;
      if p_amount_tendered_cents < v_amount_cents then
        raise exception 'Amount given is less than the fee';
      end if;
      v_tendered := p_amount_tendered_cents;
      v_change := v_tendered - v_amount_cents;
    end if;

    select w.id, w.balance_cents
    into v_wallet_id, v_balance
    from public.wallets w
    where w.profile_id = p_profile_id
    for update;

    if v_wallet_id is not null then
      insert into public.wallet_transactions (
        wallet_id,
        type,
        amount_cents,
        balance_before_cents,
        balance_after_cents,
        status,
        reference,
        payment_method,
        notes,
        metadata,
        created_by,
        approved_by
      ) values (
        v_wallet_id,
        'payment'::public.wallet_tx_type,
        v_amount_cents,
        v_balance,
        v_balance,
        'completed'::public.wallet_tx_status,
        'membership:' || plan.id::text,
        coalesce(p_payment_method::text, 'other'),
        coalesce(p_notes, 'Desk membership payment'),
        jsonb_build_object(
          'plan_id', plan.id,
          'plan_name', plan.name,
          'amount_cents', v_amount_cents,
          'staff_activation', true,
          'payment_mode', v_mode,
          'payment_method', p_payment_method,
          'amount_tendered_cents', v_tendered,
          'change_cents', v_change,
          'activated_by', auth.uid()
        ),
        auth.uid(),
        auth.uid()
      );
    end if;
  elsif v_mode = 'comp' then
    select w.id, w.balance_cents
    into v_wallet_id, v_balance
    from public.wallets w
    where w.profile_id = p_profile_id
    for update;

    if v_wallet_id is not null then
      insert into public.wallet_transactions (
        wallet_id,
        type,
        amount_cents,
        balance_before_cents,
        balance_after_cents,
        status,
        reference,
        notes,
        metadata,
        created_by,
        approved_by
      ) values (
        v_wallet_id,
        'adjustment'::public.wallet_tx_type,
        0,
        v_balance,
        v_balance,
        'completed'::public.wallet_tx_status,
        'membership:' || plan.id::text,
        coalesce(p_notes, 'Complimentary membership'),
        jsonb_build_object(
          'plan_id', plan.id,
          'plan_name', plan.name,
          'staff_activation', true,
          'payment_mode', v_mode,
          'activated_by', auth.uid()
        ),
        auth.uid(),
        auth.uid()
      );
    end if;
  end if;

  update public.memberships
  set status = 'expired'
  where profile_id = p_profile_id
    and branch_id = plan.branch_id
    and status = 'active';

  insert into public.memberships (profile_id, plan_id, branch_id, status, starts_at, ends_at)
  values (
    p_profile_id,
    plan.id,
    plan.branch_id,
    'active',
    now(),
    now() + make_interval(days => plan.duration_days)
  )
  returning * into m;

  insert into public.notifications (profile_id, title, body, type)
  values (
    p_profile_id,
    'Membership activated',
    'Your ' || plan.name || ' plan is now active.',
    'membership'
  );

  return m;
end;
$function$;

grant execute on function public.staff_activate_membership(
  uuid,
  uuid,
  text,
  public.walk_in_payment_method,
  integer,
  boolean,
  text
) to authenticated;