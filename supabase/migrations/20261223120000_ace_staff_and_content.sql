-- ACE portal: staff sign-in with roles, and shared site content (schedule, campaign info, announcement).
-- Run once in the Supabase SQL editor (or `supabase db push`). Safe to run again.
--
-- Roles:  caller, lead  -> can view the whole site
--         supervisor    -> can also edit scripts, schedule, campaign info, announcement, and manage people
-- Founding supervisors (always supervisors): alana.haupert@usu.edu, jonathan.young@usu.edu
-- Anyone already in the old public.supervisors table stays a supervisor.

/* ---------- Tables ---------- */
create table if not exists public.ace_staff (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  name text not null default '',
  role text not null check (role in ('caller', 'lead', 'supervisor')),
  must_change_password boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.ace_content (
  key text primary key check (key in ('schedule', 'campaigns', 'announcement')),
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.ace_staff enable row level security;
alter table public.ace_content enable row level security;

/* ---------- Role helpers ---------- */
-- Founders are recognised by their confirmed sign-in email.
create or replace function public.ace_founder()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.users u
    where u.id = auth.uid()
      and u.email_confirmed_at is not null
      and lower(u.email) in ('alana.haupert@usu.edu', 'jonathan.young@usu.edu'));
$$;

create or replace function public.ace_role()
returns text language sql stable security definer set search_path = '' as $$
  select case
    when auth.uid() is null then null
    when public.ace_founder() then 'supervisor'
    when exists (select 1 from public.supervisors s where s.user_id = auth.uid()) then 'supervisor'
    else (select st.role from public.ace_staff st where st.user_id = auth.uid())
  end;
$$;

create or replace function public.ace_is_staff()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.ace_role() is not null;
$$;

create or replace function public.ace_is_supervisor()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(public.ace_role() = 'supervisor', false);
$$;

-- What the page needs to know about the signed-in person.
create or replace function public.ace_me()
returns json language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'role', public.ace_role(),
    'name', coalesce((select st.name from public.ace_staff st where st.user_id = auth.uid()), ''),
    'must_change_password', coalesce((select st.must_change_password from public.ace_staff st where st.user_id = auth.uid()), false));
$$;

-- Called after someone replaces their temporary password.
create or replace function public.ace_password_changed()
returns void language sql volatile security definer set search_path = '' as $$
  update public.ace_staff set must_change_password = false where user_id = auth.uid();
$$;

revoke all on function public.ace_founder(), public.ace_role(), public.ace_is_staff(), public.ace_is_supervisor(),
  public.ace_me(), public.ace_password_changed() from public, anon;
grant execute on function public.ace_founder(), public.ace_role(), public.ace_is_staff(), public.ace_is_supervisor(),
  public.ace_me(), public.ace_password_changed() to authenticated;

/* ---------- ace_staff: supervisors see and edit everyone; people see their own row ----------
   Adding, resetting and removing people goes through the staff-admin Edge Function. */
grant select, update on public.ace_staff to authenticated;
drop policy if exists "Staff read" on public.ace_staff;
create policy "Staff read" on public.ace_staff for select to authenticated
  using (user_id = auth.uid() or public.ace_is_supervisor());
drop policy if exists "Supervisors update staff" on public.ace_staff;
create policy "Supervisors update staff" on public.ace_staff for update to authenticated
  using (public.ace_is_supervisor()) with check (public.ace_is_supervisor());

/* ---------- ace_content: staff read, supervisors write ---------- */
grant select, insert, update on public.ace_content to authenticated;
drop policy if exists "Staff read content" on public.ace_content;
create policy "Staff read content" on public.ace_content for select to authenticated using (public.ace_is_staff());
drop policy if exists "Supervisors add content" on public.ace_content;
create policy "Supervisors add content" on public.ace_content for insert to authenticated with check (public.ace_is_supervisor());
drop policy if exists "Supervisors change content" on public.ace_content;
create policy "Supervisors change content" on public.ace_content for update to authenticated
  using (public.ace_is_supervisor()) with check (public.ace_is_supervisor());

