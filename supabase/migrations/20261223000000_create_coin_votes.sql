create table if not exists public.coin_votes (
  market_key text primary key,
  symbol text not null,
  name text not null,
  provider text not null,
  instrument text not null,
  exchange text not null,
  likes integer not null default 0 check (likes >= 0),
  dislikes integer not null default 0 check (dislikes >= 0),
  updated_at timestamptz not null default now()
);

create index if not exists coin_votes_score_idx
  on public.coin_votes ((likes - dislikes) desc, likes desc, updated_at desc);

alter table public.coin_votes enable row level security;

grant select on public.coin_votes to anon, authenticated;
grant insert, update, delete on public.coin_votes to authenticated;
grant all on public.coin_votes to service_role;

create policy "Anyone can view coin votes"
  on public.coin_votes for select
  to anon, authenticated
  using (true);

create policy "Only the owner can insert coin votes"
  on public.coin_votes for insert
  to authenticated
  with check (public.is_watchlist_owner());

create policy "Only the owner can update coin votes"
  on public.coin_votes for update
  to authenticated
  using (public.is_watchlist_owner())
  with check (public.is_watchlist_owner());

create policy "Only the owner can delete coin votes"
  on public.coin_votes for delete
  to authenticated
  using (public.is_watchlist_owner());
