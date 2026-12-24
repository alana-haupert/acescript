-- Callers and leads can flag a shift they keep getting but don't want (e.g. "Monday afternoon"),
-- so supervisors see it when making the schedule. A flag is about the weekly shift, not one date.
create table if not exists public.ace_shift_flags (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day text not null check (day in ('Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday')),
  shift text not null check (char_length(shift) between 1 and 60),     -- the shift's name without its hours, e.g. "afternoon"
  label text not null default '' check (char_length(label) <= 120),    -- as it was shown, e.g. "Afternoon · 3:00 - 5:00pm"
  note text not null default '' check (char_length(note) <= 500),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users (id) on delete set null
);
create unique index if not exists ace_shift_flags_open on public.ace_shift_flags (user_id, day, shift) where resolved_at is null;

alter table public.ace_shift_flags enable row level security;

drop policy if exists "Read shift flags" on public.ace_shift_flags;
create policy "Read shift flags" on public.ace_shift_flags for select to authenticated
  using (public.ace_is_supervisor() or (user_id = auth.uid() and public.ace_is_staff()));

drop policy if exists "Flag own shift" on public.ace_shift_flags;
create policy "Flag own shift" on public.ace_shift_flags for insert to authenticated
  with check (user_id = auth.uid() and public.ace_is_staff() and resolved_at is null and resolved_by is null);

drop policy if exists "Remove own open flag" on public.ace_shift_flags;
create policy "Remove own open flag" on public.ace_shift_flags for delete to authenticated
  using ((user_id = auth.uid() and resolved_at is null) or public.ace_is_supervisor());

drop policy if exists "Supervisors handle flags" on public.ace_shift_flags;
create policy "Supervisors handle flags" on public.ace_shift_flags for update to authenticated
  using (public.ace_is_supervisor()) with check (public.ace_is_supervisor());

-- The server sets the time, so it can't be faked.
create or replace function public.ace_shift_flags_touch() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then new.created_at := now(); end if;
  return new;
end;
$$;
drop trigger if exists ace_shift_flags_touch on public.ace_shift_flags;
create trigger ace_shift_flags_touch before insert on public.ace_shift_flags
  for each row execute function public.ace_shift_flags_touch();

revoke all on public.ace_shift_flags from anon;
grant select, insert, delete, update on public.ace_shift_flags to authenticated;
