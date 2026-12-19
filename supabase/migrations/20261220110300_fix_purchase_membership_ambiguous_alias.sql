-- Fix: PL/pgSQL variable `m` conflicted with table alias `memberships m` in cap check.

CREATE OR REPLACE FUNCTION public.purchase_membership(p_plan_id uuid)
RETURNS public.memberships
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  plan public.membership_plans;
  settings public.branch_settings;
  v_membership public.memberships;
  v_amount_cents integer;
  v_first boolean;
  v_balance integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO plan FROM public.membership_plans WHERE id = p_plan_id AND active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Plan not found';
  END IF;

  SELECT * INTO settings FROM public.branch_settings WHERE branch_id = plan.branch_id;

  v_amount_cents := (plan.price * 100)::integer;

  IF coalesce(settings.membership_offer_enabled, false) THEN
    IF settings.membership_monthly_plan_id IS NOT NULL
       AND plan.id IS DISTINCT FROM settings.membership_monthly_plan_id THEN
      RAISE EXCEPTION 'This membership offer is not available';
    END IF;
    IF plan.interval::text <> 'monthly' THEN
      RAISE EXCEPTION 'This membership offer is not available';
    END IF;

    SELECT NOT EXISTS (
      SELECT 1 FROM public.memberships ms
      WHERE ms.profile_id = auth.uid() AND ms.branch_id = plan.branch_id
    ) INTO v_first;

    v_amount_cents := CASE
      WHEN v_first THEN coalesce(settings.membership_initial_cents, 200000)
      ELSE coalesce(settings.membership_renewal_cents, 150000)
    END;
  END IF;

  IF settings.membership_active_cap IS NOT NULL
     AND settings.membership_active_cap > 0
     AND NOT EXISTS (
       SELECT 1 FROM public.memberships ms
       WHERE ms.profile_id = auth.uid()
         AND ms.branch_id = plan.branch_id
         AND ms.status = 'active'
         AND ms.ends_at > now()
     )
     AND public.membership_active_count(plan.branch_id) >= settings.membership_active_cap
  THEN
    RAISE EXCEPTION 'Membership is full. No slots available right now.';
  END IF;

  SELECT w.balance_cents INTO v_balance
  FROM public.wallets w
  WHERE w.profile_id = auth.uid()
  FOR UPDATE;

  IF v_balance IS NULL OR v_balance < v_amount_cents THEN
    RAISE EXCEPTION 'Insufficient wallet balance';
  END IF;

  PERFORM public.wallet_debit(
    p_profile_id := auth.uid(),
    p_amount_cents := v_amount_cents,
    p_reference := 'membership:' || plan.id::text,
    p_metadata := jsonb_build_object(
      'plan_id', plan.id,
      'plan_name', plan.name,
      'amount_cents', v_amount_cents,
      'offer', coalesce(settings.membership_offer_enabled, false)
    )
  );

  UPDATE public.memberships
  SET status = 'expired'
  WHERE profile_id = auth.uid()
    AND branch_id = plan.branch_id
    AND status = 'active';

  INSERT INTO public.memberships (profile_id, plan_id, branch_id, status, starts_at, ends_at)
  VALUES (
    auth.uid(),
    plan.id,
    plan.branch_id,
    'active',
    now(),
    now() + make_interval(days => plan.duration_days)
  )
  RETURNING * INTO v_membership;

  INSERT INTO public.notifications (profile_id, title, body, type)
  VALUES (
    auth.uid(),
    'Membership activated',
    'Your ' || plan.name || ' plan is now active.',
    'membership'
  );

  RETURN v_membership;
END;
$$;