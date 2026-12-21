-- Track when a welcome / create-password email was sent to a player.
-- Existing players start as NULL so they show "Welcome link" until staff sends it once.

alter table public.players
  add column if not exists welcome_sent_at timestamptz;
