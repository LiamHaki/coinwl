alter table public.coin_votes
  add column if not exists last_vote_date text,
  add column if not exists last_vote_type text
    check (last_vote_type is null or last_vote_type in ('like', 'dislike')),
  add column if not exists today_likes integer not null default 0 check (today_likes >= 0),
  add column if not exists today_dislikes integer not null default 0 check (today_dislikes >= 0);
