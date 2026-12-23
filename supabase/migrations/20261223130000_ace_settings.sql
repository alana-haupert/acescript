-- Supervisor-only settings, e.g. the shared starting password new people sign in with
-- (they must change it the first time they sign in). Only supervisors can read or change these;
-- the staff-admin function reads them with the service-role key.

create table if not exists public.ace_settings (
  key text primary key check (key in ('starting_password')),
  value text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.ace_settings enable row level security;
revoke all on public.ace_settings from anon;
grant select, insert, update on public.ace_settings to authenticated;

drop policy if exists "Supervisors read settings" on public.ace_settings;
create policy "Supervisors read settings" on public.ace_settings for select to authenticated using (public.ace_is_supervisor());
drop policy if exists "Supervisors add settings" on public.ace_settings;
create policy "Supervisors add settings" on public.ace_settings for insert to authenticated with check (public.ace_is_supervisor());
drop policy if exists "Supervisors change settings" on public.ace_settings;
create policy "Supervisors change settings" on public.ace_settings for update to authenticated
  using (public.ace_is_supervisor()) with check (public.ace_is_supervisor());
