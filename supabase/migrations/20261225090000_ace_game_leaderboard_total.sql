-- Aggie Dash: one leaderboard for the whole game. A player's total is their best score on each level, added up.

drop function if exists public.ace_game_leaderboard(int);

create or replace function public.ace_game_leaderboard()
returns table (place int, player text, total int, levels int, coins int, is_me boolean)
language sql stable security definer set search_path = public as $$
  with best as (          -- each person's best run on each level
    select distinct on (g.user_id, g.level) g.user_id, g.level, g.score, g.coins, g.created_at
    from public.ace_game_scores g
    order by g.user_id, g.level, g.score desc, g.created_at
  ), names as (           -- the name on their most recent run
    select distinct on (g.user_id) g.user_id, g.player
    from public.ace_game_scores g
    order by g.user_id, g.created_at desc
  ), totals as (
    select b.user_id, sum(b.score)::int as total, count(*)::int as levels, sum(b.coins)::int as coins, max(b.created_at) as last_at
    from best b group by b.user_id
  ), ranked as (
    select t.*, n.player, rank() over (order by t.total desc, t.last_at) as place
    from totals t join names n using (user_id)
  )
  select r.place::int, r.player, r.total, r.levels, r.coins, r.user_id = auth.uid()
  from ranked r
  where public.ace_is_staff() and (r.place <= 10 or r.user_id = auth.uid())
  order by r.place;
$$;

revoke all on function public.ace_game_leaderboard() from public, anon;
grant execute on function public.ace_game_leaderboard() to authenticated;
