create table public.watchlists (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  position integer not null default 0,
  created_at timestamptz not null default now()
);

create table public.watchlist_coins (
  watchlist_id uuid not null references public.watchlists(id) on delete cascade,
  symbol text not null,
  name text not null,
  binance_symbol text not null,
  market_cap_rank integer,
  position integer not null,
  created_at timestamptz not null default now(),
  primary key (watchlist_id, symbol),
  unique (watchlist_id, binance_symbol),
  constraint watchlist_coins_symbol_uppercase check (symbol = upper(symbol)),
  constraint watchlist_coins_binance_symbol_uppercase check (binance_symbol = upper(binance_symbol))
);

do $$
declare
  default_watchlist_id uuid;
begin
  insert into public.watchlists (name, position)
  values ('Danh sách mặc định', 1)
  returning id into default_watchlist_id;

  insert into public.watchlist_coins (watchlist_id, symbol, name, binance_symbol, market_cap_rank, position)
  select
    default_watchlist_id,
    symbol,
    name,
    binance_symbol,
    market_cap_rank,
    position
  from public.watchlist;
end;
$$;

alter table public.watchlists enable row level security;
alter table public.watchlist_coins enable row level security;

grant select on public.watchlists, public.watchlist_coins to anon, authenticated;
grant insert, update, delete on public.watchlists, public.watchlist_coins to authenticated;

create policy "Anyone can view public watchlists"
  on public.watchlists for select
  to anon, authenticated
  using (true);

create policy "Only the owner can create watchlists"
  on public.watchlists for insert
  to authenticated
  with check (public.is_watchlist_owner());

create policy "Only the owner can edit watchlists"
  on public.watchlists for update
  to authenticated
  using (public.is_watchlist_owner())
  with check (public.is_watchlist_owner());

create policy "Only the owner can delete watchlists"
  on public.watchlists for delete
  to authenticated
  using (public.is_watchlist_owner());

create policy "Anyone can view coins in public watchlists"
  on public.watchlist_coins for select
  to anon, authenticated
  using (true);

create policy "Only the owner can add watchlist coins"
  on public.watchlist_coins for insert
  to authenticated
  with check (public.is_watchlist_owner());

create policy "Only the owner can edit watchlist coins"
  on public.watchlist_coins for update
  to authenticated
  using (public.is_watchlist_owner())
  with check (public.is_watchlist_owner());

create policy "Only the owner can remove watchlist coins"
  on public.watchlist_coins for delete
  to authenticated
  using (public.is_watchlist_owner());
