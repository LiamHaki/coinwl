alter table public.market_kijun_signals
  add column if not exists volume_change_24h numeric;
