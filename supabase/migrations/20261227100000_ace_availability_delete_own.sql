-- Callers and leads can delete their own availability. The record keeps a "deleted" entry,
-- so supervisors can still see what happened.

drop policy if exists "Delete own availability" on public.ace_availability;
create policy "Delete own availability" on public.ace_availability for delete to authenticated
  using (user_id = auth.uid() and public.ace_is_staff());

alter table public.ace_availability_log add column if not exists deleted boolean not null default false;

create or replace function public.ace_availability_record() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    begin
      insert into public.ace_availability_log (user_id, slots, notes, deleted) values (old.user_id, '{}', '', true);
    exception when foreign_key_violation then
      null;   -- the account itself is being removed: nothing to record
    end;
    return old;
  end if;
  insert into public.ace_availability_log (user_id, slots, notes) values (new.user_id, new.slots, new.notes);
  return new;
end;
$$;
drop trigger if exists ace_availability_record on public.ace_availability;
create trigger ace_availability_record after insert or update or delete on public.ace_availability
  for each row execute function public.ace_availability_record();
