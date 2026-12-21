create table public.kijun_scan_runs (
  id uuid primary key default gen_random_uuid(),
  candle_close_at timestamptz not null unique,
  status text not null check (status in ('running', 'completed', 'partial', 'failed')),
  expected_count integer not null default 0 check (expected_count >= 0),
  success_count integer not null default 0 check (success_count >= 0),
  unavailable_count integer not null default 0 check (unavailable_count >= 0),
  error_code text,
  started_at timestamptz not null default now(),
  completed_at timestamptz
);

create table public.market_kijun_signals (
  run_id uuid not null references public.kijun_scan_runs(id) on delete cascade,
  provider text not null
    check (provider in ('binance-spot', 'binance-futures', 'okx', 'coinbase', 'hyperliquid')),
  instrument text not null,
  status text not null check (status in ('yes', 'no', 'unavailable')),
  kijun_value numeric,
  candle_open numeric,
  candle_low numeric,
  candle_close numeric,
  error_code text,
  primary key (run_id, provider, instrument)
);

create index market_kijun_signals_provider_instrument_idx
  on public.market_kijun_signals (provider, instrument);

alter table public.kijun_scan_runs enable row level security;
alter table public.market_kijun_signals enable row level security;

grant select on public.kijun_scan_runs, public.market_kijun_signals to anon, authenticated;
grant all on public.kijun_scan_runs, public.market_kijun_signals to service_role;

create policy "Anyone can view Kijun scan runs"
  on public.kijun_scan_runs for select
  to anon, authenticated
  using (true);

create policy "Anyone can view Kijun signal snapshots"
  on public.market_kijun_signals for select
  to anon, authenticated
  using (true);
