-- Aggie Dash leaderboard: one row per finished run. Staff can add their own runs and see the top scores.

create table if not exists public.ace_game_scores (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  player text not null default '',
  level int not null check (level between 1 and 20),
  score int not null check (score between 0 and 20000),
  coins int not null default 0 check (coins between 0 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists ace_game_scores_level_score on public.ace_game_scores (level, score desc);

alter table public.ace_game_scores enable row level security;

-- Staff may only add runs for themselves. Nobody reads the table directly: the leaderboard function does.
drop policy if exists "staff add own game scores" on public.ace_game_scores;
create policy "staff add own game scores" on public.ace_game_scores
  for insert to authenticated
  with check (user_id = auth.uid() and public.ace_is_staff());

-- Fill in who played on the server, so a name can't be faked: "First L." from the staff list,
-- or the first part of their email if no name is on file.
create or replace function public.ace_game_score_fill()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  n text;
  parts text[];
begin
  new.user_id := auth.uid();
  new.created_at := now();
  select trim(st.name) into n from public.ace_staff st where st.user_id = auth.uid();
  if coalesce(n, '') = '' then
    select initcap(split_part(split_part(coalesce(u.email, ''), '@', 1), '.', 1)) into n from auth.users u where u.id = auth.uid();
  else
    parts := regexp_split_to_array(n, '\s+');
    n := parts[1] || case when array_length(parts, 1) > 1 then ' ' || left(parts[array_length(parts, 1)], 1) || '.' else '' end;
  end if;
  new.player := coalesce(nullif(n, ''), 'Aggie');
  return new;
end $$;

drop trigger if exists ace_game_score_fill on public.ace_game_scores;
create trigger ace_game_score_fill before insert on public.ace_game_scores
  for each row execute function public.ace_game_score_fill();

-- Top 10 for a level (each person's best run), plus your own place if you're not in the top 10.
create or replace function public.ace_game_leaderboard(p_level int)
returns table (place int, player text, score int, coins int, played_at timestamptz, is_me boolean)
language sql stable security definer set search_path = public as $$
  with best as (
    select distinct on (g.user_id) g.user_id, g.player, g.score, g.coins, g.created_at
    from public.ace_game_scores g
    where g.level = p_level
    order by g.user_id, g.score desc, g.created_at
  ), ranked as (
    select b.*, rank() over (order by b.score desc, b.created_at) as place from best b
  )
  select r.place::int, r.player, r.score, r.coins, r.created_at, r.user_id = auth.uid()
  from ranked r
  where public.ace_is_staff() and (r.place <= 10 or r.user_id = auth.uid())
  order by r.place;
$$;

revoke all on function public.ace_game_score_fill() from public, anon, authenticated;
revoke all on function public.ace_game_leaderboard(int) from public, anon;
grant execute on function public.ace_game_leaderboard(int) to authenticated;
grant insert on public.ace_game_scores to authenticated;