/* ---------- campaign_library (call scripts): no longer public ----------
   Replaces whatever policies it had: signed-in staff read, supervisors write. */
do $$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'campaign_library' loop
    execute format('drop policy %I on public.campaign_library', p.policyname);
  end loop;
end $$;
alter table public.campaign_library enable row level security;
revoke all on public.campaign_library from anon;
grant select, insert, update on public.campaign_library to authenticated;
create policy "Staff read scripts" on public.campaign_library for select to authenticated using (public.ace_is_staff());
create policy "Supervisors add scripts" on public.campaign_library for insert to authenticated with check (public.ace_is_supervisor());
create policy "Supervisors change scripts" on public.campaign_library for update to authenticated
  using (public.ace_is_supervisor()) with check (public.ace_is_supervisor());

/* ---------- Starting content ---------- */
insert into public.ace_content (key, data) values
('announcement', '{"text": ""}'::jsonb),
('campaigns', '{"campaigns": [
  {"id": "eoy", "name": "End of Year", "start": "", "end": "", "goalDollars": "", "goalDonors": "", "overview": "", "audience": "", "funds": []},
  {"id": "sehf", "name": "Student Emergency Hardship Fund", "start": "", "end": "", "goalDollars": "", "goalDonors": "", "overview": "", "audience": "", "funds": [{"name": "Student Emergency Hardship Fund", "points": ""}]}
]}'::jsonb),
('schedule', '{
  "title": "Spring schedule",
  "note": "Week of January 11 to 16",
  "days": [
    {"day": "Monday", "sessions": [
      {"label": "Afternoon", "time": "3:00 - 5:00pm", "lead": "Adelaide", "callers": ["Grace", "Tama", "Branson", "Mary (4:30-7:30)"]},
      {"label": "Evening", "time": "5:30 - 8:30pm", "lead": "", "callers": ["Grace", "Tama", "Mary (4:30-7:30)"]}]},
    {"day": "Tuesday", "sessions": [
      {"label": "Afternoon", "time": "3:00 - 5:00pm", "lead": "Jaclyn", "callers": ["Lydia", "Cooper", "Branson"]},
      {"label": "Evening", "time": "5:30 - 8:30pm", "lead": "Adelaide", "callers": ["Lydia", "Isabel", "Cooper", "Branson", "Jaclyn"]}]},
    {"day": "Wednesday", "sessions": [
      {"label": "Afternoon", "time": "3:00 - 5:00pm", "lead": "Adelaide", "callers": ["Grace", "Tama", "Cooper", "Mary (4:30-7:30)"]},
      {"label": "Evening", "time": "5:30 - 8:30pm", "lead": "", "callers": ["Isabel", "Cooper", "Branson", "Mary (4:30-7:30)"]}]},
    {"day": "Thursday", "sessions": [
      {"label": "Afternoon", "time": "3:00 - 5:00pm", "lead": "Jaclyn", "callers": ["Lydia", "Branson"]},
      {"label": "Evening", "time": "5:30 - 8:30pm", "lead": "Mary", "callers": ["Lydia", "Adelaide", "Jaclyn"]}]},
    {"day": "Friday", "sessions": [
      {"label": "Afternoon", "time": "", "lead": "", "callers": ["Katie Merdes"]},
      {"label": "Shift", "time": "2:30 - 5:30pm", "lead": "Mary", "callers": ["Grace", "Lydia", "Tama", "Adelaide", "Branson"]}]},
    {"day": "Saturday", "sessions": [
      {"label": "Morning", "time": "9:00am - 12:00pm", "lead": "Jaclyn", "callers": ["Lydia", "Isabel", "Cooper"]}]},
    {"day": "Sunday", "sessions": []}
  ]
}'::jsonb)
on conflict (key) do nothing;
