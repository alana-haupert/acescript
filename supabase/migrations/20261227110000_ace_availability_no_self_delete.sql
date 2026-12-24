-- Callers and leads no longer delete their own availability; they edit it instead (only supervisors can delete).
drop policy if exists "Delete own availability" on public.ace_availability;
