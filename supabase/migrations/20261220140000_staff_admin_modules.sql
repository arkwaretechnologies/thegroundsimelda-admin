-- Per-staff admin page allow list (full override). NULL = use admin_role defaults in app.
alter table public.profiles
  add column if not exists admin_modules text[] default null;

comment on column public.profiles.admin_modules is
  'Admin console module keys when set; NULL falls back to role template in the admin app.';