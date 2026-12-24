-- A record of every availability someone sends: each save of ace_availability is copied here,
-- so callers, leads and supervisors can see how it changed over time.
create table if not exists public.ace_availability_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  slots text[] not null default '{}',
  notes text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists ace_availability_log_user on public.ace_availability_log (user_id, created_at desc);

alter table public.ace_availability_log enable row level security;

drop policy if exists "Read availability log" on public.ace_availability_log;
create policy "Read availability log" on public.ace_availability_log for select to authenticated
  using (public.ace_is_supervisor() or (user_id = auth.uid() and public.ace_is_staff()));

drop policy if exists "Supervisors delete availability log" on public.ace_availability_log;
create policy "Supervisors delete availability log" on public.ace_availability_log for delete to authenticated
  using (public.ace_is_supervisor());

-- Written only by this trigger, so the record can't be edited.
create or replace function public.ace_availability_record() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.ace_availability_log (user_id, slots, notes) values (new.user_id, new.slots, new.notes);
  return new;
end;
$$;
drop trigger if exists ace_availability_record on public.ace_availability;
create trigger ace_availability_record after insert or update on public.ace_availability
  for each row execute function public.ace_availability_record();

-- Anything already saved becomes the first entry.
insert into public.ace_availability_log (user_id, slots, notes, created_at)
  select a.user_id, a.slots, a.notes, a.updated_at from public.ace_availability a
  where not exists (select 1 from public.ace_availability_log l where l.user_id = a.user_id);

revoke all on public.ace_availability_log from anon;
grant select, delete on public.ace_availability_log to authenticated;
