-- Monthly membership offer: branch settings, pricing RPCs, open play daily inclusion, shop discount.

ALTER TABLE public.branch_settings
  ADD COLUMN IF NOT EXISTS membership_offer_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS membership_monthly_plan_id uuid REFERENCES public.membership_plans (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS membership_initial_cents integer NOT NULL DEFAULT 200000,
  ADD COLUMN IF NOT EXISTS membership_renewal_cents integer NOT NULL DEFAULT 150000,
  ADD COLUMN IF NOT EXISTS membership_open_play_per_day integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS membership_shop_discount_percent integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS membership_perks jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.branch_settings
  DROP CONSTRAINT IF EXISTS branch_settings_membership_shop_discount_percent_check;

ALTER TABLE public.branch_settings
  ADD CONSTRAINT branch_settings_membership_shop_discount_percent_check
  CHECK (membership_shop_discount_percent >= 0 AND membership_shop_discount_percent <= 100);

ALTER TABLE public.branch_settings
  DROP CONSTRAINT IF EXISTS branch_settings_membership_open_play_per_day_check;

ALTER TABLE public.branch_settings
  ADD CONSTRAINT branch_settings_membership_open_play_per_day_check
  CHECK (membership_open_play_per_day >= 0 AND membership_open_play_per_day <= 24);

CREATE OR REPLACE FUNCTION public.membership_offer_price_cents(
  p_profile_id uuid,
  p_branch_id uuid
)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_settings public.branch_settings;
  v_first boolean;
BEGIN
  SELECT * INTO v_settings FROM public.branch_settings WHERE branch_id = p_branch_id;
  IF NOT FOUND OR NOT coalesce(v_settings.membership_offer_enabled, false) THEN
    RETURN NULL;
  END IF;

  SELECT NOT EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.profile_id = p_profile_id AND m.branch_id = p_branch_id
  ) INTO v_first;

  IF v_first THEN
    RETURN coalesce(v_settings.membership_initial_cents, 200000);
  END IF;
  RETURN coalesce(v_settings.membership_renewal_cents, 150000);
END;
$$;

