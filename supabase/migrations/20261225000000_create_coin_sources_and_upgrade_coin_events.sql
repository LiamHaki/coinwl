create table if not exists public.coin_sources (
  symbol text primary key,
  x_handles text[] not null default '{}',
  blog_urls text[] not null default '{}',
  website_url text not null default '',
  github_url text not null default '',
  docs_url text not null default '',
  tokenomist_slug text not null default '',
  extra_links jsonb not null default '{}'::jsonb,
  timeline_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint coin_sources_symbol_uppercase check (symbol = upper(symbol))
);

alter table public.coin_sources enable row level security;

grant select on public.coin_sources to anon, authenticated;
grant insert, update, delete on public.coin_sources to authenticated;
grant all on public.coin_sources to service_role;

drop policy if exists "Anyone can view coin sources" on public.coin_sources;
create policy "Anyone can view coin sources"
  on public.coin_sources for select
  to anon, authenticated
  using (true);

drop policy if exists "Only the owner can insert coin sources" on public.coin_sources;
create policy "Only the owner can insert coin sources"
  on public.coin_sources for insert
  to authenticated
  with check (public.is_watchlist_owner());

drop policy if exists "Only the owner can update coin sources" on public.coin_sources;
create policy "Only the owner can update coin sources"
  on public.coin_sources for update
  to authenticated
  using (public.is_watchlist_owner())
  with check (public.is_watchlist_owner());

drop policy if exists "Only the owner can delete coin sources" on public.coin_sources;
create policy "Only the owner can delete coin sources"
  on public.coin_sources for delete
  to authenticated
  using (public.is_watchlist_owner());

alter table public.coin_events
  add column if not exists source_channel text not null default 'tree_news';

alter table public.coin_events
  add column if not exists source_label text not null default '';

alter table public.coin_events
  drop constraint if exists coin_events_type_check;

alter table public.coin_events
  add constraint coin_events_type_check
    check (type in (
      'product', 'partnership', 'tokenomics', 'exchange', 'funding', 'security', 'ecosystem', 'other',
      'team_news', 'social_hype', 'protocol', 'listing', 'macro'
    ));

alter table public.coin_events
  drop constraint if exists coin_events_source_check;

alter table public.coin_events
  add constraint coin_events_source_check
    check (source in ('gemini', 'ai_sync', 'import', 'manual'));

alter table public.coin_events
  drop constraint if exists coin_events_source_channel_check;

alter table public.coin_events
  add constraint coin_events_source_channel_check
    check (source_channel in ('x', 'blog', 'github', 'news', 'tree_news', 'manual'));

create unique index if not exists coin_events_symbol_url_unique_idx
  on public.coin_events (symbol, url)
  where url <> '';
