-- Schedule attendance marks (Here / Late / Called off / No-show / Time off) for leads and supervisors.
-- Leads can't read other leads' reports directly, so this returns only what the schedule needs:
-- names, statuses and minutes late. Call-off reasons are included for supervisors only.
create or replace function public.ace_schedule_marks(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  sup boolean := public.ace_is_supervisor();
begin
  if not (sup or public.ace_role() = 'lead') then
    raise exception 'Only leads and supervisors can see attendance marks' using errcode = '42501';
  end if;
  if p_to < p_from or p_to - p_from > 13 then
    raise exception 'Pick a range of up to two weeks' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'reports', coalesce((
      select jsonb_agg(jsonb_build_object(
        'shift_date', r.shift_date,
        'shift_key', r.shift_key,
        'attendance', coalesce((
          select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
            'name', a->>'name',
            'status', a->>'status',
            'minutes', a->'minutes',
            'contacted', a->>'contacted',
            'note', case when sup then a->>'note' end)))
          from jsonb_array_elements(case when jsonb_typeof(r.attendance) = 'array' then r.attendance else '[]'::jsonb end) a
        ), '[]'::jsonb)))
      from public.ace_shift_reports r
      where r.shift_date between p_from and p_to
    ), '[]'::jsonb),
    'off', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', coalesce(s.name, ''),
        'start_date', t.start_date,
        'end_date', t.end_date,
        'shift', t.shift))
      from public.ace_time_off t
      left join public.ace_staff s on s.user_id = t.user_id
      where t.status = 'approved' and t.start_date <= p_to and t.end_date >= p_from
    ), '[]'::jsonb),
    'names', coalesce((
      select jsonb_agg(trim(s.name)) from public.ace_staff s where coalesce(trim(s.name), '') <> ''
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.ace_schedule_marks(date, date) from public, anon;
grant execute on function public.ace_schedule_marks(date, date) to authenticated;