GRANT EXECUTE ON FUNCTION public.membership_offer_price_cents(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.purchase_membership(p_plan_id uuid)
RETURNS public.memberships
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  plan public.membership_plans;
  settings public.branch_settings;
  m public.memberships;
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

  SELECT w.balance_cents INTO v_balance
  FROM public.wallets w
  WHERE w.profile_id = auth.uid()
  FOR UPDATE;

  IF v_balance IS NULL OR v_balance < v_amount_cents THEN
    RAISE EXCEPTION 'Insufficient wallet balance';
  END IF;

  PERFORM public.wallet_debit(
    auth.uid(),
    v_amount_cents,
  'membership:' || plan.id::text,
    jsonb_build_object(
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
  RETURNING * INTO m;

  INSERT INTO public.notifications (profile_id, title, body, type)
  VALUES (
    auth.uid(),
    'Membership activated',
    'Your ' || plan.name || ' plan is now active.',
    'membership'
  );

  RETURN m;
END;
$$;

CREATE OR REPLACE FUNCTION public.quote_open_play_registration_fee(p_session_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  session_row public.open_play_sessions;
  settings public.branch_settings;
  fee int;
  active_membership public.memberships;
  v_used_today int;
  v_manila_day date;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO session_row
  FROM public.open_play_sessions
  WHERE id = p_session_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Session not found';
  END IF;

  SELECT * INTO settings
  FROM public.branch_settings
  WHERE branch_id = session_row.branch_id;

  fee := coalesce(settings.default_open_play_fee_cents, 15000);

  SELECT * INTO active_membership
  FROM public.memberships
  WHERE profile_id = auth.uid()
    AND branch_id = session_row.branch_id
    AND status = 'active'
    AND ends_at > now()
  ORDER BY ends_at DESC
  LIMIT 1;

  IF FOUND AND coalesce(settings.membership_offer_enabled, false) THEN
    v_manila_day := (timezone('Asia/Manila', now()))::date;

    SELECT count(*)::int INTO v_used_today
    FROM public.open_play_registrations r
    INNER JOIN public.open_play_sessions s ON s.id = r.session_id
    WHERE r.profile_id = auth.uid()
      AND s.branch_id = session_row.branch_id
      AND r.status IN ('registered', 'checked_in')
      AND (timezone('Asia/Manila', coalesce(r.checked_in_at, r.created_at)))::date = v_manila_day;

    IF v_used_today < coalesce(settings.membership_open_play_per_day, 1) THEN
      RETURN 0;
    END IF;

    RETURN coalesce(settings.default_open_play_fee_cents, 15000);
  END IF;

  IF FOUND THEN
    SELECT (mp.open_play_fee * 100)::int INTO fee
    FROM public.membership_plans mp
    WHERE mp.id = active_membership.plan_id;
  END IF;

  RETURN coalesce(fee, 0);
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_shop_sale(
  p_branch_id uuid,
  p_items jsonb,
  p_payment_method walk_in_payment_method,
  p_amount_tendered_cents integer DEFAULT NULL,
  p_profile_id uuid DEFAULT NULL
)
RETURNS shop_sales
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sale public.shop_sales;
  v_item jsonb;
  v_product_id uuid;
  v_qty integer;
  v_product public.merchandise_products;
  v_total integer := 0;
  v_line_total integer;
  v_change integer := NULL;
  v_tendered integer := p_amount_tendered_cents;
  v_settings public.branch_settings;
  v_discount_pct integer := 0;
  v_subtotal integer := 0;
BEGIN
  IF NOT public.is_staff(p_branch_id) THEN
    RAISE EXCEPTION 'not authorized';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'cart is empty';
  END IF;

  IF p_payment_method = 'cash' THEN
    IF v_tendered IS NULL THEN
      RAISE EXCEPTION 'amount tendered required for cash';
    END IF;
  END IF;

  SELECT * INTO v_settings FROM public.branch_settings WHERE branch_id = p_branch_id;

  IF p_profile_id IS NOT NULL AND coalesce(v_settings.membership_offer_enabled, false) THEN
    IF EXISTS (
      SELECT 1 FROM public.memberships m
      WHERE m.profile_id = p_profile_id
        AND m.branch_id = p_branch_id
        AND m.status = 'active'
        AND m.ends_at > now()
    ) THEN
      v_discount_pct := coalesce(v_settings.membership_shop_discount_percent, 0);
    END IF;
  END IF;

  INSERT INTO public.shop_sales (
    branch_id,
    profile_id,
    status,
    payment_method,
    amount_tendered_cents,
    change_cents,
    total_cents,
    created_by
  ) VALUES (
    p_branch_id,
    p_profile_id,
    'completed',
    p_payment_method,
    NULL,
    NULL,
    0,
    auth.uid()
  )
  RETURNING * INTO v_sale;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_product_id := (v_item->>'product_id')::uuid;
    v_qty := coalesce((v_item->>'quantity')::integer, 0);

    IF v_product_id IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'invalid cart item';
    END IF;

    SELECT * INTO v_product
    FROM public.merchandise_products
    WHERE id = v_product_id
      AND branch_id = p_branch_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'product not found: %', v_product_id;
    END IF;

    IF NOT v_product.active THEN
      RAISE EXCEPTION 'product inactive: %', v_product.name;
    END IF;

    IF v_product.stock_qty < v_qty THEN
      RAISE EXCEPTION 'insufficient stock for % (have %, need %)',
        v_product.name, v_product.stock_qty, v_qty;
    END IF;

    v_line_total := v_product.price_cents * v_qty;
    v_subtotal := v_subtotal + v_line_total;

    INSERT INTO public.shop_sale_items (
      sale_id,
      product_id,
      product_name,
      unit_price_cents,
      quantity,
      line_total_cents
    ) VALUES (
      v_sale.id,
      v_product.id,
      v_product.name,
      v_product.price_cents,
      v_qty,
      v_line_total
    );

    UPDATE public.merchandise_products
    SET stock_qty = stock_qty - v_qty,
        updated_at = now()
    WHERE id = v_product.id;
  END LOOP;

  v_total := v_subtotal;
  IF v_discount_pct > 0 THEN
    v_total := (v_subtotal * (100 - v_discount_pct) / 100);
  END IF;

  IF p_payment_method = 'cash' THEN
    IF v_tendered < v_total THEN
      RAISE EXCEPTION 'amount tendered is less than total';
    END IF;
    v_change := v_tendered - v_total;
  ELSE
    v_tendered := NULL;
    v_change := NULL;
  END IF;

  UPDATE public.shop_sales
  SET total_cents = v_total,
      amount_tendered_cents = v_tendered,
      change_cents = v_change
  WHERE id = v_sale.id
  RETURNING * INTO v_sale;

  RETURN v_sale;
END;
$$;

-- The Grounds defaults (offer off until Admin enables; prices and plan wired)
UPDATE public.branch_settings
SET
  membership_monthly_plan_id = 'df977663-1acd-435f-8f8b-46a465cd18fc',
  membership_initial_cents = 200000,
  membership_renewal_cents = 150000,
  membership_open_play_per_day = 1,
  membership_shop_discount_percent = 10,
  membership_perks = '[
    "1 open play session per day included",
    "Member discount on shop purchases",
    "Book courts and join Open Play from the app"
  ]'::jsonb
WHERE branch_id = '39ff10ae-f2c4-42e8-9548-54c25a8af434';

UPDATE public.membership_plans
SET
  perks = '[
    "1 open play session per day included",
    "Member discount on shop purchases",
    "Book courts and join Open Play from the app"
  ]'::jsonb,
  duration_days = 30,
  discount_percent = 10
WHERE id = 'df977663-1acd-435f-8f8b-46a465cd18fc';