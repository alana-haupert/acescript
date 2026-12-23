-- Time off requests: any staff member asks for time off; supervisors approve or deny it.
-- People see their own requests (and can cancel one that is still pending); supervisors see all.

create table if not exists public.ace_time_off (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  user_name text not null default '',          -- filled in from ace_staff by the trigger below
  start_date date not null,
  end_date date not null,
  shift text not null default '',              -- '' = all day; otherwise the shift, e.g. "Evening · 5:30 - 8:30pm"
  reason text not null default '' check (length(reason) <= 2000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'denied', 'cancelled')),
  reply text not null default '' check (length(reply) <= 2000),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null,
  check (end_date >= start_date)
);
create index if not exists ace_time_off_start on public.ace_time_off (start_date desc);

alter table public.ace_time_off enable row level security;

-- The name comes from the staff list. Only supervisors decide: anyone else can only send a new
-- pending request, or cancel their own pending one (every other field stays as it was).
create or replace function public.ace_time_off_fill()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.ace_is_supervisor() then
    if tg_op = 'INSERT' then
      new.status := 'pending'; new.reply := ''; new.decided_at := null; new.decided_by := null;
    else
      new.user_id := old.user_id; new.start_date := old.start_date; new.end_date := old.end_date;
      new.shift := old.shift; new.reason := old.reason; new.reply := old.reply;
      new.decided_at := old.decided_at; new.decided_by := old.decided_by; new.created_at := old.created_at;
    end if;
  end if;
  new.user_name := coalesce(
    nullif((select st.name from public.ace_staff st where st.user_id = new.user_id), ''),
    (select u.email from auth.users u where u.id = new.user_id), '');
  return new;
end;
$$;
revoke all on function public.ace_time_off_fill() from public, anon, authenticated;

drop trigger if exists ace_time_off_fill on public.ace_time_off;
create trigger ace_time_off_fill before insert or update on public.ace_time_off
  for each row execute function public.ace_time_off_fill();

revoke all on public.ace_time_off from anon;
grant select, insert, update, delete on public.ace_time_off to authenticated;

drop policy if exists "Read time off" on public.ace_time_off;
create policy "Read time off" on public.ace_time_off for select to authenticated
  using (public.ace_is_supervisor() or (user_id = auth.uid() and public.ace_is_staff()));

drop policy if exists "Request time off" on public.ace_time_off;
create policy "Request time off" on public.ace_time_off for insert to authenticated
  with check (user_id = auth.uid() and public.ace_is_staff());

drop policy if exists "Decide or cancel time off" on public.ace_time_off;
create policy "Decide or cancel time off" on public.ace_time_off for update to authenticated
  using (public.ace_is_supervisor() or (user_id = auth.uid() and status = 'pending' and public.ace_is_staff()))
  with check (public.ace_is_supervisor() or (user_id = auth.uid() and status in ('pending', 'cancelled')));

drop policy if exists "Supervisors delete time off" on public.ace_time_off;
create policy "Supervisors delete time off" on public.ace_time_off for delete to authenticated
  using (public.ace_is_supervisor());
