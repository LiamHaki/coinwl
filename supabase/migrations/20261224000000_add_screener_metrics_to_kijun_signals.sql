alter table public.market_kijun_signals
  add column if not exists rs_btc_14d double precision,
  add column if not exists dist_kijun_pct double precision,
  add column if not exists atr_ratio_14_60 double precision,
  add column if not exists range_30d_pct double precision,
  add column if not exists pos_60d_pct double precision,
  add column if not exists cmf_14 double precision;
