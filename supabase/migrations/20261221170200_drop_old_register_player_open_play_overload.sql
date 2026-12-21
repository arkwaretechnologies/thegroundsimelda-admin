-- Remove obsolete 4-arg overload that conflicts with the 5-arg register_player_open_play(..., p_lane text default null)
drop function if exists public.register_player_open_play(uuid, uuid, public.walk_in_payment_method, integer);
