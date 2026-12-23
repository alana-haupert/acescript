-- Shift reports: leads record who came to a shift (on time, late or no-show) and leave notes for supervisors.
-- Leads (and supervisors) send reports; leads see and update their own; supervisors see all and mark them read.

create table if not exists public.ace_shift_reports (
  id uuid primary key default gen_random_uuid(),
  shift_date date not null,
  shift_key text not null,                       -- which shift, e.g. "Afternoon|3:00 - 5:00pm" or "other"
  shift_label text not null default '',          -- shown to people, e.g. "Afternoon · 3:00 - 5:00pm"
  lead_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lead_name text not null default '',            -- filled in from ace_staff by the trigger below
  attendance jsonb not null default '[]'::jsonb, -- [{ name, status: present|late|absent, minutes, note }]
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null,
  unique (shift_date, shift_key, lead_id)
);
create index if not exists ace_shift_reports_date on public.ace_shift_reports (shift_date desc);

alter table public.ace_shift_reports enable row level security;

-- The lead's name comes from the staff list, not from the page. When a lead changes a report it
-- becomes unread again; only supervisors can mark reports read.
create or replace function public.ace_shift_report_fill()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.lead_name := coalesce(
    nullif((select st.name from public.ace_staff st where st.user_id = new.lead_id), ''),
    (select u.email from auth.users u where u.id = new.lead_id), '');
  if not public.ace_is_supervisor() then
    new.reviewed_at := null;
    new.reviewed_by := null;
  end if;
  return new;
end;
$$;
revoke all on function public.ace_shift_report_fill() from public, anon, authenticated;

drop trigger if exists ace_shift_report_fill on public.ace_shift_reports;
create trigger ace_shift_report_fill before insert or update on public.ace_shift_reports
  for each row execute function public.ace_shift_report_fill();

revoke all on public.ace_shift_reports from anon;
grant select, insert, update, delete on public.ace_shift_reports to authenticated;

drop policy if exists "Read shift reports" on public.ace_shift_reports;
create policy "Read shift reports" on public.ace_shift_reports for select to authenticated
  using (public.ace_is_supervisor() or (lead_id = auth.uid() and public.ace_role() = 'lead'));

drop policy if exists "Leads send shift reports" on public.ace_shift_reports;
create policy "Leads send shift reports" on public.ace_shift_reports for insert to authenticated
  with check (lead_id = auth.uid() and public.ace_role() in ('lead', 'supervisor'));

drop policy if exists "Change shift reports" on public.ace_shift_reports;
create policy "Change shift reports" on public.ace_shift_reports for update to authenticated
  using (public.ace_is_supervisor() or (lead_id = auth.uid() and public.ace_role() = 'lead'))
  with check (public.ace_is_supervisor() or (lead_id = auth.uid() and public.ace_role() = 'lead'));

drop policy if exists "Supervisors delete shift reports" on public.ace_shift_reports;
create policy "Supervisors delete shift reports" on public.ace_shift_reports for delete to authenticated
  using (public.ace_is_supervisor());
