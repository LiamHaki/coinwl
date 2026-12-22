create table if not exists public.coin_events (
  id text primary key,
  symbol text not null,
  timestamp bigint not null,
  date_only boolean not null default false,
  title text not null,
  content text not null default '',
  url text not null default '',
  type text not null default 'other'
    check (type in ('team_news', 'social_hype', 'protocol', 'listing', 'tokenomics', 'macro', 'other')),
  sentiment text not null default 'neutral'
    check (sentiment in ('bullish', 'bearish', 'neutral')),
  source text not null default 'manual'
    check (source in ('gemini', 'import', 'manual')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint coin_events_symbol_uppercase check (symbol = upper(symbol))
);

create index if not exists coin_events_symbol_timestamp_idx
  on public.coin_events (symbol, timestamp desc);

alter table public.coin_events enable row level security;

grant select on public.coin_events to anon, authenticated;
grant insert, update, delete on public.coin_events to authenticated;
grant all on public.coin_events to service_role;

create policy "Anyone can view project timeline events"
  on public.coin_events for select
  to anon, authenticated
  using (true);

create policy "Only the owner can insert project timeline events"
  on public.coin_events for insert
  to authenticated
  with check (public.is_watchlist_owner());

create policy "Only the owner can update project timeline events"
  on public.coin_events for update
  to authenticated
  using (public.is_watchlist_owner())
  with check (public.is_watchlist_owner());

create policy "Only the owner can delete project timeline events"
  on public.coin_events for delete
  to authenticated
  using (public.is_watchlist_owner());
