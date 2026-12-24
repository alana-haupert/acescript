-- Availability: each caller or lead checks the shifts they can work (e.g. "Monday|Afternoon")
-- and can add comments. One row per person; they update it whenever it changes.
create table if not exists public.ace_availability (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  slots text[] not null default '{}' check (cardinality(slots) <= 50),
  notes text not null default '' check (char_length(notes) <= 2000),
  updated_at timestamptz not null default now()
);

alter table public.ace_availability enable row level security;

drop policy if exists "Read availability" on public.ace_availability;
create policy "Read availability" on public.ace_availability for select to authenticated
  using (public.ace_is_supervisor() or (user_id = auth.uid() and public.ace_is_staff()));

drop policy if exists "Add own availability" on public.ace_availability;
create policy "Add own availability" on public.ace_availability for insert to authenticated
  with check (user_id = auth.uid() and public.ace_is_staff());

drop policy if exists "Change own availability" on public.ace_availability;
create policy "Change own availability" on public.ace_availability for update to authenticated
  using (user_id = auth.uid() and public.ace_is_staff())
  with check (user_id = auth.uid() and public.ace_is_staff());

drop policy if exists "Supervisors delete availability" on public.ace_availability;
create policy "Supervisors delete availability" on public.ace_availability for delete to authenticated
  using (public.ace_is_supervisor());

-- The server sets the time, so it can't be faked.
create or replace function public.ace_availability_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists ace_availability_touch on public.ace_availability;
create trigger ace_availability_touch before insert or update on public.ace_availability
  for each row execute function public.ace_availability_touch();

grant select, insert, update, delete on public.ace_availability to authenticated;
