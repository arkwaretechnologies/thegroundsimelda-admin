-- Active membership slot cap: branch_settings + enforce in purchase_membership.

ALTER TABLE public.branch_settings
  ADD COLUMN IF NOT EXISTS membership_active_cap integer;

ALTER TABLE public.branch_settings
  DROP CONSTRAINT IF EXISTS branch_settings_membership_active_cap_check;

ALTER TABLE public.branch_settings
  ADD CONSTRAINT branch_settings_membership_active_cap_check
  CHECK (membership_active_cap IS NULL OR membership_active_cap >= 0);

CREATE OR REPLACE FUNCTION public.membership_active_count(p_branch_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT count(*)::int
  FROM public.memberships m
  WHERE m.branch_id = p_branch_id
    AND m.status = 'active'
    AND m.ends_at > now();
$$;

GRANT EXECUTE ON FUNCTION public.membership_active_count(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.membership_slot_status(p_branch_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_settings public.branch_settings;
  v_cap integer;
  v_active integer;
  v_remaining integer;
  v_accepting boolean;
  v_has_active boolean := false;
BEGIN
  SELECT * INTO v_settings FROM public.branch_settings WHERE branch_id = p_branch_id;
  v_cap := v_settings.membership_active_cap;
  v_active := public.membership_active_count(p_branch_id);

  IF v_cap IS NULL OR v_cap <= 0 THEN
    v_remaining := NULL;
    v_accepting := true;
  ELSE
    v_remaining := greatest(v_cap - v_active, 0);
    v_accepting := v_active < v_cap;
  END IF;

  IF auth.uid() IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.profile_id = auth.uid()
        AND m.branch_id = p_branch_id
        AND m.status = 'active'
        AND m.ends_at > now()
    ) INTO v_has_active;
  END IF;

  RETURN jsonb_build_object(
    'cap', v_cap,
    'active_count', v_active,
    'slots_remaining', v_remaining,
    'accepting_new', v_accepting,
    'viewer_has_active', v_has_active,
    'viewer_can_purchase', v_has_active OR v_accepting
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.membership_slot_status(uuid) TO authenticated, anon;

-- Manual QA: cap=2, two actives -> third new user blocked; active holder can still purchase (renew).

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