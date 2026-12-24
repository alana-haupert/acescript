-- Callers can also leave notes for the supervisors (same table and page as the leads' notes).

drop policy if exists "Read lead notes" on public.ace_lead_notes;
create policy "Read lead notes" on public.ace_lead_notes for select to authenticated
  using (public.ace_is_supervisor() or (from_id = auth.uid() and public.ace_role() in ('caller', 'lead')));

drop policy if exists "Leads send notes" on public.ace_lead_notes;
create policy "Leads send notes" on public.ace_lead_notes for insert to authenticated
  with check (from_id = auth.uid() and public.ace_role() in ('caller', 'lead', 'supervisor'));
