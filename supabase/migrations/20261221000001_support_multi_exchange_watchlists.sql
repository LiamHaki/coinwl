alter table public.watchlists
  add column market_type text not null default 'binance-spot'
  check (market_type in ('binance-spot', 'multi-exchange'));

alter table public.watchlist_coins
  rename column binance_symbol to instrument;

alter table public.watchlist_coins
  rename constraint watchlist_coins_watchlist_id_binance_symbol_key
  to watchlist_coins_watchlist_id_instrument_key;

alter table public.watchlist_coins
  rename constraint watchlist_coins_binance_symbol_uppercase
  to watchlist_coins_instrument_uppercase;

alter table public.watchlist_coins
  add column provider text not null default 'binance-spot'
    check (provider in ('binance-spot', 'binance-futures', 'okx', 'coinbase', 'hyperliquid')),
  add column exchange text not null default 'Binance Spot';

do $$
declare
  multi_exchange_watchlist_id uuid;
begin
  insert into public.watchlists (name, position, market_type)
  values ('Watchlist đa sàn', 1, 'multi-exchange')
  returning id into multi_exchange_watchlist_id;

  insert into public.watchlist_coins (
    watchlist_id, symbol, name, instrument, provider, exchange, market_cap_rank, position
  ) values
    (multi_exchange_watchlist_id, 'NMR', 'Numeraire', 'NMRUSDT', 'binance-futures', 'Binance Perpetual', null, 1),
    (multi_exchange_watchlist_id, 'LIT', 'LIT', 'LIT-USDT', 'okx', 'OKX Spot', null, 2),
    (multi_exchange_watchlist_id, 'ENA', 'Ethena', 'ENAUSDT', 'binance-spot', 'Binance Spot', null, 3),
    (multi_exchange_watchlist_id, 'TAO', 'Bittensor', 'TAOUSDT', 'binance-spot', 'Binance Spot', null, 4),
    (multi_exchange_watchlist_id, 'VVV', 'Venice Token', 'VVV-USD', 'coinbase', 'Coinbase Spot', null, 5),
    (multi_exchange_watchlist_id, 'GRAM', 'Gram', 'GRAMUSDT', 'binance-spot', 'Binance Spot', null, 6),
    (multi_exchange_watchlist_id, 'XTEN', 'XTEN', 'XTEN-USD', 'hyperliquid', 'Hyperliquid Perpetual', null, 7),
    (multi_exchange_watchlist_id, 'USELESS', 'Useless', 'USELESSUSDT', 'binance-futures', 'Binance Perpetual', null, 8);
end;
$$;
