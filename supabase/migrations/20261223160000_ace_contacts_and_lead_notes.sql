-- Contacts page for leads: the roster (stored as ace_content key 'contacts') and notes from leads to supervisors.
-- The roster holds personal phone numbers and emails, so only leads and supervisors can read it,
-- and it is never stored in this (public) repository: supervisors enter it on the site.

/* ---------- Roster: leads and supervisors only ---------- */
drop policy if exists "Staff read content" on public.ace_content;
create policy "Staff read content" on public.ace_content for select to authenticated
  using (public.ace_is_staff() and (key <> 'contacts' or public.ace_role() in ('lead', 'supervisor')));

/* ---------- Notes from leads ---------- */
create table if not exists public.ace_lead_notes (
  id uuid primary key default gen_random_uuid(),
  from_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  from_name text not null default '',            -- filled in from ace_staff by the trigger below
  body text not null check (length(btrim(body)) between 1 and 4000),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists ace_lead_notes_created on public.ace_lead_notes (created_at desc);

alter table public.ace_lead_notes enable row level security;

create or replace function public.ace_lead_note_fill()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.from_name := coalesce(
    nullif((select st.name from public.ace_staff st where st.user_id = new.from_id), ''),
    (select u.email from auth.users u where u.id = new.from_id), '');
  if not public.ace_is_supervisor() then new.read_at := null; end if;
  return new;
end;
$$;
revoke all on function public.ace_lead_note_fill() from public, anon, authenticated;

drop trigger if exists ace_lead_note_fill on public.ace_lead_notes;
create trigger ace_lead_note_fill before insert or update on public.ace_lead_notes
  for each row execute function public.ace_lead_note_fill();

revoke all on public.ace_lead_notes from anon;
grant select, insert, update, delete on public.ace_lead_notes to authenticated;

drop policy if exists "Read lead notes" on public.ace_lead_notes;
create policy "Read lead notes" on public.ace_lead_notes for select to authenticated
  using (public.ace_is_supervisor() or (from_id = auth.uid() and public.ace_role() = 'lead'));

drop policy if exists "Leads send notes" on public.ace_lead_notes;
create policy "Leads send notes" on public.ace_lead_notes for insert to authenticated
  with check (from_id = auth.uid() and public.ace_role() in ('lead', 'supervisor'));

drop policy if exists "Supervisors mark notes read" on public.ace_lead_notes;
create policy "Supervisors mark notes read" on public.ace_lead_notes for update to authenticated
  using (public.ace_is_supervisor()) with check (public.ace_is_supervisor());

drop policy if exists "Supervisors delete notes" on public.ace_lead_notes;
create policy "Supervisors delete notes" on public.ace_lead_notes for delete to authenticated
  using (public.ace_is_supervisor());
