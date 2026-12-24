-- Availability brought in from a spreadsheet (e.g. the semester check-in form), for people who
-- haven't filled in the portal's questionnaire. Supervisors only. The rows themselves are added
-- from the supervisor's file, never stored in this repo.
create table if not exists public.ace_availability_sheet (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  slots text[] not null default '{}' check (cardinality(slots) <= 50),
  hours text not null default '' check (char_length(hours) <= 60),
  start_date date,
  notes text not null default '' check (char_length(notes) <= 4000),
  source text not null default '' check (char_length(source) <= 200),
  updated_at timestamptz not null default now(),
  unique (name)
);

alter table public.ace_availability_sheet enable row level security;

drop policy if exists "Supervisors manage availability sheet" on public.ace_availability_sheet;
create policy "Supervisors manage availability sheet" on public.ace_availability_sheet for all to authenticated
  using (public.ace_is_supervisor()) with check (public.ace_is_supervisor());

revoke all on public.ace_availability_sheet from anon;
grant select, insert, update, delete on public.ace_availability_sheet to authenticated;
