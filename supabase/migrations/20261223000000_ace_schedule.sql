-- Shared caller schedule for the Schedule page (js/schedule.js).
-- One row (id = 1) holding the shifts and campaign calendar as JSON.
-- Everyone can read it; only approved supervisors (public.supervisors) can write it.

create table if not exists public.ace_schedule (
  id integer primary key check (id = 1),
  data jsonb not null default '{"shifts": [], "periods": []}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.ace_schedule enable row level security;

-- True when the signed-in user is on the supervisor list. SECURITY DEFINER so the check
-- works whatever the RLS rules on public.supervisors are.
create or replace function public.ace_is_supervisor()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.supervisors s where s.user_id = auth.uid());
$$;

revoke all on function public.ace_is_supervisor() from public;
grant execute on function public.ace_is_supervisor() to authenticated;

grant select on public.ace_schedule to anon, authenticated;
grant insert, update on public.ace_schedule to authenticated;

drop policy if exists "Anyone can read the schedule" on public.ace_schedule;
create policy "Anyone can read the schedule"
  on public.ace_schedule for select
  to anon, authenticated
  using (true);

drop policy if exists "Supervisors can add the schedule" on public.ace_schedule;
create policy "Supervisors can add the schedule"
  on public.ace_schedule for insert
  to authenticated
  with check (public.ace_is_supervisor());

drop policy if exists "Supervisors can change the schedule" on public.ace_schedule;
create policy "Supervisors can change the schedule"
  on public.ace_schedule for update
  to authenticated
  using (public.ace_is_supervisor())
  with check (public.ace_is_supervisor());

insert into public.ace_schedule (id) values (1) on conflict (id) do nothing;
