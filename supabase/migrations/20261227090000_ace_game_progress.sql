-- Aggie Dash: remember how far each person has got, on any computer.
-- A run saved at the end of a level is marked completed; a player can play every level up to
-- the one after the last level they completed (and any level they have already played).

alter table public.ace_game_scores add column if not exists completed boolean not null default false;

create or replace function public.ace_game_my_top()
returns int language sql stable security definer set search_path = public as $$
  select coalesce(max(case when completed then level + 1 else level end), 1)::int
  from public.ace_game_scores
  where user_id = auth.uid();
$$;

revoke all on function public.ace_game_my_top() from public, anon;
grant execute on function public.ace_game_my_top() to authenticated;
