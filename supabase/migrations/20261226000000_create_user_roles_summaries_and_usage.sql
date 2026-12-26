-- User roles & permissions (owner / member), persistent public AI summaries,
-- and server-enforced AI usage quotas.

create table if not exists public.user_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null default '',
  display_name text not null default '',
  role text not null default 'member'
    check (role in ('owner', 'member')),
  tier text not null default 'free'
    check (tier in ('free', 'pro')),
  status text not null default 'active'
    check (status in ('active', 'suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.user_profiles enable row level security;

grant select, insert, update, delete on public.user_profiles to authenticated;
grant all on public.user_profiles to service_role;

drop policy if exists "Users can view own profile or owner can view all" on public.user_profiles;
create policy "Users can view own profile or owner can view all"
  on public.user_profiles for select
  to authenticated
  using ((select auth.uid()) = id or public.is_watchlist_owner());

drop policy if exists "Only owner can insert user profiles" on public.user_profiles;
create policy "Only owner can insert user profiles"
  on public.user_profiles for insert
  to authenticated
  with check (public.is_watchlist_owner());

drop policy if exists "Only owner can update user profiles" on public.user_profiles;
create policy "Only owner can update user profiles"
  on public.user_profiles for update
  to authenticated
  using (public.is_watchlist_owner())
  with check (public.is_watchlist_owner());

drop policy if exists "Only owner can delete user profiles" on public.user_profiles;
create policy "Only owner can delete user profiles"
  on public.user_profiles for delete
  to authenticated
  using (public.is_watchlist_owner());

-- Backfill existing auth users into user_profiles
insert into public.user_profiles (id, email, display_name, role, tier, status)
select
  u.id,
  coalesce(u.email, ''),
  coalesce(nullif(u.raw_user_meta_data->>'display_name', ''), split_part(coalesce(u.email, ''), '@', 1), ''),
  case
    when u.id = (select owner_id from public.watchlist_settings where id = 1) then 'owner'
    else 'member'
  end,
  case
    when u.id = (select owner_id from public.watchlist_settings where id = 1) then 'pro'
    else 'free'
  end,
  'active'
from auth.users u
on conflict (id) do nothing;

-- Ensure the configured owner row always keeps role = 'owner'
update public.user_profiles
set role = 'owner', updated_at = now()
where id = (select owner_id from public.watchlist_settings where id = 1)
  and role <> 'owner';

-- Auto-create profile when a new auth user is added in Supabase Auth
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
begin
  select owner_id into v_owner_id
  from public.watchlist_settings
  where id = 1;

  insert into public.user_profiles (id, email, display_name, role, tier, status)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(nullif(new.raw_user_meta_data->>'display_name', ''), split_part(coalesce(new.email, ''), '@', 1), ''),
    case when new.id = v_owner_id then 'owner' else 'member' end,
    case when new.id = v_owner_id then 'pro' else 'free' end,
    'active'
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

revoke all on function public.handle_new_auth_user() from public, anon, authenticated;
revoke all on function public.is_watchlist_owner() from public, anon;
grant execute on function public.is_watchlist_owner() to authenticated;

-- Separate table for persistent AI Summary (1 latest row per coin, readable by everyone)
create table if not exists public.coin_ai_summaries (
  symbol text primary key,
  summary jsonb not null,
  model text not null default '',
  event_count integer not null default 0,
  generated_at timestamptz not null default now(),
  generated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint coin_ai_summaries_symbol_uppercase check (symbol = upper(symbol))
);

create index if not exists coin_ai_summaries_generated_by_idx
  on public.coin_ai_summaries (generated_by);

alter table public.coin_ai_summaries enable row level security;

grant select on public.coin_ai_summaries to anon, authenticated;
grant insert, update, delete on public.coin_ai_summaries to authenticated;
grant all on public.coin_ai_summaries to service_role;

drop policy if exists "Anyone can view coin AI summaries" on public.coin_ai_summaries;
create policy "Anyone can view coin AI summaries"
  on public.coin_ai_summaries for select
  to anon, authenticated
  using (true);

drop policy if exists "Only owner can insert coin AI summaries directly" on public.coin_ai_summaries;
create policy "Only owner can insert coin AI summaries directly"
  on public.coin_ai_summaries for insert
  to authenticated
  with check (public.is_watchlist_owner());

drop policy if exists "Only owner can update coin AI summaries directly" on public.coin_ai_summaries;
create policy "Only owner can update coin AI summaries directly"
  on public.coin_ai_summaries for update
  to authenticated
  using (public.is_watchlist_owner())
  with check (public.is_watchlist_owner());

drop policy if exists "Only owner can delete coin AI summaries directly" on public.coin_ai_summaries;
create policy "Only owner can delete coin AI summaries directly"
  on public.coin_ai_summaries for delete
  to authenticated
  using (public.is_watchlist_owner());

-- AI usage logs (written exclusively by SECURITY DEFINER RPCs)
create table if not exists public.ai_usage_logs (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null check (action in ('sync', 'summarize')),
  symbol text not null,
  model text not null default '',
  created_at timestamptz not null default now(),
  constraint ai_usage_logs_symbol_uppercase check (symbol = upper(symbol))
);

create index if not exists ai_usage_logs_user_action_created_idx
  on public.ai_usage_logs (user_id, action, created_at desc);

create index if not exists ai_usage_logs_symbol_action_created_idx
  on public.ai_usage_logs (symbol, action, created_at desc);

alter table public.ai_usage_logs enable row level security;

grant select on public.ai_usage_logs to authenticated;
grant all on public.ai_usage_logs to service_role;

drop policy if exists "Users can view own AI usage or owner can view all" on public.ai_usage_logs;
create policy "Users can view own AI usage or owner can view all"
  on public.ai_usage_logs for select
  to authenticated
  using ((select auth.uid()) = user_id or public.is_watchlist_owner());

-- RPC: active owner or member check
create or replace function public.is_active_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    public.is_watchlist_owner()
    or exists (
      select 1
      from public.user_profiles p
      where p.id = auth.uid()
        and p.role in ('owner', 'member')
        and p.status = 'active'
    );
$$;

revoke all on function public.is_active_member() from public, anon;
grant execute on function public.is_active_member() to authenticated;

-- RPC: fetch current authenticated user profile
create or replace function public.get_my_profile()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.user_profiles%rowtype;
begin
  if v_uid is null then
    return null;
  end if;

  select * into v_profile
  from public.user_profiles
  where id = v_uid;

  if found then
    return jsonb_build_object(
      'id', v_profile.id,
      'email', v_profile.email,
      'display_name', v_profile.display_name,
      'role', case when public.is_watchlist_owner() then 'owner' else v_profile.role end,
      'tier', v_profile.tier,
      'status', v_profile.status
    );
  end if;

  if public.is_watchlist_owner() then
    return jsonb_build_object(
      'id', v_uid,
      'email', '',
      'display_name', 'Owner',
      'role', 'owner',
      'tier', 'pro',
      'status', 'active'
    );
  end if;

  return null;
end;
$$;

revoke all on function public.get_my_profile() from public, anon;
grant execute on function public.get_my_profile() to authenticated;

-- RPC: check AI quota & cooldown for current user
create or replace function public.check_ai_quota(p_action text, p_symbol text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_action text := lower(trim(coalesce(p_action, '')));
  v_symbol text := upper(trim(coalesce(p_symbol, '')));
  v_profile public.user_profiles%rowtype;
  v_is_owner boolean := false;
  v_vn_day_start timestamptz;
  v_synced_at timestamptz;
  v_retry_mins integer;
  v_used integer := 0;
  v_has_summary_today boolean := false;
begin
  if v_uid is null then
    return jsonb_build_object(
      'allowed', false,
      'code', 'UNAUTHENTICATED',
      'message', 'Sign in is required to use AI features.'
    );
  end if;

  if v_action not in ('sync', 'summarize') then
    return jsonb_build_object(
      'allowed', false,
      'code', 'INVALID_ACTION',
      'message', 'Unsupported AI action.'
    );
  end if;

  select * into v_profile
  from public.user_profiles
  where id = v_uid;

  v_is_owner := public.is_watchlist_owner() or (found and v_profile.role = 'owner');

  if found and v_profile.status <> 'active' and not public.is_watchlist_owner() then
    return jsonb_build_object(
      'allowed', false,
      'code', 'SUSPENDED',
      'message', 'Your account has been suspended.'
    );
  end if;

  if v_is_owner then
    return jsonb_build_object(
      'allowed', true,
      'role', 'owner',
      'tier', coalesce(v_profile.tier, 'pro'),
      'status', 'active'
    );
  end if;

  if not found or v_profile.role <> 'member' then
    return jsonb_build_object(
      'allowed', false,
      'code', 'FORBIDDEN',
      'message', 'Your account does not have permission to use AI features.'
    );
  end if;

  v_vn_day_start := date_trunc('day', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh';

  if v_action = 'sync' then
    select timeline_synced_at into v_synced_at
    from public.coin_sources
    where symbol = v_symbol;

    if v_synced_at is not null and v_synced_at > now() - interval '6 hours' then
      v_retry_mins := greatest(1, ceil(extract(epoch from ((v_synced_at + interval '6 hours') - now())) / 60.0)::integer);
      return jsonb_build_object(
        'allowed', false,
        'code', 'COIN_COOLDOWN',
        'retry_after_minutes', v_retry_mins,
        'message', format('%s was just updated recently. Members can update the same coin again in %s min (6h cooldown).', v_symbol, v_retry_mins)
      );
    end if;

    select count(*)::integer into v_used
    from public.ai_usage_logs
    where user_id = v_uid
      and action = 'sync'
      and created_at >= v_vn_day_start;

    if v_used >= 5 then
      return jsonb_build_object(
        'allowed', false,
        'code', 'DAILY_LIMIT',
        'used', v_used,
        'limit', 5,
        'message', 'You have reached the daily limit of 5 successful Updates. Try again tomorrow.'
      );
    end if;

    return jsonb_build_object(
      'allowed', true,
      'role', 'member',
      'tier', v_profile.tier,
      'status', v_profile.status,
      'used', v_used,
      'limit', 5
    );
  end if;

  -- v_action = 'summarize': max 1 successful summary per coin per Vietnam day for members
  select (
    exists (
      select 1
      from public.coin_ai_summaries s
      where s.symbol = v_symbol
        and s.generated_at >= v_vn_day_start
    )
    or exists (
      select 1
      from public.ai_usage_logs l
      where l.user_id = v_uid
        and l.action = 'summarize'
        and l.symbol = v_symbol
        and l.created_at >= v_vn_day_start
    )
  ) into v_has_summary_today;

  if v_has_summary_today then
    return jsonb_build_object(
      'allowed', false,
      'code', 'SUMMARY_DAILY_LIMIT',
      'message', format('Summary cho %s đã được tạo hôm nay. Mỗi coin chỉ tạo được 1 lần/ngày — vui lòng quay lại vào ngày mai.', v_symbol)
    );
  end if;

  return jsonb_build_object(
    'allowed', true,
    'role', 'member',
    'tier', v_profile.tier,
    'status', v_profile.status
  );
end;
$$;

revoke all on function public.check_ai_quota(text, text) from public, anon;
grant execute on function public.check_ai_quota(text, text) to authenticated;

-- RPC: atomically save latest AI Summary (overwrites previous row) and log successful usage
create or replace function public.save_coin_ai_summary(
  p_symbol text,
  p_summary jsonb,
  p_model text default '',
  p_event_count integer default 0,
  p_generated_at timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_symbol text := upper(trim(coalesce(p_symbol, '')));
  v_quota jsonb;
  v_saved_at timestamptz := coalesce(p_generated_at, now());
begin
  if v_uid is null or not public.is_active_member() then
    raise exception 'FORBIDDEN: Active account required to save AI summary.';
  end if;

  if v_symbol = '' or p_summary is null then
    raise exception 'INVALID_INPUT: Missing symbol or summary payload.';
  end if;

  if not public.is_watchlist_owner() then
    v_quota := public.check_ai_quota('summarize', v_symbol);
    if coalesce((v_quota->>'allowed')::boolean, false) is not true then
      raise exception '%: %', coalesce(v_quota->>'code', 'FORBIDDEN'), coalesce(v_quota->>'message', 'Summary quota exceeded.');
    end if;
  end if;

  insert into public.coin_ai_summaries (
    symbol,
    summary,
    model,
    event_count,
    generated_at,
    generated_by,
    updated_at
  )
  values (
    v_symbol,
    p_summary,
    coalesce(p_model, ''),
    greatest(0, coalesce(p_event_count, 0)),
    v_saved_at,
    v_uid,
    now()
  )
  on conflict (symbol) do update set
    summary = excluded.summary,
    model = excluded.model,
    event_count = excluded.event_count,
    generated_at = excluded.generated_at,
    generated_by = excluded.generated_by,
    updated_at = now();

  insert into public.ai_usage_logs (user_id, action, symbol, model)
  values (v_uid, 'summarize', v_symbol, coalesce(p_model, ''));

  return jsonb_build_object(
    'symbol', v_symbol,
    'summary', p_summary,
    'model', coalesce(p_model, ''),
    'eventCount', greatest(0, coalesce(p_event_count, 0)),
    'generatedAt', v_saved_at
  );
end;
$$;

revoke all on function public.save_coin_ai_summary(text, jsonb, text, integer, timestamptz) from public, anon;
grant execute on function public.save_coin_ai_summary(text, jsonb, text, integer, timestamptz) to authenticated;

-- RPC: atomically save AI sync events, prune >30d, update ONLY AI sync metadata in coin_sources, and log usage
create or replace function public.save_ai_sync_result(
  p_symbol text,
  p_events jsonb default '[]'::jsonb,
  p_replace_ids text[] default '{}',
  p_synced_at timestamptz default now(),
  p_latest_x_tweet_id text default '',
  p_empty_note text default '',
  p_model text default '',
  p_prune_days integer default 30
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_symbol text := upper(trim(coalesce(p_symbol, '')));
  v_quota jsonb;
  v_synced_at timestamptz := coalesce(p_synced_at, now());
  v_prune_days integer := greatest(1, coalesce(p_prune_days, 30));
  v_cutoff_ms bigint := floor(extract(epoch from (now() - make_interval(days => v_prune_days))) * 1000)::bigint;
  v_item jsonb;
  v_id text;
  v_ts bigint;
  v_title text;
  v_content text;
  v_url text;
  v_type text;
  v_sentiment text;
  v_channel text;
  v_label text;
  v_remaining integer := 0;
  v_existing_extra jsonb := '{}'::jsonb;
  v_prev_tweet_id text := '';
  v_next_tweet_id text := '';
  v_new_extra jsonb;
begin
  if v_uid is null or not public.is_active_member() then
    raise exception 'FORBIDDEN: Active account required to update project timeline.';
  end if;

  if v_symbol = '' then
    raise exception 'INVALID_INPUT: Missing coin symbol.';
  end if;

  if not public.is_watchlist_owner() then
    v_quota := public.check_ai_quota('sync', v_symbol);
    if coalesce((v_quota->>'allowed')::boolean, false) is not true then
      raise exception '%: %', coalesce(v_quota->>'code', 'FORBIDDEN'), coalesce(v_quota->>'message', 'Update quota exceeded.');
    end if;
  end if;

  if p_replace_ids is not null and array_length(p_replace_ids, 1) > 0 then
    delete from public.coin_events
    where symbol = v_symbol
      and id = any(p_replace_ids);
  end if;

  if p_events is not null and jsonb_typeof(p_events) = 'array' then
    for v_item in select * from jsonb_array_elements(p_events)
    loop
      v_title := trim(coalesce(v_item->>'title', ''));
      if v_title = '' then
        continue;
      end if;

      v_id := nullif(trim(coalesce(v_item->>'id', '')), '');
      if v_id is null then
        v_id := gen_random_uuid()::text;
      end if;

      v_ts := coalesce((v_item->>'timestamp')::bigint, floor(extract(epoch from now()) * 1000)::bigint);
      v_content := trim(coalesce(v_item->>'content', ''));
      v_url := trim(coalesce(v_item->>'url', ''));
      v_type := lower(trim(coalesce(v_item->>'type', 'other')));
      if v_type not in (
        'product', 'partnership', 'tokenomics', 'exchange', 'funding', 'security', 'ecosystem', 'other',
        'team_news', 'social_hype', 'protocol', 'listing', 'macro'
      ) then
        v_type := 'other';
      end if;

      v_sentiment := lower(trim(coalesce(v_item->>'sentiment', 'neutral')));
      if v_sentiment not in ('bullish', 'bearish', 'neutral') then
        v_sentiment := 'neutral';
      end if;

      v_channel := lower(trim(coalesce(v_item->>'source_channel', 'tree_news')));
      if v_channel not in ('x', 'blog', 'github', 'news', 'tree_news', 'manual') then
        v_channel := 'tree_news';
      end if;

      v_label := trim(coalesce(v_item->>'source_label', ''));

      if v_url <> '' then
        insert into public.coin_events (
          id, symbol, timestamp, date_only, title, content, url,
          type, sentiment, source, source_channel, source_label, updated_at
        )
        values (
          v_id, v_symbol, v_ts, false, v_title, v_content, v_url,
          v_type, v_sentiment, 'ai_sync', v_channel, v_label, now()
        )
        on conflict (symbol, url) where url <> '' do update set
          timestamp = excluded.timestamp,
          date_only = excluded.date_only,
          title = excluded.title,
          content = excluded.content,
          type = excluded.type,
          sentiment = excluded.sentiment,
          source = 'ai_sync',
          source_channel = excluded.source_channel,
          source_label = excluded.source_label,
          updated_at = now();
      else
        insert into public.coin_events (
          id, symbol, timestamp, date_only, title, content, url,
          type, sentiment, source, source_channel, source_label, updated_at
        )
        values (
          v_id, v_symbol, v_ts, false, v_title, v_content, '',
          v_type, v_sentiment, 'ai_sync', v_channel, v_label, now()
        )
        on conflict (id) do update set
          timestamp = excluded.timestamp,
          date_only = excluded.date_only,
          title = excluded.title,
          content = excluded.content,
          type = excluded.type,
          sentiment = excluded.sentiment,
          source = 'ai_sync',
          source_channel = excluded.source_channel,
          source_label = excluded.source_label,
          updated_at = now();
      end if;
    end loop;
  end if;

  -- Prune events older than p_prune_days
  delete from public.coin_events
  where symbol = v_symbol
    and timestamp < v_cutoff_ms;

  select count(*)::integer into v_remaining
  from public.coin_events
  where symbol = v_symbol;

  select coalesce(extra_links, '{}'::jsonb) into v_existing_extra
  from public.coin_sources
  where symbol = v_symbol;

  v_prev_tweet_id := trim(coalesce(v_existing_extra->>'last_x_tweet_id', ''));
  v_next_tweet_id := trim(coalesce(p_latest_x_tweet_id, ''));

  if v_prev_tweet_id ~ '^\d{5,25}$' and v_next_tweet_id ~ '^\d{5,25}$' then
    if v_prev_tweet_id::numeric >= v_next_tweet_id::numeric then
      v_next_tweet_id := v_prev_tweet_id;
    end if;
  elsif v_prev_tweet_id ~ '^\d{5,25}$' then
    v_next_tweet_id := v_prev_tweet_id;
  elsif not (v_next_tweet_id ~ '^\d{5,25}$') then
    v_next_tweet_id := '';
  end if;

  v_new_extra := coalesce(v_existing_extra, '{}'::jsonb);
  if v_next_tweet_id <> '' then
    v_new_extra := jsonb_set(v_new_extra, '{last_x_tweet_id}', to_jsonb(v_next_tweet_id), true);
  end if;

  if v_remaining > 0 then
    v_new_extra := v_new_extra - 'timeline_empty_note';
  else
    v_new_extra := jsonb_set(
      v_new_extra,
      '{timeline_empty_note}',
      to_jsonb(coalesce(
        nullif(trim(coalesce(p_empty_note, '')), ''),
        'Checked tracked sources — no notable product, tokenomics, or exchange updates found in the last 30 days.'
      )),
      true
    );
  end if;

  insert into public.coin_sources (symbol, extra_links, timeline_synced_at, updated_at)
  values (v_symbol, v_new_extra, v_synced_at, now())
  on conflict (symbol) do update set
    extra_links = excluded.extra_links,
    timeline_synced_at = excluded.timeline_synced_at,
    updated_at = now();

  insert into public.ai_usage_logs (user_id, action, symbol, model)
  values (v_uid, 'sync', v_symbol, coalesce(p_model, ''));

  return jsonb_build_object(
    'ok', true,
    'remaining_events', v_remaining,
    'timeline_synced_at', v_synced_at
  );
end;
$$;

revoke all on function public.save_ai_sync_result(text, jsonb, text[], timestamptz, text, text, text, integer) from public, anon;
grant execute on function public.save_ai_sync_result(text, jsonb, text[], timestamptz, text, text, text, integer) to authenticated;
