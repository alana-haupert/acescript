-- Availability changes need a supervisor's approval, like time off.
-- Callers and leads send a request (a row in ace_availability_log with status 'pending'). Their
-- approved availability (ace_availability) stays in effect until a supervisor approves the change.

alter table public.ace_availability_log add column if not exists status text not null default 'approved';
alter table public.ace_availability_log alter column status set default 'pending';
alter table public.ace_availability_log drop constraint if exists ace_availability_log_status_check;
alter table public.ace_availability_log add constraint ace_availability_log_status_check
  check (status in ('pending', 'approved', 'denied', 'replaced', 'cancelled'));
alter table public.ace_availability_log add column if not exists reply text not null default '';
alter table public.ace_availability_log drop constraint if exists ace_availability_log_reply_check;
alter table public.ace_availability_log add constraint ace_availability_log_reply_check check (char_length(reply) <= 500);
alter table public.ace_availability_log add column if not exists decided_at timestamptz;
alter table public.ace_availability_log add column if not exists decided_by uuid references auth.users (id) on delete set null;
alter table public.ace_availability_log drop constraint if exists ace_availability_log_size_check;
alter table public.ace_availability_log add constraint ace_availability_log_size_check
  check (cardinality(slots) <= 50 and char_length(notes) <= 2000);
create index if not exists ace_availability_log_pending on public.ace_availability_log (status) where status = 'pending';

-- Approval now writes the record, so saving ace_availability no longer copies itself there.
drop trigger if exists ace_availability_record on public.ace_availability;

-- Callers and leads no longer change their approved availability directly.
drop policy if exists "Add own availability" on public.ace_availability;
drop policy if exists "Change own availability" on public.ace_availability;

-- They send requests for themselves, as new pending rows only.
drop policy if exists "Send own availability request" on public.ace_availability_log;
create policy "Send own availability request" on public.ace_availability_log for insert to authenticated
  with check (user_id = auth.uid() and public.ace_is_staff() and status = 'pending' and not deleted
              and reply = '' and decided_at is null and decided_by is null);
grant insert on public.ace_availability_log to authenticated;

-- The server sets the time, and a new request replaces one still waiting.
create or replace function public.ace_availability_request() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.created_at := now();
  if new.status = 'pending' then
    update public.ace_availability_log set status = 'replaced'
      where user_id = new.user_id and status = 'pending';
  end if;
  return new;
end;
$$;
drop trigger if exists ace_availability_request on public.ace_availability_log;
create trigger ace_availability_request before insert on public.ace_availability_log
  for each row execute function public.ace_availability_request();

-- Cancel your own request while it is still waiting.
create or replace function public.ace_availability_cancel(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.ace_availability_log set status = 'cancelled'
    where id = p_id and user_id = auth.uid() and status = 'pending';
  if not found then raise exception 'No waiting request to cancel' using errcode = 'P0002'; end if;
end;
$$;

-- Supervisors approve (which makes it the person's availability) or don't approve, with an optional note.
create or replace function public.ace_availability_decide(p_id uuid, p_approve boolean, p_reply text default '')
returns void language plpgsql security definer set search_path = public as $$
declare r public.ace_availability_log;
begin
  if not public.ace_is_supervisor() then raise exception 'Only supervisors can approve availability' using errcode = '42501'; end if;
  update public.ace_availability_log
    set status = case when p_approve then 'approved' else 'denied' end,
        reply = left(coalesce(p_reply, ''), 500), decided_at = now(), decided_by = auth.uid()
    where id = p_id and status = 'pending'
    returning * into r;
  if not found then raise exception 'That request is no longer waiting' using errcode = 'P0002'; end if;
  if p_approve then
    insert into public.ace_availability (user_id, slots, notes) values (r.user_id, r.slots, r.notes)
      on conflict (user_id) do update set slots = excluded.slots, notes = excluded.notes;
  end if;
end;
$$;

revoke all on function public.ace_availability_cancel(uuid) from public, anon;
revoke all on function public.ace_availability_decide(uuid, boolean, text) from public, anon;
grant execute on function public.ace_availability_cancel(uuid) to authenticated;
grant execute on function public.ace_availability_decide(uuid, boolean, text) to authenticated;
