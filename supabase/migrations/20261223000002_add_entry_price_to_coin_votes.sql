alter table public.coin_votes
  add column if not exists first_liked_price double precision;
