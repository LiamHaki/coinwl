create table public.watchlist (
  symbol text primary key,
  name text not null,
  binance_symbol text not null unique,
  market_cap_rank integer,
  position integer not null,
  created_at timestamptz not null default now(),
  constraint watchlist_symbol_uppercase check (symbol = upper(symbol)),
  constraint watchlist_binance_symbol_uppercase check (binance_symbol = upper(binance_symbol))
);

create table public.watchlist_settings (
  id smallint primary key check (id = 1),
  owner_id uuid
);

insert into public.watchlist_settings (id, owner_id) values (1, null);

alter table public.watchlist enable row level security;
alter table public.watchlist_settings enable row level security;

grant select on public.watchlist to anon, authenticated;
grant insert, update, delete on public.watchlist to authenticated;
revoke all on public.watchlist_settings from anon, authenticated;

create or replace function public.is_watchlist_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    auth.uid() = (
      select owner_id
      from public.watchlist_settings
      where id = 1
    ),
    false
  );
$$;

revoke all on function public.is_watchlist_owner() from public;
grant execute on function public.is_watchlist_owner() to authenticated;

create policy "Anyone can view the shared watchlist"
  on public.watchlist for select
  to anon, authenticated
  using (true);

create policy "Only the owner can add watchlist entries"
  on public.watchlist for insert
  to authenticated
  with check (public.is_watchlist_owner());

create policy "Only the owner can edit watchlist entries"
  on public.watchlist for update
  to authenticated
  using (public.is_watchlist_owner())
  with check (public.is_watchlist_owner());

create policy "Only the owner can remove watchlist entries"
  on public.watchlist for delete
  to authenticated
  using (public.is_watchlist_owner());

insert into public.watchlist (symbol, name, binance_symbol, market_cap_rank, position) values
  ('BTC', 'Bitcoin', 'BTCUSDT', 1, 1),
  ('ETH', 'Ethereum', 'ETHUSDT', 2, 2),
  ('USDC', 'USDC', 'USDCUSDT', 4, 3),
  ('BNB', 'BNB', 'BNBUSDT', 5, 4),
  ('XRP', 'XRP', 'XRPUSDT', 6, 5),
  ('SOL', 'Solana', 'SOLUSDT', 7, 6),
  ('TRX', 'TRON', 'TRXUSDT', 8, 7),
  ('HYPE', 'Hyperliquid', 'HYPEUSDT', 9, 8),
  ('ZEC', 'Zcash', 'ZECUSDT', 11, 9),
  ('DOGE', 'Dogecoin', 'DOGEUSDT', 13, 10),
  ('USDS', 'Usds', 'USDSUSDT', 14, 11),
  ('LINK', 'Chainlink', 'LINKUSDT', 17, 12),
  ('WBETH', 'Wrapped Beacon ETH', 'WBETHUSDT', 18, 13),
  ('WBTC', 'Wrapped Bitcoin', 'WBTCUSDT', 20, 14),
  ('ADA', 'Cardano', 'ADAUSDT', 21, 15),
  ('USDE', 'Ethena USDe', 'USDEUSDT', 23, 16),
  ('XLM', 'Stellar', 'XLMUSDT', 25, 17),
  ('BCH', 'Bitcoin Cash', 'BCHUSDT', 26, 18),
  ('LTC', 'Litecoin', 'LTCUSDT', 28, 19),
  ('NEAR', 'Near Protocol', 'NEARUSDT', 30, 20),
  ('RLUSD', 'Ripple USD', 'RLUSDUSDT', 32, 21),
  ('XAUT', 'Tether Gold', 'XAUTUSDT', 34, 22),
  ('UNI', 'Uniswap', 'UNIUSDT', 35, 23),
  ('AVAX', 'Avalanche', 'AVAXUSDT', 37, 24),
  ('SUI', 'Sui', 'SUIUSDT', 39, 25),
  ('GRAM', 'Gram (prev. Toncoin)', 'GRAMUSDT', 40, 26),
  ('HBAR', 'Hedera Hashgraph', 'HBARUSDT', 41, 27),
  ('TAO', 'BitTensor', 'TAOUSDT', 42, 28),
  ('USD1', 'USD1', 'USD1USDT', 43, 29),
  ('SHIB', 'Shiba Inu', 'SHIBUSDT', 44, 30),
  ('QNT', 'Quant', 'QNTUSDT', 46, 31),
  ('U', 'United Stables', 'UUSDT', 47, 32),
  ('ENA', 'Ethena', 'ENAUSDT', 49, 33),
  ('PEPE', 'Pepe', 'PEPEUSDT', 50, 34),
  ('PAXG', 'PAX Gold', 'PAXGUSDT', 53, 35),
  ('AAVE', 'Aave', 'AAVEUSDT', 57, 36),
  ('BFUSD', 'BFUSD', 'BFUSDUSDT', 59, 37),
  ('JST', 'JUST', 'JSTUSDT', 60, 38),
  ('MORPHO', 'Morpho', 'MORPHOUSDT', 62, 39),
  ('SKY', 'Sky', 'SKYUSDT', 64, 40),
  ('ONDO', 'Ondo', 'ONDOUSDT', 65, 41),
  ('DOT', 'Polkadot', 'DOTUSDT', 66, 42),
  ('PUMP', 'Pump.fun', 'PUMPUSDT', 67, 43),
  ('WLD', 'Worldcoin', 'WLDUSDT', 68, 44),
  ('ALGO', 'Algorand', 'ALGOUSDT', 69, 45),
  ('ICP', 'Internet Computer', 'ICPUSDT', 72, 46),
  ('ARB', 'Arbitrum', 'ARBUSDT', 74, 47),
  ('ETC', 'Ethereum Classic', 'ETCUSDT', 77, 48),
  ('ASTER', 'Aster', 'ASTERUSDT', 86, 49),
  ('JUP', 'Jupiter Exchange Token', 'JUPUSDT', 88, 50);
